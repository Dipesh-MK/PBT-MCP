import crypto from 'node:crypto';
import { config } from '../config.js';
import type { TenantRecord } from '../tools/types.js';
import { PbtApiError, type PbtClient, type PbtRequestOptions } from './client.js';

interface MockTemplate {
  id: string;
  name: string;
  message: string;
  mediaDetails?: Record<string, unknown> | null;
  status: 'Active' | 'Pending';
  scope: 'account' | 'orgunit' | 'group';
  scopeId: string;
}

interface MockOrgunit {
  id: string;
  name: string;
  email: string;
  contactNo: string;
  imageURL: string | null;
  details: string | null;
  defaultOrgunit: boolean;
  address: { address1: string; state: string; postalCode: string; countryCode: string };
}

interface MockGroup {
  id: string;
  orgunitId: string;
  accountId: string;
  name: string;
  description: string | null;
  keywords: string[];
  tags: string[];
  users: string[];
  private: boolean;
  info: boolean;
  whatsapp: boolean;
  notificationMobileNos: string[];
  notificationEmails: string[];
  chatEnabled: boolean;
  autoReponse: boolean;
  autoResponseMessage: string;
  status: string;
  groupTrackingCode: string;
  communicationCodes: string[];
}

interface MockKeyword {
  name: string;
  onContact: string;
  notificationEmails: string[];
  notificationMobileNos: string[];
}

interface MockContact {
  id: string;
  orgunitId: string;
  firstName: string | null;
  lastName: string | null;
  gender: string | null;
  age: number | null;
  mobileNo: string;
  email: string | null;
  region: string | null;
  imageUrl: string | null;
  address: Record<string, unknown>;
  customParams: Array<Record<string, unknown>>;
}

interface MockSubscriber {
  id: string;
  firstName: string | null;
  lastName: string | null;
  mobileNo: string;
  email: string | null;
  gender: string | null;
  mobileCountryCode: string;
  status: 'Active' | 'Inactive' | 'Pending';
  age?: number | null;
  imageUrl?: string | null;
  address?: Record<string, unknown>;
  relations?: Array<Record<string, unknown>>;
  properties?: Array<Record<string, unknown>>;
}

interface MockSegmentList {
  id: string;
  listName: string;
  description: string | null;
  status: 'Completed' | 'Processing';
  totalSubscribers: number;
  subscribers: Array<{
    subscriberNo: string;
    firstName: string | null;
    lastName: string | null;
    email: string | null;
    imageUrl: string | null;
    region: string;
  }>;
}

interface MockMessageLog {
  id: string;
  groupId: string;
  orgunitId: string;
  subscriberNo: string;
  direction: 'Inbound' | 'Outbound';
  messageType: string;
  channelType: string;
  message: string;
  statusCode: string;
  timestamp: string;
  referenceId?: string;
}

export class MockPbtClient implements PbtClient {
  readonly mode = 'mock' as const;

  private readonly accountId: string;
  private readonly orgunits: MockOrgunit[];
  private readonly groups: MockGroup[];
  private readonly templates: MockTemplate[];
  private readonly keywordsByGroup = new Map<string, MockKeyword[]>();
  private readonly contacts: MockContact[];
  private readonly subscribersByGroup = new Map<string, MockSubscriber[]>();
  private readonly segmentLists: MockSegmentList[];
  private readonly notificationSettings = new Map<string, Record<string, unknown>>();
  private readonly messages: MockMessageLog[];
  private readonly users: Array<Record<string, unknown>>;
  private readonly shortUrls = new Map<string, string>();

