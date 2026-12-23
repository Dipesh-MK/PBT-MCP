# PoweredByText (PBT) MCP Platform & Dual-Step Local LLM Agent

A complete, multi-tenant **Model Context Protocol (MCP)** platform for the **PoweredByText (PBT) API v1**, packaged cleanly into **three decoupled apps** inside one repository:

| Folder | Default Port | Purpose |
|---|---|---|
| **`live-mcp/`** | `3456` | **Live-Only PBT MCP Server** — **zero mock data**, zero `mock-client.ts`. Connects strictly to real PBT **Sandbox** (`api-qa.poweredbytext.com`) or **Production** (`api.poweredbytext.com`) using credentials from `.env`. |
| **`mock-mcp/`** | `3457` | **Mock-Only PBT MCP Server** — **zero live PBT calls**. Includes **9 distinct mock API profiles** to test plans, overrides, read-only, send-only, CRM no-send, low-credit quota, and suspended accounts safely. |
| **`agent/`** | `4000` | **Dual-Step Local LLM Chat Agent UI** — a standalone web app powered by local **Ollama** (`llama3.1:8b` default) designed to test **BOTH `mock-mcp/` (`:3457`) and `live-mcp/` (`:3456`)** — plus any generic Streamable HTTP MCP server! Features a cyclic **n8n-style Workflow Graph**, isolated Planner/Authorizer reasoning, dynamic tool nodes, Markdown answers, and full Logs. |

> [!IMPORTANT]
> **No real credentials are committed in this repository.** All `.env.example` files leave `PBT_CLIENT_ID`, `PBT_CLIENT_SECRET`, `PBT_ACCOUNT_ID`, `PBT_ORGUNIT_ID`, and `PBT_GROUP_ID` **intentionally blank**.
>
> **If you fork or clone this repository locally**, copy `.env.example` to `.env` inside `live-mcp/` and **fill in your own PoweredByText `client_id`, `client_secret`, and IDs**. Never commit your real `.env` file.

---

## Snapshots

### PBT MCP Admin Console — AI Tool Cards & Entitlements
Every allowed tool becomes a structured capability card showing module, risk level, credit cost, required fields, endpoint, and example prompts — exportable as JSON Cards, OpenAI Function schemas, or System Prompt context.

![PBT MCP Admin Console — AI Tool Cards](docs/snapshots/mcp-tool-cards.png)

### Dual-Step Chat Agent — Full Observability Logs
Every MCP discovery scan, connection confirmation, profile sync, Planner pass, Authorizer verdict, tool execution, failure, and chatbot reply is recorded with expandable JSON payloads.

![Dual-Step Agent UI — Logs](docs/snapshots/agent-logs.png)

---

## Architecture Overview

### 1. Server-Side Entitlement & API Control (No Client-Side Bypass)
All API permissions, billing plans, overrides, credits, and active-profile selection are enforced **100% on the MCP server side** (`live-mcp/` or `mock-mcp/`). The Chat Agent (`agent/`) stores **zero** mock tenant API keys and cannot choose or elevate its own permissions.

```mermaid
flowchart LR
    A["External Chatbot / Dual-Step Agent (:4000)"] -- "POST /mcp (no key in local bound mode OR Bearer api_key)" --> B["PBT MCP Server (:3456 Live / :3457 Mock)"]
    B --> C{"Entitlement Engine (SQLite)"}
    C -- "Allowed + Credits OK" --> D["Guardrails (10x100, 2-mo, max 10 lookup, dryRun)"]
    D --> E["PBT OAuth2 API (Live) OR Mock Backend (Mock)"]
    C -- "Denied / Suspended / Quota" --> F["Hard Block: ENTITLEMENT_DENIED / CREDIT_EXHAUSTED"]
    B --> G["Audit Log & Webhook Receiver"]
```

- **Strict Enforcement Mode:** Disabled tools are hidden from `tools/list` **and** hard-blocked on `tools/call`.
- **Upsell Enforcement Mode:** Disabled tools stay visible tagged `[LOCKED - <PLAN> REQUIRED]` for discovery **and** still hard-block on `tools/call` with a structured upgrade prompt.
- **Server-Bound Active Tenant Toggle (`🟢 /mcp Bound: ON` / `🔒 /mcp Key Required`):**
  - **ON** (local demo): Any agent connecting without a Bearer header automatically inherits the **Active Tenant** selected on the MCP Admin Console.
  - **OFF** (multi-tenant production): Every request without a valid `Authorization: Bearer <api_key>` returns `HTTP 401`.

