import { z } from 'zod';
import { config } from '../../config.js';
import { explainPbtCode, PBT_COMPLIANCE_SUMMARY } from '../../pbt/codes.js';
import {
  defineTool,
  dryRunPreview,
  mediaDetailsSchema,
  resolveGroupId,
  resolveOrgunitId,
  validateMediaSizeIfBase64,
  validateTwoMonthWindow,
} from '../helpers.js';
import type { ToolDefinition } from '../types.js';

const channelCreditCost = (channelType: string | undefined, recipientCount: number) => {
  const perMsg = channelType === 'MMS' ? 3 : 1;
  return perMsg * Math.max(1, recipientCount);
};

export const messagingAndAnalyticsTools: ToolDefinition[] = [
  // --- MESSAGES / SEND ---
  defineTool({
    name: 'pbt_send_message',
    title: 'Send SMS / MMS / WhatsApp',
    module: 'messages',
    minPlan: 'starter',
    summary: 'Send Broadcast, Test, Twoway, or Unicast SMS, MMS, or WhatsApp messages.',
    description:
      'Dispatches messages to groups or specific subscribers. Credits: 1 SMS = 1, 1 MMS = 3, 1 WhatsApp = wallet unit. Enforces PBT 10x100 limit (max 100 recipients per request). WhatsApp requires templateId. Supports dryRun.',
    pbtEndpoint: '/orgunit/{orgunitId}/messages',
    httpMethod: 'POST',
    riskLevel: 'high',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: '1 SMS / 3 MMS / WA wallet',
    supportsDryRun: true,
    examplePrompts: ['Send a test SMS to 12145550101', 'Dry-run an MMS broadcast to our main group'],
    defaultArgs: {
      groupId: ['grp-announcements-001'],
      message: 'Hello from PoweredByText MCP! Reply STOP to opt out.',
      subscriberMobileNo: ['12145550101'],
      messageType: 'Test',
      channelType: 'SMS',
      autoSubscribe: false,
      dryRun: true,
    },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.array(z.string()).optional().describe('Array of target groupIds (defaults to tenant/env PBT_GROUP_ID if omitted).'),
      from: z.string().optional().describe('Sender identifier displayed at start of message.'),
      message: z.string().default('').optional().describe('Message body (leave empty if using templateId).'),
      templateId: z.string().optional().describe('Required for WHATSAPP broadcasts.'),
      subscriberMobileNo: z
        .array(z.string())
        .max(config.maxMessagesPerRequest, `PBT enforces max ${config.maxMessagesPerRequest} messages per request (10x100 limit).`)
        .nullable()
        .optional()
        .describe('Mandatory for Test, Twoway, and Unicast.'),
      messageType: z.enum(['Test', 'BroadcastMessage', 'Twoway', 'Unicast']).default('Unicast'),
      referenceId: z.string().nullable().optional(),
      autoSubscribe: z.boolean().default(false).optional(),
      mediaDetails: mediaDetailsSchema.describe('Required for MMS with valid mediaPath array.'),
      channelType: z.enum(['SMS', 'MMS', 'WHATSAPP']).default('SMS').optional(),
      fallbackMessage: z
        .object({ from: z.string().optional(), message: z.string(), channelType: z.string() })
        .nullable()
        .optional(),
      dryRun: z.boolean().optional(),
    }),
    estimateCredits: (args) => {
      if (args.dryRun) return 0;
      const count =
        args.subscriberMobileNo && args.subscriberMobileNo.length > 0
          ? args.subscriberMobileNo.length
          : Math.max(1, args.groupId?.length || 1);
      return channelCreditCost(args.channelType, count);
    },
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId =
        args.groupId && args.groupId.length > 0
          ? args.groupId.map((g) => resolveGroupId(g, ctx.tenant.pbt_default_group_id))
          : [resolveGroupId(undefined, ctx.tenant.pbt_default_group_id)];
      const normalizedNumbers = args.subscriberMobileNo
        ? args.subscriberMobileNo.map((n) => n.replace(/\D/g, '')).filter(Boolean)
        : args.subscriberMobileNo;
      if (['Test', 'Twoway', 'Unicast'].includes(args.messageType) && (!normalizedNumbers || normalizedNumbers.length === 0)) {
        throw new Error(`subscriberMobileNo is mandatory when messageType is "${args.messageType}" (ms.1029).`);
      }
      if (args.channelType === 'WHATSAPP' && !args.templateId) {
        throw new Error('templateId is mandatory when channelType is "WHATSAPP".');
      }
      const { dryRun, orgunitId: _o, ...rest } = args;
      const body = {
        ...rest,
        groupId,
        message: rest.message ?? '',
        subscriberMobileNo: normalizedNumbers,
      };
      const estCredits = channelCreditCost(args.channelType, normalizedNumbers?.length || groupId.length);
      if (dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/messages', { orgunitId, body }, { estimatedCredits: estCredits });
      return ctx.client.request({ method: 'POST', path: `/orgunit/${encodeURIComponent(orgunitId)}/messages`, body });
    },
  }),

  defineTool({
    name: 'pbt_upload_media_file',
    title: 'Upload MMS / WhatsApp Media',
    module: 'messages',
    minPlan: 'starter',
    summary: 'Upload JPG/PNG/GIF/MP4/MP3/PDF media for MMS or WhatsApp templates.',
    description:
      'Enforces PBT limits: MMS US 950 KB, Canada 750 KB, WhatsApp 15 MB. Returns mediaDetails.mediaPath to attach to messages or templates.',
    pbtEndpoint: '/orgunit/{orgunitId}/messages/file',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Upload an image for an MMS broadcast'],
    defaultArgs: { fileName: 'promo.png', fileContentBase64: 'iVBORw0KGgo=', mimeType: 'image/png', usedForWhatsapp: false, dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      filePath: z.string().optional(),
      fileContentBase64: z.string().optional(),
      fileName: z.string().default('media.png').optional(),
      mimeType: z.string().default('image/png').optional(),
      usedForWhatsapp: z.boolean().default(false).optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      validateMediaSizeIfBase64(args.fileContentBase64, Boolean(args.usedForWhatsapp));
      if (args.dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/messages/file', { orgunitId, fileName: args.fileName, usedForWhatsapp: args.usedForWhatsapp });
      return ctx.client.request({
        method: 'POST',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/messages/file`,
        query: args.usedForWhatsapp ? { UsedFor: 'whatsapp' } : undefined,
        formFile: { fieldName: 'value.file', filePath: args.filePath, fileContentBase64: args.fileContentBase64, fileName: args.fileName, mimeType: args.mimeType },
      });
    },
  }),

  defineTool({
    name: 'pbt_upload_segment_message_file',
    title: 'Upload Segment Send CSV',
    module: 'messages',
    minPlan: 'starter',
    summary: 'Upload a CSV of target subscribers for a one-off segment broadcast.',
    description: 'Auto-subscribes numbers not yet in the group. Returns fileName, url, and subscriber count.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/messages/segment/file',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Upload a CSV for a targeted group message'],
    defaultArgs: { fileName: 'targets.csv', fileContentBase64: Buffer.from('mobileNo\n12145550101\n').toString('base64'), mimeType: 'text/csv', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      filePath: z.string().optional(),
      fileContentBase64: z.string().optional(),
      fileName: z.string().default('segment.csv').optional(),
      mimeType: z.string().default('text/csv').optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      if (args.dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/groups/{groupId}/messages/segment/file', { orgunitId, groupId, fileName: args.fileName });
      return ctx.client.request({
        method: 'POST',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/messages/segment/file`,
        formFile: { fieldName: 'subscriberFile.file', filePath: args.filePath, fileContentBase64: args.fileContentBase64, fileName: args.fileName, mimeType: args.mimeType },
      });
    },
  }),

  defineTool({
    name: 'pbt_send_segment_message',
    title: 'Send Message to Segment',
    module: 'messages',
    minPlan: 'starter',
    summary: 'Send SMS/MMS/WhatsApp to a subset of a group (CSV URL > listIds > numbers).',
    description:
      'Precedence: segmentSubscriberFileUrl overrides listIds and subscriberNumbers; listIds overrides subscriberNumbers. Supports dryRun and credit estimation.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/messages/segment',
    httpMethod: 'POST',
    riskLevel: 'high',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: '1 SMS / 3 MMS / WA wallet',
    supportsDryRun: true,
    examplePrompts: ['Send a segment SMS to Spring Donors list'],
    defaultArgs: {
      message: 'Special update for our Spring Donors!',
      type: 'BroadcastMessage',
      channelType: 'SMS',
      subscriberNumbers: ['12145550101', '12145550102'],
      dryRun: true,
    },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      from: z.string().optional(),
      message: z.string(),
      templateId: z.string().nullable().optional(),
      type: z.literal('BroadcastMessage').default('BroadcastMessage').optional(),
      mediaDetails: mediaDetailsSchema,
      referenceId: z.string().nullable().optional(),
      subscriberNumbers: z.array(z.string()).max(config.maxMessagesPerRequest).nullable().optional(),
      segmentSubscriberFileUrl: z.string().nullable().optional(),
      listIds: z.array(z.union([z.string(), z.record(z.unknown())])).nullable().optional(),
      channelType: z.enum(['SMS', 'MMS', 'WHATSAPP']).default('SMS').optional(),
      fallbackMessage: z
        .object({ from: z.string().optional(), message: z.string(), channelType: z.string() })
        .nullable()
        .optional(),
      dryRun: z.boolean().optional(),
    }),
    estimateCredits: (args) => {
      if (args.dryRun) return 0;
      const count = args.subscriberNumbers?.length || args.listIds?.length || 1;
      return channelCreditCost(args.channelType, count);
    },
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      const { dryRun, orgunitId: _o, groupId: _g, ...body } = args;
      const precedence = body.segmentSubscriberFileUrl
        ? 'segmentSubscriberFileUrl'
        : body.listIds && body.listIds.length > 0
          ? 'listIds'
          : 'subscriberNumbers';
      const estCredits = channelCreditCost(args.channelType, args.subscriberNumbers?.length || args.listIds?.length || 1);
      if (dryRun) {
        return dryRunPreview('POST /orgunit/{orgunitId}/groups/{groupId}/messages/segment', { orgunitId, groupId, body }, { audiencePrecedenceWinner: precedence, estimatedCredits: estCredits });
      }
      return ctx.client.request({
        method: 'POST',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/messages/segment`,
        body,
      });
    },
  }),

  // --- CONVERSATIONS ---
  defineTool({
    name: 'pbt_get_unread_subscribers',
    title: 'Get Unread Subscribers',
    module: 'conversations',
    minPlan: 'starter',
    summary: 'List subscribers with unread two-way messages and latest message preview.',
    description: 'Returns unread conversations in the orgunit, optionally filtered by groupId, groupType (all/whatsapp), search, and sortOrder.',
    pbtEndpoint: '/orgunit/{orgunitId}/subscribers',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['Who has unread messages right now?', 'Show unread WhatsApp conversations'],
    defaultArgs: { filter: 'Unread', groupType: 'all', sortOrder: 'newest', pageNumber: 1, pageSize: 25 },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      filter: z.literal('Unread').default('Unread').optional(),
      groupId: z.string().optional(),
      groupType: z.enum(['all', 'whatsapp']).default('all').optional(),
      search: z.string().optional(),
      sortOrder: z.enum(['newest', 'oldest']).default('newest').optional(),
      pageNumber: z.number().int().min(1).default(1).optional(),
      pageSize: z.number().int().min(1).max(1000).default(10).optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      return ctx.client.request({
        method: 'GET',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/subscribers`,
        query: {
          filter: 'Unread',
          groupId: args.groupId,
          groupType: args.groupType ?? 'all',
          search: args.search,
          sortOrder: args.sortOrder ?? 'newest',
          pageNumber: args.pageNumber ?? 1,
          pageSize: args.pageSize ?? 10,
        },
      });
    },
  }),

  defineTool({
    name: 'pbt_get_subscriber_conversations',
    title: 'Get Subscriber Conversations',
    module: 'conversations',
    minPlan: 'starter',
    summary: 'Read 2-month inbound/outbound message history for a subscriber.',
    description: 'Returns inbound and outbound messages exchanged with one mobileNo (newest first, last 2 months only).',
    pbtEndpoint: '/orgunit/{orgunitId}/subscribers/{mobileNo}/conversations',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['Show conversation history with 12145550102'],
    defaultArgs: { mobileNo: '12145550102', pageNumber: 1, pageSize: 15 },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      mobileNo: z.string().min(7).describe('Mobile number including country code (e.g. 12144949678).'),
      groupId: z.string().optional(),
      groupType: z.enum(['all', 'whatsapp']).default('all').optional(),
      pageNumber: z.number().int().min(1).default(1).optional(),
      pageSize: z.number().int().min(1).max(1000).default(10).optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      return ctx.client.request({
        method: 'GET',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/subscribers/${encodeURIComponent(args.mobileNo)}/conversations`,
        query: {
          groupId: args.groupId,
          groupType: args.groupType ?? 'all',
          pageNumber: args.pageNumber ?? 1,
          pageSize: args.pageSize ?? 10,
        },
      });
    },
  }),

  // --- SHORT URL ---
  defineTool({
    name: 'pbt_create_short_url',
    title: 'Create Short URL',
    module: 'short_url',
    minPlan: 'pro',
    summary: 'Shorten a long URL to save SMS characters and track clicks.',
    description: 'Set overwrite=true to generate a fresh short URL; otherwise returns the previously created one. Requires Short URL enabled in PBT settings (sc.1010).',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/shortUrls',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Shorten https://example.com/spring-event-registration'],
    defaultArgs: { longUrl: 'https://example.com/spring-event-registration', overwrite: false, dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      longUrl: z.string().url(),
      overwrite: z.boolean().default(false).optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      const body = { longUrl: args.longUrl, overwrite: Boolean(args.overwrite) };
      if (args.dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/groups/{groupId}/shortUrls', { orgunitId, groupId, body });
      return ctx.client.request({ method: 'POST', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/shortUrls`, body });
    },
  }),

  // --- LOOK-UP ---
  defineTool({
    name: 'pbt_lookup_phone_numbers',
    title: 'Carrier & Line-Type Look-up',
    module: 'lookup',
    minPlan: 'pro',
    summary: 'Validate up to 10 phone numbers and identify mobile carriers.',
    description: 'Verifies whether each number is a valid mobile cell number or landline and returns carrier info. Enforces PBT max 10 numbers per call.',
    pbtEndpoint: '/phonenumbers',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (API tier)',
    examplePrompts: ['Check if 12145550101 and 12145550000 are valid mobile numbers'],
    defaultArgs: { numbers: ['12145550101', '12145550000'], type: 'carrier' },
    inputSchema: z.object({
      numbers: z
        .array(z.string().min(7))
        .min(1)
        .max(config.maxLookupPhoneNumbers, `PBT allows a maximum of ${config.maxLookupPhoneNumbers} phone numbers per lookup call.`),
      type: z.string().default('carrier').optional(),
    }),
    handler: async (args, ctx) =>
      ctx.client.request({
        method: 'GET',
        path: '/phonenumbers',
        query: {
          numbers: args.numbers.map((n) => n.replace(/\D/g, '')).filter(Boolean),
          type: args.type ?? 'carrier',
        },
      }),
  }),

  // --- REPORTS ---
  defineTool({
    name: 'pbt_get_message_reports',
    title: 'Get Message Reports',
    module: 'reports',
    minPlan: 'pro',
    summary: 'Generate inbound/outbound message delivery reports (max 2-month window).',
    description: 'Enforces PBT max 2-month window between fromDate and toDate. Filters by groupIds, messageTypes, and timeZoneOffset.',
    pbtEndpoint: '/reports/message-reports',
    httpMethod: 'POST',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['Show broadcast and two-way message report for the last 30 days'],
    defaultArgs: {
      groupIds: ['grp-announcements-001'],
      messageTypes: ['Broadcast', 'TwoWay'],
      fromDate: new Date(Date.now() - 1000 * 60 * 60 * 24 * 14).toISOString().slice(0, 10),
      toDate: new Date().toISOString().slice(0, 10),
      pageNumber: 1,
      pageSize: 10,
      timeZoneOffset: '-06:00',
    },
    inputSchema: z.object({
      groupIds: z.array(z.string()).optional(),
      messageTypes: z
        .array(
          z.enum([
            'SystemMessage', 'ScheduledBroadcast', 'StopResponse', 'HelpResponse',
            'OptInResponse', 'BroadcastTest', 'StopAllResponse', 'KeywordResponse',
            'Deact', 'Notification', 'Unicast', 'AutoResponse', 'Broadcast',
            'TwoWay', 'Twoway', 'Keyword', 'ReservedKeyword', 'AiAutoResponse', 'DripMessage',
          ])
        )
        .optional(),
      pageNumber: z.number().int().min(1).default(1).optional(),
      pageSize: z.number().int().min(1).max(1000).default(10).optional(),
      fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format.'),
      toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format.'),
      timeZoneOffset: z.string().default('+00:00').optional(),
    }),
    handler: async (args, ctx) => {
      validateTwoMonthWindow(args.fromDate, args.toDate);
      const groupIds =
        args.groupIds && args.groupIds.length > 0
          ? args.groupIds
          : [resolveGroupId(undefined, ctx.tenant.pbt_default_group_id)];
      return ctx.client.request({
        method: 'POST',
        path: '/reports/message-reports',
        body: { ...args, groupIds, timeZoneOffset: args.timeZoneOffset || '+00:00' },
      });
    },
  }),

  // --- WEBHOOKS ---
  defineTool({
    name: 'pbt_get_notification_settings',
    title: 'Get Webhook Notification Settings',
    module: 'webhooks',
    minPlan: 'enterprise',
    summary: 'Inspect Inbound Callback, Status, and Short URL webhook settings for a group.',
    description: 'Returns enabled flags and configured webhook endpoints/auth types (none, basic, oauth).',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/notification-url',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['Show webhook notification settings for our main group'],
    defaultArgs: {},
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      return ctx.client.request({ method: 'GET', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/notification-url` });
    },
  }),

  defineTool({
    name: 'pbt_update_notification_settings',
    title: 'Update Webhook Notification Settings',
    module: 'webhooks',
    minPlan: 'enterprise',
    summary: 'Configure Callback, Status, and Short URL webhooks (none/basic/oauth).',
    description:
      'Patches webhook URL settings. WARNING: An invalid Status URL called 200 times gets blacklisted by PBT and requires support@poweredbytext.com to unblock.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/notification-url',
    httpMethod: 'PATCH',
    riskLevel: 'high',
    readOnly: false,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Preview updating webhook callback and status URLs'],
    defaultArgs: {
      callbackUrlEnabled: true,
      statusUrlEnabled: true,
      personalUrlEnabled: false,
      callbackUrlSettings: [{ url: 'https://example.com/webhooks/pbt/inbound', authenticationType: 'none' }],
      statusUrlSettings: [{ url: 'https://example.com/webhooks/pbt/status', authenticationType: 'none' }],
      dryRun: true,
    },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      callbackUrlEnabled: z.boolean().optional(),
      statusUrlEnabled: z.boolean().optional(),
      personalUrlEnabled: z.boolean().optional(),
      callbackUrlSettings: z.array(z.record(z.unknown())).nullable().optional(),
      statusUrlSettings: z.array(z.record(z.unknown())).nullable().optional(),
      personalUrlSettings: z.array(z.record(z.unknown())).nullable().optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      const { dryRun, orgunitId: _o, groupId: _g, ...body } = args;
      if (dryRun) return dryRunPreview('PATCH /orgunit/{orgunitId}/groups/{groupId}/notification-url', { orgunitId, groupId, body });
      return ctx.client.request({ method: 'PATCH', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/notification-url`, body });
    },
  }),

  defineTool({
    name: 'pbt_get_webhook_events',
    title: 'Inspect Received Webhook Events',
    module: 'webhooks',
    minPlan: 'enterprise',
    summary: 'Read recent Inbound, Status, and Short URL events logged by this server.',
    description: 'Reads live events received at /webhooks/pbt/inbound, /webhooks/pbt/status, and /webhooks/pbt/short-url.',
    pbtEndpoint: '/webhooks/pbt/{eventType}',
    httpMethod: 'LOCAL',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['Show recent delivery status webhooks', 'Check latest inbound webhook payloads'],
    defaultArgs: { limit: 20 },
    inputSchema: z.object({
      eventType: z.enum(['inbound', 'status', 'short_url']).optional(),
      limit: z.number().int().min(1).max(100).default(20).optional(),
    }),
    handler: async (args, ctx) => ({
      events: ctx.getRecentWebhookEvents(args.limit ?? 20, args.eventType),
    }),
  }),

  // --- DIAGNOSTICS & CONTEXT ---
  defineTool({
    name: 'pbt_explain_status_or_error_code',
    title: 'Explain PBT Status / Error Code',
    module: 'diagnostics',
    minPlan: 'free',
    summary: 'Decode any PBT delivery status code (1600–2400) or API error code (g.*, ge.*, li.*, sc.*).',
    description: 'Returns official API description, UI description, retryability, and required action plus compliance guidance.',
    pbtEndpoint: 'local://pbt-codes',
    httpMethod: 'LOCAL',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['What does status code 1818 mean?', 'How do I fix error sc.1010?'],
    defaultArgs: { code: '1818' },
    inputSchema: z.object({
      code: z.string().min(1).describe('PBT delivery status code (e.g. 1600, 1711, 1818) or error code (e.g. sc.1010, li.1012).'),
      includeCompliance: z.boolean().default(false).optional(),
    }),
    handler: async (args) => ({
      ...explainPbtCode(args.code),
      ...(args.includeCompliance ? { compliance: PBT_COMPLIANCE_SUMMARY } : {}),
    }),
  }),

  defineTool({
    name: 'pbt_get_my_capabilities',
    title: 'Get My Tool Cards & Entitlements',
    module: 'diagnostics',
    minPlan: 'free',
    summary: 'Return this tenant’s active plan, credit balance, and AI-ready Tool Cards.',
    description: 'Gives any connected AI agent/chatbot full context of which PBT tools it is permitted to call, cost, risk level, and locked upgrades.',
    pbtEndpoint: 'local://capabilities',
    httpMethod: 'LOCAL',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['What PBT capabilities do I have access to?', 'Show my credit balance and plan'],
    defaultArgs: {},
    inputSchema: z.object({}),
    handler: async (_args, ctx) => ctx.getCapabilityCards(),
  }),
];
