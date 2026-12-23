import { z } from 'zod';
import {
  addressSchema,
  defineTool,
  dryRunPreview,
  mediaDetailsSchema,
  resolveAccountId,
  resolveOrgunitId,
} from '../helpers.js';
import type { ToolDefinition } from '../types.js';

export const organizationTools: ToolDefinition[] = [
  // --- ACCOUNT ---
  defineTool({
    name: 'pbt_get_account',
    title: 'Get Account Details',
    module: 'account',
    minPlan: 'starter',
    summary: 'Retrieve top-level PBT account configuration, plan, status, and auto-response defaults.',
    description:
      'Retrieves the top-level profile configuration, subscription plan, and administrative metadata for a specific PBT account.',
    pbtEndpoint: '/accounts/{accountId}',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['Show my PBT account details', 'Check if our account status is active'],
    defaultArgs: { accountId: 'acc-demo-001' },
    inputSchema: z.object({
      accountId: z.string().optional().describe('PBT Account ID (defaults to tenant default accountId).'),
    }),
    handler: async (args, ctx) => {
      const accountId = resolveAccountId(args.accountId, ctx.tenant.pbt_account_id);
      return ctx.client.request({ method: 'GET', path: `/accounts/${encodeURIComponent(accountId)}` });
    },
  }),

  defineTool({
    name: 'pbt_create_account_template',
    title: 'Create Account Template',
    module: 'account',
    minPlan: 'starter',
    summary: 'Create a reusable SMS or MMS template at the account level.',
    description:
      'Creates an account-level template applied to newly created orgunits and groups. For MMS media templates, upload media first and pass mediaDetails.',
    pbtEndpoint: '/accounts/{accountId}/templates',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Create an account welcome SMS template'],
    defaultArgs: {
      name: 'Welcome Message',
      message: 'Hey {FirstName}, welcome to our updates! Reply STOP to opt out.',
      dryRun: true,
    },
    inputSchema: z.object({
      accountId: z.string().optional(),
      name: z.string().min(1).describe('Template name.'),
      message: z.string().min(1).describe('Message body (supports merge fields like {FirstName}).'),
      mediaDetails: mediaDetailsSchema.describe('Optional mediaDetails from Upload Media File for MMS templates.'),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const accountId = resolveAccountId(args.accountId, ctx.tenant.pbt_account_id);
      const body = { name: args.name, message: args.message, ...(args.mediaDetails ? { mediaDetails: args.mediaDetails } : {}) };
      if (args.dryRun) return dryRunPreview('POST /accounts/{accountId}/templates', { accountId, body });
      return ctx.client.request({ method: 'POST', path: `/accounts/${encodeURIComponent(accountId)}/templates`, body });
    },
  }),

  defineTool({
    name: 'pbt_list_account_templates',
    title: 'List Account Templates',
    module: 'account',
    minPlan: 'starter',
    summary: 'List, search, sort, or look up account-level message templates.',
    description: 'Retrieves a paginated list of account-level SMS/MMS templates with optional search, sort, and templateId filter.',
    pbtEndpoint: '/accounts/{accountId}/templates',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['List all account templates', 'Find account template containing welcome'],
    defaultArgs: { pageNumber: 1, pageSize: 10 },
    inputSchema: z.object({
      accountId: z.string().optional(),
      search: z.string().optional(),
      pageNumber: z.number().int().min(1).default(1).optional(),
      pageSize: z.number().int().min(1).max(1000).default(10).optional(),
      sorting: z.enum(['Ascending', 'Descending']).default('Ascending').optional(),
      templateId: z.string().optional(),
    }),
    handler: async (args, ctx) => {
      const accountId = resolveAccountId(args.accountId, ctx.tenant.pbt_account_id);
      return ctx.client.request({
        method: 'GET',
        path: `/accounts/${encodeURIComponent(accountId)}/templates`,
        query: {
          search: args.search,
          pageNumber: args.pageNumber ?? 1,
          pageSize: args.pageSize ?? 10,
          sorting: args.sorting ?? 'Ascending',
          templateId: args.templateId,
        },
      });
    },
  }),

  defineTool({
    name: 'pbt_update_account_template',
    title: 'Update Account Template',
    module: 'account',
    minPlan: 'starter',
    summary: 'Update name, text body, or mediaDetails of an account template.',
    description: 'Modifies an existing account-level template and optionally attaches/updates mediaDetails for MMS.',
    pbtEndpoint: '/accounts/{accountId}/templates',
    httpMethod: 'PUT',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Update account welcome template message'],
    defaultArgs: { id: 'tpl-acc-001', name: 'Global Welcome', message: 'Updated welcome message!', dryRun: true },
    inputSchema: z.object({
      accountId: z.string().optional(),
      id: z.string().min(1).describe('Template ID to update.'),
      name: z.string().optional(),
      message: z.string().optional(),
      mediaDetails: mediaDetailsSchema,
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const accountId = resolveAccountId(args.accountId, ctx.tenant.pbt_account_id);
      const body = { id: args.id, name: args.name, message: args.message, ...(args.mediaDetails !== undefined ? { mediaDetails: args.mediaDetails } : {}) };
      if (args.dryRun) return dryRunPreview('PUT /accounts/{accountId}/templates', { accountId, body });
      return ctx.client.request({ method: 'PUT', path: `/accounts/${encodeURIComponent(accountId)}/templates`, body });
    },
  }),

  defineTool({
    name: 'pbt_delete_account_template',
    title: 'Delete Account Template',
    module: 'account',
    minPlan: 'starter',
    summary: 'Permanently delete an account-level template.',
    description: 'Permanently removes an account-level message template. Future orgunits and groups will no longer inherit it.',
    pbtEndpoint: '/accounts/{accountId}/templates/{templateId}',
    httpMethod: 'DELETE',
    riskLevel: 'destructive',
    readOnly: false,
    destructive: true,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Delete account template tpl-acc-001'],
    defaultArgs: { templateId: 'tpl-acc-001', dryRun: true },
    inputSchema: z.object({
      accountId: z.string().optional(),
      templateId: z.string().min(1),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const accountId = resolveAccountId(args.accountId, ctx.tenant.pbt_account_id);
      if (args.dryRun) return dryRunPreview('DELETE /accounts/{accountId}/templates/{templateId}', { accountId, templateId: args.templateId });
      return ctx.client.request({
        method: 'DELETE',
        path: `/accounts/${encodeURIComponent(accountId)}/templates/${encodeURIComponent(args.templateId)}`,
      });
    },
  }),

  // --- ORGUNIT ---
  defineTool({
    name: 'pbt_list_orgunits',
    title: 'List Orgunits (Brands)',
    module: 'orgunit',
    minPlan: 'pro',
    summary: 'List paginated orgunits (brands) under the PBT account.',
    description: 'Retrieves brands/orgunits with search filtering and defaultOrgunit filter. Each orgunit keeps separate consent and compliance.',
    pbtEndpoint: '/orgunit',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['List all orgunits in our account', 'Find the default orgunit'],
    defaultArgs: { pageNumber: 1, pageSize: 10 },
    inputSchema: z.object({
      search: z.string().optional(),
      pageNumber: z.number().int().min(1).default(1),
      pageSize: z.number().int().min(1).max(1000).default(10),
      defaultOrgunit: z.boolean().default(false).optional(),
    }),
    handler: async (args, ctx) =>
      ctx.client.request({
        method: 'GET',
        path: '/orgunit',
        query: {
          search: args.search,
          pageNumber: args.pageNumber,
          pageSize: args.pageSize,
          defaultOrgunit: args.defaultOrgunit,
        },
      }),
  }),

  defineTool({
    name: 'pbt_create_orgunit',
    title: 'Create Orgunit',
    module: 'orgunit',
    minPlan: 'pro',
    summary: 'Provision a new brand/orgunit identity within the account.',
    description: 'Creates a new orgunit (brand) with separate consent, compliance, email, contact number, and physical address.',
    pbtEndpoint: '/orgunit',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Create a new orgunit called Campus West'],
    defaultArgs: {
      name: 'Campus West',
      email: 'west@example.com',
      contactNo: '12145550300',
      address: { address1: '789 West Blvd', state: 'Texas', postalCode: '75203', countryCode: 'US' },
      dryRun: true,
    },
    inputSchema: z.object({
      name: z.string().min(1),
      email: z.string().email(),
      contactNo: z.string().optional(),
      imageURL: z.string().nullable().optional(),
      details: z.string().nullable().optional(),
      address: addressSchema.optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const { dryRun, ...body } = args;
      if (dryRun) return dryRunPreview('POST /orgunit', body);
      return ctx.client.request({ method: 'POST', path: '/orgunit', body });
    },
  }),

  defineTool({
    name: 'pbt_update_orgunit',
    title: 'Update Orgunit',
    module: 'orgunit',
    minPlan: 'pro',
    summary: 'Update operational profile, email, and address of an existing orgunit.',
    description: 'Modifies brand profile details for an orgunit. Changes apply immediately to brand identity.',
    pbtEndpoint: '/orgunit/{orgunitId}',
    httpMethod: 'PUT',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Update orgunit contact email'],
    defaultArgs: { name: 'MyBrand North', email: 'north-updated@example.com', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      name: z.string().min(1),
      email: z.string().email(),
      contactNo: z.string().optional(),
      imageURL: z.string().nullable().optional(),
      details: z.string().nullable().optional(),
      address: addressSchema.optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const { dryRun, orgunitId: _ignore, ...body } = args;
      if (dryRun) return dryRunPreview('PUT /orgunit/{orgunitId}', { orgunitId, body });
      return ctx.client.request({ method: 'PUT', path: `/orgunit/${encodeURIComponent(orgunitId)}`, body });
    },
  }),

  defineTool({
    name: 'pbt_create_orgunit_template',
    title: 'Create Orgunit Template',
    module: 'orgunit',
    minPlan: 'pro',
    summary: 'Create an SMS/MMS template scoped to a single orgunit.',
    description: 'Creates an orgunit-level template applied directly to newly created groups under that orgunit.',
    pbtEndpoint: '/orgunit/{orgunitId}/templates',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Create an orgunit reminder template'],
    defaultArgs: { name: 'Event Reminder', message: 'Hi {FirstName}, your event begins in 1 hour!', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      name: z.string().min(1),
      message: z.string().min(1),
      mediaDetails: mediaDetailsSchema,
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const body = { name: args.name, message: args.message, ...(args.mediaDetails ? { mediaDetails: args.mediaDetails } : {}) };
      if (args.dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/templates', { orgunitId, body });
      return ctx.client.request({ method: 'POST', path: `/orgunit/${encodeURIComponent(orgunitId)}/templates`, body });
    },
  }),

  defineTool({
    name: 'pbt_list_orgunit_templates',
    title: 'List Orgunit Templates',
    module: 'orgunit',
    minPlan: 'pro',
    summary: 'List or search message templates at the orgunit level.',
    description: 'Retrieves paginated orgunit-level templates with optional search, sorting, and templateId filter.',
    pbtEndpoint: '/orgunit/{orgunitId}/templates',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['Show templates for our North orgunit'],
    defaultArgs: { pageNumber: 1, pageSize: 10 },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      search: z.string().optional(),
      pageNumber: z.number().int().min(1).default(1).optional(),
      pageSize: z.number().int().min(1).max(1000).default(10).optional(),
      sorting: z.enum(['Ascending', 'Descending']).default('Ascending').optional(),
      templateId: z.string().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      return ctx.client.request({
        method: 'GET',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/templates`,
        query: { search: args.search, pageNumber: args.pageNumber ?? 1, pageSize: args.pageSize ?? 10, sorting: args.sorting ?? 'Ascending', templateId: args.templateId },
      });
    },
  }),

  defineTool({
    name: 'pbt_update_orgunit_template',
    title: 'Update Orgunit Template',
    module: 'orgunit',
    minPlan: 'pro',
    summary: 'Modify an existing orgunit-level template.',
    description: 'Updates name, body text, or mediaDetails of an orgunit-level SMS/MMS template.',
    pbtEndpoint: '/orgunit/{orgunitId}/templates',
    httpMethod: 'PUT',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Update orgunit template tpl-org-001'],
    defaultArgs: { id: 'tpl-org-001', name: 'North Reminder v2', message: 'Reminder updated!', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      id: z.string().min(1),
      name: z.string().optional(),
      message: z.string().optional(),
      mediaDetails: mediaDetailsSchema,
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const body = { id: args.id, name: args.name, message: args.message, ...(args.mediaDetails !== undefined ? { mediaDetails: args.mediaDetails } : {}) };
      if (args.dryRun) return dryRunPreview('PUT /orgunit/{orgunitId}/templates', { orgunitId, body });
      return ctx.client.request({ method: 'PUT', path: `/orgunit/${encodeURIComponent(orgunitId)}/templates`, body });
    },
  }),

  defineTool({
    name: 'pbt_delete_orgunit_template',
    title: 'Delete Orgunit Template',
    module: 'orgunit',
    minPlan: 'pro',
    summary: 'Permanently delete an orgunit-level template.',
    description: 'Deletes a specific orgunit-level message template.',
    pbtEndpoint: '/orgunit/{orgunitId}/templates/{templateId}',
    httpMethod: 'DELETE',
    riskLevel: 'destructive',
    readOnly: false,
    destructive: true,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Delete orgunit template tpl-org-001'],
    defaultArgs: { templateId: 'tpl-org-001', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      templateId: z.string().min(1),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      if (args.dryRun) return dryRunPreview('DELETE /orgunit/{orgunitId}/templates/{templateId}', { orgunitId, templateId: args.templateId });
      return ctx.client.request({
        method: 'DELETE',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/templates/${encodeURIComponent(args.templateId)}`,
      });
    },
  }),

  // --- USERS ---
  defineTool({
    name: 'pbt_list_users',
    title: 'List Active Users',
    module: 'users',
    minPlan: 'enterprise',
    summary: 'List active account users (for assigning group leaders).',
    description:
      'Returns active users sorted by email address. Supports search (precedence over startswith). Use user ids with Create/Update Group.',
    pbtEndpoint: '/users',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['List all active PBT users', 'Search users named Maya'],
    defaultArgs: { pageNumber: 1, pageSize: 10 },
    inputSchema: z.object({
      search: z.string().optional(),
      startswith: z.string().optional(),
      status: z.literal('All').default('All').optional(),
      pageNumber: z.number().int().min(1).default(1).optional(),
      pageSize: z.number().int().min(1).max(1000).default(10).optional(),
    }),
    handler: async (args, ctx) =>
      ctx.client.request({
        method: 'GET',
        path: '/users',
        query: {
          search: args.search,
          startswith: args.startswith,
          status: args.status ?? 'All',
          pageNumber: args.pageNumber ?? 1,
          pageSize: args.pageSize ?? 10,
        },
      }),
  }),
];
