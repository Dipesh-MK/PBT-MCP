import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import {
  appendAuditLog,
  chargeTenantCredits,
  getTenantById,
  getWebhookEvents,
} from '../db/database.js';
import { buildToolCardsForTenant, evaluateToolAccess } from '../entitlements/service.js';
import { getPbtClientForTenant, PbtApiError } from '../pbt/client.js';
import { PBT_COMPLIANCE_SUMMARY, PBT_ERROR_CODES, PBT_STATUS_CODES } from '../pbt/codes.js';
import { isDefaultAlias } from '../tools/helpers.js';
import { ALL_TOOLS, TOOL_MAP, toolInputJsonSchema } from '../tools/registry.js';
import type { TenantRecord } from '../tools/types.js';

export interface ExecutedToolResult {
  allowed: boolean;
  isError: boolean;
  status: string;
  creditsCharged: number;
  durationMs: number;
  errorCode?: string | null;
  payload: unknown;
}

export async function executeToolForTenant(
  tenantId: string,
  toolName: string,
  rawArgs: Record<string, unknown>
): Promise<ExecutedToolResult> {
  const started = Date.now();
  const tenant = getTenantById(tenantId);
  if (!tenant) {
    return {
      allowed: false,
      isError: true,
      status: 'unauthorized',
      creditsCharged: 0,
      durationMs: Date.now() - started,
      errorCode: 'g.1401',
      payload: { error: 'Tenant not found or invalid API key.', code: 'g.1401' },
    };
  }

  const tool = TOOL_MAP.get(toolName);
  if (!tool) {
    return {
      allowed: false,
      isError: true,
      status: 'not_found',
      creditsCharged: 0,
      durationMs: Date.now() - started,
      errorCode: 'g.4404',
      payload: { error: `Unknown tool: ${toolName}`, code: 'g.4404' },
    };
  }

  // First entitlement gate (before parsing args so disabled APIs are strictly blocked)
  const initialAccess = evaluateToolAccess(tenant, tool);
  if (!initialAccess.allowed) {
    const payload = {
      blocked: true,
      code: 'ENTITLEMENT_DENIED',
      httpStatus: 403,
      tool: tool.name,
      module: tool.module,
      requiredPlan: tool.minPlan,
      currentPlan: tenant.plan_id,
      reason: initialAccess.reason,
      upgradeHint: `Upgrade tenant "${tenant.name}" to the "${tool.minPlan}" plan or enable "${tool.module}" in the Admin Console.`,
    };
    const durationMs = Date.now() - started;
    appendAuditLog({
      tenantId: tenant.id,
      toolName: tool.name,
      moduleId: tool.module,
      allowed: false,
      status: 'blocked_entitlement',
      creditsCharged: 0,
      dryRun: Boolean(rawArgs.dryRun),
      requestSummary: JSON.stringify(rawArgs),
      responseSummary: JSON.stringify(payload),
      errorCode: 'g.1403',
      durationMs,
    });
    return {
      allowed: false,
      isError: true,
      status: 'blocked_entitlement',
      creditsCharged: 0,
      durationMs,
      errorCode: 'g.1403',
      payload,
    };
  }

  // Strip null/placeholder IDs (e.g. null, "<orgunitId>", "<group_id>", "default") across ALL 59 tools
  // so local LLMs cleanly fall back to tenant/.env defaults instead of failing Zod validation or sending "<group_id>"!
  const cleanedArgs: Record<string, unknown> = { ...(rawArgs || {}) };
  for (const key of ['accountId', 'orgunitId', 'groupId']) {
    const val = cleanedArgs[key];
    if (val === null || (typeof val === 'string' && isDefaultAlias(val))) {
      delete cleanedArgs[key];
    } else if (Array.isArray(val)) {
      const filtered = val.filter((v) => !isDefaultAlias(v));
      if (filtered.length === 0) delete cleanedArgs[key];
      else cleanedArgs[key] = filtered;
    }
  }
  if (Array.isArray(cleanedArgs.groupIds)) {
    const filtered = cleanedArgs.groupIds.filter((v) => !isDefaultAlias(v));
    if (filtered.length === 0) delete cleanedArgs.groupIds;
    else cleanedArgs.groupIds = filtered;
  }

  // Validate input schema
  const parsed = tool.inputSchema.safeParse(cleanedArgs);
  if (!parsed.success) {
    const payload = {
      error: 'Input validation failed',
      code: 'g.1400',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
    const durationMs = Date.now() - started;
    appendAuditLog({
      tenantId: tenant.id,
      toolName: tool.name,
      moduleId: tool.module,
      allowed: true,
      status: 'validation_error',
      creditsCharged: 0,
      dryRun: Boolean(rawArgs.dryRun),
      requestSummary: JSON.stringify(rawArgs),
      responseSummary: JSON.stringify(payload),
      errorCode: 'g.1400',
      durationMs,
    });
    return {
      allowed: true,
      isError: true,
      status: 'validation_error',
      creditsCharged: 0,
      durationMs,
      errorCode: 'g.1400',
      payload,
    };
  }

  const validArgs = parsed.data as Record<string, unknown>;
  const isDryRun = Boolean(validArgs.dryRun);
  const estCredits = tool.estimateCredits ? tool.estimateCredits(validArgs as never) : 0;

  // Second gate: credit quota check
  const creditCheck = evaluateToolAccess(tenant, tool, { estimatedCredits: estCredits });
  if (!creditCheck.allowed) {
    const payload = {
      blocked: true,
      code: 'CREDIT_EXHAUSTED',
      httpStatus: 402,
      tool: tool.name,
      reason: creditCheck.reason,
      creditsUsed: tenant.credits_used,
      creditLimit: tenant.credit_limit,
    };
    const durationMs = Date.now() - started;
    appendAuditLog({
      tenantId: tenant.id,
      toolName: tool.name,
      moduleId: tool.module,
      allowed: false,
      status: 'blocked_credits',
      creditsCharged: 0,
      dryRun: isDryRun,
      requestSummary: JSON.stringify(validArgs),
      responseSummary: JSON.stringify(payload),
      errorCode: 'CREDIT_EXHAUSTED',
      durationMs,
    });
    return {
      allowed: false,
      isError: true,
      status: 'blocked_credits',
      creditsCharged: 0,
      durationMs,
      errorCode: 'CREDIT_EXHAUSTED',
      payload,
    };
  }

  try {
    const client = getPbtClientForTenant(tenant);
    const result = await tool.handler(validArgs as never, {
      tenant,
      client,
      estimateCredits: (a) => (tool.estimateCredits ? tool.estimateCredits(a as never) : 0),
      getCapabilityCards: () => buildToolCardsForTenant(getTenantById(tenant.id) || tenant),
      getRecentWebhookEvents: (limit, eventType) =>
        getWebhookEvents(limit, eventType, tenant.id).map((e) => ({
          id: e.id,
          event_type: e.event_type,
          status_code: e.status_code,
          received_at: e.received_at,
          payload: JSON.parse(e.payload_json),
        })),
    });

    if (estCredits > 0 && !isDryRun) {
      chargeTenantCredits(tenant.id, estCredits);
    }

    const durationMs = Date.now() - started;
    appendAuditLog({
      tenantId: tenant.id,
      toolName: tool.name,
      moduleId: tool.module,
      allowed: true,
      status: isDryRun ? 'dry_run_ok' : 'ok',
      creditsCharged: isDryRun ? 0 : estCredits,
      dryRun: isDryRun,
      requestSummary: JSON.stringify(validArgs),
      responseSummary: JSON.stringify(result),
      durationMs,
    });

    return {
      allowed: true,
      isError: false,
      status: isDryRun ? 'dry_run_ok' : 'ok',
      creditsCharged: isDryRun ? 0 : estCredits,
      durationMs,
      payload: result,
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    const errorCode = err instanceof PbtApiError ? err.appCode || `http.${err.httpStatus}` : 'INTERNAL_ERROR';
    const message = err instanceof Error ? err.message : String(err);
    const payload = {
      error: message,
      code: errorCode,
      ...(err instanceof PbtApiError && err.details ? { details: err.details } : {}),
    };
    appendAuditLog({
      tenantId: tenant.id,
      toolName: tool.name,
      moduleId: tool.module,
      allowed: true,
      status: 'error',
      creditsCharged: 0,
      dryRun: isDryRun,
      requestSummary: JSON.stringify(validArgs),
      responseSummary: JSON.stringify(payload),
      errorCode,
      durationMs,
    });
    return {
      allowed: true,
      isError: true,
      status: 'error',
      creditsCharged: 0,
      durationMs,
      errorCode,
      payload,
    };
  }
}

export function createMcpServerForTenant(tenantRef: TenantRecord): Server {
  const server = new Server(
    {
      name: 'poweredbytext-mcp',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const liveTenant = getTenantById(tenantRef.id) || tenantRef;
    const tools = ALL_TOOLS.flatMap((tool) => {
      const decision = evaluateToolAccess(liveTenant, tool);
      if (!decision.allowed && liveTenant.enforcement_mode === 'strict') {
        return [];
      }
      const lockedPrefix = decision.allowed ? '' : `[LOCKED - ${tool.minPlan.toUpperCase()} REQUIRED] `;
      const description = decision.allowed
        ? `${tool.summary} ${tool.description} [Cost: ${tool.creditCostLabel} | Risk: ${tool.riskLevel}]`
        : `${lockedPrefix}${decision.reason} (${tool.summary})`;

      return [
        {
          name: tool.name,
          description,
          inputSchema: toolInputJsonSchema(tool) as {
            type: 'object';
            properties?: Record<string, object>;
            required?: string[];
          },
          annotations: {
            title: tool.title,
            readOnlyHint: tool.readOnly,
            destructiveHint: tool.destructive,
            idempotentHint: tool.idempotent,
            openWorldHint: tool.httpMethod !== 'LOCAL',
          },
          _meta: {
            card: {
              title: tool.title,
              module: tool.module,
              minPlan: tool.minPlan,
              allowed: decision.allowed,
              reason: decision.reason,
              riskLevel: tool.riskLevel,
              creditCostLabel: tool.creditCostLabel,
              httpMethod: tool.httpMethod,
              pbtEndpoint: tool.pbtEndpoint,
              examplePrompts: tool.examplePrompts,
            },
          },
        },
      ];
    });
    return { tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const result = await executeToolForTenant(tenantRef.id, name, (args || {}) as Record<string, unknown>);
    return {
      isError: result.isError,
      content: [
        {
          type: 'text',
          text: JSON.stringify(result.payload, null, 2),
        },
      ],
    };
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: 'pbt://capabilities/cards',
        name: 'AI Tool Cards & Tenant Entitlements',
        description: 'Structured JSON cards for every PBT tool allowed for this tenant plus OpenAI functions & system prompt context.',
        mimeType: 'application/json',
      },
      {
        uri: 'pbt://docs/status-codes',
        name: 'PBT Delivery Status & Error Codes',
        description: 'Complete dictionary of PBT delivery status codes (1600–2400) and app error codes.',
        mimeType: 'application/json',
      },
      {
        uri: 'pbt://docs/compliance',
        name: 'PBT Compliance & Rate Limit Rules',
        description: 'Opt-in/STOP/STOPALL templates, 10x100 rate limit, credit weights, and status URL blacklisting rules.',
        mimeType: 'application/json',
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const liveTenant = getTenantById(tenantRef.id) || tenantRef;
    const uri = request.params.uri;
    if (uri === 'pbt://capabilities/cards') {
      return {
        contents: [
          {
            uri,
            mimeType: 'application/json',
            text: JSON.stringify(buildToolCardsForTenant(liveTenant), null, 2),
          },
        ],
      };
    }
    if (uri === 'pbt://docs/status-codes') {
      return {
        contents: [
          {
            uri,
            mimeType: 'application/json',
            text: JSON.stringify({ statusCodes: PBT_STATUS_CODES, errorCodes: PBT_ERROR_CODES }, null, 2),
          },
        ],
      };
    }
    if (uri === 'pbt://docs/compliance') {
      return {
        contents: [
          {
            uri,
            mimeType: 'application/json',
            text: JSON.stringify(PBT_COMPLIANCE_SUMMARY, null, 2),
          },
        ],
      };
    }
    throw new Error(`Unknown resource URI: ${uri}`);
  });

  return server;
}
