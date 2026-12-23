import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config();

export type PbtEnvironmentMode = 'sandbox' | 'production';

export const PBT_ENVIRONMENTS: Record<
  PbtEnvironmentMode,
  { apiUrl: string; uiUrl: string; tokenUrl: string }
> = {
  sandbox: {
    apiUrl: 'https://api-qa.poweredbytext.com',
    uiUrl: 'https://c2w-qa.poweredbytext.com',
    tokenUrl: 'https://login-qa.poweredbytext.com/connect/token',
  },
  production: {
    apiUrl: 'https://api.poweredbytext.com',
    uiUrl: 'https://c2w.poweredbytext.com',
    tokenUrl: 'https://login.poweredbytext.com/connect/token',
  },
};

export const config = {
  port: Number(process.env.PORT || 3456),
  host: process.env.HOST || '0.0.0.0',
  databasePath: path.resolve(process.env.DATABASE_PATH || './data/pbt-mcp.sqlite'),
  adminApiKey: process.env.ADMIN_API_KEY || '',
  defaultStdioApiKey: process.env.PBT_MCP_API_KEY || 'pbt_ent_demo_key_2026',
  segmentListsPrefix: (process.env.PBT_SEGMENT_LISTS_PREFIX || '/accounts/lists').replace(/\/$/, ''),
  maxConcurrentRequests: Number(process.env.PBT_MAX_CONCURRENT_REQUESTS || 10),
  maxMessagesPerRequest: Number(process.env.PBT_MAX_MESSAGES_PER_REQUEST || 100),
  maxLookupPhoneNumbers: 10,
  maxReportWindowMonths: 2,
  maxBatchSubscribers: 1000,
  maxMediaBytesUS: 950 * 1024,
  maxMediaBytesCanada: 750 * 1024,
  maxMediaBytesWhatsApp: 15 * 1024 * 1024,
  statusUrlBlacklistThreshold: 200,
  defaults: {
    pbtMode: (process.env.PBT_DEFAULT_MODE === 'production' ? 'production' : 'sandbox') as PbtEnvironmentMode,
    clientId: process.env.PBT_CLIENT_ID || '',
    clientSecret: process.env.PBT_CLIENT_SECRET || '',
    accountId: process.env.PBT_ACCOUNT_ID || '',
    orgunitId: process.env.PBT_ORGUNIT_ID || '',
    groupId: process.env.PBT_GROUP_ID || '',
  },
};
