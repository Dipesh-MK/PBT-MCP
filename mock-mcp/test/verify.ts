import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  getAuditLogs,
  getTenantById,
  resetDbForTests,
  setModuleOverride,
  setToolOverride,
  updateTenant,
} from '../src/db/database.js';
import { applyPresetToTenant } from '../src/entitlements/service.js';
import { createApp } from '../src/http/app.js';

async function parseMcpResponse(res: Response): Promise<Record<string, unknown>> {
  const ct = res.headers.get('content-type') || '';
  const text = await res.text();
  if (ct.includes('text/event-stream')) {
    const line = text.split('\n').find((l) => l.startsWith('data: '));
    assert.ok(line, `Expected SSE data line in response: ${text}`);
    return JSON.parse(line.slice(6)) as Record<string, unknown>;
  }
  return JSON.parse(text) as Record<string, unknown>;
}

async function mcpRpc(baseUrl: string, apiKey: string, method: string, params: Record<string, unknown>, id = 1) {
  const res = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  assert.equal(res.status, 200, `MCP ${method} failed with HTTP ${res.status}`);
  return parseMcpResponse(res);
}

async function main() {
  const tmpDb = path.join(os.tmpdir(), `pbt-mcp-test-${Date.now()}.sqlite`);
  resetDbForTests(tmpDb);

  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health & tool count
    const health = (await (await fetch(`${baseUrl}/api/health`)).json()) as { ok: boolean; tools: number; modules: number };
    assert.equal(health.ok, true);
    assert.equal(health.tools, 59, `Expected 59 tools, got ${health.tools}`);
    console.log(`✓ Health OK (${health.tools} tools across ${health.modules} modules)`);

    // 2. Unauthorized MCP call rejected when bindActiveTenant=false; follows MCP-configured activeTenantId when true
    await fetch(`${baseUrl}/api/server-settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bindActiveTenant: false }),
    });
    const unauthRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(unauthRes.status, 401);

    await fetch(`${baseUrl}/api/server-settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bindActiveTenant: true, activeTenantId: 'tenant-readonly' }),
    });
    const boundRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(boundRes.status, 200);
    const boundJson = await parseMcpResponse(boundRes);
    const boundTools = (boundJson.result as { tools: Array<{ name: string }> }).tools;
    assert.equal(boundTools.length, 23, 'Bound MCP without client key must receive server-configured tenant (readonly=23)');
    console.log('✓ Auth gate verified (401 when binding OFF; follows MCP-configured activeTenantId=readonly/23 when ON)');

    // 3. Enterprise MCP tools/list exposes all 59 tools with _meta.card
    const entList = await mcpRpc(baseUrl, 'pbt_ent_demo_key_2026', 'tools/list', {});
    const entTools = (entList.result as { tools: Array<{ name: string; _meta?: { card?: { allowed: boolean } } }> }).tools;
    assert.equal(entTools.length, 59);
    assert.ok(entTools[0]._meta?.card, 'Expected _meta.card on tool definition');
    console.log('✓ Enterprise sees all 59 tools with AI Tool Card metadata');

    // 4. Free tenant in UPSELL mode sees all 59 tools (locked ones tagged), BUT calling send_message hard-blocks
    const freeList = await mcpRpc(baseUrl, 'pbt_free_demo_key_2026', 'tools/list', {});
    const freeTools = (freeList.result as { tools: Array<{ name: string; description: string }> }).tools;
    assert.equal(freeTools.length, 59);
    const sendToolMeta = freeTools.find((t) => t.name === 'pbt_send_message');
    assert.ok(sendToolMeta?.description.includes('[LOCKED'), 'Locked tool should carry [LOCKED] tag in upsell mode');

    const freeCallBlocked = await mcpRpc(baseUrl, 'pbt_free_demo_key_2026', 'tools/call', {
      name: 'pbt_send_message',
      arguments: {
        groupId: ['grp-announcements-001'],
        message: 'Unauthorized send attempt',
        subscriberMobileNo: ['12145550101'],
        messageType: 'Test',
      },
    });
    const freeCallResult = freeCallBlocked.result as { isError: boolean; content: Array<{ text: string }> };
    assert.equal(freeCallResult.isError, true);
    const freePayload = JSON.parse(freeCallResult.content[0].text) as { blocked: boolean; code: string };
    assert.equal(freePayload.blocked, true);
    assert.equal(freePayload.code, 'ENTITLEMENT_DENIED');
    console.log('✓ Free (upsell mode) sees locked tools AND hard-blocks tools/call with ENTITLEMENT_DENIED');

    // 5. Starter tenant in STRICT mode hides higher-tier tools (e.g. webhooks, reports, users)
    const starterList = await mcpRpc(baseUrl, 'pbt_starter_demo_key_2026', 'tools/list', {});
    const starterTools = (starterList.result as { tools: Array<{ name: string }> }).tools;
    assert.ok(!starterTools.some((t) => t.name === 'pbt_get_message_reports'), 'Reports must be hidden for Starter');
    assert.ok(!starterTools.some((t) => t.name === 'pbt_list_users'), 'Users must be hidden for Starter');
    assert.ok(starterTools.some((t) => t.name === 'pbt_send_message'), 'Send message must be visible for Starter');
    console.log(`✓ Starter (strict mode) hides locked tools (${starterTools.length}/59 visible)`);

    // 6. Per-module & per-tool override precedence
    setModuleOverride('tenant-starter', 'reports', true);
    setToolOverride('tenant-starter', 'pbt_send_message', false);
    const starterAfter = await mcpRpc(baseUrl, 'pbt_starter_demo_key_2026', 'tools/list', {});
    const starterAfterTools = (starterAfter.result as { tools: Array<{ name: string }> }).tools;
    assert.ok(starterAfterTools.some((t) => t.name === 'pbt_get_message_reports'), 'Module override ON should expose reports');
    assert.ok(!starterAfterTools.some((t) => t.name === 'pbt_send_message'), 'Tool override OFF should hide send_message');
    console.log('✓ Per-module and per-tool overrides take immediate effect');

    // 7. Credit deduction & dryRun safety + credit exhaustion block
    const beforeEnt = getTenantById('tenant-ent')!;
    const dryRes = await mcpRpc(baseUrl, 'pbt_ent_demo_key_2026', 'tools/call', {
      name: 'pbt_send_message',
      arguments: {
        groupId: ['grp-announcements-001'],
        message: 'Dry run test',
        subscriberMobileNo: ['12145550101', '12145550102'],
        messageType: 'Unicast',
        channelType: 'MMS',
        dryRun: true,
      },
    });
    assert.equal((dryRes.result as { isError: boolean }).isError, false);
    assert.equal(getTenantById('tenant-ent')!.credits_used, beforeEnt.credits_used, 'dryRun must charge 0 credits');

    const mmsRes = await mcpRpc(baseUrl, 'pbt_ent_demo_key_2026', 'tools/call', {
      name: 'pbt_send_message',
      arguments: {
        groupId: ['grp-announcements-001'],
        message: 'Real mock MMS',
        subscriberMobileNo: ['12145550101', '12145550102'],
        messageType: 'Unicast',
        channelType: 'MMS',
      },
    });
    assert.equal((mmsRes.result as { isError: boolean }).isError, false);
    assert.equal(
      getTenantById('tenant-ent')!.credits_used,
      beforeEnt.credits_used + 6,
      '2 MMS messages must charge 6 credits (3 each)'
    );

    updateTenant('tenant-ent', { credit_limit: getTenantById('tenant-ent')!.credits_used + 1 });
    const exhaustedRes = await mcpRpc(baseUrl, 'pbt_ent_demo_key_2026', 'tools/call', {
      name: 'pbt_send_message',
      arguments: {
        groupId: ['grp-announcements-001'],
        message: 'Should fail quota',
        subscriberMobileNo: ['12145550101'],
        messageType: 'Test',
        channelType: 'MMS',
      },
    });
    const exhPayload = JSON.parse((exhaustedRes.result as { content: Array<{ text: string }> }).content[0].text) as { code: string };
    assert.equal(exhPayload.code, 'CREDIT_EXHAUSTED');
    updateTenant('tenant-ent', { credit_limit: 100000 });
    console.log('✓ Credits: dryRun=0, MMS=3/msg, and CREDIT_EXHAUSTED blocks cleanly');

    // 8. Guardrails: max 10 phone lookups & max 2-month report window & code explainer
    const badLookup = await mcpRpc(baseUrl, 'pbt_ent_demo_key_2026', 'tools/call', {
      name: 'pbt_lookup_phone_numbers',
      arguments: { numbers: Array.from({ length: 11 }, (_, i) => `1214555010${i}`) },
    });
    assert.equal((badLookup.result as { isError: boolean }).isError, true);

    const badReport = await mcpRpc(baseUrl, 'pbt_ent_demo_key_2026', 'tools/call', {
      name: 'pbt_get_message_reports',
      arguments: { fromDate: '2026-01-01', toDate: '2026-06-01' },
    });
    assert.equal((badReport.result as { isError: boolean }).isError, true);

    const explain = await mcpRpc(baseUrl, 'pbt_ent_demo_key_2026', 'tools/call', {
      name: 'pbt_explain_status_or_error_code',
      arguments: { code: '1818' },
    });
    const expText = (explain.result as { content: Array<{ text: string }> }).content[0].text;
    assert.ok(expText.includes('10DLC'), 'Status 1818 explanation should mention 10DLC');
    console.log('✓ Guardrails verified (lookup max 10, report max 2 months, status code explainer)');

    // 9. Public capabilities / Tool Cards API + Presets
    applyPresetToTenant('tenant-pro', 'analytics-readonly');
    const capsRes = await fetch(`${baseUrl}/api/mcp/capabilities`, {
      headers: { Authorization: 'Bearer pbt_pro_demo_key_2026' },
    });
    const caps = (await capsRes.json()) as {
      cards: Array<{ allowed: boolean; readOnly: boolean }>;
      openAiFunctions: Array<unknown>;
      systemPromptContext: string;
    };
    assert.ok(caps.cards.filter((c) => c.allowed).every((c) => c.readOnly), 'analytics-readonly preset must allow only readOnly tools');
    assert.ok(caps.openAiFunctions.length > 0);
    assert.ok(caps.systemPromptContext.includes('Enabled Tool Cards'));
    console.log(`✓ Tool Cards API & analytics-readonly preset verified (${caps.openAiFunctions.length} read-only cards)`);

    // 10. Webhook receiver & inspect tool
    const whRes = await fetch(`${baseUrl}/webhooks/pbt/inbound?tenantId=tenant-ent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ Message: 'Hello from automated test!', SubscriberNo: '12145550999' }),
    });
    assert.equal(whRes.status, 200);
    const whEvents = await mcpRpc(baseUrl, 'pbt_ent_demo_key_2026', 'tools/call', {
      name: 'pbt_get_webhook_events',
      arguments: { eventType: 'inbound', limit: 5 },
    });
    assert.ok((whEvents.result as { content: Array<{ text: string }> }).content[0].text.includes('Hello from automated test!'));
    console.log('✓ Webhook receiver & pbt_get_webhook_events verified');

    // 11. Audit log captured allowed & blocked calls
    const logs = getAuditLogs(50);
    assert.ok(logs.some((l) => l.status === 'blocked_entitlement'));
    assert.ok(logs.some((l) => l.status === 'blocked_credits'));
    assert.ok(logs.some((l) => l.status === 'ok'));
    console.log(`✓ Audit log verified (${logs.length} entries recorded)`);

    // 12. MCP Resources
    const resRead = await mcpRpc(baseUrl, 'pbt_ent_demo_key_2026', 'resources/read', {
      uri: 'pbt://docs/compliance',
    });
    assert.ok(JSON.stringify(resRead).includes('STOPALL'));
    console.log('✓ MCP resources verified');

    // 13. Specialized Mock API Permission Profiles (read-only, send-only, crm-no-send, low-credit, suspended)
    // Read-Only Auditor: only readOnly tools exposed, send blocked
    const roList = await mcpRpc(baseUrl, 'pbt_readonly_demo_key_2026', 'tools/list', {});
    const roTools = (roList.result as { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }> }).tools;
    assert.ok(roTools.length > 0 && roTools.every((t) => t.annotations?.readOnlyHint === true), 'Read-Only API must expose only readOnly tools');
    const roSend = await mcpRpc(baseUrl, 'pbt_readonly_demo_key_2026', 'tools/call', {
      name: 'pbt_send_message',
      arguments: { groupId: ['grp-announcements-001'], message: 'nope', subscriberMobileNo: ['12145550101'], messageType: 'Test' },
    });
    assert.equal((roSend.result as { isError: boolean }).isError, true);

    // Send-Only Campaign: can send, cannot read reports/contacts
    const soList = await mcpRpc(baseUrl, 'pbt_sender_only_demo_key_2026', 'tools/list', {});
    const soTools = (soList.result as { tools: Array<{ name: string }> }).tools;
    assert.ok(soTools.some((t) => t.name === 'pbt_send_message'));
    assert.ok(!soTools.some((t) => t.name === 'pbt_get_message_reports'));
    assert.ok(!soTools.some((t) => t.name === 'pbt_list_contacts'));

    // CRM Sync (No Send): can list contacts & segment lists, cannot send
    const crmSend = await mcpRpc(baseUrl, 'pbt_crm_no_send_demo_key_2026', 'tools/call', {
      name: 'pbt_send_message',
      arguments: { groupId: ['grp-announcements-001'], message: 'blocked', subscriberMobileNo: ['12145550101'], messageType: 'Test' },
    });
    assert.equal(JSON.parse((crmSend.result as { content: Array<{ text: string }> }).content[0].text).code, 'ENTITLEMENT_DENIED');

    // Low Credit (2 left): 1 MMS (3 cr) blocked, 1 SMS (1 cr) allowed
    const lcMms = await mcpRpc(baseUrl, 'pbt_low_credit_demo_key_2026', 'tools/call', {
      name: 'pbt_send_message',
      arguments: { groupId: ['grp-announcements-001'], message: 'too expensive', subscriberMobileNo: ['12145550101'], messageType: 'Test', channelType: 'MMS' },
    });
    assert.equal(JSON.parse((lcMms.result as { content: Array<{ text: string }> }).content[0].text).code, 'CREDIT_EXHAUSTED');
    const lcSms = await mcpRpc(baseUrl, 'pbt_low_credit_demo_key_2026', 'tools/call', {
      name: 'pbt_send_message',
      arguments: { groupId: ['grp-announcements-001'], message: 'fits 2 cr', subscriberMobileNo: ['12145550101'], messageType: 'Test', channelType: 'SMS' },
    });
    assert.equal((lcSms.result as { isError: boolean }).isError, false);

    // Suspended Account: even read-only diagnostics blocked
    const suspCall = await mcpRpc(baseUrl, 'pbt_suspended_demo_key_2026', 'tools/call', {
      name: 'pbt_list_groups',
      arguments: { pageNumber: 1, pageSize: 10 },
    });
    assert.equal(JSON.parse((suspCall.result as { content: Array<{ text: string }> }).content[0].text).code, 'ENTITLEMENT_DENIED');
    console.log(`✓ All 5 specialized mock API permission profiles verified (Read-Only=${roTools.length}, Send-Only=${soTools.length}, CRM-No-Send, Low-Credit, Suspended)`);

    console.log('\nALL 13 END-TO-END CHECKS PASSED 🎉');
  } finally {
    server.close();
    resetDbForTests();
    for (const suffix of ['', '-shm', '-wal']) {
      try {
        fs.unlinkSync(tmpDb + suffix);
      } catch {
        // ignore
      }
    }
  }
}

main().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