  constructor(tenant: TenantRecord) {
    this.accountId = tenant.pbt_account_id || 'acc-demo-001';
    const defaultOrgId = tenant.pbt_default_orgunit_id || 'org-north-001';
    const defaultGroupId = tenant.pbt_default_group_id || 'grp-announcements-001';

    this.orgunits = [
      {
        id: defaultOrgId,
        name: 'MyBrand North',
        email: 'north@example.com',
        contactNo: '12145550100',
        imageURL: null,
        details: 'Primary flagship brand / campus',
        defaultOrgunit: true,
        address: { address1: '100 Main St', state: 'Texas', postalCode: '75201', countryCode: 'US' },
      },
      {
        id: 'org-south-002',
        name: 'MyBrand South',
        email: 'south@example.com',
        contactNo: '12145550200',
        imageURL: null,
        details: 'Secondary regional brand',
        defaultOrgunit: false,
        address: { address1: '500 Oak Ave', state: 'Texas', postalCode: '78701', countryCode: 'US' },
      },
    ];

    this.users = [
      { id: 'usr-admin-001', email: 'admin@poweredbytext-demo.com', firstName: 'Alex', lastName: 'Rivera', phoneNumber: '12145550901', role: 'AccountAdmin', status: 'Active', orgunitIds: [defaultOrgId, 'org-south-002'] },
      { id: 'usr-mgr-002', email: 'maya@poweredbytext-demo.com', firstName: 'Maya', lastName: 'Patel', phoneNumber: '12145550902', role: 'GroupLeader', status: 'Active', orgunitIds: [defaultOrgId] },
      { id: 'usr-ops-003', email: 'jordan@poweredbytext-demo.com', firstName: 'Jordan', lastName: 'Kim', phoneNumber: '12145550903', role: 'Operator', status: 'Active', orgunitIds: ['org-south-002'] },
    ];

    this.groups = [
      {
        id: defaultGroupId,
        orgunitId: defaultOrgId,
        accountId: this.accountId,
        name: 'General Announcements',
        description: 'Primary SMS/MMS broadcast list',
        keywords: ['JOIN', 'NEWS'],
        tags: ['primary', 'public'],
        users: ['usr-admin-001', 'usr-mgr-002'],
        private: false,
        info: false,
        whatsapp: false,
        notificationMobileNos: ['12145550901'],
        notificationEmails: ['admin@poweredbytext-demo.com'],
        chatEnabled: true,
        autoReponse: true,
        autoResponseMessage: 'Thanks for texting us! A team member will reply shortly.',
        status: 'Active',
        groupTrackingCode: 'GRP-ANN-01',
        communicationCodes: ['54321', '12145550199'],
      },
      {
        id: 'grp-promos-002',
        orgunitId: defaultOrgId,
        accountId: this.accountId,
        name: 'VIP Offers',
        description: 'Promotional MMS & flash sale alerts',
        keywords: ['VIP'],
        tags: ['promo'],
        users: ['usr-mgr-002'],
        private: false,
        info: false,
        whatsapp: false,
        notificationMobileNos: [],
        notificationEmails: ['maya@poweredbytext-demo.com'],
        chatEnabled: true,
        autoReponse: false,
        autoResponseMessage: '',
        status: 'Active',
        groupTrackingCode: 'GRP-VIP-02',
        communicationCodes: ['54321'],
      },
      {
        id: 'grp-info-003',
        orgunitId: defaultOrgId,
        accountId: this.accountId,
        name: 'Hours & Directions (INFO)',
        description: 'Information-only keyword group (no subscribers)',
        keywords: ['HOURS'],
        tags: ['info'],
        users: ['usr-admin-001'],
        private: false,
        info: true,
        whatsapp: false,
        notificationMobileNos: [],
        notificationEmails: [],
        chatEnabled: false,
        autoReponse: false,
        autoResponseMessage: '',
        status: 'Active',
        groupTrackingCode: 'GRP-INFO-03',
        communicationCodes: ['54321'],
      },
      {
        id: 'grp-wa-004',
        orgunitId: defaultOrgId,
        accountId: this.accountId,
        name: 'WhatsApp Updates',
        description: 'Dedicated WhatsApp template broadcast group',
        keywords: ['WAJOIN'],
        tags: ['whatsapp'],
        users: ['usr-admin-001'],
        private: false,
        info: false,
        whatsapp: true,
        notificationMobileNos: [],
        notificationEmails: [],
        chatEnabled: true,
        autoReponse: false,
        autoResponseMessage: '',
        status: 'Active',
        groupTrackingCode: 'GRP-WA-04',
        communicationCodes: ['12145550188'],
      },
    ];

    this.templates = [
      { id: 'tpl-acc-001', name: 'Global Welcome', message: 'Hey {FirstName}, welcome aboard! Reply STOP to opt out.', status: 'Active', scope: 'account', scopeId: this.accountId },
      { id: 'tpl-org-001', name: 'North Brand Reminder', message: 'Hi {FirstName}, reminder from MyBrand North: event starts at 6 PM!', status: 'Active', scope: 'orgunit', scopeId: defaultOrgId },
      { id: 'tpl-grp-001', name: 'Weekly Update', message: 'This week at General Announcements: check out our latest news {ShortUrl}', status: 'Active', scope: 'group', scopeId: defaultGroupId },
      { id: 'tpl-wa-001', name: 'WA Order Update', message: 'Hi {{1}}, your order {{2}} has shipped!', status: 'Active', scope: 'group', scopeId: 'grp-wa-004' },
    ];

    this.keywordsByGroup.set(defaultGroupId, [
      { name: 'JOIN', onContact: 'Welcome to General Announcements! Msg&Data rates may apply. Reply STOP to opt out.', notificationEmails: ['admin@poweredbytext-demo.com'], notificationMobileNos: [] },
      { name: 'NEWS', onContact: 'You are now subscribed to weekly updates!', notificationEmails: [], notificationMobileNos: [] },
    ]);
    this.keywordsByGroup.set('grp-info-003', [
      { name: 'HOURS', onContact: 'We are open Mon-Fri 9 AM–6 PM CT at 100 Main St, Dallas TX.', notificationEmails: [], notificationMobileNos: [] },
    ]);

    this.contacts = [
      {
        id: 'cnt-001',
        orgunitId: defaultOrgId,
        firstName: 'Matthew',
        lastName: 'Carter',
        gender: 'Male',
        age: 34,
        mobileNo: '12145550101',
        email: 'matthew.carter@example.com',
        region: 'US',
        imageUrl: null,
        address: { address1: '210 Elm St', state: 'TX', postalCode: '75201', countryCode: 'US' },
        customParams: [{ key: 'tier', value: 'Gold' }],
      },
      {
        id: 'cnt-002',
        orgunitId: defaultOrgId,
        firstName: 'Sarah',
        lastName: 'Jenkins',
        gender: 'Female',
        age: 29,
        mobileNo: '12145550102',
        email: 'sarah.jenkins@example.com',
        region: 'US',
        imageUrl: null,
        address: { address1: '45 Pine Rd', state: 'TX', postalCode: '75202', countryCode: 'US' },
        customParams: [{ key: 'campus', value: 'North' }],
      },
    ];

    this.subscribersByGroup.set(defaultGroupId, [
      { id: 'sub-001', firstName: 'Matthew', lastName: 'Carter', mobileNo: '12145550101', email: 'matthew.carter@example.com', gender: 'Male', mobileCountryCode: 'US', status: 'Active' },
      { id: 'sub-002', firstName: 'Sarah', lastName: 'Jenkins', mobileNo: '12145550102', email: 'sarah.jenkins@example.com', gender: 'Female', mobileCountryCode: 'US', status: 'Active' },
      { id: 'sub-003', firstName: 'Marcus', lastName: 'Lee', mobileNo: '12145550103', email: 'marcus.lee@example.com', gender: 'Male', mobileCountryCode: 'US', status: 'Inactive' },
    ]);

    this.segmentLists = [
      {
        id: 'list-donors-001',
        listName: 'Spring Donors',
        description: 'Top supporters from the Q1 campaign',
        status: 'Completed',
        totalSubscribers: 2,
        subscribers: [
          { subscriberNo: '12145550101', firstName: 'Matthew', lastName: 'Carter', email: 'matthew.carter@example.com', imageUrl: null, region: 'US' },
          { subscriberNo: '12145550102', firstName: 'Sarah', lastName: 'Jenkins', email: 'sarah.jenkins@example.com', imageUrl: null, region: 'US' },
        ],
      },
    ];

    this.notificationSettings.set(defaultGroupId, {
      callbackUrlEnabled: true,
      statusUrlEnabled: true,
      personalUrlEnabled: false,
      callbackUrlSettings: [{ url: 'https://your-server.example/webhooks/pbt/inbound', authenticationType: 'none' }],
      statusUrlSettings: [{ url: 'https://your-server.example/webhooks/pbt/status', authenticationType: 'none' }],
      personalUrlSettings: [],
    });

    const now = Date.now();
    this.messages = [
      { id: 'msg-001', groupId: defaultGroupId, orgunitId: defaultOrgId, subscriberNo: '12145550101', direction: 'Outbound', messageType: 'Broadcast', channelType: 'SMS', message: 'Welcome to Sunday Service! Doors open at 9:30 AM.', statusCode: '1600', timestamp: new Date(now - 3600_000 * 6).toISOString() },
      { id: 'msg-002', groupId: defaultGroupId, orgunitId: defaultOrgId, subscriberNo: '12145550102', direction: 'Inbound', messageType: 'TwoWay', channelType: 'SMS', message: 'Thanks! Can we bring guests to the welcome lunch?', statusCode: '1600', timestamp: new Date(now - 600_000).toISOString() },
      { id: 'msg-003', groupId: defaultGroupId, orgunitId: defaultOrgId, subscriberNo: '12145550103', direction: 'Outbound', messageType: 'Unicast', channelType: 'SMS', message: 'Quick reminder: RSVP closes tonight.', statusCode: '1711', timestamp: new Date(now - 1800_000).toISOString() },
    ];
  }

