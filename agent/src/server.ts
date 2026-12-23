import cors from 'cors';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentConfig } from './config.js';
import { runDualStepAgent } from './dual-agent.js';
import { confirmMcpConnection, scanForMcpServers } from './mcp-client.js';
import { checkOllamaStatus } from './ollama.js';
import {
  addLog,
  addServer,
  clearLogs,
  getState,
  removeServer,
  setConnection,
  updateModels,
} from './store.js';
import type { AuthType, McpServerConfig } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

const publicDir = path.resolve(__dirname, '..', 'public');
app.use(express.static(publicDir));

// --- BOOTSTRAP STATE ---
app.get('/api/state', async (_req, res) => {
  const state = getState();
  const ollama = await checkOllamaStatus();
  res.json({
    servers: state.servers.map((s) => ({
      id: s.id,
      name: s.name,
      url: s.url,
      healthUrl: s.healthUrl,
      authType: s.authType,
      builtIn: s.builtIn,
      hasCustomKey: Boolean(s.customApiKey),
    })),
    models: state.models,
    ollama,
    connection: state.connection,
    runsCount: state.runs.length,
    logsCount: state.logs.length,
  });
});

// --- OLLAMA / MODEL SETTINGS ---
app.get('/api/ollama/status', async (req, res) => {
  const url = typeof req.query.url === 'string' ? req.query.url : undefined;
  res.json(await checkOllamaStatus(url));
});

app.post('/api/settings/models', (req, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const models = updateModels({
    ollamaUrl: typeof body.ollamaUrl === 'string' ? body.ollamaUrl : undefined,
    plannerModel: typeof body.plannerModel === 'string' ? body.plannerModel : undefined,
    authorizerModel: typeof body.authorizerModel === 'string' ? body.authorizerModel : undefined,
    synthesizerModel: typeof body.synthesizerModel === 'string' ? body.synthesizerModel : undefined,
  });
  addLog({
    level: 'info',
    category: 'system',
    title: 'Updated local LLM model settings',
    detail: models,
  });
  res.json({ models });
});

// --- MCP SERVER CONFIG, MANUAL SCAN, CONFIRMATION & LIVE SYNC ---
app.post('/api/mcp/servers', (req, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const name = String(body.name || '').trim();
  const url = String(body.url || '').trim();
  if (!name || !url) return res.status(400).json({ error: 'Server name and MCP URL are required.' });
  const created = addServer({
    name,
    url,
    healthUrl: body.healthUrl ? String(body.healthUrl).trim() : undefined,
    authType: (['none', 'bearer', 'x-api-key'].includes(String(body.authType)) ? String(body.authType) : 'none') as AuthType,
    customApiKey: body.customApiKey ? String(body.customApiKey).trim() : undefined,
  });
  addLog({ level: 'info', category: 'connection', title: `Added MCP server config: ${created.name}`, detail: { url: created.url, authType: created.authType } });
  res.status(201).json({ server: { id: created.id, name: created.name, url: created.url, authType: created.authType } });
});

app.delete('/api/mcp/servers/:id', (req, res) => {
  const ok = removeServer(req.params.id);
  if (!ok) return res.status(400).json({ error: 'Cannot delete built-in or unknown server.' });
  res.json({ deleted: true });
});

app.post('/api/mcp/scan', async (_req, res) => {
  const state = getState();
  addLog({
    level: 'info',
    category: 'discovery',
    title: 'Manual MCP scan started',
    detail: { savedServers: state.servers.length, scanPorts: agentConfig.scanPorts },
  });
  const candidates = await scanForMcpServers(state.servers);
  addLog({
    level: candidates.length > 0 ? 'success' : 'warn',
    category: 'discovery',
    title: `Scan finished: found ${candidates.length} live MCP server(s)`,
    detail: candidates.map((c) => ({ name: c.name, url: c.url, detail: c.detail })),
  });
  res.json({ candidates });
});

