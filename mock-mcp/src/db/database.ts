import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import { ALL_TOOLS } from '../tools/registry.js';
import type { EnforcementMode, ModuleId, PlanId, TenantRecord } from '../tools/types.js';

export interface PlanRecord {
  id: PlanId;
  name: string;
  price_monthly: number;
  description: string;
  included_modules: ModuleId[];
  default_credit_limit: number;
}

export interface AuditLogRecord {
  id: number;
  tenant_id: string;
  tool_name: string;
  module_id: string;
  allowed: number;
  status: string;
  credits_charged: number;
  dry_run: number;
  request_summary: string;
  response_summary: string;
  error_code: string | null;
  duration_ms: number;
  created_at: string;
}

export interface WebhookEventRecord {
  id: number;
  tenant_id: string;
  event_type: 'inbound' | 'status' | 'short_url';
  payload_json: string;
  status_code: string | null;
  received_at: string;
}

export interface OverrideRecord {
  key: string;
  enabled: boolean;
}

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const dir = path.dirname(config.databasePath);
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(config.databasePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  seedDefaults(db);
  dbInstance = db;
  return db;
}

export function resetDbForTests(customPath?: string) {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
  }
  if (customPath) {
    config.databasePath = customPath;
  }
}

function initSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      price_monthly INTEGER NOT NULL,
      description TEXT NOT NULL,
      included_modules_json TEXT NOT NULL,
      default_credit_limit INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      api_key TEXT UNIQUE NOT NULL,
      plan_id TEXT NOT NULL REFERENCES plans(id),
      enforcement_mode TEXT NOT NULL DEFAULT 'strict',
      pbt_mode TEXT NOT NULL DEFAULT 'mock',
      pbt_client_id TEXT,
      pbt_client_secret TEXT,
      pbt_account_id TEXT,
      pbt_default_orgunit_id TEXT,
      pbt_default_group_id TEXT,
      credit_limit INTEGER NOT NULL DEFAULT 1000,
      credits_used INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tenant_module_overrides (
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      module_id TEXT NOT NULL,
      enabled INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, module_id)
    );

    CREATE TABLE IF NOT EXISTS tenant_tool_overrides (
      tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
      tool_name TEXT NOT NULL,
      enabled INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, tool_name)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      module_id TEXT NOT NULL,
      allowed INTEGER NOT NULL,
      status TEXT NOT NULL,
      credits_charged INTEGER NOT NULL DEFAULT 0,
      dry_run INTEGER NOT NULL DEFAULT 0,
      request_summary TEXT NOT NULL,
      response_summary TEXT NOT NULL,
      error_code TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS webhook_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status_code TEXT,
      received_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS server_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
}

