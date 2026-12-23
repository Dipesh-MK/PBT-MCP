import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { config } from '../config.js';
import { getDb, getTenantByApiKey } from '../db/database.js';
import { createMcpServerForTenant } from '../mcp/server.js';

async function main() {
  getDb();
  const apiKey = process.env.PBT_MCP_API_KEY || config.defaultStdioApiKey;
  const tenant = getTenantByApiKey(apiKey);
  if (!tenant) {
    console.error(`[pbt-mcp-stdio] Invalid PBT_MCP_API_KEY ("${apiKey}"). Check your Admin Dashboard tenants.`);
    process.exit(1);
  }

  const server = createMcpServerForTenant(tenant);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[pbt-mcp-stdio] Connected for tenant "${tenant.name}" (plan=${tenant.plan_id}, mode=${tenant.enforcement_mode}, pbt=${tenant.pbt_mode})`);
}

main().catch((err) => {
  console.error('[pbt-mcp-stdio] Fatal error:', err);
  process.exit(1);
});