### 2. Cyclic Dual-Step Agent Workflow (`agent/` — NOT Sequential!)
Every query runs through a **true loop-driven state machine** with **strictly isolated model contexts** (Agent 2 never sees Agent 1's chain of thought):

```mermaid
flowchart TD
    Q["User Query"] --> A1["Agent 1: Planner & Reviewer (llama3.1:8b)"]
    A1 -- "action: request_tools" --> A2["Agent 2: Independent Authorizer (llama3.1:8b)"]
    A2 -- "REJECTED (loops back w/ feedback, max 2)" --> A1
    A2 -- "APPROVED" --> T["Dynamic Tool Nodes ([R1], [R2]...)"]
    T -- "Results / Error -> Check (max 3 rounds)" --> A1
    A1 -- "action: finish" --> F["Markdown Formatter -> Output Node"]
```

- **Agent 1 (`initial_plan` / `revise_plan` / `review_results`):** Reads MCP Tool Feature Cards and emits strict JSON tool requests, revises if rejected by Agent 2, and checks tool outputs after execution before finishing.
- **Agent 2 (Independent Authorizer):** Sees **only** the raw user query, proposed tool calls, and entitlement flags. Denies unrelated, redundant, destructive (without explicit intent), or locked tools back to Agent 1.
- **Dynamic Tool Nodes:** Spawn dynamically on the n8n-style Workflow Graph only after Agent 2 approves them; clicking any node opens the **Node Inspector** showing reasoning, JSON args, and exact returned tool outputs.
- **Dedicated User-Facing Formatter:** Keeps internal reasoning inside the Workflow Graph while rendering crisp Markdown (**bold**, bullet lists, inline `` `code` ``) in the Chat bubble.

---

## Repository Structure

```text
PBT-MCP/
├── .env.example                 # Root blank environment template (no secrets)
├── .gitignore                   # Blocks .env, node_modules/, dist/, data/, *.sqlite*
├── README.md                    # Complete documentation
├── docs/
│   └── snapshots/
│       ├── mcp-tool-cards.png   # Admin Console AI Tool Cards screenshot
│       └── agent-logs.png       # Dual-Step Agent UI Logs screenshot
├── live-mcp/                    # LIVE-ONLY PBT MCP server (:3456, ZERO mock data)
│   ├── .env.example             # Blank template -> copy to live-mcp/.env
│   ├── package.json
│   ├── tsconfig.json
│   ├── src/
│   └── public/
├── mock-mcp/                    # MOCK-ONLY PBT MCP server (:3457, 9 test profiles)
│   ├── .env.example
│   ├── package.json
│   ├── tsconfig.json
│   ├── src/
│   ├── public/
│   └── test/verify.ts           # 13 automated end-to-end verification checks
└── agent/                       # Standalone Dual-Step Local LLM Agent UI (:4000)
    ├── .env.example             # Ollama & scan port settings
    ├── package.json
    ├── tsconfig.json
    ├── src/
    └── public/
```

---

## Quick Start

### Prerequisites
- **Node.js** `>= 22.5.0` (uses built-in `node:sqlite` — zero native compilation!)
- **Ollama** (for the Dual-Step Agent UI): [https://ollama.com](https://ollama.com) with a local model such as `llama3.1:8b` (`ollama pull llama3.1:8b`)

---

### Option A: Test Safely with **Mock MCP** (`mock-mcp/`, `:3457`) — Zero Credentials Needed!

```bash
cd mock-mcp
npm install
npm run build
npm test          # Runs all 13 automated end-to-end checks
npm start         # Starts Mock MCP Admin Console at http://localhost:3457
```

---

### Option B: Connect to **Real PoweredByText API** (`live-mcp/`, `:3456`)

1. Copy the blank template to `.env`:
   ```bash
   cd live-mcp
   cp .env.example .env
   ```
2. **Open `live-mcp/.env` and fill in YOUR OWN credentials** *(never commit this file!)*:
   ```env
   PBT_DEFAULT_MODE=sandbox        # or "production"
   PBT_CLIENT_ID=<your-client-id>
   PBT_CLIENT_SECRET=<your-client-secret>
   PBT_ACCOUNT_ID=<your-account-id>
   PBT_ORGUNIT_ID=<your-orgunit-id>
   PBT_GROUP_ID=<your-group-id>
   ```
   > **Tip — only have `client_id` and `client_secret`?**
   > You can leave `PBT_ACCOUNT_ID`, `PBT_ORGUNIT_ID`, and `PBT_GROUP_ID` blank at first, then run these 3 read-only calls in the Playground to auto-discover them:
   > 1. `pbt_list_orgunits` → gives you `orgunitId`
   > 2. `pbt_list_groups` (with that `orgunitId`) → gives you `groupId`
   > 3. `pbt_get_group` (with both IDs) → returns **`data.accountId`**!
3. Build and start:
   ```bash
   npm install
   npm run build
   npm start         # Starts Live PBT MCP Console at http://localhost:3456
   ```

> **Zero secrets in SQLite:** The default `Live PBT` tenant stores `NULL` in its DB credential columns and reads `PBT_CLIENT_ID`, `PBT_CLIENT_SECRET`, and default IDs live from `process.env`.

---

### Option C: Start the **Dual-Step Chat Agent UI** (`agent/`, `:4000`)

The Agent UI works with **BOTH** `mock-mcp/` (`:3457`) and `live-mcp/` (`:3456`) — and you can run both servers side by side and switch between them anytime!

```bash
# Terminal 1: Start local LLM runtime
ollama serve

# Terminal 2: Start Agent UI
cd agent
npm install
npm run build
npm start         # Opens http://localhost:4000
```

**Connecting the Agent to Mock MCP or Live PBT MCP:**
1. Open **`http://localhost:4000`**.
2. Click **`⚙ Settings`** (top-right) → **`🔌 MCP Servers & Scan`** → **`🔍 Scan Now`**.
3. It auto-detects any running MCP server on ports `3456`, `3457`, `3000`, `3001`, `5000`, `8000`, `8080` (plus any custom server you add).
4. Click **`Select`** → review server details in the **Confirm MCP Connection** modal → click **`✓ Confirm & Connect`**.
5. Check **`🧠 Local LLM (Ollama)`** subtab to verify Ollama is online and pick your Planner / Authorizer / Synthesizer models (`llama3.1:8b` default; also compatible with `gemma3:4b`, `qwen2.5:1.5b`, etc.).
6. Switch permissions strictly from the **MCP Admin Console** (`:3456` or `:3457`) — the Agent automatically re-syncs before every chat message (or click **`↻ Sync`**).

---

## Mock MCP (`mock-mcp/`) — 9 Built-in Permission Profiles

All 9 profiles run strictly in `mock` mode (zero real SMS/MMS/WhatsApp sent) so you can verify every access-control rule:

| Profile | API Key | Enforcement | Tools Allowed | What It Tests |
|---|---|---|---|---|
| **Acme Trial (Free)** | `pbt_free_demo_key_2026` | `upsell` | 2 / 59 (57 `[LOCKED]`) | Diagnostics only; locked tools show upgrade prompts and return `ENTITLEMENT_DENIED`. |
| **Grace Community (Starter)** | `pbt_starter_demo_key_2026` | `strict` | 37 / 59 | Core SMS/MMS, groups, keywords, contacts, subscribers, inbox. |
| **Summit Retail (Pro)** | `pbt_pro_demo_key_2026` | `strict` | 55 / 59 | Adds orgunits, segment lists, short URLs, carrier look-up, reports. |
| **PBT Showcase (Enterprise)** | `pbt_ent_demo_key_2026` | `strict` | 59 / 59 | Full access including webhooks and active users. |
| **Auditor Bot (Read-Only)** | `pbt_readonly_demo_key_2026` | `strict` | 23 read-only | Read across all 15 modules; **zero** sends, creates, updates, or deletes. |
| **Campaign Sender (Send-Only)** | `pbt_sender_only_demo_key_2026` | `strict` | 8 tools | Send SMS/MMS/WhatsApp, upload media, list groups/templates only. |
| **CRM Sync Bot (No Send)** | `pbt_crm_no_send_demo_key_2026` | `upsell` | Contacts, lists, keywords, lookup | Manages people & segments; sending & deletes locked. |
| **Low Balance (2 Credits Left)** | `pbt_low_credit_demo_key_2026` | `upsell` | Starter (`98/100` used) | 1 SMS (1 credit) succeeds; 1 MMS (3 credits) fails with `CREDIT_EXHAUSTED`. |
| **Past-Due Account (Suspended)** | `pbt_suspended_demo_key_2026` | `upsell` | Pro (`active = false`) | Unpaid billing state — **all 59 tools blocked immediately**. |

### Mock Data Seeded in `mock-mcp/`
- **Account:** `acc-demo-001` (Active, US)
- **Orgunits:** `org-north-001` (*MyBrand North*, default), `org-south-002` (*MyBrand South*)
- **Users:** Alex Rivera (`AccountAdmin`), Maya Patel (`GroupLeader`), Jordan Kim (`Operator`)
- **Groups:** *General Announcements* (SMS/MMS), *VIP Offers* (SMS/MMS), *Hours & Directions* (`INFO`), *WhatsApp Updates* (`WHATSAPP`)
- **Templates:** 4 templates across account, orgunit, group, and WhatsApp scopes
- **Keywords:** `JOIN`, `NEWS`, `HOURS`
- **Contacts:** 2 fake `555` contacts (`Matthew Carter`, `Sarah Jenkins`)
- **Subscribers:** 2 `Active`, 1 `Inactive` (`Marcus Lee`, seeded `1711` status log)
- **Segment List:** *Spring Donors* (`Completed`, 2 subscribers)
- **Message Logs & Webhooks:** 3 sample messages (`1600` Delivered, inbound `TwoWay`, `1711` Inactive) + 2 seeded webhook events

### One-Click Showcase Presets (Admin Console → Access Matrix)
- **Full Platform** (all 15 modules / 59 tools)
- **Messaging Focused** (SMS/MMS/WA sending, templates, groups, short URLs, subscribers)
- **CRM & Audience Sync** (contacts, subscribers, segment lists, keywords, lookup — no sending)
- **Two-Way Support Agent** (conversations, contacts, replies, diagnostics)
- **Analytics Read-Only** (strictly read-only reports, conversations, lookup, metadata)

---

## Complete Reference: All 59 MCP Tools (15 Modules)

| Module | Min Plan | Tools |
|---|---|---|
| **Diagnostics & Context** (2) | `free` | `pbt_explain_status_or_error_code`, `pbt_get_my_capabilities` |
| **Account & Templates** (5) | `starter` | `pbt_get_account`, `pbt_create_account_template`, `pbt_list_account_templates`, `pbt_update_account_template`, `pbt_delete_account_template` |
| **Orgunits / Brands** (7) | `pro` | `pbt_list_orgunits`, `pbt_create_orgunit`, `pbt_update_orgunit`, `pbt_create_orgunit_template`, `pbt_list_orgunit_templates`, `pbt_update_orgunit_template`, `pbt_delete_orgunit_template` |
| **Groups & AutoResponse** (12) | `starter` | `pbt_list_groups`, `pbt_create_group`, `pbt_get_group`, `pbt_update_group`, `pbt_delete_group`, `pbt_create_group_template`, `pbt_list_group_templates`, `pbt_update_group_template`, `pbt_delete_group_template`, `pbt_get_autoresponse_settings`, `pbt_update_autoresponse_settings`, `pbt_get_communication_code` |
| **Keywords** (4) | `starter` | `pbt_list_keywords`, `pbt_add_keyword`, `pbt_update_keyword`, `pbt_delete_keywords` |
| **Contacts** (4) | `starter` | `pbt_list_contacts`, `pbt_add_contact`, `pbt_update_contact` *(full-replace warning)*, `pbt_upload_contact_image` |
| **Subscribers** (4) | `starter` | `pbt_list_subscribers`, `pbt_add_subscriber`, `pbt_remove_subscriber`, `pbt_batch_add_pending_subscribers` *(max 1,000)* |
| **Messages / Send** (4) | `starter` | `pbt_send_message`, `pbt_upload_media_file`, `pbt_upload_segment_message_file`, `pbt_send_segment_message` |
| **Segment Lists** (8) | `pro` | `pbt_list_segment_lists`, `pbt_create_segment_list`, `pbt_upload_segment_list_file`, `pbt_list_segment_list_subscribers`, `pbt_add_segment_list_subscribers`, `pbt_remove_segment_list_subscribers`, `pbt_update_segment_list_subscriber`, `pbt_delete_segment_list` |
| **Conversations** (2) | `starter` | `pbt_get_unread_subscribers`, `pbt_get_subscriber_conversations` *(last 2 months)* |
| **Short URLs** (1) | `pro` | `pbt_create_short_url` |
| **Carrier Look-up** (1) | `pro` | `pbt_lookup_phone_numbers` *(max 10 numbers)* |
| **Reports** (1) | `pro` | `pbt_get_message_reports` *(max 2-month window)* |
| **Webhooks** (3) | `enterprise` | `pbt_get_notification_settings`, `pbt_update_notification_settings`, `pbt_get_webhook_events` |
| **Users** (1) | `enterprise` | `pbt_list_users` |

---

## Connecting External MCP Clients

### Streamable HTTP (Remote / Multi-Tenant / Chatbots)
```json
{
  "mcpServers": {
    "poweredbytext": {
      "url": "http://localhost:3456/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_TENANT_API_KEY>"
      }
    }
  }
}
```

### Local `stdio` (Claude Desktop / Cursor / Antigravity)
```json
{
  "mcpServers": {
    "poweredbytext": {
      "command": "node",
      "args": ["live-mcp/dist/transports/stdio.js"],
      "env": {
        "PBT_MCP_API_KEY": "pbt_live_env_key_2026"
      }
    }
  }
}
```

### Chatbot Tool Cards & Function Schemas REST API
```bash
curl -H "Authorization: Bearer <YOUR_TENANT_API_KEY>" \
  http://localhost:3456/api/mcp/capabilities
```
Returns `cards` (UI-ready capability cards), `openAiFunctions` (allowed tools only), and `systemPromptContext` (ready-to-inject markdown).

---

## Webhook Receivers
Built-in endpoints capture real PBT webhook payloads into SQLite and display them in the **Audit & Webhooks** tab (and via `pbt_get_webhook_events`):
- `POST /webhooks/pbt/inbound`
- `POST /webhooks/pbt/status` *(must respond `200 OK` reliably — 200 failures cause PBT to blacklist the URL)*
- `POST /webhooks/pbt/short-url`

---

## Guardrails & Live PBT API Notes

- **Concurrency & Batch Limits:** `10×100` semaphore (10 parallel requests, max 100 `subscriberMobileNo` per send).
- **Credits Tracking:** `1 SMS = 1 credit`, `1 MMS = 3 credits`, `dryRun: true = 0 credits`.
- **Report Window:** Enforces max 2 months (~62 days) between `fromDate` and `toDate`.
- **Carrier Look-up:** Enforces max 10 phone numbers per call.
- **Batch Pending Subscribers:** Max 1,000 per request (`li.1012`).
- **Media File Size Caps:** US MMS 950 KB · Canada MMS 750 KB · WhatsApp 15 MB.
- **Local LLM ID Sanitization:** Placeholders like `null`, `"default"`, `"<orgunitId>"`, `"<group_id>"` are stripped automatically across all 59 tools and resolved to `.env` / tenant defaults.
- **Phone Number Normalization:** Non-digit formatting (`+1 (214) 555-0199`) is stripped cleanly before calling PBT.
- **Observed Live PBT Sandbox Behaviors:**
  - `POST /reports/message-reports` requires `timeZoneOffset` (`re.1001`) and `groupIds` (`re.1010`) — both defaulted automatically.
  - Both `/accounts/lists` and `/accounts/segment-lists` return `HTTP 200` on Sandbox (configurable via `PBT_SEGMENT_LISTS_PREFIX`).
  - `GET /orgunit/{orgunitId}/contact` (singular) vs `POST /orgunit/{orgunitId}/contacts` (plural) handled accurately.
  - `PUT /contacts/{contactId}` is a **full replace** (omitted fields are cleared by PBT).
  - `POST /messages` is asynchronous (`g.2201` + `transactionTicketId` = *queued*, not handset-delivered). Confirm final status (`1600` Delivered / `1805` Unsupported Country / `1809` Carrier Not Found) via `pbt_get_message_reports` or Status Webhooks.
  - **International / WhatsApp:** US 5-digit short codes generally do not deliver SMS internationally (e.g., India `+91`). For global delivery, provision a **WhatsApp group** (`whatsapp: true`) plus an approved **`Active` WhatsApp template (`templateId`)**.

---

## Production Security Hardening Checklist
1. Never commit `.env` or `data/*.sqlite` — rotate any OAuth2 `client_secret` shared over chat before production.
2. Set **`ADMIN_API_KEY`** in `.env` to protect all `/api/*` admin control-plane endpoints.
3. Click **`🟢 /mcp Bound: ON`** in the Admin Console top bar to switch to **`🔒 /mcp Key Required`** so every client must authenticate with its own Bearer API key.
4. Put the server behind HTTPS (reverse proxy / cloud host) before registering public PBT webhook URLs.

---

## License
MIT
