import { config } from './config.js';
import { createApp } from './http/app.js';
import { ALL_TOOLS } from './tools/registry.js';

const app = createApp();

app.listen(config.port, config.host, () => {
  console.log('');
  console.log('===============================================================');
  console.log('  PoweredByText (PBT) LIVE-ONLY MCP Platform (Zero Mock Data)');
  console.log('===============================================================');
  console.log(`  Admin & Live Console : http://localhost:${config.port}`);
  console.log(`  MCP Streamable HTTP  : http://localhost:${config.port}/mcp`);
  console.log(`  Tool Cards API       : http://localhost:${config.port}/api/mcp/capabilities`);
  console.log(`  Webhook Receivers    : http://localhost:${config.port}/webhooks/pbt/{inbound|status|short-url}`);
  console.log(`  Registered Tools     : ${ALL_TOOLS.length}`);
  console.log('===============================================================');
  const envCredsLoaded = Boolean(process.env.PBT_CLIENT_ID && process.env.PBT_CLIENT_SECRET);
  console.log(`  Live .env Creds      : ${envCredsLoaded ? `LOADED (mode=${process.env.PBT_DEFAULT_MODE || 'sandbox'}, account=${process.env.PBT_ACCOUNT_ID ? 'set' : 'missing'})` : 'MISSING — set in .env!'}`);
  console.log('  Active Live API Key  : pbt_live_env_key_2026');
  console.log('===============================================================');
  console.log('');
});
