import { z } from 'zod';
import { config } from '../../config.js';
import {
  addressSchema,
  defineTool,
  dryRunPreview,
  resolveGroupId,
  resolveOrgunitId,
} from '../helpers.js';
import type { ToolDefinition } from '../types.js';

export const peopleTools: ToolDefinition[] = [
  // --- CONTACTS ---
  defineTool({
    name: 'pbt_list_contacts',
    title: 'List Contacts',
    module: 'contacts',
    minPlan: 'starter',
    summary: 'Search and paginate contact profiles in an orgunit.',
    description: 'Calls GET /orgunit/{orgunitId}/contact (singular path) to retrieve contact details usable for merge variables like {{fname}}.',
    pbtEndpoint: '/orgunit/{orgunitId}/contact',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['List all contacts', 'Search contacts for Matthew'],
    defaultArgs: { pageNumber: 1, pageSize: 10, mobileCountryCode: 'US' },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      startsWith: z.string().optional(),
      search: z.string().optional(),
      mobileCountryCode: z.string().default('US').optional(),
      pageNumber: z.number().int().min(1).default(1).optional(),
      pageSize: z.number().int().min(1).max(1000).default(10).optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      return ctx.client.request({
        method: 'GET',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/contact`,
        query: {
          startsWith: args.startsWith,
          search: args.search,
          mobileCountryCode: args.mobileCountryCode ?? 'US',
          pageNumber: args.pageNumber ?? 1,
          pageSize: args.pageSize ?? 10,
        },
      });
    },
  }),

  defineTool({
    name: 'pbt_add_contact',
    title: 'Add Contact',
    module: 'contacts',
    minPlan: 'starter',
    summary: 'Create a new contact record associated with a mobile number.',
    description: 'Adds a person contact record with name, mobileNo, email, address, imageUrl, and customParams.',
    pbtEndpoint: '/orgunit/{orgunitId}/contacts',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Add contact Maya Rivera with phone 12145550155'],
    defaultArgs: { firstName: 'Maya', lastName: 'Rivera', mobileNo: '12145550155', email: 'maya@example.com', region: 'US', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      firstName: z.string().nullable().optional(),
      lastName: z.string().nullable().optional(),
      gender: z.string().nullable().optional(),
      age: z.number().int().optional(),
      mobileNo: z.string().min(7),
      address: addressSchema.optional(),
      region: z.string().nullable().optional(),
      imageUrl: z.string().nullable().optional(),
      email: z.string().nullable().optional(),
      customParams: z.array(z.record(z.unknown())).nullable().optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const { dryRun, orgunitId: _o, ...rest } = args;
      const body = { ...rest, mobileNo: rest.mobileNo.replace(/\D/g, '') };
      if (dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/contacts', { orgunitId, body });
      return ctx.client.request({ method: 'POST', path: `/orgunit/${encodeURIComponent(orgunitId)}/contacts`, body });
    },
  }),

  defineTool({
    name: 'pbt_update_contact',
    title: 'Update Contact (Full Replace)',
    module: 'contacts',
    minPlan: 'starter',
    summary: 'Replace contact details in an orgunit (omitted fields are cleared by PBT).',
    description:
      'IMPORTANT PBT behavior: omitted fields will NOT keep existing values! Always fetch the contact first via pbt_list_contacts and pass every field you want to retain. Pass customParams: [] to clear custom params.',
    pbtEndpoint: '/orgunit/{orgunitId}/contacts/{contactId}',
    httpMethod: 'PUT',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Update contact cnt-001 email while keeping existing fields'],
    defaultArgs: { contactId: 'cnt-001', firstName: 'Matthew', lastName: 'Carter', mobileNo: '12145550101', email: 'matthew.new@example.com', region: 'US', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      contactId: z.string().min(1),
      firstName: z.string().nullable().optional(),
      lastName: z.string().nullable().optional(),
      gender: z.string().nullable().optional(),
      age: z.number().int().optional(),
      mobileNo: z.string().min(7),
      address: addressSchema.optional(),
      region: z.string().nullable().optional(),
      imageUrl: z.string().nullable().optional(),
      customParams: z.array(z.record(z.unknown())).nullable().optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const { dryRun, orgunitId: _o, contactId, ...body } = args;
      if (dryRun) return dryRunPreview('PUT /orgunit/{orgunitId}/contacts/{contactId}', { orgunitId, contactId, body });
      return ctx.client.request({ method: 'PUT', path: `/orgunit/${encodeURIComponent(orgunitId)}/contacts/${encodeURIComponent(contactId)}`, body });
    },
  }),

  defineTool({
    name: 'pbt_upload_contact_image',
    title: 'Upload Contact Image',
    module: 'contacts',
    minPlan: 'starter',
    summary: 'Upload an image file to get an imageUrl for Add/Update Contact.',
    description: 'Uploads binary image (via local filePath or base64 content) using multipart/form-data.',
    pbtEndpoint: '/orgunit/{orgunitId}/contacts-image',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Upload a contact avatar image'],
    defaultArgs: { fileName: 'avatar.png', fileContentBase64: 'iVBORw0KGgo=', mimeType: 'image/png', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      filePath: z.string().optional(),
      fileContentBase64: z.string().optional(),
      fileName: z.string().default('avatar.png').optional(),
      mimeType: z.string().default('image/png').optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      if (args.dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/contacts-image', { orgunitId, fileName: args.fileName });
      return ctx.client.request({
        method: 'POST',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/contacts-image`,
        formFile: { fieldName: 'file', filePath: args.filePath, fileContentBase64: args.fileContentBase64, fileName: args.fileName, mimeType: args.mimeType },
      });
    },
  }),

  // --- SUBSCRIBERS ---
  defineTool({
    name: 'pbt_list_subscribers',
    title: 'List Group Subscribers',
    module: 'subscribers',
    minPlan: 'starter',
    summary: 'List paginated subscribers (active/inactive/pending) inside a group.',
    description: 'Retrieves subscribers for a specific group with optional search and startsWith filters.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/subscribers',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['List subscribers in General Announcements'],
    defaultArgs: { pageNumber: 1, pageSize: 10 },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      startsWith: z.string().optional(),
      search: z.string().optional(),
      pageNumber: z.number().int().min(1).default(1).optional(),
      pageSize: z.number().int().min(1).max(1000).default(10).optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      return ctx.client.request({
        method: 'GET',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/subscribers`,
        query: { startsWith: args.startsWith, search: args.search, pageNumber: args.pageNumber ?? 1, pageSize: args.pageSize ?? 10 },
      });
    },
  }),

  defineTool({
    name: 'pbt_add_subscriber',
    title: 'Add Subscriber to Group',
    module: 'subscribers',
    minPlan: 'starter',
    summary: 'Opt in and add a single mobile number to a group.',
    description: 'Adds a subscriber (system-initiated opt-in) to a specific group. Compliance messaging applies automatically.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/subscribers',
    httpMethod: 'POST',
    riskLevel: 'high',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (opt-in SMS may apply)',
    supportsDryRun: true,
    examplePrompts: ['Add 12145550188 to our General Announcements group'],
    defaultArgs: { firstName: 'Elena', lastName: 'Gomez', mobileNo: '12145550188', mobileCountryCode: 'US', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      firstName: z.string().nullable().optional(),
      lastName: z.string().nullable().optional(),
      mobileNo: z.string().min(7),
      imageUrl: z.string().nullable().optional(),
      gender: z.string().nullable().optional(),
      address: addressSchema.optional(),
      relations: z.array(z.record(z.unknown())).nullable().optional(),
      mobileCountryCode: z.string().nullable().default('US').optional(),
      age: z.number().int().nullable().optional(),
      properties: z.array(z.record(z.unknown())).nullable().optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      const { dryRun, orgunitId: _o, groupId: _g, ...rest } = args;
      const body = { ...rest, mobileNo: rest.mobileNo.replace(/\D/g, '') };
      if (dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/groups/{groupId}/subscribers', { orgunitId, groupId, body });
      return ctx.client.request({ method: 'POST', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/subscribers`, body });
    },
  }),

  defineTool({
    name: 'pbt_remove_subscriber',
    title: 'Remove Subscriber from Group',
    module: 'subscribers',
    minPlan: 'starter',
    summary: 'Opt out / remove a mobile number from a specific group.',
    description: 'Removes a subscriber from the given group without affecting other groups or orgunits.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/subscribers/{mobileNo}',
    httpMethod: 'DELETE',
    riskLevel: 'destructive',
    readOnly: false,
    destructive: true,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Remove 12145550103 from our main group'],
    defaultArgs: { mobileNo: '12145550103', dryRun: true },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      mobileNo: z.string().min(7),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      if (args.dryRun) return dryRunPreview('DELETE /orgunit/{orgunitId}/groups/{groupId}/subscribers/{mobileNo}', { orgunitId, groupId, mobileNo: args.mobileNo });
      return ctx.client.request({ method: 'DELETE', path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/subscribers/${encodeURIComponent(args.mobileNo)}` });
    },
  }),

  defineTool({
    name: 'pbt_batch_add_pending_subscribers',
    title: 'Batch Add Pending Subscribers',
    module: 'subscribers',
    minPlan: 'starter',
    summary: 'Batch import subscribers (up to 1000) in Pending state with deferred compliance.',
    description:
      'Adds multiple subscribers in a Pending state. Compliance notifications are deferred until a message send is triggered.',
    pbtEndpoint: '/orgunit/{orgunitId}/groups/{groupId}/subscribers/batch',
    httpMethod: 'POST',
    riskLevel: 'high',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free on import (compliance sent on trigger)',
    supportsDryRun: true,
    examplePrompts: ['Batch import two pending subscribers into our group'],
    defaultArgs: {
      subscribers: [
        { firstName: 'John', lastName: 'Doe', mobileNo: '12145550171', email: 'john@example.com', mobileCountryCode: 'US' },
        { firstName: 'Jane', lastName: 'Smith', mobileNo: '12145550172', email: 'jane@example.com', mobileCountryCode: 'US' },
      ],
      dryRun: true,
    },
    inputSchema: z.object({
      orgunitId: z.string().optional(),
      groupId: z.string().optional(),
      subscribers: z
        .array(
          z.object({
            firstName: z.string().nullable().optional(),
            lastName: z.string().nullable().optional(),
            mobileNo: z.string().min(7),
            imageUrl: z.string().nullable().optional(),
            email: z.string().nullable().optional(),
            gender: z.string().nullable().optional(),
            address: addressSchema.optional(),
            relations: z.array(z.record(z.unknown())).nullable().optional(),
            mobileCountryCode: z.string().default('US'),
            properties: z.array(z.record(z.unknown())).nullable().optional(),
          })
        )
        .min(1)
        .max(config.maxBatchSubscribers, `Maximum ${config.maxBatchSubscribers} subscribers allowed per batch (li.1012).`),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const orgunitId = resolveOrgunitId(args.orgunitId, ctx.tenant.pbt_default_orgunit_id);
      const groupId = resolveGroupId(args.groupId, ctx.tenant.pbt_default_group_id);
      if (args.dryRun) return dryRunPreview('POST /orgunit/{orgunitId}/groups/{groupId}/subscribers/batch', { orgunitId, groupId, count: args.subscribers.length });
      return ctx.client.request({
        method: 'POST',
        path: `/orgunit/${encodeURIComponent(orgunitId)}/groups/${encodeURIComponent(groupId)}/subscribers/batch`,
        body: args.subscribers,
      });
    },
  }),

  // --- SEGMENT LISTS ---
  defineTool({
    name: 'pbt_list_segment_lists',
    title: 'List Segment Lists',
    module: 'segment_lists',
    minPlan: 'pro',
    summary: 'List all reusable subscriber segment lists across the account.',
    description: `Calls GET ${config.segmentListsPrefix} (configurable via PBT_SEGMENT_LISTS_PREFIX; docs heading mentions /accounts/segment-lists while cURL uses /accounts/lists).`,
    pbtEndpoint: '/accounts/lists',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['List all segment lists in our account'],
    defaultArgs: { pageNumber: 1, pageSize: 10 },
    inputSchema: z.object({
      search: z.string().optional(),
      pageNumber: z.number().int().min(1).default(1),
      pageSize: z.number().int().min(1).max(1000).default(10),
    }),
    handler: async (args, ctx) =>
      ctx.client.request({
        method: 'GET',
        path: config.segmentListsPrefix,
        query: { search: args.search, pageNumber: args.pageNumber, pageSize: args.pageSize },
      }),
  }),

  defineTool({
    name: 'pbt_create_segment_list',
    title: 'Create Segment List',
    module: 'segment_lists',
    minPlan: 'pro',
    summary: 'Create an empty segment list or populate it from a CSV segmentUrl.',
    description: 'Creates a new targeted subscriber segment list across the account.',
    pbtEndpoint: '/accounts/lists',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Create a segment list called VIP Donors'],
    defaultArgs: { listName: 'VIP Donors', description: 'Recent campaign donors', dryRun: true },
    inputSchema: z.object({
      listName: z.string().min(1),
      description: z.string().nullable().optional(),
      segmentUrl: z.string().nullable().optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const { dryRun, ...body } = args;
      if (dryRun) return dryRunPreview(`POST ${config.segmentListsPrefix}`, body);
      return ctx.client.request({ method: 'POST', path: config.segmentListsPrefix, body });
    },
  }),

  defineTool({
    name: 'pbt_upload_segment_list_file',
    title: 'Upload Segment List CSV',
    module: 'segment_lists',
    minPlan: 'pro',
    summary: 'Upload a CSV file to obtain a hosted segmentUrl for Create Segment List.',
    description: 'Uploads a subscriber CSV file via multipart/form-data and returns fileurl.',
    pbtEndpoint: '/accounts/lists/file',
    httpMethod: 'POST',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Upload a CSV file to build a segment list'],
    defaultArgs: { fileName: 'donors.csv', fileContentBase64: Buffer.from('mobileNo,firstName\n12145550110,Jane\n').toString('base64'), mimeType: 'text/csv', dryRun: true },
    inputSchema: z.object({
      filePath: z.string().optional(),
      fileContentBase64: z.string().optional(),
      fileName: z.string().default('segment.csv').optional(),
      mimeType: z.string().default('text/csv').optional(),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      if (args.dryRun) return dryRunPreview(`POST ${config.segmentListsPrefix}/file`, { fileName: args.fileName });
      return ctx.client.request({
        method: 'POST',
        path: `${config.segmentListsPrefix}/file`,
        formFile: { fieldName: 'file', filePath: args.filePath, fileContentBase64: args.fileContentBase64, fileName: args.fileName, mimeType: args.mimeType },
      });
    },
  }),

  defineTool({
    name: 'pbt_list_segment_list_subscribers',
    title: 'List Segment List Subscribers',
    module: 'segment_lists',
    minPlan: 'pro',
    summary: 'View and search subscribers inside a specific segment list.',
    description: 'Retrieves paginated subscribers associated with a segment list.',
    pbtEndpoint: '/accounts/lists/{listId}/subscribers',
    httpMethod: 'GET',
    riskLevel: 'safe',
    readOnly: true,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    examplePrompts: ['List subscribers in segment list list-donors-001'],
    defaultArgs: { listId: 'list-donors-001', pageNumber: 1, pageSize: 10 },
    inputSchema: z.object({
      listId: z.string().min(1),
      search: z.string().optional(),
      pageNumber: z.number().int().min(1).default(1),
      pageSize: z.number().int().min(1).max(1000).default(10),
    }),
    handler: async (args, ctx) =>
      ctx.client.request({
        method: 'GET',
        path: `${config.segmentListsPrefix}/${encodeURIComponent(args.listId)}/subscribers`,
        query: { search: args.search, pageNumber: args.pageNumber, pageSize: args.pageSize },
      }),
  }),

  defineTool({
    name: 'pbt_add_segment_list_subscribers',
    title: 'Add Subscribers to Segment List',
    module: 'segment_lists',
    minPlan: 'pro',
    summary: 'Batch add subscribers to an existing segment list.',
    description: 'Adds one or more subscribers (max 1000 per call per li.1012) to a segment list.',
    pbtEndpoint: '/accounts/lists/{listId}/subscribers',
    httpMethod: 'PUT',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: false,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Add two subscribers to Spring Donors list'],
    defaultArgs: {
      listId: 'list-donors-001',
      subscribers: [{ subscriberNo: '12145550199', firstName: 'Taylor', lastName: 'Morgan', email: 'taylor@example.com', region: 'US' }],
      dryRun: true,
    },
    inputSchema: z.object({
      listId: z.string().min(1),
      subscribers: z
        .array(
          z.object({
            subscriberNo: z.string().min(7),
            firstName: z.string().nullable().optional(),
            lastName: z.string().nullable().optional(),
            email: z.string().nullable().optional(),
            imageUrl: z.string().nullable().optional(),
            region: z.string().default('US'),
          })
        )
        .min(1)
        .max(config.maxBatchSubscribers),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      if (args.dryRun) return dryRunPreview(`PUT ${config.segmentListsPrefix}/{listId}/subscribers`, { listId: args.listId, count: args.subscribers.length });
      return ctx.client.request({
        method: 'PUT',
        path: `${config.segmentListsPrefix}/${encodeURIComponent(args.listId)}/subscribers`,
        body: args.subscribers,
      });
    },
  }),

  defineTool({
    name: 'pbt_remove_segment_list_subscribers',
    title: 'Remove Subscribers from Segment List',
    module: 'segment_lists',
    minPlan: 'pro',
    summary: 'Remove one or more mobile numbers from a segment list.',
    description: 'Removes specified subscriberNos from the list and decrements TotalSubscribers.',
    pbtEndpoint: '/accounts/lists/{listId}/subscribers',
    httpMethod: 'DELETE',
    riskLevel: 'destructive',
    readOnly: false,
    destructive: true,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Remove 12145550101 from list-donors-001'],
    defaultArgs: { listId: 'list-donors-001', subscriberNos: ['12145550101'], dryRun: true },
    inputSchema: z.object({
      listId: z.string().min(1),
      subscriberNos: z.array(z.string().min(7)).min(1),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      if (args.dryRun) return dryRunPreview(`DELETE ${config.segmentListsPrefix}/{listId}/subscribers`, { listId: args.listId, subscriberNos: args.subscriberNos });
      return ctx.client.request({
        method: 'DELETE',
        path: `${config.segmentListsPrefix}/${encodeURIComponent(args.listId)}/subscribers`,
        body: { subscriberNos: args.subscriberNos },
      });
    },
  }),

  defineTool({
    name: 'pbt_update_segment_list_subscriber',
    title: 'Update Subscriber in Segment List',
    module: 'segment_lists',
    minPlan: 'pro',
    summary: 'Update profile metadata for a subscriber inside a segment list.',
    description: 'Updates firstName, lastName, email, imageUrl, and region for one subscriberNo in a list.',
    pbtEndpoint: '/accounts/lists/{listId}/subscribers/{subscriberNo}',
    httpMethod: 'PUT',
    riskLevel: 'moderate',
    readOnly: false,
    destructive: false,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Update email for subscriber 12145550101 in list-donors-001'],
    defaultArgs: { listId: 'list-donors-001', subscriberNo: '12145550101', firstName: 'Matthew', lastName: 'Carter', email: 'm.carter@example.com', region: 'US', dryRun: true },
    inputSchema: z.object({
      listId: z.string().min(1),
      subscriberNo: z.string().min(7),
      firstName: z.string().nullable().optional(),
      lastName: z.string().nullable().optional(),
      email: z.string().nullable().optional(),
      imageUrl: z.string().nullable().optional(),
      region: z.string().default('US'),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      const { dryRun, listId, subscriberNo, ...body } = args;
      if (dryRun) return dryRunPreview(`PUT ${config.segmentListsPrefix}/{listId}/subscribers/{subscriberNo}`, { listId, subscriberNo, body });
      return ctx.client.request({
        method: 'PUT',
        path: `${config.segmentListsPrefix}/${encodeURIComponent(listId)}/subscribers/${encodeURIComponent(subscriberNo)}`,
        body,
      });
    },
  }),

  defineTool({
    name: 'pbt_delete_segment_list',
    title: 'Delete Segment List',
    module: 'segment_lists',
    minPlan: 'pro',
    summary: 'Permanently delete a segment list and its subscriber associations.',
    description: 'Deletes the entire segment list container by listId.',
    pbtEndpoint: '/accounts/lists/{listId}',
    httpMethod: 'DELETE',
    riskLevel: 'destructive',
    readOnly: false,
    destructive: true,
    idempotent: true,
    creditCostLabel: 'Free (0 credits)',
    supportsDryRun: true,
    examplePrompts: ['Preview deleting segment list list-donors-001'],
    defaultArgs: { listId: 'list-donors-001', dryRun: true },
    inputSchema: z.object({
      listId: z.string().min(1),
      dryRun: z.boolean().optional(),
    }),
    handler: async (args, ctx) => {
      if (args.dryRun) return dryRunPreview(`DELETE ${config.segmentListsPrefix}/{listId}`, { listId: args.listId });
      return ctx.client.request({ method: 'DELETE', path: `${config.segmentListsPrefix}/${encodeURIComponent(args.listId)}` });
    },
  }),
];
