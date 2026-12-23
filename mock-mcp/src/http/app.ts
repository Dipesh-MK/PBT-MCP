import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { config } from '../config.js';
import {
  appendWebhookEvent,
  clearAllOverrides,
  createTenant,
  deleteTenant,
  getAuditLogs,
  getDb,
  getServerSettings,
  getTenantByApiKey,
  getTenantById,
  getWebhookEvents,
  listPlans,
  listTenants,
  sanitizeTenantForApi,
  setModuleOverride,
  setToolOverride,
  updateServerSettings,
  updateTenant,
} from '../db/database.js';
import {
  applyPresetToTenant,
  buildToolCardsForTenant,
  getTenantAccessSnapshot,
} from '../entitlements/service.js';
import { createMcpServerForTenant, executeToolForTenant } from '../mcp/server.js';
import { clearMockClientCache } from '../pbt/client.js';
import { ALL_TOOLS } from '../tools/registry.js';
import {
  MODULES,
  TOOL_PRESETS,
  type EnforcementMode,
  type ModuleId,
  type PlanId,
} from '../tools/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function extractApiKey(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const headerKey = req.headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) {
    return headerKey.trim();
  }
  const queryKey = req.query.apiKey;
  if (typeof queryKey === 'string' && queryKey.trim()) {
    return queryKey.trim();
  }
  return undefined;
}

function adminAuth(req: Request, res: Response, next: NextFunction) {
  if (!config.adminApiKey) return next();
  const provided = req.headers['x-admin-key'] || req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (provided !== config.adminApiKey) {
    return res.status(401).json({ error: 'Invalid admin API key.' });
  }
  return next();
}

