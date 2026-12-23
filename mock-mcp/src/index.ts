import { config } from './config.js';
import { createApp } from './http/app.js';
import { ALL_TOOLS } from './tools/registry.js';

const app = createApp();

app.listen(config.port, config.host, () => {
  console.log('');
  console.log('===============================================================');
  console.log('  PoweredByText (PBT) MOCK-ONLY MCP Platform (9 Test Profiles)');
  console.log('===============================================================');
  console.log(`  Admin & Mock Console : http://localhost:${config.port}`);
  console.log(`  MCP Streamable HTTP  : http://localhost:${config.port}/mcp`);
  console.log(`  Tool Cards API       : http://localhost:${config.port}/api/mcp/capabilities`);
  console.log(`  Webhook Receivers    : http://localhost:${config.port}/webhooks/pbt/{inbound|status|short-url}`);
  console.log(`  Registered Tools     : ${ALL_TOOLS.length}`);
  console.log('===============================================================');
  console.log('  Mock API Keys (9 Permission Profiles — ZERO live calls):');
  console.log('    Free (upsell)      : pbt_free_demo_key_2026');
  console.log('    Starter (strict)   : pbt_starter_demo_key_2026');
  console.log('    Pro (strict)       : pbt_pro_demo_key_2026');
  console.log('    Enterprise (all)   : pbt_ent_demo_key_2026');
  console.log('    Read-Only Auditor  : pbt_readonly_demo_key_2026');
  console.log('    Send-Only Campaign : pbt_sender_only_demo_key_2026');
  console.log('    CRM Sync (No Send) : pbt_crm_no_send_demo_key_2026');
  console.log('    Low Balance (2 cr) : pbt_low_credit_demo_key_2026');
  console.log('    Suspended (unpaid) : pbt_suspended_demo_key_2026');
  console.log('===============================================================');
  console.log('');
});
