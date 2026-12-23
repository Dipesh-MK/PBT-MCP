import { agentConfig } from './config.js';
import type {
  AuthType,
  ConfirmedConnection,
  McpServerConfig,
  ToolCardItem,
} from './types.js';

export interface DiscoveredMcpCandidate {
  id: string;
  name: string;
  url: string;
  healthUrl?: string;
  authType: AuthType;
  requiresAuth: boolean;
  service?: string;
  toolsCount?: number;
  reachable: boolean;
  source: 'configured' | 'port_scan';
  detail?: string;
}

function buildAuthHeaders(authType: AuthType, apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (apiKey && authType === 'bearer') headers.Authorization = `Bearer ${apiKey}`;
  if (apiKey && authType === 'x-api-key') headers['x-api-key'] = apiKey;
  return headers;
}

async function parseRpcResponse(res: Response): Promise<Record<string, unknown>> {
  const ct = res.headers.get('content-type') || '';
  const text = await res.text();
  if (ct.includes('text/event-stream')) {
    const dataLine = text
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.startsWith('data: '));
    if (!dataLine) throw new Error(`SSE stream had no JSON-RPC data: ${text.slice(0, 200)}`);
    return JSON.parse(dataLine.slice(6)) as Record<string, unknown>;
  }
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

export async function mcpJsonRpc(
  url: string,
  authType: AuthType,
  apiKey: string | undefined,
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = 15_000
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: buildAuthHeaders(authType, apiKey),
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let json: Record<string, unknown> = {};
  try {
    json = await parseRpcResponse(res);
  } catch (err) {
    json = { parseError: err instanceof Error ? err.message : String(err) };
  }
  return { status: res.status, json };
}

/**
 * Manual "Scan Now" discovery: probes saved MCP server configs AND common local ports.
 * Never injects mock user API keys — relies strictly on MCP server-side configuration.
 */
export async function scanForMcpServers(savedServers: McpServerConfig[]): Promise<DiscoveredMcpCandidate[]> {
  const seenUrls = new Set<string>();
  const results: DiscoveredMcpCandidate[] = [];

  const probe = async (
    url: string,
    name: string,
    id: string,
    authType: AuthType,
    apiKey: string | undefined,
    healthUrl: string | undefined,
    source: 'configured' | 'port_scan'
  ): Promise<DiscoveredMcpCandidate | null> => {
    const normalized = url.replace(/\/$/, '');
    if (seenUrls.has(normalized)) return null;
    seenUrls.add(normalized);

    let healthService: string | undefined;
    let healthTools: number | undefined;
    if (healthUrl) {
      try {
        const h = await fetch(healthUrl, { signal: AbortSignal.timeout(1500) });
        if (h.ok) {
          const hj = (await h.json().catch(() => ({}))) as { service?: string; tools?: number };
          healthService = hj.service;
          healthTools = typeof hj.tools === 'number' ? hj.tools : undefined;
        }
      } catch {
        // continue to MCP probe
      }
    }

    try {
      const { status, json } = await mcpJsonRpc(
        url,
        authType,
        apiKey,
        'initialize',
        {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'pbt-dual-agent', version: '1.0.0' },
        },
        2000
      );

      if (status === 200 && json.result) {
        const info = (json.result as { serverInfo?: { name?: string; version?: string } }).serverInfo;
        return {
          id,
          name: info?.name ? `${name} (${info.name})` : name,
          url,
          healthUrl,
          authType,
          requiresAuth: authType !== 'none',
          service: healthService || info?.name || 'mcp-server',
          toolsCount: healthTools,
          reachable: true,
          source,
          detail: info?.version ? `v${info.version} · server-managed auth` : 'MCP ready',
        };
      }

      if (status === 401 || status === 403) {
        return {
          id,
          name,
          url,
          healthUrl,
          authType: authType === 'none' ? 'bearer' : authType,
          requiresAuth: true,
          service: healthService || 'mcp-server (auth required)',
          toolsCount: healthTools,
          reachable: true,
          source,
          detail: `HTTP ${status} — enable active-tenant binding on MCP server or add server API key`,
        };
      }
    } catch {
      if (healthService) {
        return {
          id,
          name,
          url,
          healthUrl,
          authType,
          requiresAuth: authType !== 'none',
          service: healthService,
          toolsCount: healthTools,
          reachable: true,
          source,
          detail: 'Health endpoint online',
        };
      }
    }
    return null;
  };

  const configuredTasks = savedServers.map((srv) =>
    probe(srv.url, srv.name, srv.id, srv.authType, srv.customApiKey, srv.healthUrl, 'configured')
  );
  const scanTasks = agentConfig.scanPorts.map((port) =>
    probe(
      `http://localhost:${port}/mcp`,
      `Detected MCP on :${port}`,
      `scan-${port}`,
      'none',
      undefined,
      `http://localhost:${port}/api/health`,
      'port_scan'
    )
  );

  const settled = await Promise.all([...configuredTasks, ...scanTasks]);
  for (const item of settled) {
    if (item) results.push(item);
  }
  return results;
}

