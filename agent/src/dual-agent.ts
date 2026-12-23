import crypto from 'node:crypto';
import { callMcpTool, confirmMcpConnection } from './mcp-client.js';
import { extractJsonObject, ollamaChat } from './ollama.js';
import { addLog, getState, saveRun, setConnection } from './store.js';
import type {
  AgentRunTrace,
  AuthDecision,
  AuthorizerIteration,
  PlannerIteration,
  RequestedToolCall,
  ToolCardItem,
  ToolExecutionNodeData,
} from './types.js';

export type TraceEventEmitter = (event: string, data: unknown) => void;

const MAX_REVISIONS = 2;
const MAX_TOOL_ROUNDS = 3;

function buildCompactToolLines(tools: ToolCardItem[]): string {
  return tools
    .map((t) => {
      const props = Object.entries(
        (t.inputSchema?.properties || {}) as Record<string, { type?: string; enum?: unknown[] }>
      )
        .slice(0, 8)
        .map(([k, v]) => {
          const req = t.requiredFields.includes(k) ? '*' : '?';
          const ty = v?.enum ? v.enum.join('|') : v?.type || 'any';
          return `${k}${req}:${ty}`;
        })
        .join(', ');
      return `- ${t.name} [${t.module} | ${t.riskLevel}]: ${t.summary}${props ? ` | args(${props})` : ''}`;
    })
    .join('\n');
}

const AGENT1_SYSTEM_PROMPT = `You are AGENT 1 (PLANNER & RESULT REVIEWER) in a cyclic dual-agent MCP workflow.
You do NOT have tool outputs until tools actually run. NEVER invent or fabricate tool outputs!

You operate in ONE of 3 modes:
- "initial_plan": Read the user query and the AVAILABLE TOOLS list.
  * If the query asks for live data or an action (e.g. list groups, get contacts, explain status code, send message, look up numbers), you MUST return "action": "request_tools" with exact tool name(s) and valid "arguments".
  * Only return "action": "finish" if NO tool is needed (e.g. greeting or summarizing available capabilities).
- "revise_plan": Agent 2 (Authorizer) REJECTED your previous tool proposal. Read "authorizerFeedback" carefully! Either propose a corrected minimal list ("action": "request_tools") OR return "action": "finish" explaining why no tool can be run.
- "review_results": Approved tools ALREADY ran and their real JSON outputs are in "EXECUTED_TOOLS_HISTORY".
  * Inspect the returned data carefully!
  * If it answers the user query (or forceFinishNow is true), return "action": "finish" with a concise, accurate "finalAnswer" grounded ONLY in "EXECUTED_TOOLS_HISTORY".
  * If a follow-up tool call is genuinely needed, return "action": "request_tools" with ONLY the new tool(s). Never repeat a tool that already succeeded!

Rules:
- Do NOT pass literal "default" for orgunitId, groupId, or accountId — simply OMIT those optional fields so the MCP server uses the real defaults configured in .env!
- When the user EXPLICITLY asks to create a group, add a subscriber, add a keyword, create a contact, or send a message to a phone number, EXECUTE IT FOR REAL (omit dryRun or set dryRun: false)!
  * For sending a message to specific phone number(s): use pbt_send_message with messageType: "Unicast" (or "Test"), channelType: "SMS", subscriberMobileNo: ["<digits>"], message: "<text>", autoSubscribe: true if they mention a new number.
  * For creating a group: use pbt_create_group with name: "<group name>" (and optional description, info, whatsapp).
  * For adding a subscriber: use pbt_add_subscriber with mobileNo: "<digits>" (plus firstName/lastName if provided).
- Only pass dryRun: true if the user explicitly asks to "dry run", "preview", or "test without sending", OR for irreversible DELETE tools unless the user explicitly confirmed deletion.

NEVER copy a tool card definition back! ALWAYS return EXACTLY this JSON schema:
{
  "reasoning": "Brief explanation of what you are doing in this step.",
  "action": "request_tools",
  "requestedTools": [
    {
      "name": "pbt_list_groups",
      "arguments": { "pageNumber": 1, "pageSize": 10 },
      "reason": "User asked to list groups"
    }
  ],
  "finalAnswer": null
}

When finished (no more tools needed), return:
{
  "reasoning": "Brief explanation of why no more tools are needed.",
  "action": "finish",
  "requestedTools": [],
  "finalAnswer": "Your grounded, helpful answer to the user."
}`;