export function createApp() {
  getDb();
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '20mb' }));

  const publicDir = path.resolve(__dirname, '..', '..', 'public');
  app.use(express.static(publicDir));

  // --- HEALTH ---
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'pbt-mcp-platform',
      tools: ALL_TOOLS.length,
      modules: MODULES.length,
      segmentListsPrefix: config.segmentListsPrefix,
      limits: {
        maxConcurrentRequests: config.maxConcurrentRequests,
        maxMessagesPerRequest: config.maxMessagesPerRequest,
        maxLookupPhoneNumbers: config.maxLookupPhoneNumbers,
        maxReportWindowMonths: config.maxReportWindowMonths,
      },
    });
  });

  // Helper: resolve tenant strictly on the MCP server side
  const resolveMcpTenant = (req: Request) => {
    const apiKey = extractApiKey(req);
    if (apiKey) {
      const byKey = getTenantByApiKey(apiKey);
      if (!byKey) return { error: 'Invalid tenant API key.' as const };
      return { tenant: byKey };
    }
    const settings = getServerSettings();
    if (settings.bindActiveTenant) {
      const bound = getTenantById(settings.activeTenantId);
      if (bound) return { tenant: bound };
    }
    return { error: 'Missing tenant API key. Pass Authorization: Bearer <api_key> or enable "Bind /mcp to Active Tenant" in the MCP Admin Console.' as const };
  };

  // --- MCP STREAMABLE HTTP ENDPOINT (Multi-Tenant) ---
  app.post('/mcp', async (req: Request, res: Response) => {
    const resolved = resolveMcpTenant(req);
    if (!resolved.tenant) {
      return res.status(401).json({
        jsonrpc: '2.0',
        error: { code: -32001, message: resolved.error },
        id: null,
      });
    }
    const tenant = resolved.tenant;

    const server = createMcpServerForTenant(tenant);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('[mcp] Request error:', err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal MCP server error' },
          id: null,
        });
      }
    }
  });

  app.get('/mcp', (_req, res) => {
    res.status(405).json({ error: 'Stateless Streamable HTTP MCP endpoint: use POST /mcp with Authorization: Bearer <api_key>.' });
  });

  app.delete('/mcp', (_req, res) => {
    res.status(204).end();
  });

  // --- PUBLIC CAPABILITIES ENDPOINT (for external chatbots / AI UIs) ---
  app.get('/api/mcp/capabilities', (req, res) => {
    const resolved = resolveMcpTenant(req);
    if (!resolved.tenant) return res.status(401).json({ error: resolved.error });
    return res.json(buildToolCardsForTenant(resolved.tenant));
  });

  // --- SERVER-SIDE ACTIVE API BINDING SETTINGS ---
  app.use('/api/server-settings', adminAuth);
  app.get('/api/server-settings', (_req, res) => {
    const settings = getServerSettings();
    const active = getTenantById(settings.activeTenantId);
    res.json({
      ...settings,
      activeTenantName: active?.name || null,
      activePlanId: active?.plan_id || null,
    });
  });
  app.patch('/api/server-settings', (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    if (typeof body.activeTenantId === 'string' && !getTenantById(body.activeTenantId)) {
      return res.status(404).json({ error: 'Tenant not found.' });
    }
    const next = updateServerSettings({
      bindActiveTenant: typeof body.bindActiveTenant === 'boolean' ? body.bindActiveTenant : undefined,
      activeTenantId: typeof body.activeTenantId === 'string' ? body.activeTenantId : undefined,
    });
    const active = getTenantById(next.activeTenantId);
    res.json({
      ...next,
      activeTenantName: active?.name || null,
      activePlanId: active?.plan_id || null,
    });
  });

  // --- WEBHOOK RECEIVERS (PBT -> This Server) ---
  for (const eventType of ['inbound', 'status', 'short-url'] as const) {
    app.post(`/webhooks/pbt/${eventType}`, (req, res) => {
      const normalized = eventType === 'short-url' ? 'short_url' : eventType;
      const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId : 'tenant-ent';
      const payload = (req.body || {}) as Record<string, unknown>;
      const record = appendWebhookEvent(tenantId, normalized, payload);
      res.status(200).json({ received: true, id: record.id, event_type: normalized });
    });
  }

  // --- ADMIN CONTROL PLANE API ---
  app.use('/api/plans', adminAuth);
  app.use('/api/presets', adminAuth);
  app.use('/api/modules', adminAuth);
  app.use('/api/tenants', adminAuth);
  app.use('/api/audit-logs', adminAuth);
  app.use('/api/webhook-events', adminAuth);

  app.get('/api/plans', (_req, res) => res.json({ plans: listPlans() }));
  app.get('/api/presets', (_req, res) => res.json({ presets: TOOL_PRESETS }));
  app.get('/api/modules', (_req, res) => res.json({ modules: MODULES }));

  app.get('/api/tenants', (_req, res) => {
    const rows = listTenants().map((t) => {
      const cards = buildToolCardsForTenant(t);
      return { ...sanitizeTenantForApi(t), summary: cards.summary };
    });
    res.json({ tenants: rows });
  });

  app.post('/api/tenants', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const name = String(body.name || '').trim();
    const planId = (body.plan_id || 'starter') as PlanId;
    if (!name) return res.status(400).json({ error: 'Tenant name is required.' });
    const id = `tenant-${crypto.randomUUID().slice(0, 8)}`;
    const apiKey = `pbt_${planId}_${crypto.randomBytes(8).toString('hex')}`;
    const created = createTenant({
      id,
      name,
      api_key: apiKey,
      plan_id: planId,
      enforcement_mode: (body.enforcement_mode as EnforcementMode) || 'strict',
      pbt_mode: (body.pbt_mode as 'mock' | 'sandbox' | 'production') || 'mock',
      pbt_client_id: body.pbt_client_id ? String(body.pbt_client_id) : null,
      pbt_client_secret: body.pbt_client_secret ? String(body.pbt_client_secret) : null,
      pbt_account_id: body.pbt_account_id ? String(body.pbt_account_id) : 'acc-demo-001',
      pbt_default_orgunit_id: body.pbt_default_orgunit_id ? String(body.pbt_default_orgunit_id) : 'org-north-001',
      pbt_default_group_id: body.pbt_default_group_id ? String(body.pbt_default_group_id) : 'grp-announcements-001',
      credit_limit: typeof body.credit_limit === 'number' ? body.credit_limit : undefined,
    });
    res.status(201).json({ tenant: sanitizeTenantForApi(created) });
  });

  app.get('/api/tenants/:id', (req, res) => {
    const tenant = getTenantById(req.params.id);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });
    res.json({
      tenant: sanitizeTenantForApi(tenant),
      access: getTenantAccessSnapshot(tenant),
    });
  });

  app.patch('/api/tenants/:id', (req, res) => {
    const tenant = getTenantById(req.params.id);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });
    const body = req.body as Record<string, unknown>;
    const updated = updateTenant(tenant.id, {
      name: typeof body.name === 'string' ? body.name : undefined,
      plan_id: typeof body.plan_id === 'string' ? (body.plan_id as PlanId) : undefined,
      enforcement_mode: typeof body.enforcement_mode === 'string' ? (body.enforcement_mode as EnforcementMode) : undefined,
      pbt_mode: typeof body.pbt_mode === 'string' ? (body.pbt_mode as 'mock' | 'sandbox' | 'production') : undefined,
      pbt_client_id: body.pbt_client_id !== undefined ? (body.pbt_client_id ? String(body.pbt_client_id) : null) : undefined,
      pbt_client_secret:
        body.pbt_client_secret !== undefined && body.pbt_client_secret !== ''
          ? String(body.pbt_client_secret)
          : undefined,
      pbt_account_id: body.pbt_account_id !== undefined ? (body.pbt_account_id ? String(body.pbt_account_id) : null) : undefined,
      pbt_default_orgunit_id:
        body.pbt_default_orgunit_id !== undefined ? (body.pbt_default_orgunit_id ? String(body.pbt_default_orgunit_id) : null) : undefined,
      pbt_default_group_id:
        body.pbt_default_group_id !== undefined ? (body.pbt_default_group_id ? String(body.pbt_default_group_id) : null) : undefined,
      credit_limit: typeof body.credit_limit === 'number' ? body.credit_limit : undefined,
      active: typeof body.active === 'boolean' ? (body.active ? 1 : 0) : undefined,
    });
    if (body.pbt_mode === 'mock') clearMockClientCache(tenant.id);
    res.json({ tenant: sanitizeTenantForApi(updated!), access: getTenantAccessSnapshot(updated!) });
  });

  app.delete('/api/tenants/:id', (req, res) => {
    const ok = deleteTenant(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Tenant not found.' });
    clearMockClientCache(req.params.id);
    res.json({ deleted: true });
  });

  app.get('/api/tenants/:id/tool-cards', (req, res) => {
    const tenant = getTenantById(req.params.id);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });
    res.json(buildToolCardsForTenant(tenant));
  });

  app.put('/api/tenants/:id/overrides/modules/:moduleId', (req, res) => {
    const tenant = getTenantById(req.params.id);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });
    const moduleId = req.params.moduleId as ModuleId;
    if (!MODULES.some((m) => m.id === moduleId)) return res.status(400).json({ error: 'Unknown moduleId.' });
    const enabled = req.body.enabled === null ? null : Boolean(req.body.enabled);
    setModuleOverride(tenant.id, moduleId, enabled);
    res.json({ access: getTenantAccessSnapshot(tenant), cards: buildToolCardsForTenant(tenant).summary });
  });

  app.put('/api/tenants/:id/overrides/tools/:toolName', (req, res) => {
    const tenant = getTenantById(req.params.id);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });
    const enabled = req.body.enabled === null ? null : Boolean(req.body.enabled);
    setToolOverride(tenant.id, req.params.toolName, enabled);
    res.json({ access: getTenantAccessSnapshot(tenant), cards: buildToolCardsForTenant(tenant).summary });
  });

  app.post('/api/tenants/:id/clear-overrides', (req, res) => {
    const tenant = getTenantById(req.params.id);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });
    clearAllOverrides(tenant.id);
    res.json({ access: getTenantAccessSnapshot(tenant), cards: buildToolCardsForTenant(tenant).summary });
  });

  app.post('/api/tenants/:id/apply-preset', (req, res) => {
    const tenant = getTenantById(req.params.id);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });
    const ok = applyPresetToTenant(tenant.id, String(req.body.presetId || ''));
    if (!ok) return res.status(400).json({ error: 'Unknown presetId.' });
    res.json({ access: getTenantAccessSnapshot(tenant), cards: buildToolCardsForTenant(tenant).summary });
  });

  app.post('/api/tenants/:id/reset-credits', (req, res) => {
    const tenant = getTenantById(req.params.id);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });
    const updated = updateTenant(tenant.id, { credits_used: 0 });
    res.json({ tenant: sanitizeTenantForApi(updated!) });
  });

  // Live Playground: runs directly through the REAL MCP execution & entitlement engine
  app.post('/api/tenants/:id/test-tool', async (req, res) => {
    const tenant = getTenantById(req.params.id);
    if (!tenant) return res.status(404).json({ error: 'Tenant not found.' });
    const toolName = String(req.body.toolName || '');
    const args = (req.body.arguments || {}) as Record<string, unknown>;
    const result = await executeToolForTenant(tenant.id, toolName, args);
    const refreshed = getTenantById(tenant.id)!;
    res.json({ result, tenant: sanitizeTenantForApi(refreshed) });
  });

  app.get('/api/audit-logs', (req, res) => {
    const limit = Number(req.query.limit || 100);
    const tenantId = typeof req.query.tenantId === 'string' && req.query.tenantId ? req.query.tenantId : undefined;
    res.json({ logs: getAuditLogs(limit, tenantId) });
  });

  app.get('/api/webhook-events', (req, res) => {
    const limit = Number(req.query.limit || 50);
    const eventType = typeof req.query.eventType === 'string' ? req.query.eventType : undefined;
    const tenantId = typeof req.query.tenantId === 'string' && req.query.tenantId ? req.query.tenantId : undefined;
    const events = getWebhookEvents(limit, eventType, tenantId).map((e) => ({
      ...e,
      payload: JSON.parse(e.payload_json),
    }));
    res.json({ events });
  });

  app.post('/api/webhook-events/simulate', (req, res) => {
    const eventType = (['inbound', 'status', 'short_url'].includes(req.body.eventType)
      ? req.body.eventType
      : 'status') as 'inbound' | 'status' | 'short_url';
    const tenantId = String(req.body.tenantId || 'tenant-ent');
    const now = new Date().toISOString();
    const samples: Record<'inbound' | 'status' | 'short_url', Record<string, unknown>> = {
      inbound: {
        ExternalReferenceId: `sim-in-${Date.now()}`,
        Message: 'YES please count me in for Friday!',
        SubscriberNo: '12145550101',
        GroupName: 'General Announcements',
        GroupId: 'grp-announcements-001',
        DivisionId: 'org-north-001',
        CommunicationCode: '54321',
        MessageType: 'TwoWay',
        ChannelType: 'SMS',
        ReceivedTime: now,
        FirstName: 'Matthew',
        LastName: 'Carter',
      },
      status: {
        ExternalReferenceId: `sim-st-${Date.now()}`,
        Message: 'Reminder: Tomorrow is the showcase!',
        GroupName: 'General Announcements',
        GroupId: 'grp-announcements-001',
        DivisionId: 'org-north-001',
        CommunicationCode: '54321',
        DeliveredTime: now,
        StatusCode: String(req.body.statusCode || '1600'),
        StatusCodeDescription: 'Message was successfully delivered',
        ChannelType: 'SMS',
        SubscriberNo: '12145550101',
        FirstName: 'Matthew',
        LastName: 'Carter',
        MessageType: 'BroadcastMessage',
        TotalMessageSegments: 1,
      },
      short_url: {
        AccountId: 'acc-demo-001',
        EventType: 'Clicked',
        ShortUrl: 'https://gopbt.me/demo99',
        LongUrl: 'https://example.com/spring-event-registration',
        PersonalizedUrl: true,
        GroupName: 'General Announcements',
        GroupId: 'grp-announcements-001',
        DivisionId: 'org-north-001',
        CreatedTime: now,
        SubscriberNo: '12145550102',
        FirstName: 'Sarah',
        LastName: 'Jenkins',
      },
    };
    const record = appendWebhookEvent(tenantId, eventType, samples[eventType]);
    res.status(201).json({ event: { ...record, payload: samples[eventType] } });
  });

  // Fallback to SPA dashboard
  app.get('*', (_req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  return app;
}