/**
 * Explicit Confirm Connection handshake:
 * Runs initialize -> tools/list -> reads server-assigned profile & Tool Feature Cards.
 */
export async function confirmMcpConnection(server: McpServerConfig): Promise<ConfirmedConnection> {
  const apiKey = server.customApiKey;
  const authType = server.authType;

  const initRes = await mcpJsonRpc(server.url, authType, apiKey, 'initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'pbt-dual-agent', version: '1.0.0' },
  });
  if (initRes.status !== 200 || !initRes.json.result) {
    throw new Error(
      `MCP initialize failed (HTTP ${initRes.status}): ${JSON.stringify(initRes.json.error || initRes.json)}`
    );
  }
  const initResult = initRes.json.result as {
    protocolVersion?: string;
    serverInfo?: { name?: string; version?: string };
  };

  const listRes = await mcpJsonRpc(server.url, authType, apiKey, 'tools/list', {});
  if (listRes.status !== 200 || !listRes.json.result) {
    throw new Error(`MCP tools/list failed (HTTP ${listRes.status}): ${JSON.stringify(listRes.json.error || listRes.json)}`);
  }

  const rawTools =
    (
      listRes.json.result as {
        tools?: Array<{
          name: string;
          description?: string;
          inputSchema?: Record<string, unknown>;
          annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean };
          _meta?: { card?: Record<string, unknown> };
        }>;
      }
    ).tools || [];

  let source: ConfirmedConnection['source'] = 'mcp_tools_list';
  let assignedTenantName = initResult.serverInfo?.name || server.name;
  let assignedPlan = 'MANAGED BY MCP';
  let assignedEnforcement = 'server';
  const richCardsByName = new Map<string, Record<string, unknown>>();

  try {
    const resRead = await mcpJsonRpc(
      server.url,
      authType,
      apiKey,
      'resources/read',
      { uri: 'pbt://capabilities/cards' },
      5000
    );
    if (resRead.status === 200 && resRead.json.result) {
      const contents = (resRead.json.result as { contents?: Array<{ text?: string }> }).contents;
      const text = contents?.[0]?.text;
      if (text) {
        const parsed = JSON.parse(text) as {
          tenant?: { name?: string; plan_id?: string; enforcement_mode?: string };
          cards?: Array<Record<string, unknown>>;
        };
        if (parsed.tenant?.name) assignedTenantName = parsed.tenant.name;
        if (parsed.tenant?.plan_id) assignedPlan = parsed.tenant.plan_id.toUpperCase();
        if (parsed.tenant?.enforcement_mode) assignedEnforcement = parsed.tenant.enforcement_mode;
        if (Array.isArray(parsed.cards)) {
          source = 'pbt_capabilities';
          for (const c of parsed.cards) {
            if (typeof c.name === 'string') richCardsByName.set(c.name, c);
          }
        }
      }
    }
  } catch {
    // Generic MCP server — continue cleanly with tools/list metadata
  }

  const tools: ToolCardItem[] = rawTools.map((t) => {
    const metaCard = (t._meta?.card || {}) as Record<string, unknown>;
    const rich = richCardsByName.get(t.name) || {};
    const schema = (t.inputSchema || { type: 'object', properties: {} }) as Record<string, unknown>;
    const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
    const allowed =
      typeof rich.allowed === 'boolean'
        ? rich.allowed
        : typeof metaCard.allowed === 'boolean'
          ? metaCard.allowed
          : true;

    return {
      name: t.name,
      title: String(rich.title || metaCard.title || t.annotations?.title || t.name),
      module: String(rich.moduleLabel || rich.module || metaCard.module || 'general'),
      summary: String(rich.summary || t.description || ''),
      description: String(rich.description || t.description || ''),
      allowed,
      reason: typeof (rich.reason || metaCard.reason) === 'string' ? String(rich.reason || metaCard.reason) : undefined,
      riskLevel: String(
        rich.riskLevel ||
          metaCard.riskLevel ||
          (t.annotations?.destructiveHint ? 'destructive' : t.annotations?.readOnlyHint ? 'safe' : 'moderate')
      ),
      creditCostLabel: String(rich.creditCostLabel || metaCard.creditCostLabel || 'Standard'),
      httpMethod: typeof (rich.httpMethod || metaCard.httpMethod) === 'string' ? String(rich.httpMethod || metaCard.httpMethod) : undefined,
      endpoint: typeof (rich.pbtEndpoint || metaCard.pbtEndpoint) === 'string' ? String(rich.pbtEndpoint || metaCard.pbtEndpoint) : undefined,
      requiredFields: Array.isArray(rich.requiredFields) ? (rich.requiredFields as string[]) : required,
      examplePrompts: Array.isArray(rich.examplePrompts) ? (rich.examplePrompts as string[]) : [],
      inputSchema: schema,
    };
  });

  if (source === 'pbt_capabilities') {
    const existingNames = new Set(tools.map((t) => t.name));
    for (const [name, rich] of richCardsByName.entries()) {
      if (existingNames.has(name)) continue;
      tools.push({
        name,
        title: String(rich.title || name),
        module: String(rich.moduleLabel || rich.module || 'general'),
        summary: String(rich.summary || ''),
        description: String(rich.description || ''),
        allowed: false,
        reason: typeof rich.reason === 'string' ? rich.reason : 'Locked by MCP server entitlement policy',
        riskLevel: String(rich.riskLevel || 'moderate'),
        creditCostLabel: String(rich.creditCostLabel || 'Standard'),
        httpMethod: typeof rich.httpMethod === 'string' ? rich.httpMethod : undefined,
        endpoint: typeof rich.pbtEndpoint === 'string' ? rich.pbtEndpoint : undefined,
        requiredFields: Array.isArray(rich.requiredFields) ? (rich.requiredFields as string[]) : [],
        examplePrompts: Array.isArray(rich.examplePrompts) ? (rich.examplePrompts as string[]) : [],
        inputSchema: (rich.inputSchema as Record<string, unknown>) || { type: 'object', properties: {} },
      });
    }
  }

  return {
    serverId: server.id,
    serverName: server.name,
    url: server.url,
    authType,
    serverInfo: initResult.serverInfo,
    protocolVersion: initResult.protocolVersion,
    connectedAt: new Date().toISOString(),
    assignedTenantName,
    assignedPlan,
    assignedEnforcement,
    tools,
    source,
  };
}

export async function callMcpTool(options: {
  url: string;
  authType: AuthType;
  apiKey?: string;
  toolName: string;
  arguments: Record<string, unknown>;
}): Promise<{ isError: boolean; output: unknown; durationMs: number }> {
  const started = Date.now();
  const { status, json } = await mcpJsonRpc(
    options.url,
    options.authType,
    options.apiKey,
    'tools/call',
    {
      name: options.toolName,
      arguments: options.arguments,
    },
    30_000
  );
  const durationMs = Date.now() - started;

  if (status !== 200) {
    return {
      isError: true,
      output: { httpStatus: status, error: json.error || json },
      durationMs,
    };
  }
  const result = json.result as { isError?: boolean; content?: Array<{ type?: string; text?: string }> } | undefined;
  const text = result?.content?.[0]?.text;
  let parsed: unknown = result;
  if (typeof text === 'string') {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  return {
    isError: Boolean(result?.isError || json.error),
    output: json.error || parsed,
    durationMs,
  };
}