const FINAL_RESPONDER_PROMPT = `You are the user-facing response formatter for a PoweredByText (PBT) MCP chatbot.
Write ONLY the clean, friendly final answer directly to the user.

STRICT RULES:
- NEVER expose internal thinking, meta-commentary, or workflow narration.
  * Do NOT write phrases like "The user asked...", "The previous tool call...", "Therefore, the final answer is...", "Based on the executed tools history...".
- Address the user naturally ("Here are your groups:" / "I found 2 groups:").
- Carefully read ALL nested fields inside tool outputs (especially output.data.data, output.data, arrays, mobileNo, subscriberNo, name, id, statusCode). Never say "no data" when records exist inside output.data.data!
- Format cleanly in Markdown (for example: "Here are your **2 contacts**:\n- **Name** — \`number\`").
- Put names/titles in **bold** and IDs, phone numbers, status codes, or API codes in backticks.
- Ground EVERY fact strictly in the provided tool results (never invent data).
- If an error or lock occurred, clearly explain what happened and the next step.`;

const AGENT2_SYSTEM_PROMPT = `You are AGENT 2 (INDEPENDENT AUTHORIZER) in a cyclic dual-agent MCP workflow.
You have NO access to Agent 1's reasoning. You receive ONLY the user query, proposed tool call(s), and each tool's entitlement flag.

Rules:
- Set "authorized": true ONLY if the tool exists, "allowedByEntitlement" is true, AND the user query explicitly requires that tool (or directly needs its data).
- Explicitly requested write actions (e.g. "create a group called X", "add 1234567890 as a subscriber", "send 'hello' to 1234567890") MUST be authorized when allowedByEntitlement is true!
- Set "authorized": false if the tool is unrelated, destructive (DELETE) without explicit user request, locked, or missing from MCP.

ALWAYS return EXACTLY this JSON schema:
{
  "reasoning": "Independent check summary.",
  "decisions": [
    {
      "name": "exact_tool_name",
      "authorized": true,
      "reason": "Why it matches or does not match the user query"
    }
  ]
}`;