  private paginate<T>(items: T[], pageNumber = 1, pageSize = 10) {
    const p = Math.max(1, Number(pageNumber) || 1);
    const s = Math.max(1, Math.min(1000, Number(pageSize) || 10));
    const start = (p - 1) * s;
    const data = items.slice(start, start + s);
    return {
      pageNumber: p,
      pageSize: s,
      totalCount: items.length,
      filterCount: items.length,
      totalPages: Math.max(1, Math.ceil(items.length / s)),
      data,
    };
  }

  async request<T = unknown>(options: PbtRequestOptions): Promise<T> {
    const method = options.method;
    const rawPath = options.path.split('?')[0];
    const query = options.query || {};
    const body = (options.body || {}) as Record<string, unknown>;
    const listPrefixes = [config.segmentListsPrefix, '/accounts/lists', '/accounts/segment-lists'];

    // --- ACCOUNT ---
    let m = rawPath.match(/^\/accounts\/([^/]+)$/);
    if (m && method === 'GET') {
      return {
        data: {
          id: m[1],
          planId: 'enterprise-mock',
          registerUser: { firstName: 'Alex', lastName: 'Rivera', email: 'admin@poweredbytext-demo.com' },
          registerCompany: { name: 'PBT Demo Organization', website: 'https://poweredbytext.com' },
          countryCode: 'US',
          status: 'Active',
          accountStatus: 'Active',
          autoResponseMessage: 'Thank you for reaching out!',
        },
        appCode: 'g.1200',
        message: 'Request successful',
        isError: false,
      } as T;
    }

    // --- ACCOUNT / ORGUNIT / GROUP TEMPLATES ---
    m = rawPath.match(/^\/accounts\/([^/]+)\/templates(?:\/([^/]+))?$/);
    if (m) {
      return this.handleTemplates('account', m[1], m[2], method, query, body) as T;
    }
    m = rawPath.match(/^\/orgunit\/([^/]+)\/templates(?:\/([^/]+))?$/);
    if (m) {
      return this.handleTemplates('orgunit', m[1], m[2], method, query, body) as T;
    }
    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)\/templates(?:\/([^/]+))?$/);
    if (m) {
      return this.handleTemplates('group', m[2], m[3], method, query, body) as T;
    }

    // --- ORGUNIT ---
    if (rawPath === '/orgunit' && method === 'GET') {
      let rows = [...this.orgunits];
      const search = String(query.search || '').toLowerCase();
      if (search) rows = rows.filter((o) => o.name.toLowerCase().includes(search));
      if (query.defaultOrgunit === true || query.defaultOrgunit === 'true') {
        rows = rows.filter((o) => o.defaultOrgunit);
      }
      return { data: this.paginate(rows, Number(query.pageNumber), Number(query.pageSize)), appCode: 'g.1200', message: 'Request successful', isError: false } as T;
    }
    if (rawPath === '/orgunit' && method === 'POST') {
      const id = `org-${crypto.randomUUID().slice(0, 8)}`;
      this.orgunits.push({
        id,
        name: String(body.name || 'New Orgunit'),
        email: String(body.email || 'brand@example.com'),
        contactNo: String(body.contactNo || ''),
        imageURL: (body.imageURL as string | null) ?? null,
        details: (body.details as string | null) ?? null,
        defaultOrgunit: false,
        address: (body.address as MockOrgunit['address']) || { address1: '', state: '', postalCode: '', countryCode: 'US' },
      });
      return { data: { campusId: id }, appCode: 'g.2201', message: 'Created Successfully', isError: false } as T;
    }
    m = rawPath.match(/^\/orgunit\/([^/]+)$/);
    if (m && method === 'PUT') {
      const org = this.orgunits.find((o) => o.id === m![1]);
      if (!org) throw new PbtApiError('Orgunit not found', 404, 'g.4404');
      org.name = String(body.name ?? org.name);
      org.email = String(body.email ?? org.email);
      org.contactNo = String(body.contactNo ?? org.contactNo);
      org.imageURL = (body.imageURL as string | null) ?? org.imageURL;
      org.details = (body.details as string | null) ?? org.details;
      if (body.address) org.address = body.address as MockOrgunit['address'];
      return { appCode: 'g.3200', message: 'Updated successfully', isError: false } as T;
    }

    // --- GROUPS ---
    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups$/);
    if (m && method === 'GET') {
      let rows = this.groups.filter((g) => g.orgunitId === m![1]);
      const search = String(query.search || '').toLowerCase();
      const searchCategory = String(query.searchCategory || 'Group');
      if (search) {
        rows = rows.filter((g) => {
          if (searchCategory === 'Keyword') return g.keywords.some((k) => k.toLowerCase().includes(search));
          if (searchCategory === 'Tag') return g.tags.some((t) => t.toLowerCase().includes(search));
          return g.name.toLowerCase().includes(search);
        });
      }
      const groupType = String(query.groupType || 'All');
      if (groupType === 'Info') rows = rows.filter((g) => g.info);
      else if (groupType === 'Whatsapp') rows = rows.filter((g) => g.whatsapp);
      else if (groupType === 'Public') rows = rows.filter((g) => !g.info && !g.whatsapp);
      if (query.isDialogue !== undefined) {
        const want = query.isDialogue === true || query.isDialogue === 'true';
        rows = rows.filter((g) => g.chatEnabled === want);
      }
      return { data: this.paginate(rows, Number(query.pageNumber), Number(query.pageSize)), appCode: 'g.1200', message: 'Request successful', isError: false } as T;
    }
    if (m && method === 'POST') {
      const name = String(body.name || '').trim();
      if (!name) throw new PbtApiError('Please enter name', 400, 'ge.1001');
      if (this.groups.some((g) => g.orgunitId === m![1] && g.name.toLowerCase() === name.toLowerCase())) {
        throw new PbtApiError('Group name already exists', 400, 'ge.1007');
      }
      const id = `grp-${crypto.randomUUID().slice(0, 8)}`;
      const userIds = Array.isArray(body.userIds) && body.userIds.length > 0 ? (body.userIds as string[]) : ['usr-admin-001'];
      this.groups.push({
        id,
        orgunitId: m[1],
        accountId: this.accountId,
        name,
        description: (body.description as string | null) ?? null,
        keywords: [],
        tags: [],
        users: userIds,
        private: false,
        info: Boolean(body.info),
        whatsapp: Boolean(body.whatsapp),
        notificationMobileNos: Array.isArray(body.notificationMobileNos) ? (body.notificationMobileNos as string[]) : [],
        notificationEmails: Array.isArray(body.notificationEmails) ? (body.notificationEmails as string[]) : [],
        chatEnabled: !body.info,
        autoReponse: false,
        autoResponseMessage: '',
        status: 'Active',
        groupTrackingCode: `GRP-${id.slice(-4).toUpperCase()}`,
        communicationCodes: ['54321'],
      });
      return { data: { groupId: id }, appCode: 'g.2201', message: 'Created Successfully', isError: false } as T;
    }

    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)\/delete-group$/);
    if (m && method === 'DELETE') {
      const idx = this.groups.findIndex((g) => g.orgunitId === m![1] && g.id === m![2]);
      if (idx === -1) throw new PbtApiError('Resource not found', 404, 'g.4404');
      this.groups.splice(idx, 1);
      this.subscribersByGroup.delete(m[2]);
      this.keywordsByGroup.delete(m[2]);
      return { appCode: 'g.4200', message: 'Deleted successfully', isError: false } as T;
    }

    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)\/autoresponse-settings$/);
    if (m) {
      const grp = this.groups.find((g) => g.orgunitId === m![1] && g.id === m![2]);
      if (!grp) throw new PbtApiError('Group not found', 404, 'g.4404');
      if (method === 'GET') {
        return { data: { enabled: grp.autoReponse, message: grp.autoResponseMessage }, appCode: 'g.1200', message: 'Request successful', isError: false } as T;
      }
      if (method === 'POST') {
        grp.autoReponse = Boolean(body.enabled);
        grp.autoResponseMessage = String(body.message || '');
        return { appCode: 'g.2201', message: 'Created successfully', isError: false } as T;
      }
    }

    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)\/communicationCode$/);
    if (m && method === 'GET') {
      const grp = this.groups.find((g) => g.id === m![2]);
      return { data: grp ? grp.communicationCodes : ['54321'], appCode: 'g.1200', message: 'Request successful', isError: false } as T;
    }

    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)$/);
    if (m) {
      const grp = this.groups.find((g) => g.orgunitId === m![1] && g.id === m![2]);
      if (!grp) throw new PbtApiError('Group not found', 404, 'g.4404');
      if (method === 'GET') {
        return { data: grp, appCode: 'g.1200', message: 'Request successful', isError: false } as T;
      }
      if (method === 'PUT') {
        grp.name = String(body.name ?? grp.name);
        grp.description = (body.description as string | null) ?? grp.description;
        grp.users = Array.isArray(body.userIds) && body.userIds.length > 0 ? (body.userIds as string[]) : ['usr-admin-001'];
        if (body.info !== undefined) grp.info = Boolean(body.info);
        if (body.whatsapp !== undefined) grp.whatsapp = Boolean(body.whatsapp);
        if (Array.isArray(body.notificationMobileNos)) grp.notificationMobileNos = body.notificationMobileNos as string[];
        if (Array.isArray(body.notificationEmails)) grp.notificationEmails = body.notificationEmails as string[];
        return { appCode: 'g.3200', message: 'Updated successfully', isError: false } as T;
      }
    }

    // --- KEYWORDS ---
    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)\/keywords$/);
    if (m) {
      const list = this.keywordsByGroup.get(m[2]) || [];
      if (method === 'GET') {
        const filter = String(query.filter || '').toLowerCase();
        const filtered = filter ? list.filter((k) => k.name.toLowerCase().includes(filter)) : list;
        return { data: this.paginate(filtered, Number(query.pageNumber), Number(query.pageSize || 25)), appCode: 'g.1200', message: 'Request successful', isError: false } as T;
      }
      if (method === 'POST') {
        const kwName = String(body.name || '').trim().toUpperCase();
        if (!kwName || kwName.length > 12 || /[^A-Z0-9]/i.test(kwName)) {
          throw new PbtApiError('Keywords should not allow more than 12 chars or special characters', 400, 'ge.1120');
        }
        list.push({
          name: kwName,
          onContact: String(body.onContact || ''),
          notificationEmails: Array.isArray(body.notificationEmails) ? (body.notificationEmails as string[]) : [],
          notificationMobileNos: Array.isArray(body.notificationMobileNos) ? (body.notificationMobileNos as string[]) : [],
        });
        this.keywordsByGroup.set(m[2], list);
        const grp = this.groups.find((g) => g.id === m![2]);
        if (grp && !grp.keywords.includes(kwName)) grp.keywords.push(kwName);
        return { appCode: 'g.2201', message: 'Keyword added successfully', isError: false } as T;
      }
      if (method === 'PUT') {
        const kwName = String(body.name || '').trim().toUpperCase();
        const kw = list.find((k) => k.name.toUpperCase() === kwName);
        if (!kw) throw new PbtApiError('Keyword not found', 404, 'g.4404');
        kw.onContact = String(body.onContact ?? kw.onContact);
        if (Array.isArray(body.notificationEmails)) kw.notificationEmails = body.notificationEmails as string[];
        if (Array.isArray(body.notificationMobileNos)) kw.notificationMobileNos = body.notificationMobileNos as string[];
        return { appCode: 'g.3200', message: 'Updated successfully', isError: false } as T;
      }
      if (method === 'DELETE') {
        const arr = Array.isArray(options.body) ? (options.body as Array<{ name: string }>) : [];
        const names = new Set(arr.map((x) => x.name.toUpperCase()));
        this.keywordsByGroup.set(m[2], list.filter((k) => !names.has(k.name.toUpperCase())));
        const grp = this.groups.find((g) => g.id === m![2]);
        if (grp) grp.keywords = grp.keywords.filter((k) => !names.has(k.toUpperCase()));
        return { appCode: 'g.4200', message: 'Deleted successfully', isError: false } as T;
      }
    }

    // --- CONTACTS ---
    m = rawPath.match(/^\/orgunit\/([^/]+)\/contact$/);
    if (m && method === 'GET') {
      let rows = this.contacts.filter((c) => c.orgunitId === m![1]);
      const search = String(query.search || '').toLowerCase();
      const startsWith = String(query.startsWith || '').toLowerCase();
      if (search) {
        rows = rows.filter((c) => `${c.firstName || ''} ${c.lastName || ''} ${c.mobileNo} ${c.email || ''}`.toLowerCase().includes(search));
      }
      if (startsWith) {
        rows = rows.filter((c) => (c.firstName || '').toLowerCase().startsWith(startsWith));
      }
      return { data: this.paginate(rows, Number(query.pageNumber), Number(query.pageSize)), appCode: 'g.1200', message: 'Request successful', isError: false } as T;
    }
    m = rawPath.match(/^\/orgunit\/([^/]+)\/contacts$/);
    if (m && method === 'POST') {
      const id = `cnt-${crypto.randomUUID().slice(0, 8)}`;
      this.contacts.push({
        id,
        orgunitId: m[1],
        firstName: (body.firstName as string | null) ?? null,
        lastName: (body.lastName as string | null) ?? null,
        gender: (body.gender as string | null) ?? null,
        age: typeof body.age === 'number' ? body.age : null,
        mobileNo: String(body.mobileNo || ''),
        email: (body.email as string | null) ?? null,
        region: (body.region as string | null) ?? 'US',
        imageUrl: (body.imageUrl as string | null) ?? null,
        address: (body.address as Record<string, unknown>) || {},
        customParams: Array.isArray(body.customParams) ? (body.customParams as Array<Record<string, unknown>>) : [],
      });
      return { data: { contactId: id }, appCode: 'g.2201', message: 'Created successfully', isError: false } as T;
    }
    m = rawPath.match(/^\/orgunit\/([^/]+)\/contacts\/([^/]+)$/);
    if (m && method === 'PUT') {
      const idx = this.contacts.findIndex((c) => c.orgunitId === m![1] && c.id === m![2]);
      if (idx === -1) throw new PbtApiError('Contact not found', 404, 'g.4404');
      // Match real PBT replacement semantics: omitted fields are reset to null/empty.
      this.contacts[idx] = {
        id: m[2],
        orgunitId: m[1],
        firstName: (body.firstName as string | null) ?? null,
        lastName: (body.lastName as string | null) ?? null,
        gender: (body.gender as string | null) ?? null,
        age: typeof body.age === 'number' ? body.age : null,
        mobileNo: String(body.mobileNo || ''),
        email: (body.email as string | null) ?? null,
        region: (body.region as string | null) ?? null,
        imageUrl: (body.imageUrl as string | null) ?? null,
        address: (body.address as Record<string, unknown>) || {},
        customParams: Array.isArray(body.customParams) ? (body.customParams as Array<Record<string, unknown>>) : [],
      };
      return { appCode: 'g.3200', message: 'Updated successfully', isError: false } as T;
    }
    m = rawPath.match(/^\/orgunit\/([^/]+)\/contacts-image$/);
    if (m && method === 'POST') {
      const id = crypto.randomUUID().slice(0, 8);
      return { data: { imageUrl: `https://mock-cdn.poweredbytext.com/contacts/${id}.png` }, appCode: 'g.2201', message: 'Uploaded', isError: false } as T;
    }

    // --- SUBSCRIBERS ---
    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)\/subscribers\/batch$/);
    if (m && method === 'POST') {
      const arr = Array.isArray(options.body) ? (options.body as Array<Record<string, unknown>>) : [];
      if (arr.length > config.maxBatchSubscribers) {
        throw new PbtApiError('Maximum 1000 Subscribers only allowed at a time', 400, 'li.1012');
      }
      const list = this.subscribersByGroup.get(m[2]) || [];
      for (const s of arr) {
        list.push({
          id: `sub-${crypto.randomUUID().slice(0, 8)}`,
          firstName: (s.firstName as string | null) ?? null,
          lastName: (s.lastName as string | null) ?? null,
          mobileNo: String(s.mobileNo || ''),
          email: (s.email as string | null) ?? null,
          gender: (s.gender as string | null) ?? null,
          mobileCountryCode: String(s.mobileCountryCode || 'US'),
          status: 'Pending',
        });
      }
      this.subscribersByGroup.set(m[2], list);
      return { data: { id: crypto.randomUUID().replace(/-/g, '').slice(0, 24) }, appCode: 'g.2202', message: 'Request Received', isError: false } as T;
    }
    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)\/subscribers\/([^/]+)$/);
    if (m && method === 'DELETE') {
      const list = this.subscribersByGroup.get(m[2]) || [];
      const idx = list.findIndex((s) => s.mobileNo === m![3]);
      if (idx === -1) throw new PbtApiError('Subscriber not found', 404, 'g.4404');
      list.splice(idx, 1);
      return { appCode: 'g.4200', message: 'Deleted successfully', isError: false } as T;
    }
    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)\/subscribers$/);
    if (m) {
      const list = this.subscribersByGroup.get(m[2]) || [];
      if (method === 'GET') {
        let rows = [...list];
        const search = String(query.search || '').toLowerCase();
        const startsWith = String(query.startsWith || '').toLowerCase();
        if (search) rows = rows.filter((s) => `${s.firstName || ''} ${s.lastName || ''} ${s.mobileNo}`.toLowerCase().includes(search));
        if (startsWith) rows = rows.filter((s) => (s.firstName || '').toLowerCase().startsWith(startsWith));
        return { data: this.paginate(rows, Number(query.pageNumber), Number(query.pageSize)), appCode: 'g.1200', message: 'Request successful', isError: false } as T;
      }
      if (method === 'POST') {
        const sub: MockSubscriber = {
          id: `sub-${crypto.randomUUID().slice(0, 8)}`,
          firstName: (body.firstName as string | null) ?? null,
          lastName: (body.lastName as string | null) ?? null,
          mobileNo: String(body.mobileNo || ''),
          email: null,
          gender: (body.gender as string | null) ?? null,
          mobileCountryCode: String(body.mobileCountryCode || 'US'),
          status: 'Active',
        };
        list.push(sub);
        this.subscribersByGroup.set(m[2], list);
        return { data: { id: sub.id }, appCode: 'g.2201', message: 'Created successfully', isError: false } as T;
      }
    }

    // --- MESSAGES ---
    m = rawPath.match(/^\/orgunit\/([^/]+)\/messages\/file$/);
    if (m && method === 'POST') {
      const id = crypto.randomUUID().slice(0, 8);
      const fileName = options.formFile?.fileName || 'media.png';
      return {
        data: {
          mediaPath: [
            {
              fileName,
              extension: fileName.split('.').pop() || 'png',
              fileSaveId: id,
              mimetype: options.formFile?.mimeType || 'image/png',
              url: `https://mock-cdn.poweredbytext.com/media/${id}-${fileName}`,
            },
          ],
        },
        appCode: 'g.2201',
        message: 'Created Successfully',
        isError: false,
      } as T;
    }
    m = rawPath.match(/^\/orgunit\/([^/]+)\/messages$/);
    if (m && method === 'POST') {
      const txId = `tx-${crypto.randomUUID().slice(0, 12)}`;
      const groupIds = Array.isArray(body.groupId) ? (body.groupId as string[]) : [];
      const numbers = Array.isArray(body.subscriberMobileNo) ? (body.subscriberMobileNo as string[]) : ['broadcast-group'];
      for (const gid of groupIds) {
        for (const num of numbers.slice(0, 10)) {
          this.messages.unshift({
            id: `msg-${crypto.randomUUID().slice(0, 8)}`,
            groupId: gid,
            orgunitId: m[1],
            subscriberNo: num,
            direction: 'Outbound',
            messageType: String(body.messageType || 'BroadcastMessage'),
            channelType: String(body.channelType || 'SMS'),
            message: String(body.message || `[Template ${body.templateId || 'N/A'}]`),
            statusCode: '1699',
            timestamp: new Date().toISOString(),
            referenceId: (body.referenceId as string | undefined) || txId,
          });
        }
      }
      return { data: { transactionId: txId, mockNote: 'Simulated send — no real SMS/MMS/WhatsApp dispatched.' }, appCode: 'g.2202', message: 'Request Received', isError: false } as T;
    }
    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)\/messages\/segment\/file$/);
    if (m && method === 'POST') {
      const fileName = options.formFile?.fileName || 'segment.csv';
      const id = crypto.randomUUID().slice(0, 8);
      return {
        data: { fileName, url: `https://gopbt.me/mock/${id}-${fileName}`, count: 25 },
        appCode: 'g.2201',
        message: 'Created successfully',
        isError: false,
      } as T;
    }
    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)\/messages\/segment$/);
    if (m && method === 'POST') {
      const refId = String(body.referenceId || crypto.randomUUID());
      const resolvedBy = body.segmentSubscriberFileUrl
        ? 'segmentSubscriberFileUrl (CSV)'
        : Array.isArray(body.listIds) && body.listIds.length > 0
          ? 'listIds'
          : 'subscriberNumbers';
      return {
        data: { referenceId: refId, audienceResolutionSource: resolvedBy, mockNote: 'Simulated segment send.' },
        appCode: 'g.2201',
        message: 'Created successfully',
        isError: false,
      } as T;
    }

    // --- SEGMENT LISTS (supports both /accounts/lists and /accounts/segment-lists) ---
    for (const prefix of listPrefixes) {
      if (rawPath === `${prefix}/file` && method === 'POST') {
        const id = crypto.randomUUID().slice(0, 8);
        return { data: { fileurl: `https://gopbt.me/files/mock-${id}.csv` }, appCode: 'g.2201', message: 'Created successfully', isError: false } as T;
      }
      if (rawPath === prefix && method === 'GET') {
        let rows = this.segmentLists.map(({ subscribers, ...rest }) => rest);
        const search = String(query.search || '').toLowerCase();
        if (search) rows = rows.filter((l) => l.listName.toLowerCase().includes(search));
        return { data: this.paginate(rows, Number(query.pageNumber), Number(query.pageSize)), appCode: 'g.1200', message: 'Request successful', isError: false } as T;
      }
      if (rawPath === prefix && method === 'POST') {
        const listName = String(body.listName || '').trim();
        if (!listName) throw new PbtApiError('List name cannot be empty', 400, 'li.1007');
        if (this.segmentLists.some((l) => l.listName.toLowerCase() === listName.toLowerCase())) {
          throw new PbtApiError('List already exists', 400, 'li.1006');
        }
        const id = `list-${crypto.randomUUID().slice(0, 8)}`;
        this.segmentLists.push({
          id,
          listName,
          description: (body.description as string | null) ?? null,
          status: 'Completed',
          totalSubscribers: body.segmentUrl ? 2 : 0,
          subscribers: body.segmentUrl
            ? [
                { subscriberNo: '12145550110', firstName: 'Imported', lastName: 'One', email: 'one@example.com', imageUrl: null, region: 'US' },
                { subscriberNo: '12145550111', firstName: 'Imported', lastName: 'Two', email: 'two@example.com', imageUrl: null, region: 'US' },
              ]
            : [],
        });
        return { data: [id], appCode: 'g.2202', message: 'Request Received', isError: false } as T;
      }
      const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const lmSubNo = rawPath.match(new RegExp(`^${escaped}/([^/]+)/subscribers/([^/]+)$`));
      if (lmSubNo && method === 'PUT') {
        const list = this.segmentLists.find((l) => l.id === lmSubNo[1]);
        if (!list) throw new PbtApiError('List not found', 404, 'li.1002');
        const sub = list.subscribers.find((s) => s.subscriberNo === lmSubNo[2]);
        if (!sub) throw new PbtApiError('Subscribers Not Found', 404, 'li.1011');
        sub.firstName = (body.firstName as string | null) ?? sub.firstName;
        sub.lastName = (body.lastName as string | null) ?? sub.lastName;
        sub.email = (body.email as string | null) ?? sub.email;
        sub.imageUrl = (body.imageUrl as string | null) ?? sub.imageUrl;
        sub.region = String(body.region ?? sub.region);
        return { appCode: 'g.3200', message: 'Updated successfully', isError: false } as T;
      }
      const lmSubs = rawPath.match(new RegExp(`^${escaped}/([^/]+)/subscribers$`));
      if (lmSubs) {
        const list = this.segmentLists.find((l) => l.id === lmSubs[1]);
        if (!list) throw new PbtApiError('List not found', 404, 'li.1002');
        if (method === 'GET') {
          let rows = [...list.subscribers];
          const search = String(query.search || '').toLowerCase();
          if (search) rows = rows.filter((s) => `${s.firstName || ''} ${s.lastName || ''} ${s.subscriberNo}`.toLowerCase().includes(search));
          return { data: this.paginate(rows, Number(query.pageNumber), Number(query.pageSize)), appCode: 'g.1200', message: 'Request successful', isError: false } as T;
        }
        if (method === 'PUT') {
          const arr = Array.isArray(options.body) ? (options.body as Array<Record<string, unknown>>) : [];
          for (const item of arr) {
            list.subscribers.push({
              subscriberNo: String(item.subscriberNo || ''),
              firstName: (item.firstName as string | null) ?? null,
              lastName: (item.lastName as string | null) ?? null,
              email: (item.email as string | null) ?? null,
              imageUrl: (item.imageUrl as string | null) ?? null,
              region: String(item.region || 'US'),
            });
          }
          list.totalSubscribers = list.subscribers.length;
          return { appCode: 'g.3200', message: 'Updated successfully', isError: false } as T;
        }
        if (method === 'DELETE') {
          const toRemove = new Set(Array.isArray(body.subscriberNos) ? (body.subscriberNos as string[]) : []);
          list.subscribers = list.subscribers.filter((s) => !toRemove.has(s.subscriberNo));
          list.totalSubscribers = list.subscribers.length;
          return { appCode: 'g.4200', message: 'Deleted successfully', isError: false } as T;
        }
      }
      const lmId = rawPath.match(new RegExp(`^${escaped}/([^/]+)$`));
      if (lmId && method === 'DELETE') {
        const idx = this.segmentLists.findIndex((l) => l.id === lmId[1]);
        if (idx === -1) throw new PbtApiError('List not found', 404, 'li.1002');
        this.segmentLists.splice(idx, 1);
        return { appCode: 'g.4200', message: 'Deleted successfully', isError: false } as T;
      }
    }

    // --- WEBHOOK NOTIFICATION SETTINGS ---
    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)\/notification-url$/);
    if (m) {
      if (method === 'GET') {
        const data = this.notificationSettings.get(m[2]) || {
          callbackUrlEnabled: false,
          statusUrlEnabled: false,
          personalUrlEnabled: false,
          callbackUrlSettings: [],
          statusUrlSettings: [],
          personalUrlSettings: [],
        };
        return { data, appCode: 'g.1200', message: 'Request successful', isError: false } as T;
      }
      if (method === 'PATCH') {
        this.notificationSettings.set(m[2], body);
        return { appCode: 'g.3200', message: 'Updated successfully', isError: false } as T;
      }
    }

    // --- REPORTS ---
    if (rawPath === '/reports/message-reports' && method === 'POST') {
      let rows = [...this.messages];
      if (Array.isArray(body.groupIds) && body.groupIds.length > 0) {
        const set = new Set(body.groupIds as string[]);
        rows = rows.filter((r) => set.has(r.groupId));
      }
      if (Array.isArray(body.messageTypes) && body.messageTypes.length > 0) {
        const set = new Set((body.messageTypes as string[]).map((x) => x.toLowerCase()));
        rows = rows.filter((r) => set.has(r.messageType.toLowerCase()));
      }
      return { data: this.paginate(rows, Number(body.pageNumber || 1), Number(body.pageSize || 10)), appCode: 'g.1200', message: 'Request successful', isError: false } as T;
    }

    // --- LOOKUP ---
    if (rawPath === '/phonenumbers' && method === 'GET') {
      const nums = Array.isArray(query.numbers)
        ? (query.numbers as string[])
        : query.numbers
          ? [String(query.numbers)]
          : [];
      const carriers = ['Verizon Wireless', 'AT&T Mobility', 'T-Mobile US', 'US Cellular'];
      const results = nums.map((num, idx) => {
        const isLandline = num.endsWith('0000');
        return {
          phoneNumber: num,
          valid: num.replace(/\D/g, '').length >= 10,
          lineType: isLandline ? 'landline' : 'mobile',
          carrier: isLandline ? 'Regional Landline Corp' : carriers[idx % carriers.length],
          countryCode: 'US',
          smsCapable: !isLandline,
        };
      });
      return { data: results, appCode: 'g.1200', message: 'Request successful', isError: false } as T;
    }

    // --- CONVERSATIONS ---
    m = rawPath.match(/^\/orgunit\/([^/]+)\/subscribers\/([^/]+)\/conversations$/);
    if (m && method === 'GET') {
      let rows = this.messages.filter((msg) => msg.orgunitId === m![1] && msg.subscriberNo === m![2]);
      if (query.groupId) rows = rows.filter((msg) => msg.groupId === String(query.groupId));
      return { data: this.paginate(rows, Number(query.pageNumber || 1), Number(query.pageSize || 10)), appCode: 'g.1200', message: 'Request successful', isError: false } as T;
    }
    m = rawPath.match(/^\/orgunit\/([^/]+)\/subscribers$/);
    if (m && method === 'GET') {
      const unread = [
        {
          subscriberNo: '12145550102',
          firstName: 'Sarah',
          lastName: 'Jenkins',
          groupId: this.groups[0]?.id,
          groupName: this.groups[0]?.name,
          unreadCount: 1,
          latestMessage: 'Thanks! Can we bring guests to the welcome lunch?',
          latestMessageTime: new Date(Date.now() - 600_000).toISOString(),
        },
      ];
      return { data: this.paginate(unread, Number(query.pageNumber || 1), Number(query.pageSize || 10)), appCode: 'g.1200', message: 'Request successful', isError: false } as T;
    }

    // --- SHORT URL ---
    m = rawPath.match(/^\/orgunit\/([^/]+)\/groups\/([^/]+)\/shortUrls$/);
    if (m && method === 'POST') {
      const longUrl = String(body.longUrl || '').trim();
      if (!longUrl) throw new PbtApiError('Please enter long URL', 400, 'sc.1004');
      if (!body.overwrite && this.shortUrls.has(longUrl)) {
        return { data: { url: this.shortUrls.get(longUrl) }, appCode: 'g.1200', message: 'Existing short URL returned', isError: false } as T;
      }
      const slug = crypto.createHash('sha256').update(longUrl + (body.overwrite ? Date.now() : '')).digest('base64url').slice(0, 6);
      const short = `https://gopbt.me/${slug}`;
      this.shortUrls.set(longUrl, short);
      return { data: { url: short }, appCode: 'g.2201', message: 'Created successfully', isError: false } as T;
    }

    // --- USERS ---
    if (rawPath === '/users' && method === 'GET') {
      let rows = [...this.users];
      const search = String(query.search || '').toLowerCase();
      const startswith = String(query.startswith || '').toLowerCase();
      if (search) {
        rows = rows.filter((u) => `${u.email} ${u.firstName} ${u.lastName} ${u.phoneNumber}`.toLowerCase().includes(search));
      } else if (startswith) {
        rows = rows.filter((u) => String(u.email).toLowerCase().startsWith(startswith) || String(u.phoneNumber).startsWith(startswith));
      }
      return { data: this.paginate(rows, Number(query.pageNumber || 1), Number(query.pageSize || 10)), appCode: 'g.1200', message: 'Request successful', isError: false } as T;
    }

    throw new PbtApiError(`Mock PBT endpoint not implemented: ${method} ${rawPath}`, 404, 'g.4404');
  }

  private handleTemplates(
    scope: 'account' | 'orgunit' | 'group',
    scopeId: string,
    templateId: string | undefined,
    method: string,
    query: Record<string, unknown>,
    body: Record<string, unknown>
  ) {
    if (method === 'GET') {
      let rows = this.templates.filter((t) => t.scope === scope && t.scopeId === scopeId);
      if (query.templateId) rows = rows.filter((t) => t.id === String(query.templateId));
      if (query.search) {
        const q = String(query.search).toLowerCase();
        rows = rows.filter((t) => t.name.toLowerCase().includes(q) || t.message.toLowerCase().includes(q));
      }
      if (query.status && query.status !== 'All') {
        rows = rows.filter((t) => t.status.toLowerCase() === String(query.status).toLowerCase());
      }
      rows.sort((a, b) => (query.sorting === 'Descending' ? b.name.localeCompare(a.name) : a.name.localeCompare(b.name)));
      return { data: this.paginate(rows, Number(query.pageNumber || 1), Number(query.pageSize || 10)), appCode: 'g.1200', message: 'Request successful', isError: false };
    }
    if (method === 'POST') {
      const id = `tpl-${crypto.randomUUID().slice(0, 8)}`;
      this.templates.push({
        id,
        name: String(body.name || 'Untitled Template'),
        message: String(body.message || ''),
        mediaDetails: (body.mediaDetails as Record<string, unknown> | null) ?? null,
        status: 'Active',
        scope,
        scopeId,
      });
      return { appCode: 'g.2201', message: 'Created successfully', isError: false, data: { id } };
    }
    if (method === 'PUT') {
      const tpl = this.templates.find((t) => t.id === String(body.id) && t.scope === scope && t.scopeId === scopeId);
      if (!tpl) throw new PbtApiError('Template not found', 404, 'g.4404');
      tpl.name = String(body.name ?? tpl.name);
      tpl.message = String(body.message ?? tpl.message);
      if (body.mediaDetails !== undefined) tpl.mediaDetails = body.mediaDetails as Record<string, unknown> | null;
      return { appCode: 'g.3200', message: 'Updated successfully', isError: false };
    }
    if (method === 'DELETE' && templateId) {
      const idx = this.templates.findIndex((t) => t.id === templateId && t.scope === scope && t.scopeId === scopeId);
      if (idx === -1) throw new PbtApiError('Template not found', 404, 'g.4404');
      this.templates.splice(idx, 1);
      return { appCode: 'g.4200', message: 'Deleted successfully', isError: false };
    }
    throw new PbtApiError(`Unsupported template operation: ${method}`, 400, 'g.1400');
  }
}
