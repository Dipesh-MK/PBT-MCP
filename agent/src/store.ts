import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { agentConfig } from './config.js';
import type {
  AgentLogEntry,
  AgentRunTrace,
  AgentStateFile,
  ConfirmedConnection,
  LogCategory,
  McpServerConfig,
  ModelSettings,
} from './types.js';

const DEFAULT_STATE = (): AgentStateFile => ({
  servers: [
    {
      id: 'srv-pbt-live',
      name: 'PBT MCP LIVE (No Mock)',
      url: 'http://localhost:3456/mcp',
      healthUrl: 'http://localhost:3456/api/health',
      // No API keys stored on the chatbot side — permissions are controlled strictly by the MCP server!
      authType: 'none',
      builtIn: true,
    },
    {
      id: 'srv-pbt-mock',
      name: 'PBT MCP MOCK (9 Test Profiles)',
      url: 'http://localhost:3457/mcp',
      healthUrl: 'http://localhost:3457/api/health',
      authType: 'none',
      builtIn: true,
    },
  ],
  models: {
    ollamaUrl: agentConfig.ollamaUrl,
    plannerModel: agentConfig.defaultPlannerModel,
    authorizerModel: agentConfig.defaultAuthorizerModel,
    synthesizerModel: agentConfig.defaultSynthesizerModel,
  },
  connection: null,
  logs: [],
  runs: [],
});

let cachedState: AgentStateFile | null = null;

function persist() {
  if (!cachedState) return;
  const dir = path.dirname(agentConfig.dataFile);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(agentConfig.dataFile, JSON.stringify(cachedState, null, 2), 'utf8');
}

export function getState(): AgentStateFile {
  if (cachedState) return cachedState;
  try {
    if (fs.existsSync(agentConfig.dataFile)) {
      const raw = JSON.parse(fs.readFileSync(agentConfig.dataFile, 'utf8')) as Partial<AgentStateFile>;
      const base = DEFAULT_STATE();
      const existing = raw.servers?.length ? raw.servers : base.servers;
      const servers = [...base.servers];
      for (const s of existing) {
        if (s.id === 'srv-pbt-local' || s.id === 'srv-pbt-live' || s.id === 'srv-pbt-mock') continue;
        servers.push(s);
      }
      cachedState = {
        servers,
        models: { ...base.models, ...(raw.models || {}) },
        connection: raw.connection || null,
        logs: Array.isArray(raw.logs) ? raw.logs : [],
        runs: Array.isArray(raw.runs) ? raw.runs : [],
      };
      return cachedState;
    }
  } catch {
    // recreate cleanly
  }
  cachedState = DEFAULT_STATE();
  persist();
  return cachedState;
}

export function addServer(input: Omit<McpServerConfig, 'id'>): McpServerConfig {
  const s = getState();
  const server: McpServerConfig = { ...input, id: `srv-${crypto.randomUUID().slice(0, 8)}`, builtIn: false };
  s.servers.push(server);
  persist();
  return server;
}

export function removeServer(serverId: string): boolean {
  const s = getState();
  const idx = s.servers.findIndex((srv) => srv.id === serverId && !srv.builtIn);
  if (idx === -1) return false;
  s.servers.splice(idx, 1);
  if (s.connection?.serverId === serverId) s.connection = null;
  persist();
  return true;
}

export function setConnection(conn: ConfirmedConnection | null) {
  getState().connection = conn;
  persist();
}

export function updateModels(patch: Partial<ModelSettings>): ModelSettings {
  const s = getState();
  s.models = {
    ...s.models,
    ...patch,
    ollamaUrl: (patch.ollamaUrl || s.models.ollamaUrl).replace(/\/$/, ''),
  };
  persist();
  return s.models;
}

export function addLog(entry: {
  level: AgentLogEntry['level'];
  category: LogCategory;
  title: string;
  detail: unknown;
  model?: string;
  runId?: string;
}): AgentLogEntry {
  const s = getState();
  const record: AgentLogEntry = {
    id: `log-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`,
    timestamp: new Date().toISOString(),
    level: entry.level,
    category: entry.category,
    model: entry.model,
    runId: entry.runId,
    title: entry.title,
    detail: entry.detail,
  };
  s.logs.unshift(record);
  if (s.logs.length > 500) s.logs = s.logs.slice(0, 500);
  persist();
  return record;
}

export function clearLogs() {
  getState().logs = [];
  persist();
}

export function saveRun(run: AgentRunTrace) {
  const s = getState();
  const idx = s.runs.findIndex((r) => r.id === run.id);
  if (idx >= 0) s.runs[idx] = run;
  else s.runs.unshift(run);
  if (s.runs.length > 40) s.runs = s.runs.slice(0, 40);
  persist();
}