export async function runDualStepAgent(query: string, emit: TraceEventEmitter): Promise<AgentRunTrace> {
  const state = getState();
  let conn = state.connection;
  const models = state.models;
  const runId = `run-${Date.now()}-${crypto.randomUUID().slice(0, 5)}`;

  // Always refresh live permissions from MCP server before entering the workflow loop!
  if (conn) {
    const activeSrv = state.servers.find((s) => s.id === conn!.serverId);
    if (activeSrv) {
      try {
        const refreshed = await confirmMcpConnection(activeSrv);
        setConnection(refreshed);
        conn = refreshed;
      } catch (err) {
        addLog({
          level: 'warn',
          category: 'connection',
          runId,
          title: 'Could not refresh MCP permissions (using cached snapshot)',
          detail: { error: err instanceof Error ? err.message : String(err) },
        });
      }
    }
  }

  const assignedName = conn ? conn.assignedTenantName : 'No MCP Assigned';
  const assignedPlan = conn ? `${conn.assignedPlan} · ${conn.assignedEnforcement.toUpperCase()}` : 'DISCONNECTED';

  const run: AgentRunTrace = {
    id: runId,
    mode: 'cyclic_workflow',
    query,
    createdAt: new Date().toISOString(),
    status: 'running',
    activeStage: 'agent1_plan',
    activeModel: models.plannerModel,
    activeLoopLabel: 'Initial Plan',
    assignedTenantName: assignedName,
    mcpServerName: conn ? conn.serverName : 'No MCP Connected',
    mcpUrl: conn ? conn.url : '',
    maxRevisions: MAX_REVISIONS,
    maxToolRounds: MAX_TOOL_ROUNDS,
    loopStats: {
      plannerPasses: 0,
      authorizerPasses: 0,
      rejections: 0,
      toolRounds: 0,
      toolsExecuted: 0,
      toolsFailed: 0,
    },
    agent1: {
      model: models.plannerModel,
      systemPromptRole:
        'Isolated Planner & Reviewer (modes: initial_plan, revise_plan after rejection, review_results after tools run)',
      status: 'running',
      iterations: [],
    },
    agent2: {
      model: models.authorizerModel,
      systemPromptRole:
        'Isolated Independent Authorizer (NO Agent 1 reasoning shared — rejects unrequired/locked tools back to Agent 1)',
      status: 'pending',
      iterations: [],
    },
    tools: [],
    output: {
      status: 'pending',
      answer: '',
      model: models.plannerModel,
    },
    edges: [{ from: 'query', to: 'agent1', label: 'Start', kind: 'forward', active: true }],
  };

  const pushUpdate = () => {
    saveRun(run);
    emit('run_update', run);
  };

  const toolsCatalog = conn?.tools || [];
  const toolMap = new Map(toolsCatalog.map((t) => [t.name, t]));
  const allowedTools = toolsCatalog.filter((t) => t.allowed);
  const lockedTools = toolsCatalog.filter((t) => !t.allowed);
  const activeServer = conn ? state.servers.find((s) => s.id === conn.serverId) : undefined;
  const apiKey = activeServer?.customApiKey;

  addLog({
    level: 'info',
    category: 'chatbot',
    runId,
    title: `Workflow started (MCP profile: ${assignedName})`,
    detail: { query, assignedProfile: assignedName, plan: assignedPlan, allowedTools: allowedTools.length },
  });
  pushUpdate();

  let currentMode: PlannerIteration['mode'] = 'initial_plan';
  let revisionCount = 0;
  let toolRound = 0;
  let authorizerFeedback: { reasoning: string; denied: AuthDecision[] } | null = null;
  let triggerNote = 'Initial user query';

  // ==================== CYCLIC WORKFLOW LOOP ====================
  while (true) {
    // --- AGENT 1 (PLAN / REVISE / REVIEW RESULTS) ---
    const iterNum = run.agent1.iterations.length + 1;
    run.loopStats.plannerPasses = iterNum;
    run.agent1.status = 'running';
    run.activeModel = models.plannerModel;
    run.activeStage =
      currentMode === 'initial_plan'
        ? 'agent1_plan'
        : currentMode === 'revise_plan'
          ? 'agent1_revise'
          : 'agent1_review';
    run.activeLoopLabel =
      currentMode === 'initial_plan'
        ? `Agent 1: Initial Plan (Pass #${iterNum})`
        : currentMode === 'revise_plan'
          ? `Agent 1: Revising Rejected Plan (Pass #${iterNum})`
          : `Agent 1: Checking Tool Results (Pass #${iterNum})`;

    const pIter: PlannerIteration = {
      iteration: iterNum,
      mode: currentMode,
      model: models.plannerModel,
      status: 'running',
      reasoning: '',
      action: 'finish',
      requestedTools: [],
      triggerNote,
    };
    run.agent1.iterations.push(pIter);
    pushUpdate();

    const forceFinish = toolRound >= MAX_TOOL_ROUNDS || (currentMode === 'revise_plan' && revisionCount > MAX_REVISIONS);

    try {
      const promptParts = [
        `MODE: ${currentMode}`,
        `PASS_NUMBER: ${iterNum}`,
        `FORCE_FINISH_NOW: ${forceFinish}`,
        `USER_QUERY: ${query}`,
        `MCP_PROFILE: ${assignedName} (${assignedPlan})`,
      ];

      if (conn) {
        promptParts.push(
          `\nAVAILABLE ALLOWED TOOLS (${allowedTools.length}):\n${buildCompactToolLines(allowedTools) || '(none)'}`
        );
        if (lockedTools.length > 0) {
          promptParts.push(
            `\nLOCKED TOOLS (${lockedTools.length} — DO NOT CALL): ${lockedTools.map((t) => t.name).join(', ')}`
          );
        }
      } else {
        promptParts.push('\nMCP_SERVER: NOT CONNECTED. Explain user can click Settings -> Scan Now -> Confirm.');
      }

      if (authorizerFeedback) {
        promptParts.push(`\nAUTHORIZER_FEEDBACK (PREVIOUS PLAN REJECTED):\n${JSON.stringify(authorizerFeedback, null, 2)}`);
      }

      if (run.tools.length > 0) {
        promptParts.push(
          `\nEXECUTED_TOOLS_HISTORY:\n${JSON.stringify(
            run.tools.map((t) => ({
              round: t.round,
              name: t.name,
              status: t.status,
              isError: t.isError,
              arguments: t.arguments,
              output: t.output,
            })),
            null,
            2
          ).slice(0, 12000)}`
        );
      }

      const plannerUserText = promptParts.join('\n');

      addLog({
        level: 'info',
        category: 'planner',
        model: models.plannerModel,
        runId,
        title: `Agent 1 [${currentMode}] started (pass #${iterNum})`,
        detail: { mode: currentMode, triggerNote, forceFinish, toolRound, revisionCount, promptChars: plannerUserText.length },
      });

      const res = await ollamaChat({
        model: models.plannerModel,
        formatJson: true,
        temperature: currentMode === 'review_results' ? 0.2 : 0.1,
        messages: [
          { role: 'system', content: AGENT1_SYSTEM_PROMPT },
          { role: 'user', content: plannerUserText },
        ],
      });

      const parsed = extractJsonObject<{
        reasoning?: string;
        action?: string;
        needsTools?: boolean;
        requestedTools?: Array<{ name?: string; arguments?: Record<string, unknown>; reason?: string }>;
        finalAnswer?: string | null;
        directAnswer?: string | null;
        name?: string;
        arguments?: Record<string, unknown>;
      }>(res.content);

      let requestedTools: RequestedToolCall[] = Array.isArray(parsed.requestedTools)
        ? parsed.requestedTools
            .filter((t) => typeof t?.name === 'string' && t.name.trim().length > 0)
            .map((t) => ({
              name: String(t.name).trim(),
              arguments: t.arguments && typeof t.arguments === 'object' ? t.arguments : {},
              reason: String(t.reason || 'Needed to answer user query'),
            }))
        : [];

      // Recover cleanly if a local 8B model echoes a single tool card object { name: "pbt_..." }
      if (requestedTools.length === 0 && typeof parsed.name === 'string' && toolMap.has(parsed.name)) {
        requestedTools = [
          {
            name: parsed.name,
            arguments: parsed.arguments && typeof parsed.arguments === 'object' ? parsed.arguments : {},
            reason: `Matched tool "${parsed.name}" for user query`,
          },
        ];
      }

      const normalizedKey = (name: string, a: Record<string, unknown>) =>
        `${name}:${JSON.stringify(Object.keys(a).sort().reduce<Record<string, unknown>>((o, k) => { o[k] = a[k]; return o; }, {}))}`;
      const alreadyRanKeys = new Set(
        run.tools.filter((t) => t.status === 'success').map((t) => normalizedKey(t.name, t.arguments))
      );

      // Prevent infinite duplicate loops in review_results: if every requested tool already succeeded, finish now!
      const allDuplicate =
        currentMode === 'review_results' &&
        requestedTools.length > 0 &&
        requestedTools.every((t) => alreadyRanKeys.has(normalizedKey(t.name, t.arguments)));

      const wantsTools =
        !forceFinish &&
        !allDuplicate &&
        requestedTools.length > 0 &&
        (parsed.action === 'request_tools' || (!parsed.finalAnswer && parsed.action !== 'finish'));

      pIter.status = 'completed';
      pIter.durationMs = res.durationMs;
      pIter.reasoning = String(
        parsed.reasoning ||
          (wantsTools ? `Selected ${requestedTools.map((t) => t.name).join(', ')} to fulfill the query.` : 'Ready to answer user.')
      );
      pIter.action = wantsTools ? 'request_tools' : 'finish';
      pIter.requestedTools = wantsTools ? requestedTools : [];
      pIter.finalAnswer = parsed.finalAnswer || parsed.directAnswer || null;

      addLog({
        level: 'success',
        category: 'planner',
        model: models.plannerModel,
        runId,
        title: wantsTools
          ? `Agent 1 [${currentMode}] requested ${requestedTools.length} tool(s) (${res.durationMs}ms)`
          : `Agent 1 [${currentMode}] finished & sending to Output (${res.durationMs}ms)`,
        detail: { reasoning: pIter.reasoning, action: pIter.action, requestedTools: pIter.requestedTools, finalAnswer: pIter.finalAnswer },
      });

      // --- IF AGENT 1 DECIDES WE'RE DONE -> FORMAT CLEAN USER-FACING OUTPUT NODE ---
      if (!wantsTools) {
        run.agent1.status = 'completed';
        if (run.agent2.status === 'pending') run.agent2.status = 'skipped';
        run.activeStage = 'output';
        run.activeModel = models.synthesizerModel;
        run.activeLoopLabel = 'Formatting final answer for Output Node';
        run.output.model = models.synthesizerModel;
        pushUpdate();

        let cleanAnswer = '';
        if (run.tools.length > 0 || !pIter.finalAnswer) {
          try {
            const formatRes = await ollamaChat({
              model: models.synthesizerModel,
              formatJson: false,
              temperature: 0.2,
              messages: [
                { role: 'system', content: FINAL_RESPONDER_PROMPT },
                {
                  role: 'user',
                  content: JSON.stringify(
                    {
                      question: query,
                      mcpProfile: `${assignedName} (${assignedPlan})`,
                      toolResults: run.tools.map((t) => ({
                        tool: t.name,
                        status: t.status,
                        isError: t.isError,
                        arguments: t.arguments,
                        output: t.output,
                      })),
                      ...(run.tools.length === 0 ? { contextNote: pIter.finalAnswer || pIter.reasoning } : {}),
                    },
                    null,
                    2
                  ).slice(0, 18000),
                },
              ],
            });
            cleanAnswer = formatRes.content.trim();
          } catch {
            cleanAnswer = pIter.finalAnswer || 'Completed request. Check the Workflow tab for full tool outputs.';
          }
        } else {
          cleanAnswer = pIter.finalAnswer;
        }

        run.output.status = 'completed';
        run.output.answer =
          cleanAnswer || pIter.finalAnswer || 'Completed request. Check the Workflow tab for full tool outputs.';
        run.edges.push({ from: 'agent1', to: 'output', label: 'Final Output', kind: 'output', active: true });
        run.status = 'completed';
        run.activeStage = 'done';
        run.activeModel = undefined;
        run.completedAt = new Date().toISOString();

        addLog({
          level: 'success',
          category: 'chatbot',
          model: models.synthesizerModel,
          runId,
          title: 'Workflow reached Output Node',
          detail: { answer: run.output.answer, loopStats: run.loopStats },
        });
        pushUpdate();
        return run;
      }

      run.agent1.status = 'completed';
      pushUpdate();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pIter.status = 'failed';
      pIter.error = msg;
      run.agent1.status = 'failed';
      run.output.status = 'failed';
      run.output.answer = `Agent 1 (${models.plannerModel}) failed: ${msg}`;
      run.status = 'failed';
      run.activeStage = 'done';
      run.activeModel = undefined;
      run.completedAt = new Date().toISOString();
      addLog({ level: 'error', category: 'error', model: models.plannerModel, runId, title: 'Agent 1 failed', detail: { error: msg } });
      pushUpdate();
      return run;
    }

    // --- AGENT 2 (INDEPENDENT AUTHORIZER) ---
    const authIterNum = run.agent2.iterations.length + 1;
    run.loopStats.authorizerPasses = authIterNum;
    run.agent2.status = 'running';
    run.activeStage = 'agent2_auth';
    run.activeModel = models.authorizerModel;
    run.activeLoopLabel = `Agent 2: Independent Audit (Pass #${authIterNum})`;
    run.edges.push({
      from: 'agent1',
      to: 'agent2',
      label: `Audit #${authIterNum} (${pIter.requestedTools.length})`,
      kind: 'forward',
      active: true,
    });

    const aIter: AuthorizerIteration = {
      iteration: authIterNum,
      model: models.authorizerModel,
      status: 'running',
      verdict: 'rejected',
      reasoning: '',
      decisions: [],
    };
    run.agent2.iterations.push(aIter);
    pushUpdate();

    let decisions: AuthDecision[] = [];
    try {
      // Strictly isolated payload — ZERO Agent 1 reasoning leaked!
      const authInput = JSON.stringify(
        {
          userQuery: query,
          auditPass: authIterNum,
          mcpAssignedProfile: { name: assignedName, plan: assignedPlan },
          proposedToolCalls: pIter.requestedTools.map((req) => {
            const card = toolMap.get(req.name);
            return {
              name: req.name,
              arguments: req.arguments,
              existsOnMcp: Boolean(card),
              allowedByEntitlement: card ? card.allowed : false,
              lockReason: card?.reason,
              summary: card?.summary || 'Unknown tool — not in MCP Tool Feature Cards',
              riskLevel: card?.riskLevel || 'unknown',
            };
          }),
        },
        null,
        2
      );

      addLog({
        level: 'info',
        category: 'authorizer',
        model: models.authorizerModel,
        runId,
        title: `Agent 2 auditing ${pIter.requestedTools.length} tool(s) (pass #${authIterNum})`,
        detail: { isolatedInput: true, toolNames: pIter.requestedTools.map((t) => t.name) },
      });

      const authRes = await ollamaChat({
        model: models.authorizerModel,
        formatJson: true,
        temperature: 0.05,
        messages: [
          { role: 'system', content: AGENT2_SYSTEM_PROMPT },
          { role: 'user', content: authInput },
        ],
      });

      const parsedAuth = extractJsonObject<{
        reasoning?: string;
        decisions?: Array<{ name?: string; authorized?: boolean; reason?: string }>;
      }>(authRes.content);

      const dMap = new Map<string, AuthDecision>();
      if (Array.isArray(parsedAuth.decisions)) {
        for (const d of parsedAuth.decisions) {
          if (typeof d?.name === 'string') {
            dMap.set(d.name, {
              name: d.name,
              authorized: Boolean(d.authorized),
              reason: String(d.reason || (d.authorized ? 'Explicitly required by query' : 'Not explicitly required')),
            });
          }
        }
      }

      decisions = pIter.requestedTools.map((req) => {
        const card = toolMap.get(req.name);
        if (!card) return { name: req.name, authorized: false, reason: 'Tool does not exist on connected MCP server.' };
        if (!card.allowed) {
          return { name: req.name, authorized: false, reason: `Entitlement locked: ${card.reason || 'Disabled on MCP server'}` };
        }
        const d = dMap.get(req.name);
        if (!d) return { name: req.name, authorized: false, reason: 'Denied by default — Authorizer omitted explicit verdict.' };
        return d;
      });

      const approvedCount = decisions.filter((d) => d.authorized).length;
      aIter.status = 'completed';
      aIter.durationMs = authRes.durationMs;
      aIter.reasoning = String(parsedAuth.reasoning || 'Completed independent check.');
      aIter.decisions = decisions;
      aIter.verdict =
        approvedCount === decisions.length ? 'approved' : approvedCount > 0 ? 'partial' : 'rejected';
      run.agent2.status = 'completed';

      addLog({
        level: approvedCount > 0 ? 'success' : 'warn',
        category: 'authorizer',
        model: models.authorizerModel,
        runId,
        title: `Agent 2 verdict: ${aIter.verdict.toUpperCase()} (${approvedCount}/${decisions.length} approved, ${authRes.durationMs}ms)`,
        detail: { reasoning: aIter.reasoning, decisions },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      aIter.status = 'failed';
      aIter.error = msg;
      aIter.verdict = 'rejected';
      run.agent2.status = 'failed';
      decisions = pIter.requestedTools.map((req) => ({
        name: req.name,
        authorized: false,
        reason: `Authorizer error (fail-closed): ${msg}`,
      }));
      addLog({ level: 'error', category: 'error', model: models.authorizerModel, runId, title: 'Agent 2 failed (fail-closed)', detail: { error: msg } });
    }

    const approvedTools = pIter.requestedTools
      .map((req, idx) => ({ req, decision: decisions[idx] }))
      .filter((x) => x.decision.authorized);

    // --- IF REJECTED -> LOOP BACK TO AGENT 1! ---
    if (approvedTools.length === 0) {
      revisionCount += 1;
      run.loopStats.rejections += 1;
      authorizerFeedback = {
        reasoning: aIter.reasoning || aIter.error || 'All requested tools were rejected.',
        denied: decisions.filter((d) => !d.authorized),
      };
      run.edges.push({
        from: 'agent2',
        to: 'agent1',
        label: `REJECTED ↻ (retry ${revisionCount}/${MAX_REVISIONS})`,
        kind: 'reject_loop',
        active: true,
      });
      currentMode = 'revise_plan';
      triggerNote = `Agent 2 REJECTED pass #${authIterNum} — looping back to Agent 1 with feedback.`;
      addLog({
        level: 'warn',
        category: 'authorizer',
        runId,
        title: `Looping REJECTED plan back to Agent 1 (revision ${revisionCount}/${MAX_REVISIONS})`,
        detail: authorizerFeedback,
      });
      pushUpdate();
      continue;
    }

    // --- IF APPROVED -> DYNAMICALLY CREATE TOOL NODES & EXECUTE EACH ONE! ---
    toolRound += 1;
    run.loopStats.toolRounds = toolRound;
    authorizerFeedback = null;
    run.activeStage = 'tools';
    run.activeModel = conn?.serverName || 'MCP';
    run.activeLoopLabel = `Running ${approvedTools.length} Dynamic Tool Node(s) (Round ${toolRound})`;

    const newNodes: ToolExecutionNodeData[] = approvedTools.map(({ req, decision }, idx) => {
      const card = toolMap.get(req.name);
      const nodeId = `tool-r${toolRound}-${idx}-${req.name}`;
      run.edges.push({
        from: 'agent2',
        to: nodeId,
        label: `Approved R${toolRound}`,
        kind: 'forward',
        active: true,
      });
      return {
        id: nodeId,
        round: toolRound,
        name: req.name,
        title: card?.title || req.name,
        status: 'pending',
        authorized: true,
        authReason: decision.reason,
        arguments: req.arguments,
      };
    });

    run.tools.push(...newNodes);
    pushUpdate(); // Nodes literally pop onto the n8n canvas immediately!

    for (const node of newNodes) {
      node.status = 'running';
      pushUpdate();
      addLog({
        level: 'info',
        category: 'tool_call',
        runId,
        title: `Executing dynamic node [R${node.round}]: ${node.name}`,
        detail: { arguments: node.arguments, url: conn?.url },
      });

      if (!conn) {
        node.status = 'failed';
        node.isError = true;
        node.error = 'No MCP server connected.';
        node.output = { error: node.error };
        run.loopStats.toolsFailed += 1;
      } else {
        try {
          const result = await callMcpTool({
            url: conn.url,
            authType: conn.authType,
            apiKey,
            toolName: node.name,
            arguments: node.arguments,
          });
          node.output = result.output;
          node.isError = result.isError;
          node.durationMs = result.durationMs;
          node.status = result.isError ? 'failed' : 'success';
          run.loopStats.toolsExecuted += 1;
          if (result.isError) run.loopStats.toolsFailed += 1;

          addLog({
            level: result.isError ? 'error' : 'success',
            category: 'tool_result',
            runId,
            title: `Dynamic node ${result.isError ? 'FAILED' : 'OK'} [R${node.round}]: ${node.name} (${result.durationMs}ms)`,
            detail: { arguments: node.arguments, output: result.output },
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          node.status = 'failed';
          node.isError = true;
          node.error = msg;
          node.output = { error: msg };
          run.loopStats.toolsExecuted += 1;
          run.loopStats.toolsFailed += 1;
          addLog({ level: 'error', category: 'error', runId, title: `Tool exception: ${node.name}`, detail: { error: msg } });
        }
      }

      // Add result loop arrow from this finished tool node back to Agent 1!
      run.edges.push({
        from: node.id,
        to: 'agent1',
        label: node.status === 'failed' ? 'Error → Check' : 'Result → Check',
        kind: node.status === 'failed' ? 'error' : 'result_loop',
        active: true,
      });
      pushUpdate();
    }

    // --- LOOP BACK TO AGENT 1 TO CHECK RESPONSES ---
    currentMode = 'review_results';
    triggerNote = `Round ${toolRound} finished (${newNodes.length} tool(s)) — looping back to Agent 1 to inspect outputs.`;
  }
}