function seedDefaults(db: DatabaseSync) {
  const planSeeds: PlanRecord[] = [
    {
      id: 'free',
      name: 'Free Sandbox',
      price_monthly: 0,
      description: 'Read-only diagnostics, capability cards, and error/status code lookup. No live sending.',
      included_modules: ['diagnostics'],
      default_credit_limit: 50,
    },
    {
      id: 'starter',
      name: 'Starter',
      price_monthly: 49,
      description: 'Core SMS/MMS messaging, groups, keywords, contacts, subscribers, and two-way inbox.',
      included_modules: ['diagnostics', 'account', 'groups', 'keywords', 'contacts', 'subscribers', 'messages', 'conversations'],
      default_credit_limit: 1000,
    },
    {
      id: 'pro',
      name: 'Pro',
      price_monthly: 149,
      description: 'Adds multi-brand orgunits, segment lists, short URLs, carrier look-up, and reports.',
      included_modules: [
        'diagnostics',
        'account',
        'orgunit',
        'groups',
        'keywords',
        'contacts',
        'subscribers',
        'messages',
        'segment_lists',
        'conversations',
        'short_url',
        'lookup',
        'reports',
      ],
      default_credit_limit: 10000,
    },
    {
      id: 'enterprise',
      name: 'Enterprise',
      price_monthly: 399,
      description: 'Full access to all 15 modules including webhooks configuration, live events, and users management.',
      included_modules: [
        'diagnostics',
        'account',
        'orgunit',
        'groups',
        'keywords',
        'contacts',
        'subscribers',
        'messages',
        'segment_lists',
        'conversations',
        'short_url',
        'lookup',
        'reports',
        'webhooks',
        'users',
      ],
      default_credit_limit: 100000,
    },
  ];

  const insertPlan = db.prepare(`
    INSERT OR IGNORE INTO plans (id, name, price_monthly, description, included_modules_json, default_credit_limit)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const p of planSeeds) {
    insertPlan.run(p.id, p.name, p.price_monthly, p.description, JSON.stringify(p.included_modules), p.default_credit_limit);
  }

  const insertTenant = db.prepare(`
    INSERT OR IGNORE INTO tenants (
      id, name, api_key, plan_id, enforcement_mode, pbt_mode,
      pbt_account_id, pbt_default_orgunit_id, pbt_default_group_id,
      credit_limit, credits_used, active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const tenantExists = (id: string) =>
    Boolean(db.prepare('SELECT 1 FROM tenants WHERE id = ?').get(id));

  const seedTenant = (
    id: string,
    name: string,
    apiKey: string,
    planId: PlanId,
    enforcementMode: EnforcementMode,
    creditLimit: number,
    creditsUsed: number,
    active: number,
    onCreate?: () => void
  ) => {
    const existed = tenantExists(id);
    insertTenant.run(
      id,
      name,
      apiKey,
      planId,
      enforcementMode,
      'mock',
      'acc-demo-001',
      'org-north-001',
      'grp-announcements-001',
      creditLimit,
      creditsUsed,
      active
    );
    if (!existed && onCreate) onCreate();
  };

  const insertModOv = db.prepare(`
    INSERT OR REPLACE INTO tenant_module_overrides (tenant_id, module_id, enabled) VALUES (?, ?, ?)
  `);
  const insertToolOv = db.prepare(`
    INSERT OR REPLACE INTO tenant_tool_overrides (tenant_id, tool_name, enabled) VALUES (?, ?, ?)
  `);

  const tenantCountBefore = (db.prepare('SELECT COUNT(*) as cnt FROM tenants').get() as { cnt: number }).cnt;

  // Core 4 Plan Tiers
  seedTenant('tenant-free', 'Acme Trial (Free)', 'pbt_free_demo_key_2026', 'free', 'upsell', 50, 0, 1);
  seedTenant('tenant-starter', 'Grace Community (Starter)', 'pbt_starter_demo_key_2026', 'starter', 'strict', 1000, 142, 1);
  seedTenant('tenant-pro', 'Summit Retail (Pro)', 'pbt_pro_demo_key_2026', 'pro', 'strict', 10000, 1285, 1);
  seedTenant('tenant-ent', 'PoweredByText Showcase (Enterprise)', 'pbt_ent_demo_key_2026', 'enterprise', 'strict', 100000, 3410, 1);

  // 5 Specialized Permission-Test Mock API Keys
  seedTenant(
    'tenant-readonly',
    'Auditor Bot (Read-Only)',
    'pbt_readonly_demo_key_2026',
    'enterprise',
    'strict',
    0,
    0,
    1,
    () => {
      for (const tool of ALL_TOOLS) {
        if (!tool.readOnly) {
          insertToolOv.run('tenant-readonly', tool.name, 0);
        }
      }
    }
  );

  seedTenant(
    'tenant-sender',
    'Campaign Sender (Send-Only)',
    'pbt_sender_only_demo_key_2026',
    'free',
    'strict',
    500,
    0,
    1,
    () => {
      insertModOv.run('tenant-sender', 'diagnostics', 1);
      insertModOv.run('tenant-sender', 'messages', 1);
      insertToolOv.run('tenant-sender', 'pbt_list_groups', 1);
      insertToolOv.run('tenant-sender', 'pbt_list_group_templates', 1);
    }
  );

  seedTenant(
    'tenant-crm',
    'CRM Sync Bot (No Send)',
    'pbt_crm_no_send_demo_key_2026',
    'free',
    'upsell',
    0,
    0,
    1,
    () => {
      for (const mod of ['diagnostics', 'contacts', 'subscribers', 'segment_lists', 'keywords', 'lookup']) {
        insertModOv.run('tenant-crm', mod, 1);
      }
      insertModOv.run('tenant-crm', 'messages', 0);
      insertToolOv.run('tenant-crm', 'pbt_remove_subscriber', 0);
      insertToolOv.run('tenant-crm', 'pbt_delete_segment_list', 0);
      insertToolOv.run('tenant-crm', 'pbt_delete_keywords', 0);
    }
  );

  seedTenant(
    'tenant-lowcredit',
    'Low Balance Demo (2 Credits Left)',
    'pbt_low_credit_demo_key_2026',
    'starter',
    'upsell',
    100,
    98,
    1
  );

  seedTenant(
    'tenant-suspended',
    'Past-Due Account (Suspended)',
    'pbt_suspended_demo_key_2026',
    'pro',
    'upsell',
    10000,
    500,
    0
  );

  // Strictly mock-only folder: remove tenant-live if present; keep all 9 mock permission profiles.
  db.prepare(`DELETE FROM tenants WHERE id = 'tenant-live'`).run();

  if (tenantCountBefore === 0) {
    const insertWh = db.prepare(`
      INSERT INTO webhook_events (tenant_id, event_type, payload_json, status_code)
      VALUES (?, ?, ?, ?)
    `);
    insertWh.run(
      'tenant-ent',
      'status',
      JSON.stringify({
        ExternalReferenceId: 'ext-seed-001',
        Message: 'Welcome to Sunday Service! Doors open at 9:30 AM.',
        GroupName: 'General Announcements',
        GroupId: 'grp-announcements-001',
        DivisionId: 'org-north-001',
        CommunicationCode: '54321',
        DeliveredTime: new Date(Date.now() - 1000 * 60 * 12).toISOString(),
        StatusCode: '1600',
        StatusCodeDescription: 'Message was successfully delivered',
        ChannelType: 'SMS',
        SubscriberNo: '12145550101',
        FirstName: 'Matthew',
        LastName: 'Carter',
        MessageType: 'BroadcastMessage',
        TotalMessageSegments: 1,
      }),
      '1600'
    );
    insertWh.run(
      'tenant-ent',
      'inbound',
      JSON.stringify({
        ExternalReferenceId: 'ext-seed-002',
        Message: 'Thanks! Can we bring guests to the welcome lunch?',
        SubscriberNo: '12145550102',
        GroupName: 'General Announcements',
        GroupId: 'grp-announcements-001',
        DivisionId: 'org-north-001',
        CommunicationCode: '54321',
        MessageType: 'TwoWay',
        ChannelType: 'SMS',
        ReceivedTime: new Date(Date.now() - 1000 * 60 * 5).toISOString(),
        FirstName: 'Sarah',
        LastName: 'Jenkins',
      }),
      null
    );
  }

  // Default server-side MCP binding settings -> Mock Enterprise tenant
  const insertSetting = db.prepare('INSERT OR IGNORE INTO server_settings (key, value) VALUES (?, ?)');
  insertSetting.run('bind_active_tenant', 'true');
  insertSetting.run('active_tenant_id', 'tenant-ent');
  db.prepare(`UPDATE server_settings SET value = 'tenant-ent' WHERE key = 'active_tenant_id' AND value = 'tenant-live'`).run();
}

export interface ServerSettings {
  bindActiveTenant: boolean;
  activeTenantId: string;
}

export function getServerSettings(): ServerSettings {
  const rows = getDb().prepare('SELECT key, value FROM server_settings').all() as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    bindActiveTenant: map.get('bind_active_tenant') === 'true',
    activeTenantId: map.get('active_tenant_id') || 'tenant-ent',
  };
}

export function updateServerSettings(patch: Partial<ServerSettings>): ServerSettings {
  const db = getDb();
  const upsert = db.prepare(`
    INSERT INTO server_settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  if (patch.bindActiveTenant !== undefined) {
    upsert.run('bind_active_tenant', patch.bindActiveTenant ? 'true' : 'false');
  }
  if (patch.activeTenantId !== undefined) {
    upsert.run('active_tenant_id', patch.activeTenantId);
  }
  return getServerSettings();
}

export function listPlans(): PlanRecord[] {
  const rows = getDb().prepare('SELECT * FROM plans ORDER BY price_monthly ASC').all() as Array<{
    id: PlanId;
    name: string;
    price_monthly: number;
    description: string;
    included_modules_json: string;
    default_credit_limit: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    price_monthly: r.price_monthly,
    description: r.description,
    included_modules: JSON.parse(r.included_modules_json) as ModuleId[],
    default_credit_limit: r.default_credit_limit,
  }));
}

export function getPlanById(planId: PlanId): PlanRecord | undefined {
  return listPlans().find((p) => p.id === planId);
}

export function listTenants(): TenantRecord[] {
  return getDb().prepare('SELECT * FROM tenants ORDER BY created_at ASC, id ASC').all() as unknown as TenantRecord[];
}

export function getTenantById(id: string): TenantRecord | undefined {
  return getDb().prepare('SELECT * FROM tenants WHERE id = ?').get(id) as unknown as TenantRecord | undefined;
}

export function getTenantByApiKey(apiKey: string): TenantRecord | undefined {
  return getDb().prepare('SELECT * FROM tenants WHERE api_key = ?').get(apiKey) as unknown as TenantRecord | undefined;
}

export function createTenant(input: {
  id: string;
  name: string;
  api_key: string;
  plan_id: PlanId;
  enforcement_mode?: EnforcementMode;
  pbt_mode?: 'mock' | 'sandbox' | 'production';
  pbt_client_id?: string | null;
  pbt_client_secret?: string | null;
  pbt_account_id?: string | null;
  pbt_default_orgunit_id?: string | null;
  pbt_default_group_id?: string | null;
  credit_limit?: number;
}): TenantRecord {
  const plan = getPlanById(input.plan_id);
  const creditLimit = input.credit_limit ?? plan?.default_credit_limit ?? 1000;
  getDb()
    .prepare(
      `INSERT INTO tenants (
        id, name, api_key, plan_id, enforcement_mode, pbt_mode,
        pbt_client_id, pbt_client_secret, pbt_account_id,
        pbt_default_orgunit_id, pbt_default_group_id,
        credit_limit, credits_used, active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1)`
    )
    .run(
      input.id,
      input.name,
      input.api_key,
      input.plan_id,
      input.enforcement_mode || 'strict',
      input.pbt_mode || config.defaults.pbtMode,
      input.pbt_client_id ?? (config.defaults.clientId || null),
      input.pbt_client_secret ?? (config.defaults.clientSecret || null),
      input.pbt_account_id ?? (config.defaults.accountId || 'acc-demo-001'),
      input.pbt_default_orgunit_id ?? (config.defaults.orgunitId || 'org-north-001'),
      input.pbt_default_group_id ?? (config.defaults.groupId || 'grp-announcements-001'),
      creditLimit
    );
  return getTenantById(input.id)!;
}

export function updateTenant(
  id: string,
  patch: Partial<{
    name: string;
    plan_id: PlanId;
    enforcement_mode: EnforcementMode;
    pbt_mode: 'mock' | 'sandbox' | 'production';
    pbt_client_id: string | null;
    pbt_client_secret: string | null;
    pbt_account_id: string | null;
    pbt_default_orgunit_id: string | null;
    pbt_default_group_id: string | null;
    credit_limit: number;
    credits_used: number;
    active: number;
  }>
): TenantRecord | undefined {
  const existing = getTenantById(id);
  if (!existing) return undefined;

  const next = {
    name: patch.name ?? existing.name,
    plan_id: patch.plan_id ?? existing.plan_id,
    enforcement_mode: patch.enforcement_mode ?? existing.enforcement_mode,
    pbt_mode: patch.pbt_mode ?? existing.pbt_mode,
    pbt_client_id: patch.pbt_client_id !== undefined ? patch.pbt_client_id : existing.pbt_client_id,
    pbt_client_secret: patch.pbt_client_secret !== undefined ? patch.pbt_client_secret : existing.pbt_client_secret,
    pbt_account_id: patch.pbt_account_id !== undefined ? patch.pbt_account_id : existing.pbt_account_id,
    pbt_default_orgunit_id: patch.pbt_default_orgunit_id !== undefined ? patch.pbt_default_orgunit_id : existing.pbt_default_orgunit_id,
    pbt_default_group_id: patch.pbt_default_group_id !== undefined ? patch.pbt_default_group_id : existing.pbt_default_group_id,
    credit_limit: patch.credit_limit ?? existing.credit_limit,
    credits_used: patch.credits_used ?? existing.credits_used,
    active: patch.active ?? existing.active,
  };

  getDb()
    .prepare(
      `UPDATE tenants SET
        name = ?, plan_id = ?, enforcement_mode = ?, pbt_mode = ?,
        pbt_client_id = ?, pbt_client_secret = ?, pbt_account_id = ?,
        pbt_default_orgunit_id = ?, pbt_default_group_id = ?,
        credit_limit = ?, credits_used = ?, active = ?
       WHERE id = ?`
    )
    .run(
      next.name,
      next.plan_id,
      next.enforcement_mode,
      next.pbt_mode,
      next.pbt_client_id,
      next.pbt_client_secret,
      next.pbt_account_id,
      next.pbt_default_orgunit_id,
      next.pbt_default_group_id,
      next.credit_limit,
      next.credits_used,
      next.active,
      id
    );
  return getTenantById(id);
}

export function deleteTenant(id: string): boolean {
  const res = getDb().prepare('DELETE FROM tenants WHERE id = ?').run(id);
  return res.changes > 0;
}

export function getModuleOverrides(tenantId: string): Map<string, boolean> {
  const rows = getDb()
    .prepare('SELECT module_id, enabled FROM tenant_module_overrides WHERE tenant_id = ?')
    .all(tenantId) as Array<{ module_id: string; enabled: number }>;
  return new Map(rows.map((r) => [r.module_id, r.enabled === 1]));
}

export function setModuleOverride(tenantId: string, moduleId: string, enabled: boolean | null) {
  const db = getDb();
  if (enabled === null) {
    db.prepare('DELETE FROM tenant_module_overrides WHERE tenant_id = ? AND module_id = ?').run(tenantId, moduleId);
  } else {
    db.prepare(
      `INSERT INTO tenant_module_overrides (tenant_id, module_id, enabled)
       VALUES (?, ?, ?)
       ON CONFLICT(tenant_id, module_id) DO UPDATE SET enabled = excluded.enabled`
    ).run(tenantId, moduleId, enabled ? 1 : 0);
  }
}

export function getToolOverrides(tenantId: string): Map<string, boolean> {
  const rows = getDb()
    .prepare('SELECT tool_name, enabled FROM tenant_tool_overrides WHERE tenant_id = ?')
    .all(tenantId) as Array<{ tool_name: string; enabled: number }>;
  return new Map(rows.map((r) => [r.tool_name, r.enabled === 1]));
}

export function setToolOverride(tenantId: string, toolName: string, enabled: boolean | null) {
  const db = getDb();
  if (enabled === null) {
    db.prepare('DELETE FROM tenant_tool_overrides WHERE tenant_id = ? AND tool_name = ?').run(tenantId, toolName);
  } else {
    db.prepare(
      `INSERT INTO tenant_tool_overrides (tenant_id, tool_name, enabled)
       VALUES (?, ?, ?)
       ON CONFLICT(tenant_id, tool_name) DO UPDATE SET enabled = excluded.enabled`
    ).run(tenantId, toolName, enabled ? 1 : 0);
  }
}

export function clearAllOverrides(tenantId: string) {
  const db = getDb();
  db.prepare('DELETE FROM tenant_module_overrides WHERE tenant_id = ?').run(tenantId);
  db.prepare('DELETE FROM tenant_tool_overrides WHERE tenant_id = ?').run(tenantId);
}

export function chargeTenantCredits(tenantId: string, amount: number) {
  if (amount <= 0) return;
  getDb()
    .prepare('UPDATE tenants SET credits_used = credits_used + ? WHERE id = ?')
    .run(amount, tenantId);
}

export function appendAuditLog(entry: {
  tenantId: string;
  toolName: string;
  moduleId: string;
  allowed: boolean;
  status: string;
  creditsCharged: number;
  dryRun: boolean;
  requestSummary: string;
  responseSummary: string;
  errorCode?: string | null;
  durationMs: number;
}) {
  getDb()
    .prepare(
      `INSERT INTO audit_logs (
        tenant_id, tool_name, module_id, allowed, status,
        credits_charged, dry_run, request_summary, response_summary,
        error_code, duration_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.tenantId,
      entry.toolName,
      entry.moduleId,
      entry.allowed ? 1 : 0,
      entry.status,
      entry.creditsCharged,
      entry.dryRun ? 1 : 0,
      entry.requestSummary.slice(0, 1200),
      entry.responseSummary.slice(0, 2000),
      entry.errorCode || null,
      entry.durationMs
    );
}

export function getAuditLogs(limit = 100, tenantId?: string): AuditLogRecord[] {
  const safeLimit = Math.max(1, Math.min(500, limit));
  if (tenantId) {
    return getDb()
      .prepare('SELECT * FROM audit_logs WHERE tenant_id = ? ORDER BY id DESC LIMIT ?')
      .all(tenantId, safeLimit) as unknown as AuditLogRecord[];
  }
  return getDb()
    .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?')
    .all(safeLimit) as unknown as AuditLogRecord[];
}

export function appendWebhookEvent(
  tenantId: string,
  eventType: 'inbound' | 'status' | 'short_url',
  payload: Record<string, unknown>
): WebhookEventRecord {
  const statusCode = typeof payload.StatusCode === 'string' ? payload.StatusCode : null;
  const info = getDb()
    .prepare(
      `INSERT INTO webhook_events (tenant_id, event_type, payload_json, status_code)
       VALUES (?, ?, ?, ?)`
    )
    .run(tenantId, eventType, JSON.stringify(payload), statusCode);
  return getDb()
    .prepare('SELECT * FROM webhook_events WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as unknown as WebhookEventRecord;
}

export function getWebhookEvents(limit = 50, eventType?: string, tenantId?: string): WebhookEventRecord[] {
  const safeLimit = Math.max(1, Math.min(200, limit));
  const clauses: string[] = [];
  const params: Array<string | number> = [];
  if (eventType && ['inbound', 'status', 'short_url'].includes(eventType)) {
    clauses.push('event_type = ?');
    params.push(eventType);
  }
  if (tenantId) {
    clauses.push('tenant_id = ?');
    params.push(tenantId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  params.push(safeLimit);
  return getDb()
    .prepare(`SELECT * FROM webhook_events ${where} ORDER BY id DESC LIMIT ?`)
    .all(...params) as unknown as WebhookEventRecord[];
}

export function sanitizeTenantForApi(t: TenantRecord) {
  return {
    id: t.id,
    name: t.name,
    api_key: t.api_key,
    plan_id: t.plan_id,
    enforcement_mode: t.enforcement_mode,
    pbt_mode: t.pbt_mode,
    pbt_client_id: t.pbt_client_id,
    has_client_secret: Boolean(t.pbt_client_secret),
    pbt_account_id: t.pbt_account_id,
    pbt_default_orgunit_id: t.pbt_default_orgunit_id,
    pbt_default_group_id: t.pbt_default_group_id,
    credit_limit: t.credit_limit,
    credits_used: t.credits_used,
    credits_remaining: Math.max(0, t.credit_limit - t.credits_used),
    active: t.active === 1,
    created_at: t.created_at,
  };
}
