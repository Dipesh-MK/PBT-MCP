import { z } from 'zod';
import type { PbtClient } from '../pbt/client.js';

export type ModuleId =
  | 'account'
  | 'orgunit'
  | 'groups'
  | 'keywords'
  | 'contacts'
  | 'subscribers'
  | 'messages'
  | 'segment_lists'
  | 'webhooks'
  | 'reports'
  | 'lookup'
  | 'conversations'
  | 'short_url'
  | 'users'
  | 'diagnostics';

export type PlanId = 'free' | 'starter' | 'pro' | 'enterprise';
export type RiskLevel = 'safe' | 'moderate' | 'high' | 'destructive';
export type EnforcementMode = 'strict' | 'upsell';

export interface ModuleMeta {
  id: ModuleId;
  label: string;
  description: string;
  minPlan: PlanId;
  icon: string;
}

export const MODULES: ModuleMeta[] = [
  { id: 'diagnostics', label: 'Diagnostics & Context', description: 'Code explainer, capability cards, and compliance docs.', minPlan: 'free', icon: '🩺' },
  { id: 'account', label: 'Account & Templates', description: 'Account metadata and account-level SMS/MMS templates.', minPlan: 'starter', icon: '🏢' },
  { id: 'orgunit', label: 'Orgunits (Brands)', description: 'Manage separate brand identities and orgunit templates.', minPlan: 'pro', icon: '🏷️' },
  { id: 'groups', label: 'Groups & AutoResponse', description: 'Subscription, Info & WhatsApp groups, templates, auto-response, comm codes.', minPlan: 'starter', icon: '👥' },
  { id: 'keywords', label: 'Keywords', description: 'Opt-in and automated keyword triggers for groups.', minPlan: 'starter', icon: '🔑' },
  { id: 'contacts', label: 'Contacts', description: 'Person profiles, merge variables, and contact avatar uploads.', minPlan: 'starter', icon: '📇' },
  { id: 'subscribers', label: 'Subscribers', description: 'Group subscriber lists, opt-in/removal, and batch pending imports.', minPlan: 'starter', icon: '📱' },
  { id: 'messages', label: 'Messages (Send)', description: 'Send SMS, MMS, WhatsApp broadcasts, two-way, unicast & segments.', minPlan: 'starter', icon: '💬' },
  { id: 'segment_lists', label: 'Segment Lists', description: 'Reusable targeted subscriber lists across the account.', minPlan: 'pro', icon: '🎯' },
  { id: 'conversations', label: 'Conversations', description: 'Two-way inbox unread subscribers and 2-month message histories.', minPlan: 'starter', icon: '📥' },
  { id: 'short_url', label: 'Short URLs', description: 'Shorten long URLs to save SMS segments and track clicks.', minPlan: 'pro', icon: '🔗' },
  { id: 'lookup', label: 'Carrier Look-up', description: 'Verify up to 10 mobile numbers and identify carriers.', minPlan: 'pro', icon: '🔍' },
  { id: 'reports', label: 'Reports', description: 'Historical inbound/outbound message reports (up to 2 months).', minPlan: 'pro', icon: '📊' },
  { id: 'webhooks', label: 'Webhooks', description: 'Configure callback/status/short-URL webhooks and inspect live events.', minPlan: 'enterprise', icon: '🪝' },
  { id: 'users', label: 'Users', description: 'List active account users to assign as group leaders.', minPlan: 'enterprise', icon: '👤' },
];

export interface TenantRecord {
  id: string;
  name: string;
  api_key: string;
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
  created_at: string;
}

export interface ToolExecutionContext {
  tenant: TenantRecord;
  client: PbtClient;
  estimateCredits: (args: Record<string, unknown>) => number;
  getCapabilityCards: () => unknown;
  getRecentWebhookEvents: (limit: number, eventType?: string) => unknown;
}

export interface ToolDefinition<TShape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  module: ModuleId;
  minPlan: PlanId;
  summary: string;
  description: string;
  pbtEndpoint: string;
  httpMethod: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'LOCAL';
  riskLevel: RiskLevel;
  readOnly: boolean;
  destructive: boolean;
  idempotent: boolean;
  creditCostLabel: string;
  supportsDryRun?: boolean;
  examplePrompts: string[];
  defaultArgs?: Record<string, unknown>;
  inputSchema: z.ZodObject<TShape>;
  estimateCredits?: (args: z.infer<z.ZodObject<TShape>>) => number;
  handler: (args: z.infer<z.ZodObject<TShape>>, ctx: ToolExecutionContext) => Promise<unknown>;
}

export interface ToolCard {
  name: string;
  title: string;
  module: ModuleId;
  moduleLabel: string;
  minPlan: PlanId;
  allowed: boolean;
  reason?: string;
  summary: string;
  description: string;
  pbtEndpoint: string;
  httpMethod: string;
  riskLevel: RiskLevel;
  readOnly: boolean;
  destructive: boolean;
  creditCostLabel: string;
  supportsDryRun: boolean;
  requiredFields: string[];
  examplePrompts: string[];
  defaultArgs: Record<string, unknown>;
  inputSchema: Record<string, unknown>;
  chatbotContext: string;
}

export interface PresetBundle {
  id: string;
  name: string;
  description: string;
  modules: ModuleId[];
  readOnlyOnly?: boolean;
}

export const TOOL_PRESETS: PresetBundle[] = [
  {
    id: 'full',
    name: 'Full Platform (All Modules)',
    description: 'Unlocks all 15 modules and 59 tools — ideal for Enterprise showcase.',
    modules: MODULES.map((m) => m.id),
  },
  {
    id: 'messaging-only',
    name: 'Messaging Focused',
    description: 'Core SMS/MMS/WhatsApp sending, templates, groups, short URLs & diagnostics.',
    modules: ['diagnostics', 'account', 'groups', 'messages', 'short_url', 'subscribers'],
  },
  {
    id: 'crm-audience',
    name: 'CRM & Audience Sync',
    description: 'Contacts, subscribers, segment lists, keywords, and carrier look-up (no sending).',
    modules: ['diagnostics', 'groups', 'keywords', 'contacts', 'subscribers', 'segment_lists', 'lookup'],
  },
  {
    id: 'support-agent',
    name: 'Two-Way Support Agent',
    description: 'Inbox conversations, contacts lookup, two-way replies & status code diagnostics.',
    modules: ['diagnostics', 'contacts', 'conversations', 'messages', 'groups'],
  },
  {
    id: 'analytics-readonly',
    name: 'Analytics Read-Only',
    description: 'Safe read-only access to reports, conversations, lookup, and group/account metadata.',
    modules: ['diagnostics', 'account', 'orgunit', 'groups', 'reports', 'lookup', 'conversations', 'users'],
    readOnlyOnly: true,
  },
];