app.post('/api/mcp/confirm', async (req, res) => {
  const body = (req.body || {}) as Record<string, unknown>;
  const url = String(body.url || '').trim();
  if (!url) return res.status(400).json({ error: 'MCP URL is required to confirm connection.' });

  let server = getState().servers.find((s) => s.id === body.serverId || s.url === url);
  if (!server) {
    server = addServer({
      name: String(body.name || `MCP Server (${url})`),
      url,
      healthUrl: typeof body.healthUrl === 'string' ? body.healthUrl : undefined,
      authType: (['none', 'bearer', 'x-api-key'].includes(String(body.authType)) ? String(body.authType) : 'none') as AuthType,
      customApiKey: typeof body.customApiKey === 'string' && body.customApiKey.trim() ? body.customApiKey.trim() : undefined,
    });
  } else if (typeof body.customApiKey === 'string' && body.customApiKey.trim()) {
    server = { ...server, customApiKey: body.customApiKey.trim() } as McpServerConfig;
  }

  try {
    const connection = await confirmMcpConnection(server);
    setConnection(connection);
    const allowedCount = connection.tools.filter((t) => t.allowed).length;
    addLog({
      level: 'success',
      category: 'connection',
      title: `Confirmed MCP connection: ${connection.serverName} — assigned "${connection.assignedTenantName}" (${allowedCount}/${connection.tools.length} tools)`,
      detail: { url: connection.url, assignedPlan: connection.assignedPlan, assignedEnforcement: connection.assignedEnforcement, source: connection.source },
    });
    res.json({ connection });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    addLog({
      level: 'error',
      category: 'error',
      title: `MCP connection confirmation failed (${url})`,
      detail: { error: msg },
    });
    res.status(400).json({ error: msg });
  }
});

app.post('/api/mcp/sync', async (_req, res) => {
  const conn = getState().connection;
  if (!conn) return res.status(400).json({ error: 'No MCP server connected.' });
  const server = getState().servers.find((s) => s.id === conn.serverId);
  if (!server) return res.status(404).json({ error: 'Configured MCP server not found.' });
  try {
    const refreshed = await confirmMcpConnection(server);
    setConnection(refreshed);
    const allowedCount = refreshed.tools.filter((t) => t.allowed).length;
    addLog({
      level: 'success',
      category: 'connection',
      title: `Synced from MCP: "${refreshed.assignedTenantName}" (${allowedCount}/${refreshed.tools.length} tools allowed)`,
      detail: { plan: refreshed.assignedPlan, enforcement: refreshed.assignedEnforcement },
    });
    res.json({ connection: refreshed });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    addLog({ level: 'error', category: 'error', title: 'Sync from MCP failed', detail: { error: msg } });
    res.status(400).json({ error: msg });
  }
});

app.post('/api/mcp/disconnect', (_req, res) => {
  const prev = getState().connection;
  setConnection(null);
  addLog({
    level: 'info',
    category: 'connection',
    title: `Disconnected from MCP server${prev ? `: ${prev.serverName}` : ''}`,
    detail: prev ? { url: prev.url } : {},
  });
  res.json({ disconnected: true });
});

app.get('/api/mcp/tools', (_req, res) => {
  const conn = getState().connection;
  res.json({
    connected: Boolean(conn),
    serverName: conn?.serverName || null,
    assignedTenantName: conn?.assignedTenantName || null,
    assignedPlan: conn?.assignedPlan || null,
    tools: conn?.tools || [],
  });
});

// --- DUAL-STEP AGENT CHAT (SSE STREAM) ---
app.post('/api/chat/stream', async (req, res) => {
  const query = String(req.body?.query || '').trim();
  if (!query) return res.status(400).json({ error: 'Query is required.' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const emit = (event: string, data: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const run = await runDualStepAgent(query, emit);
    emit('done', { runId: run.id, status: run.status });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    emit('error', { error: msg });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

// --- WORKFLOW RUNS & LOGS ---
app.get('/api/runs', (_req, res) => {
  res.json({ runs: getState().runs });
});

app.get('/api/logs', (req, res) => {
  const category = typeof req.query.category === 'string' && req.query.category !== 'all' ? req.query.category : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  let logs = getState().logs;
  if (category) logs = logs.filter((l) => l.category === category);
  if (search) {
    logs = logs.filter(
      (l) =>
        l.title.toLowerCase().includes(search) ||
        JSON.stringify(l.detail).toLowerCase().includes(search) ||
        (l.model || '').toLowerCase().includes(search)
    );
  }
  res.json({ logs });
});

app.delete('/api/logs', (_req, res) => {
  clearLogs();
  res.json({ cleared: true });
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.listen(agentConfig.port, agentConfig.host, () => {
  console.log('');
  console.log('===============================================================');
  console.log('  PBT Dual-Step Local LLM Agent UI');
  console.log('===============================================================');
  console.log(`  Agent Web UI     : http://localhost:${agentConfig.port}`);
  console.log(`  Ollama Runtime   : ${agentConfig.ollamaUrl}`);
  console.log(`  Default Models   : Planner=${agentConfig.defaultPlannerModel} | Authorizer=${agentConfig.defaultAuthorizerModel}`);
  console.log('  Auth / API Policy: Managed STRICTLY by the MCP Server (:3456)');
  console.log('===============================================================');
  console.log('');
});
