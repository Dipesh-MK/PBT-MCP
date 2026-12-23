import { z } from 'zod';
import {
  defineTool,
  dryRunPreview,
  mediaDetailsSchema,
  resolveGroupId,
  resolveOrgunitId,
} from '../helpers.js';
import type { ToolDefinition } from '../types.js';

export const groupAndKeywordTools: ToolDefinition[] = [
  // --- GROUPS ---
  defineTool({
    name: 'pbt_list_groups',
    title: 'List Groups',
    module: 'groups',
    minPlan: 'starter',
    summary: 'List and filter SUBSCRIPTION, INFO, or WHATSAPP groups in an orgunit.',
    description:
      'Retrieves a paginated list of groups with search by Group/Keyword/Tag, groupType filter, dialogue (2-way inbox) filter, and Any/All operator.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['List all groups in our orgunit', 'Find WhatsApp groups', 'Search groups with keyword JOIN'],
    defaultArgs: { pageNumber: 1, pageSize: 10, groupType: 'All' },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      pageNumber: z.number().int().min(1).default(1),
      pageSize: z.number().int().min(1).max(1000).default(10),
      search: z.string().optional(),
      isDialogue: z.boolean().optional(),
      searchCategory: z.enum(['Group', 'Keyword', 'Tag']).default('Group').optional(),
      groupType: z.enum(['All', 'Public', 'Info', 'Whatsapp']).default('All').optional(),
      defaultTag: z.boolean().optional(),
      queryOperator: z.enum(['Any', 'All']).default('Any').optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      return ctx.client.request({
        method: 'GET',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/groups`,
        query: {
          pageNumber: args.pageNumber,
          pageSize: args.pageSize,
          search: args.search,
          isDialogue: args.isDialogue,
          searchCategory: args.searchCategory,
          groupType: args.groupType,
          defaultTag: args.defaultTag,
          queryOperator: args.queryOperator,
        },
      });
    },
  }),

  defineTool({
    name: 'pbt_create_group',
    title: 'Create Group',
    module: 'groups',
    minPlan: 'starter',
    summary: 'Create a SUBSCRIPTION (SMS/MMS), INFO, or WHATSAPP group.',
    description:
      'Provisions a new group under an orgunit. If info=false and whatsapp=false, creates SUBSCRIPTION group. If userIds omitted, account admin is assigned leader.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Create a new SMS group called Youth Events'],
    defaultArgs: { name: 'Youth Events', description: 'Weekly reminders', info: false, whatsapp: false, dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      name: z.string().min(1),
      description: z.string().nullable().optional(),
      userIds: z.array(z.string()).nullable().optional(),
      info: z.boolean().default(false).optional(),
      whatsapp: z.boolean().default(false).optional(),
      notificationMobileNos: z.array(z.string()).nullable().optional(),
      notificationEmails: z.array(z.string()).nullable().optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const { dryRun, orgunitId: _ignore, ...body } = args;
      if (dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/groups', { orgunitId, body });
      return ctx.client.request({ method: 'POST', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups`, body });
    },
  }),

  defineTool({
    name: 'pbt_get_group',
    title: 'Get Group Details',
    module: 'groups',
    minPlan: 'starter',
    summary: 'Retrieve full profile, keywords, leaders, tracking code, and flags for a group.',
    description: 'Fetches complete metadata for one group including groupTrackingCode, leaders (users), chatEnabled, autoResponse, and type flags.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['Get details for our default group'],
    defaultArgs: {},
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      return ctx.client.request({ method: 'GET', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}` });
    },
  }),

  defineTool({
    name: 'pbt_update_group',
    title: 'Update Group',
    module: 'groups',
    minPlan: 'starter',
    summary: 'Update group name, description, leaders (userIds), or notifications.',
    description:
      'Modifies group configuration. WARNING: userIds replaces ALL existing group leaders on update — always include every leader you want to keep.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}',
    httpMethod: 'PUT',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Update group description and notification email'],
    defaultArgs: { name: 'General Announcements', description: 'Updated broadcast list', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      name: z.string().min(1),
      description: z.string().nullable().optional(),
      userIds: z.array(z.string()).nullable().optional(),
      info: z.boolean().default(false).optional(),
      whatsapp: z.boolean().default(false).optional(),
      notificationMobileNos: z.array(z.string()).nullable().optional(),
      notificationEmails: z.array(z.string()).nullable().optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      const { dryRun, orgunitId: _o, groupId: _g, ...body } = args;
      if (dryRun) return dryRunPreview('PUT /orgunit/{orgunitId}/groups/{groupId}', { orgunitId, groupId, body });
      return ctx.client.request({ method: 'PUT', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}`, body });
    },
  }),

  defineTool({
    name: 'pbt_delete_group',
    title: 'Delete Group (Irreversible)',
    module: 'groups',
    minPlan: 'starter',
    summary: 'Permanently delete a group along with all its keywords and subscribers.',
    description:
      'IRREVERSIBLE deletion. Removes group, subscribers, and keywords in the background. Fails with prd.1002 if linked to an active integration.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/delete-group',
    httpMethod: 'DELETE',
    riskLevel: 'destructive',
    readOnly: false,
    destructive: true,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Preview deleting a test group with dryRun'],
    defaultArgs: { groupId: 'grp-promos-002', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().min(1),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      if (args.dryRun) return dryRunPreview('DELETE /orgunit/{orgunitId}/groups/{groupId}/delete-group', { orgunitId, groupId: args.groupId });
      return ctx.client.request({ method: 'DELETE', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(args.groupId)}/delete-group` });
    },
  }),

  defineTool({
    name: 'pbt_create_group_template',
    title: 'Create Group Template',
    module: 'groups',
    minPlan: 'starter',
    summary: 'Create an SMS, MMS, or WhatsApp template inside a group.',
    description: 'Creates a group-level template. Pass mediaDetails from Upload Media File to create an MMS template.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/templates',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Create a weekly reminder template for our main group'],
    defaultArgs: { name: 'Weekly Check-In', message: 'Hi {FirstName}, check out this week’s highlights!', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      name: z.string().min(1),
      message: z.string().min(1),
      mediaDetails: mediaDetailsSchema,
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      const body = { name: args.name, message: args.message, ...(args.mediaDetails ? { mediaDetails: args.mediaDetails } : {}) };
      if (args.dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/groups/{groupId}/templates', { orgunitId, groupId, body });
      return ctx.client.request({ method: 'POST', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/templates`, body });
    },
  }),

  defineTool({
    name: 'pbt_list_group_templates',
    title: 'List Group Templates',
    module: 'groups',
    minPlan: 'starter',
    summary: 'List group-level SMS, MMS, and WhatsApp templates filtered by status.',
    description: 'Retrieves paginated group-level templates with search, sorting, templateId, and status filter (Active, Pending, Rejected, Flagged, Failed).',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/templates',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['List active templates in our default group'],
    defaultArgs: { pageNumber: 1, pageSize: 10, status: 'All' },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      search: z.string().optional(),
      pageNumber: z.number().int().min(1).default(1).optional(),
      pageSize: z.number().int().min(1).max(1000).default(10).optional(),
      sorting: z.enum(['Ascending', 'Descending']).default('Ascending').optional(),
      templateId: z.string().optional(),
      status: z.enum(['All', 'Active', 'Pending', 'Rejected', 'Flagged', 'Failed']).default('All').optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      return ctx.client.request({
        method: 'GET',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/templates`,
        query: { search: args.search, pageNumber: args.pageNumber ?? 1, pageSize: args.pageSize ?? 10, sorting: args.sorting ?? 'Ascending', templateId: args.templateId, status: args.status ?? 'All' },
      });
    },
  }),

  defineTool({
    name: 'pbt_update_group_template',
    title: 'Update Group Template',
    module: 'groups',
    minPlan: 'starter',
    summary: 'Update name, message, or mediaDetails of a group template.',
    description: 'Modifies an existing group-level template.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/templates',
    httpMethod: 'PUT',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Update group template tpl-grp-001'],
    defaultArgs: { id: 'tpl-grp-001', name: 'Weekly Update', message: 'Updated weekly text!', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      id: z.string().min(1),
      name: z.string().optional(),
      message: z.string().optional(),
      mediaDetails: mediaDetailsSchema,
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      const body = { id: args.id, name: args.name, message: args.message, ...(args.mediaDetails !== undefined ? { mediaDetails: args.mediaDetails } : {}) };
      if (args.dryRun) return dryRunPreview('PUT /orgunit/{orgunitId}/groups/{groupId}/templates', { orgunitId, groupId, body });
      return ctx.client.request({ method: 'PUT', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/templates`, body });
    },
  }),

  defineTool({
    name: 'pbt_delete_group_template',
    title: 'Delete Group Template',
    module: 'groups',
    minPlan: 'starter',
    summary: 'Permanently delete a group-level template.',
    description: 'Deletes a template from the group so it can no longer be used for sending.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/templates/{templateId}',
    httpMethod: 'DELETE',
    riskLevel: 'destructive',
    readOnly: false,
    destructive: true,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Delete group template tpl-grp-001'],
    defaultArgs: { templateId: 'tpl-grp-001', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      templateId: z.string().min(1),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      if (args.dryRun) return dryRunPreview('DELETE /orgunit/{orgunitId}/groups/{groupId}/templates/{templateId}', { orgunitId, groupId, templateId: args.templateId });
      return ctx.client.request({ method: 'DELETE', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/templates/${encodeURIComponent(args.templateId)}` });
    },
  }),

  defineTool({
    name: 'pbt_get_autoresponse_settings',
    title: 'Get AutoResponse Settings',
    module: 'groups',
    minPlan: 'starter',
    summary: 'Check if automated reply is enabled for a group and read its text.',
    description: 'Retrieves the current auto-response configuration triggered when inbound texts do not match keywords or compliance commands.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/autoresponse-settings',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['Is auto-response enabled on our main group?'],
    defaultArgs: {},
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      return ctx.client.request({ method: 'GET', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/autoresponse-settings` });
    },
  }),

  defineTool({
    name: 'pbt_update_autoresponse_settings',
    title: 'Update AutoResponse Settings',
    module: 'groups',
    minPlan: 'starter',
    summary: 'Enable/disable auto-response and set custom reply text for a group.',
    description: 'Updates automated replies for non-keyword inbound texts in a group.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/autoresponse-settings',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Enable auto-response thanking people for texting us'],
    defaultArgs: { enabled: true, message: 'Thanks for texting us! We will reply within 1 business day.', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      enabled: z.boolean(),
      message: z.string().nullable().optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      const body = { enabled: args.enabled, message: args.message ?? null };
      if (args.dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/groups/{groupId}/autoresponse-settings', { orgunitId, groupId, body });
      return ctx.client.request({ method: 'POST', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/autoresponse-settings`, body });
    },
  }),

  defineTool({
    name: 'pbt_get_communication_code',
    title: 'Get Communication Code',
    module: 'groups',
    minPlan: 'starter',
    summary: 'Retrieve the short code and/or 10DLC number assigned to a group.',
    description: 'Returns the dedicated communication codes (5/6-digit short code and/or 10-digit 10DLC) used to send and receive messages for a group.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/communicationCode',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['What phone number or short code does our main group use?'],
    defaultArgs: {},
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      return ctx.client.request({ method: 'GET', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/communicationCode` });
    },
  }),

  // --- KEYWORDS ---
  defineTool({
    name: 'pbt_list_keywords',
    title: 'List Group Keywords',
    module: 'keywords',
    minPlan: 'starter',
    summary: 'List opt-in and response keywords configured for a group.',
    description: 'Retrieves paginated keywords for a group with optional filter.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/keywords',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['List all keywords in General Announcements'],
    defaultArgs: { pageNumber: 1, pageSize: 25 },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      filter: z.string().default('').optional(),
      pageNumber: z.number().int().min(1).default(1).optional(),
      pageSize: z.number().int().min(1).max(1000).default(25).optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      return ctx.client.request({
        method: 'GET',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/keywords`,
        query: { filter: args.filter ?? '', pageNumber: args.pageNumber ?? 1, pageSize: args.pageSize ?? 25 },
      });
    },
  }),

  defineTool({
    name: 'pbt_add_keyword',
    title: 'Add Keyword',
    module: 'keywords',
    minPlan: 'starter',
    summary: 'Add an opt-in or automated-response keyword (max 12 alphanumeric chars).',
    description: 'Adds a keyword to a group. PBT enforces max 12 alphanumeric characters with no special characters (ge.1120).',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/keywords',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Add keyword EVENTS with a welcome reply'],
    defaultArgs: { name: 'EVENTS', onContact: 'You are subscribed to event alerts! Reply STOP to opt out.', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      name: z.string().min(1).max(12).regex(/^[A-Za-z0-9]+$/, 'Keyword must be alphanumeric, max 12 chars (ge.1120).'),
      onContact: z.string().describe('Keyword response message sent on opt-in/match.'),
      notificationEmails: z.array(z.string()).default([]).optional(),
      notificationMobileNos: z.array(z.string()).default([]).optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      const body = {
        name: args.name,
        onContact: args.onContact,
        notificationEmails: args.notificationEmails ?? [],
        notificationMobileNos: args.notificationMobileNos ?? [],
      };
      if (args.dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/groups/{groupId}/keywords', { orgunitId, groupId, body });
      return ctx.client.request({ method: 'POST', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/keywords`, body });
    },
  }),

  defineTool({
    name: 'pbt_update_keyword',
    title: 'Update Keyword',
    module: 'keywords',
    minPlan: 'starter',
    summary: 'Update response message or notifications for an existing keyword.',
    description: 'Modifies an existing keyword configuration on a group.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/keywords',
    httpMethod: 'PUT',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Update response message for keyword JOIN'],
    defaultArgs: { name: 'JOIN', onContact: 'Updated welcome message! Reply STOP to opt out.', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      name: z.string().min(1),
      onContact: z.string(),
      notificationEmails: z.array(z.string()).default([]).optional(),
      notificationMobileNos: z.array(z.string()).default([]).optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      const body = {
        name: args.name,
        onContact: args.onContact,
        notificationEmails: args.notificationEmails ?? [],
        notificationMobileNos: args.notificationMobileNos ?? [],
      };
      if (args.dryRun) return dryRunPreview('PUT /orgunit/{orgunitId}/groups/{groupId}/keywords', { orgunitId, groupId, body });
      return ctx.client.request({ method: 'PUT', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/keywords`, body });
    },
  }),

  defineTool({
    name: 'pbt_delete_keywords',
    title: 'Delete Keywords',
    module: 'keywords',
    minPlan: 'starter',
    summary: 'Delete one or more keywords from a group.',
    description: 'Removes the specified keywords array from a group.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/keywords',
    httpMethod: 'DELETE',
    riskLevel: 'destructive',
    readOnly: false,
    destructive: true,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Delete keyword NEWS from the group'],
    defaultArgs: { names: ['NEWS'], dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      names: z.array(z.string().min(1)).min(1),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      const body = args.names.map((name) => ({ name }));
      if (args.dryRun) return dryRunPreview('DELETE /orgunit/{orgunitId}/groups/{groupId}/keywords', { orgunitId, groupId, body });
      return ctx.client.request({ method: 'DELETE', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/keywords`, body });
    },
  }),
];
