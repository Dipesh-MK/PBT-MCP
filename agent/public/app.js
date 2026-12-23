const state = {
  data: null,
  runs: [],
  selectedRunId: null,
  selectedNodeId: null,
  pendingConfirmCandidate: null,
  isRunning: false,
};

const $ = (id) => document.getElementById(id);

function esc(v) {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderMarkdown(raw) {
  const safe = esc(raw || '');
  // Extract fenced code blocks first
  const blocks = [];
  let text = safe.replace(/```([\s\S]*?)```/g, (_m, code) => {
    const idx = blocks.length;
    blocks.push(`<pre class="code-block">${code.trim()}</pre>`);
    return `@@BLOCK_${idx}@@`;
  });
  const lines = text.split('\n');
  const out = [];
  let inList = false;
  const closeList = () => { if (inList) { out.push('</ul>'); inList = false; } };
  const inlineFmt = (s) =>
    s
      .replace(/`([^`]+)`/g, '<code class="md-code">$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');

  for (const line of lines) {
    const t = line.trim();
    if (!t) { closeList(); continue; }
    const bMatch = t.match(/^@@BLOCK_(\d+)@@$/);
    if (bMatch) { closeList(); out.push(blocks[Number(bMatch[1])]); continue; }
    const hMatch = t.match(/^#{1,3}\s+(.+)$/);
    if (hMatch) { closeList(); out.push(`<div class="md-h">${inlineFmt(hMatch[1])}</div>`); continue; }
    const liMatch = t.match(/^(?:[-*•]|\d+\.)\s+(.+)$/);
    if (liMatch) {
      if (!inList) { out.push('<ul class="md-list">'); inList = true; }
      out.push(`<li>${inlineFmt(liMatch[1])}</li>`);
      continue;
    }
    closeList();
    out.push(`<p class="md-p">${inlineFmt(t)}</p>`);
  }
  closeList();
  return out.join('');
}

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window.__t);
  window.__t = setTimeout(() => el.classList.add('hidden'), 3000);
}

async function api(url, opts = {}) {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }, ...opts });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

function switchTab(id) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === id));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${id}`));
  if (id === 'workflow') renderWorkflowGraph();
  if (id === 'logs') loadLogs();
}

function switchSubtab(id) {
  document.querySelectorAll('.subtab-btn').forEach((b) => b.classList.toggle('active', b.dataset.subtab === id));
  document.querySelectorAll('.subtab-panel').forEach((p) => p.classList.toggle('active', p.id === `subtab-${id}`));
}

async function bootstrap() {
  const [data, runsRes] = await Promise.all([api('/api/state'), api('/api/runs')]);
  state.data = data;
  state.runs = runsRes.runs || [];
  if (!state.selectedRunId && state.runs.length) state.selectedRunId = state.runs[0].id;
  renderHeader();
  renderToolRail();
  renderSettingsModal();
  renderRunSelector();
  renderWorkflowGraph();
  loadLogs();
}

function renderHeader() {
  const d = state.data;
  if (!d) return;

  $('logCountBadge').textContent = d.logsCount;

  const conn = d.connection;
  if (conn) {
    const allowed = conn.tools.filter((t) => t.allowed).length;
    $('mcpStatusPill').className = 'pill pill-ok';
    $('mcpStatusText').textContent = `${conn.serverName} (${allowed}/${conn.tools.length})`;
    $('assignedProfileBadge').className = 'pill pill-ok';
    $('assignedProfileText').textContent = `MCP Profile: ${conn.assignedTenantName || 'Connected'} (${conn.assignedPlan || 'SERVER'})`;
  } else {
    $('mcpStatusPill').className = 'pill pill-warn';
    $('mcpStatusText').textContent = 'No MCP — Open Settings';
    $('assignedProfileBadge').className = 'pill pill-idle';
    $('assignedProfileText').textContent = 'MCP Profile: None';
  }

  if (!d.ollama.online) {
    $('ollamaBanner').classList.remove('hidden');
    $('ollamaBanner').innerHTML = `<strong>⚠ Ollama is offline.</strong> Run <code>ollama serve</code> in a terminal, then open <strong>Settings → Local LLM</strong> and click Check Ollama.`;
  } else {
    $('ollamaBanner').classList.add('hidden');
  }
}

function setLiveReasoning(stage, model, loopLabel) {
  const pill = $('liveReasoningPill');
  const txt = $('liveReasoningText');
  if (!stage || stage === 'idle' || stage === 'done') {
    pill.className = 'pill pill-idle';
    txt.textContent = 'Idle';
    $('wfActiveModelBadge').textContent = 'Idle';
    $('wfActiveModelBadge').className = 'badge badge-indigo';
    return;
  }
  const labelMap = {
    agent1_plan: `Agent 1: Planning (${model})`,
    agent1_revise: `Agent 1: Revising Rejected Plan (${model})`,
    agent1_review: `Agent 1: Checking Tool Results (${model})`,
    agent2_auth: `Agent 2: Auditing Tools (${model})`,
    tools: `Dynamic Tool Nodes (${model})`,
    output: `Output Node (${model})`,
  };
  const label = loopLabel || labelMap[stage] || `${stage} (${model})`;
  pill.className = 'pill pill-run';
  txt.textContent = label;
  $('wfActiveModelBadge').textContent = label;
  $('wfActiveModelBadge').className = 'badge badge-sky';
}

function renderToolRail() {
  const conn = state.data?.connection;
  const q = $('railSearch').value.trim().toLowerCase();
  if (!conn) {
    $('railSub').textContent = 'Click Settings → Scan Now → Confirm';
    $('railToolsList').innerHTML = `<div class="muted small" style="padding:10px">No MCP server connected yet. Turn on your MCP server in the terminal, click <strong>⚙ Settings</strong>, hit <strong>Scan Now</strong>, and confirm connection.</div>`;
    return;
  }
  const allowedCount = conn.tools.filter((t) => t.allowed).length;
  $('railSub').textContent = `${allowedCount} allowed · ${conn.tools.length - allowedCount} locked (${conn.assignedTenantName || 'MCP'})`;
  const filtered = conn.tools.filter((t) => !q || `${t.name} ${t.title} ${t.module} ${t.summary}`.toLowerCase().includes(q));
  $('railToolsList').innerHTML = filtered
    .map(
      (t) => `
      <div class="rail-card ${t.allowed ? '' : 'locked'}">
        <div class="rail-card-title">
          <span>${esc(t.title)}</span>
          <span class="badge ${t.allowed ? 'badge-emerald' : 'badge-rose'}">${t.allowed ? 'ON' : 'LOCK'}</span>
        </div>
        <div class="rail-card-name">${esc(t.name)}</div>
        <div class="rail-card-desc">${esc(t.summary.slice(0, 95))}${t.summary.length > 95 ? '…' : ''}</div>
      </div>`
    )
    .join('');
}

function renderSettingsModal() {
  const d = state.data;
  if (!d) return;

  // Active Connection Banner
  const conn = d.connection;
  if (conn) {
    const allowed = conn.tools.filter((t) => t.allowed).length;
    $('activeConnCard').classList.remove('hidden');
    $('activeConnCard').innerHTML = `<strong>✅ Connected:</strong> ${esc(conn.serverName)} (<code>${esc(conn.url)}</code>) · Assigned by MCP: <strong>${esc(conn.assignedTenantName || 'Server-Managed')}</strong> <span class="badge badge-indigo">${esc(conn.assignedPlan || '')}</span> · <strong>${allowed}/${conn.tools.length}</strong> tools accessible`;
  } else {
    $('activeConnCard').classList.add('hidden');
  }

  // Saved Servers List
  $('savedServersList').innerHTML = d.servers
    .map(
      (s) => `
      <div class="list-row">
        <div>
          <strong>${esc(s.name)}</strong> ${s.builtIn ? '<span class="badge badge-indigo">Built-in</span>' : ''}
          <div class="muted small"><code>${esc(s.url)}</code> · Auth: ${esc(s.authType)}</div>
        </div>
        <div class="btn-row">
          <button class="btn btn-primary btn-sm" data-select-srv="${esc(s.id)}">Select &amp; Connect</button>
          ${s.builtIn ? '' : `<button class="btn btn-danger btn-sm" data-del-srv="${esc(s.id)}">Delete</button>`}
        </div>
      </div>`
    )
    .join('');

  document.querySelectorAll('[data-select-srv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const srv = d.servers.find((x) => x.id === btn.dataset.selectSrv);
      if (srv) openConfirmModal({ serverId: srv.id, name: srv.name, url: srv.url, authType: srv.authType, healthUrl: srv.healthUrl });
    });
  });
  document.querySelectorAll('[data-del-srv]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/mcp/servers/${btn.dataset.delSrv}`, { method: 'DELETE' });
      toast('Removed MCP server');
      await bootstrap();
    });
  });

  // Ollama status & models
  $('cfgOllamaUrl').value = d.models.ollamaUrl;
  $('ollamaStatusCard').innerHTML = d.ollama.online
    ? `<strong style="color:#6ee7b7">● Ollama Online</strong> — ${d.ollama.models.length} local model(s) detected at <code>${esc(d.ollama.url)}</code>`
    : `<strong style="color:#fcd34d">● Ollama Offline</strong> — ${esc(d.ollama.error || '')}. Run <code>ollama serve</code> in your terminal and click Check Ollama.`;

  const modelNames = d.ollama.models.map((m) => m.name);
  const ensureList = (selected) => {
    const set = new Set([...modelNames, selected]);
    return Array.from(set).map((m) => `<option value="${esc(m)}" ${m === selected ? 'selected' : ''}>${esc(m)}</option>`).join('');
  };
  $('cfgPlannerModel').innerHTML = ensureList(d.models.plannerModel);
  $('cfgAuthorizerModel').innerHTML = ensureList(d.models.authorizerModel);
  $('cfgSynthesizerModel').innerHTML = ensureList(d.models.synthesizerModel);
}

function openConfirmModal(candidate) {
  state.pendingConfirmCandidate = candidate;
  $('confirmMcpBody').innerHTML = `
    <div><strong>Server:</strong> ${esc(candidate.name)}</div>
    <div><strong>MCP URL:</strong> <code>${esc(candidate.url)}</code></div>
    <div><strong>Auth Policy:</strong> ${candidate.authType === 'none' ? 'Managed strictly by MCP server (no client API key)' : esc(candidate.authType)}</div>
    ${candidate.detail ? `<div><strong>Discovery Note:</strong> ${esc(candidate.detail)}</div>` : ''}
    <div class="muted small">Confirming runs a live MCP <code>initialize</code> + <code>tools/list</code> handshake and loads whichever API permissions are configured on the MCP server.</div>
  `;
  $('confirmMcpModal').classList.remove('hidden');
}

async function syncFromMcp() {
  try {
    const res = await api('/api/mcp/sync', { method: 'POST' });
    const c = res.connection;
    toast(`Synced from MCP: ${c.assignedTenantName} (${c.tools.filter((t) => t.allowed).length}/${c.tools.length} tools)`);
    await bootstrap();
  } catch (err) {
    toast(err.message);
  }
}

// ==================== CHAT STREAMING ====================
async function sendQuery(query) {
  if (state.isRunning || !query.trim()) return;
  state.isRunning = true;
  $('sendBtn').disabled = true;

  // Append user bubble
  const msgs = $('chatMessages');
  const welcome = msgs.querySelector('.welcome-card');
  if (welcome) welcome.remove();

  const senderLabel = state.data.connection?.assignedTenantName || 'You';
  const userEl = document.createElement('div');
  userEl.className = 'msg msg-user';
  userEl.innerHTML = `<div class="msg-head"><span>👤 ${esc(senderLabel)}</span></div><div class="msg-body">${esc(query)}</div>`;
  msgs.appendChild(userEl);

  const botEl = document.createElement('div');
  botEl.className = 'msg msg-bot';
  botEl.innerHTML = `<div class="msg-head"><span class="bot-status">🧠 Starting cyclic workflow (Agent 1: ${esc(state.data.models.plannerModel)})…</span></div><div class="msg-body muted">Agent 1 ⇄ Agent 2 → Dynamic Tool Nodes ↻ Agent 1 → Output</div>`;
  msgs.appendChild(botEl);
  msgs.scrollTop = msgs.scrollHeight;

  let latestRun = null;

  try {
    const res = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';

      for (const chunk of parts) {
        const lines = chunk.split('\n');
        let evt = 'message';
        let dataStr = '';
        for (const l of lines) {
          if (l.startsWith('event: ')) evt = l.slice(7).trim();
          if (l.startsWith('data: ')) dataStr += l.slice(6);
        }
        if (!dataStr) continue;
        const payload = JSON.parse(dataStr);
        if (evt === 'run_update') {
          latestRun = payload;
          upsertRun(payload);
          state.selectedRunId = payload.id;
          setLiveReasoning(payload.activeStage, payload.activeModel, payload.activeLoopLabel);
          if (payload.assignedTenantName) {
            const labelEl = userEl.querySelector('.msg-head span');
            if (labelEl) labelEl.textContent = `👤 ${payload.assignedTenantName}`;
          }

          const statusEl = botEl.querySelector('.bot-status');
          const bodyEl = botEl.querySelector('.msg-body');
          const stats = payload.loopStats || {};
          if (payload.activeStage !== 'done') {
            statusEl.textContent = `🔄 ${payload.activeLoopLabel || payload.activeStage} (${payload.activeModel || ''})`;
          } else {
            const okTools = (payload.tools || []).filter((t) => t.status === 'success').length;
            const failedTools = (payload.tools || []).filter((t) => t.status === 'failed').length;
            statusEl.textContent = `✅ Workflow Complete (Agent 1: ${stats.plannerPasses || 1} pass${(stats.plannerPasses || 1) === 1 ? '' : 'es'})`;
            bodyEl.classList.remove('muted');
            bodyEl.innerHTML = renderMarkdown(payload.output?.answer || '(No response text)');
            const foot = document.createElement('div');
            foot.className = 'msg-foot';
            foot.innerHTML = `
              <span class="badge badge-indigo">Agent 1 Loops: ${stats.plannerPasses || 0}</span>
              <span class="badge badge-amber">Rejections ↻: ${stats.rejections || 0}</span>
              <span class="badge badge-sky">Tool Rounds: ${stats.toolRounds || 0}</span>
              <span class="badge badge-emerald">Tool OK: ${okTools}</span>
              ${failedTools ? `<span class="badge badge-rose">Failed: ${failedTools}</span>` : ''}
              <button class="btn btn-secondary btn-sm" data-view-run="${payload.id}">View Loop Graph →</button>
            `;
            botEl.appendChild(foot);
            foot.querySelector('[data-view-run]').addEventListener('click', () => {
              state.selectedRunId = payload.id;
              renderRunSelector();
              switchTab('workflow');
            });
          }
          renderRunSelector();
          if ($('tab-workflow').classList.contains('active')) renderWorkflowGraph();
          msgs.scrollTop = msgs.scrollHeight;
        }
      }
    }
  } catch (err) {
    botEl.querySelector('.bot-status').textContent = '❌ Error';
    botEl.querySelector('.msg-body').textContent = err.message;
  } finally {
    state.isRunning = false;
    $('sendBtn').disabled = false;
    setLiveReasoning('idle');
    const st = await api('/api/state');
    state.data = st;
    $('logCountBadge').textContent = st.logsCount;
    if (latestRun) renderWorkflowGraph();
  }
}

function upsertRun(run) {
  const idx = state.runs.findIndex((r) => r.id === run.id);
  if (idx >= 0) state.runs[idx] = run;
  else state.runs.unshift(run);
}

function renderRunSelector() {
  const sel = $('runSelect');
  if (!state.runs.length) {
    sel.innerHTML = '<option value="">No runs yet</option>';
    return;
  }
  sel.innerHTML = state.runs
    .map((r) => `<option value="${r.id}" ${r.id === state.selectedRunId ? 'selected' : ''}>${esc(r.query.slice(0, 48))}${r.query.length > 48 ? '…' : ''} (${esc(r.status)})</option>`)
    .join('');
}

// ==================== n8n-STYLE CYCLIC WORKFLOW GRAPH ====================
function renderWorkflowGraph() {
  const nodesLayer = $('wfNodes');
  const svg = $('wfArrows');
  const run = state.runs.find((r) => r.id === state.selectedRunId) || state.runs[0];
  if (!run || !run.agent1) {
    nodesLayer.innerHTML = `<div class="empty-insp" style="max-width:460px">Send a message in the <strong>Chat</strong> tab to watch the cyclic workflow live: <strong>Agent 1 ⇄ Agent 2</strong> (loops back on rejection) → <strong>Dynamic Tool Nodes</strong> (created on approval) <strong>↻ back to Agent 1</strong> → <strong>Output Node</strong>.</div>`;
    svg.innerHTML = '';
    return;
  }

  const NODE_W = 228;
  const NODE_H = 98;
  const GAP_X = 90;
  const START_X = 36;
  const TOP_LOOP_SPACE = 110;
  const toolNodes = run.tools || [];
  const mainY = TOP_LOOP_SPACE + 120;
  const outputY = mainY + 178;
  const toolRowHeight = Math.max(1, toolNodes.length) * 116;
  const canvasH = Math.max(outputY + NODE_H + 140, mainY + toolRowHeight + 130);

  const col0X = START_X;                       // User Query
  const col1X = col0X + NODE_W + GAP_X;        // Agent 1 (and Output below it!)
  const col2X = col1X + NODE_W + GAP_X;        // Agent 2
  const col3X = col2X + NODE_W + GAP_X;        // Dynamic Tool Nodes (created when approved!)

  const nodes = [];
  const stats = run.loopStats || { plannerPasses: 0, authorizerPasses: 0, rejections: 0, toolRounds: 0, toolsExecuted: 0, toolsFailed: 0 };

  nodes.push({
    id: 'query',
    x: col0X,
    y: mainY,
    title: '💬 User Query',
    sub: run.assignedTenantName || 'MCP Profile',
    desc: run.query.slice(0, 58) + (run.query.length > 58 ? '…' : ''),
    status: 'completed',
    badge: 'INPUT',
    badgeCls: 'badge-indigo',
  });

  const a1Last = run.agent1.iterations[run.agent1.iterations.length - 1];
  nodes.push({
    id: 'agent1',
    x: col1X,
    y: mainY,
    title: '🧠 Agent 1: Planner/Review',
    sub: run.agent1.model,
    desc: `${stats.plannerPasses} pass${stats.plannerPasses === 1 ? '' : 'es'} · last: ${a1Last?.mode || 'plan'}`,
    status: run.agent1.status,
    badge: run.agent1.status === 'running' ? 'REASONING' : run.agent1.status.toUpperCase(),
    badgeCls: run.agent1.status === 'running' ? 'badge-sky' : run.agent1.status === 'failed' ? 'badge-rose' : 'badge-emerald',
  });

  const a2Last = run.agent2.iterations[run.agent2.iterations.length - 1];
  nodes.push({
    id: 'agent2',
    x: col2X,
    y: mainY,
    title: '🛡️ Agent 2: Authorizer',
    sub: run.agent2.model,
    desc: `${stats.authorizerPasses} audit${stats.authorizerPasses === 1 ? '' : 's'} · ${stats.rejections} rejected ↻`,
    status: run.agent2.status,
    badge:
      run.agent2.status === 'running'
        ? 'AUDITING'
        : a2Last?.verdict === 'rejected'
          ? 'REJECTED'
          : run.agent2.status.toUpperCase(),
    badgeCls:
      run.agent2.status === 'running'
        ? 'badge-sky'
        : run.agent2.status === 'failed' || a2Last?.verdict === 'rejected'
          ? 'badge-amber'
          : run.agent2.status === 'skipped'
            ? 'badge-indigo'
            : 'badge-emerald',
  });

  nodes.push({
    id: 'output',
    x: col1X,
    y: outputY,
    title: '✅ Output Node',
    sub: run.output.model || run.agent1.model,
    desc: run.output.answer ? `${run.output.answer.slice(0, 56)}…` : 'Awaiting Agent 1 sign-off…',
    status: run.output.status,
    badge: run.output.status.toUpperCase(),
    badgeCls: run.output.status === 'completed' ? 'badge-emerald' : run.output.status === 'failed' ? 'badge-rose' : 'badge-indigo',
  });

  // Dynamic Tool Nodes stack neatly to the right of Agent 2
  const totalToolsH = toolNodes.length * 114 - 16;
  const toolsStartY = Math.max(TOP_LOOP_SPACE - 10, Math.round(mainY + NODE_H / 2 - totalToolsH / 2));
  toolNodes.forEach((t, idx) => {
    nodes.push({
      id: t.id,
      x: col3X,
      y: toolsStartY + idx * 114,
      title: `⚡ [R${t.round || 1}] ${t.title}`,
      sub: t.name,
      desc: `${t.status.toUpperCase()}${t.durationMs != null ? ` · ${t.durationMs}ms` : ''}`,
      status: t.status,
      badge: t.status.toUpperCase(),
      badgeCls: t.status === 'success' ? 'badge-emerald' : t.status === 'running' ? 'badge-sky' : t.status === 'failed' ? 'badge-rose' : 'badge-amber',
    });
  });

  const canvasW = (toolNodes.length ? col3X + NODE_W : col2X + NODE_W) + 80;
  nodesLayer.style.width = `${canvasW}px`;
  nodesLayer.style.height = `${canvasH}px`;
  svg.setAttribute('width', String(canvasW));
  svg.setAttribute('height', String(canvasH));

  nodesLayer.innerHTML = nodes
    .map(
      (n) => `
      <div class="wf-node status-${n.status} ${state.selectedNodeId === n.id ? 'selected' : ''}" data-node="${esc(n.id)}" style="left:${n.x}px;top:${n.y}px;width:${NODE_W}px;min-height:${NODE_H}px">
        <div class="wf-node-head">
          <div class="wf-node-title">${esc(n.title)}</div>
          <span class="badge ${n.badgeCls}">${esc(n.badge)}</span>
        </div>
        <div class="wf-node-sub">${esc(n.sub)}</div>
        <div class="wf-node-desc">${esc(n.desc)}</div>
      </div>`
    )
    .join('');

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const defs = `
    <defs>
      <marker id="arr-ok" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#10b981"/></marker>
      <marker id="arr-err" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#f43f5e"/></marker>
      <marker id="arr-reject" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#f59e0b"/></marker>
      <marker id="arr-result" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#38bdf8"/></marker>
    </defs>`;

  const labelPill = (x, y, text, cls) => {
    const w = Math.max(76, text.length * 6.5 + 16);
    return `<g>
      <rect class="edge-label-bg ${cls}" x="${x - w / 2}" y="${y - 11}" width="${w}" height="22" rx="11"/>
      <text class="edge-label-text" x="${x}" y="${y}">${esc(text)}</text>
    </g>`;
  };

  let svgParts = [];

  // 1. User Query -> Agent 1
  const qN = byId.get('query');
  const a1 = byId.get('agent1');
  const a2 = byId.get('agent2');
  const outN = byId.get('output');
  svgParts.push(`<path class="edge-path ok" d="M ${qN.x + NODE_W} ${qN.y + NODE_H / 2} L ${a1.x} ${a1.y + NODE_H / 2}" marker-end="url(#arr-ok)"/>`);

  // 2. Agent 1 -> Agent 2 (Audit)
  if (stats.authorizerPasses > 0 || run.agent2.status !== 'skipped') {
    const ax1 = a1.x + NODE_W;
    const ay1 = a1.y + NODE_H / 2;
    const ax2 = a2.x;
    const active = run.activeStage === 'agent2_auth';
    svgParts.push(`<path class="edge-path ${active ? 'run' : 'ok'}" d="M ${ax1} ${ay1} L ${ax2} ${ay1}" marker-end="url(#${active ? 'arr-result' : 'arr-ok'})"/>`);
    svgParts.push(labelPill((ax1 + ax2) / 2, ay1 - 18, stats.authorizerPasses > 0 ? `Audit ×${stats.authorizerPasses}` : 'Check', 'ok'));
  }

  // 3. TOP LOOP: Agent 2 --[REJECTED ↻]--> Agent 1
  const rejActive = stats.rejections > 0 || run.activeStage === 'agent1_revise';
  {
    const sx = a2.x + NODE_W / 2;
    const sy = a2.y;
    const ex = a1.x + NODE_W / 2;
    const ey = a1.y;
    const arcY = mainY - 78;
    const opacity = rejActive ? '1' : '0.35';
    svgParts.push(`<g opacity="${opacity}">
      <path class="edge-path reject" d="M ${sx} ${sy} C ${sx} ${arcY}, ${ex} ${arcY}, ${ex} ${ey}" marker-end="url(#arr-reject)"/>
      ${labelPill((sx + ex) / 2, arcY + 14, stats.rejections > 0 ? `REJECTED ↻ (×${stats.rejections})` : 'If Rejected ↻', 'reject')}
    </g>`);
  }

  // 4. Dynamic Tool Nodes: Agent 2 -> Tool Node -> BOTTOM LOOP back to Agent 1!
  toolNodes.forEach((t, idx) => {
    const tn = byId.get(t.id);
    // Forward: Agent 2 -> Tool Node
    const sx = a2.x + NODE_W;
    const sy = a2.y + NODE_H / 2;
    const ex = tn.x;
    const ey = tn.y + NODE_H / 2;
    const dx = Math.max(36, (ex - sx) * 0.5);
    svgParts.push(`<path class="edge-path ${t.status === 'running' ? 'run' : 'ok'}" d="M ${sx} ${sy} C ${sx + dx} ${sy}, ${ex - dx} ${ey}, ${ex} ${ey}" marker-end="url(#${t.status === 'running' ? 'arr-result' : 'arr-ok'})"/>`);
    if (idx === 0) svgParts.push(labelPill((sx + ex) / 2, Math.min(sy, ey) - 12, 'Approved', 'ok'));

    // Result Loop Back: Tool Node -> bottom curve -> Agent 1 right/bottom port
    if (t.status === 'success' || t.status === 'failed') {
      const rx1 = tn.x + NODE_W / 2;
      const ry1 = tn.y + NODE_H;
      const rx2 = a1.x + NODE_W - 24;
      const ry2 = a1.y + NODE_H;
      const loopY = Math.max(outputY + NODE_H + 56, ry1 + 56) + idx * 18;
      const cls = t.status === 'failed' ? 'err' : 'result';
      const mk = t.status === 'failed' ? 'arr-err' : 'arr-result';
      svgParts.push(`<path class="edge-path ${cls}" d="M ${rx1} ${ry1} C ${rx1} ${loopY}, ${rx2 + 90} ${loopY}, ${rx2} ${ry2}" marker-end="url(#${mk})"/>`);
      if (idx === toolNodes.length - 1) {
        svgParts.push(labelPill((rx1 + rx2) / 2 + 40, loopY - 22, 'Results → Agent 1 Check ↻', cls));
      }
    }
  });

  // 5. Agent 1 -> Output Node (downward arrow once Agent 1 approves final answer!)
  {
    const ox = a1.x + NODE_W / 2 - 20;
    const oy1 = a1.y + NODE_H;
    const oy2 = outN.y;
    const outDone = run.output.status === 'completed';
    svgParts.push(`<path class="edge-path ${outDone ? 'ok' : ''}" d="M ${ox} ${oy1} L ${ox} ${oy2}" marker-end="url(#arr-ok)"/>`);
    svgParts.push(labelPill(ox, (oy1 + oy2) / 2, outDone ? 'Final Output' : 'When Ready', 'ok'));
  }

  svg.innerHTML = defs + svgParts.join('');

  nodesLayer.querySelectorAll('[data-node]').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedNodeId = el.dataset.node;
      renderWorkflowGraph();
      renderInspector(run, el.dataset.node);
    });
  });

  if (state.selectedNodeId) renderInspector(run, state.selectedNodeId);
}

function renderInspector(run, nodeId) {
  if (nodeId === 'query') {
    $('inspTitle').textContent = 'User Query';
    $('inspSub').textContent = `MCP Profile: ${run.assignedTenantName || 'None'} · Server: ${run.mcpServerName}`;
    $('inspBody').innerHTML = `<div class="insp-section"><h4>Query</h4><div class="insp-text">${esc(run.query)}</div></div>`;
    return;
  }
  if (nodeId === 'agent1') {
    $('inspTitle').textContent = 'Agent 1: Planner & Reviewer';
    $('inspSub').textContent = `Model: ${run.agent1.model} · ${run.agent1.iterations.length} pass(es)`;
    $('inspBody').innerHTML = `
      <div class="insp-section"><h4>Context Isolation</h4><div class="insp-text">${esc(run.agent1.systemPromptRole)}</div></div>
      ${run.agent1.iterations
        .map(
          (it) => `
        <div class="iter-card ${it.action === 'finish' ? 'approved' : ''}">
          <div class="row-between">
            <strong>Pass #${it.iteration} · ${esc(it.mode)}</strong>
            <span class="badge ${it.status === 'failed' ? 'badge-rose' : it.action === 'finish' ? 'badge-emerald' : 'badge-sky'}">${esc(it.action.toUpperCase())}</span>
          </div>
          ${it.triggerNote ? `<div class="muted small">Trigger: ${esc(it.triggerNote)}</div>` : ''}
          <div class="insp-text">${esc(it.reasoning || it.error || 'Running…')}</div>
          ${it.requestedTools.length ? `<pre class="code-block">${esc(JSON.stringify(it.requestedTools, null, 2))}</pre>` : ''}
          ${it.finalAnswer ? `<div class="muted small"><strong>Final Answer Draft:</strong> ${esc(it.finalAnswer.slice(0, 260))}${it.finalAnswer.length > 260 ? '…' : ''}</div>` : ''}
        </div>`
        )
        .join('')}
    `;
    return;
  }
  if (nodeId === 'agent2') {
    $('inspTitle').textContent = 'Agent 2: Independent Authorizer';
    $('inspSub').textContent = `Model: ${run.agent2.model} · ${run.agent2.iterations.length} audit(s)`;
    $('inspBody').innerHTML = `
      <div class="insp-section"><h4>Context Isolation</h4><div class="insp-text">${esc(run.agent2.systemPromptRole)}</div></div>
      ${run.agent2.iterations.length
        ? run.agent2.iterations
            .map(
              (it) => `
        <div class="iter-card ${it.verdict === 'rejected' ? 'rejected' : 'approved'}">
          <div class="row-between">
            <strong>Audit #${it.iteration}</strong>
            <span class="badge ${it.verdict === 'rejected' ? 'badge-amber' : it.verdict === 'partial' ? 'badge-sky' : 'badge-emerald'}">${esc(it.verdict.toUpperCase())}</span>
          </div>
          <div class="insp-text">${esc(it.reasoning || it.error || 'Running…')}</div>
          ${it.decisions
            .map(
              (d) => `<div class="verdict-row">
              <div class="row-between"><code>${esc(d.name)}</code><span class="badge ${d.authorized ? 'badge-emerald' : 'badge-rose'}">${d.authorized ? 'APPROVED' : 'REJECTED ↻'}</span></div>
              <div class="muted small">${esc(d.reason)}</div>
            </div>`
            )
            .join('')}
        </div>`
            )
            .join('')
        : '<div class="empty-insp">Agent 2 was not needed (Agent 1 answered directly without requesting tools).</div>'}
    `;
    return;
  }
  if (nodeId === 'output') {
    const s = run.loopStats || {};
    $('inspTitle').textContent = 'Output Node';
    $('inspSub').textContent = `Final verified response from Agent 1 (${run.output.model})`;
    $('inspBody').innerHTML = `
      <div class="stats-grid">
        <div class="stat-box"><span class="muted">Agent 1 Passes</span><strong>${s.plannerPasses || 0}</strong></div>
        <div class="stat-box"><span class="muted">Agent 2 Audits</span><strong>${s.authorizerPasses || 0}</strong></div>
        <div class="stat-box"><span class="muted">Rejections ↻</span><strong>${s.rejections || 0}</strong></div>
        <div class="stat-box"><span class="muted">Tool Rounds</span><strong>${s.toolRounds || 0}</strong></div>
      </div>
      <div class="insp-section"><h4>Final Answer</h4><div class="insp-text">${renderMarkdown(run.output.answer || 'Pending…')}</div></div>
    `;
    return;
  }

  const tool = run.tools.find((t) => t.id === nodeId);
  if (tool) {
    $('inspTitle').textContent = `[R${tool.round || 1}] ${tool.title}`;
    $('inspSub').textContent = `${tool.name} · ${tool.status.toUpperCase()}${tool.durationMs != null ? ` · ${tool.durationMs}ms` : ''}`;
    $('inspBody').innerHTML = `
      <div class="insp-section"><h4>Authorization Reason</h4><div class="insp-text"><span class="badge badge-emerald">APPROVED</span> ${esc(tool.authReason)}</div></div>
      <div class="insp-section"><h4>Input Arguments (JSON)</h4><pre class="code-block">${esc(JSON.stringify(tool.arguments, null, 2))}</pre></div>
      <div class="insp-section"><h4>Returned Tool Output</h4><pre class="code-block">${esc(JSON.stringify(tool.output ?? { note: 'Awaiting execution' }, null, 2))}</pre></div>
    `;
  }
}

// ==================== LOGS ====================
async function loadLogs() {
  const cat = $('logsCategory').value;
  const search = $('logsSearch').value.trim();
  const qs = new URLSearchParams({ category: cat, search }).toString();
  const { logs } = await api(`/api/logs?${qs}`);
  $('logCountBadge').textContent = logs.length;
  $('logsList').innerHTML = logs.length
    ? logs
        .map(
          (l) => `
      <div class="log-item">
        <div class="log-head" data-toggle-log="${l.id}">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="badge ${l.level === 'error' ? 'badge-rose' : l.level === 'warn' ? 'badge-amber' : l.level === 'success' ? 'badge-emerald' : 'badge-sky'}">${esc(l.category)}</span>
            ${l.model ? `<span class="badge badge-indigo">${esc(l.model)}</span>` : ''}
            <strong>${esc(l.title)}</strong>
          </div>
          <span class="muted small">${esc(l.timestamp.replace('T', ' ').slice(0, 19))}</span>
        </div>
        <div id="ld-${l.id}" class="log-detail hidden">
          <pre class="code-block">${esc(JSON.stringify(l.detail, null, 2))}</pre>
        </div>
      </div>`
        )
        .join('')
    : '<div class="muted small">No logs match your filter yet.</div>';

  document.querySelectorAll('[data-toggle-log]').forEach((el) => {
    el.addEventListener('click', () => $(`ld-${el.dataset.toggleLog}`).classList.toggle('hidden'));
  });
}

// ==================== EVENTS ====================
document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
document.querySelectorAll('.subtab-btn').forEach((b) => b.addEventListener('click', () => switchSubtab(b.dataset.subtab)));
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => $(b.dataset.close).classList.add('hidden')));

$('openSettingsBtn').addEventListener('click', () => {
  renderSettingsModal();
  $('settingsModal').classList.remove('hidden');
});

$('syncMcpBtn').addEventListener('click', syncFromMcp);
$('railSearch').addEventListener('input', renderToolRail);
$('runSelect').addEventListener('change', (e) => {
  state.selectedRunId = e.target.value;
  state.selectedNodeId = null;
  renderWorkflowGraph();
});

$('chatForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('chatInput').value.trim();
  if (!q) return;
  $('chatInput').value = '';
  sendQuery(q);
});
document.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => sendQuery(c.dataset.prompt)));

$('scanMcpBtn').addEventListener('click', async () => {
  $('scanResults').innerHTML = '<div class="muted small">Scanning configured servers &amp; local ports…</div>';
  try {
    const { candidates } = await api('/api/mcp/scan', { method: 'POST' });
    if (!candidates.length) {
      $('scanResults').innerHTML = '<div class="muted small">No live MCP servers detected. Start your MCP server in a terminal and click Scan Now again.</div>';
      return;
    }
    $('scanResults').innerHTML = candidates
      .map(
        (c, i) => `
      <div class="scan-item">
        <div>
          <strong>${esc(c.name)}</strong> <span class="badge badge-emerald">ONLINE</span> <span class="badge badge-indigo">${esc(c.source)}</span>
          <div class="muted small"><code>${esc(c.url)}</code>${c.toolsCount ? ` · ${c.toolsCount} tools` : ''} · ${esc(c.detail || '')}</div>
        </div>
        <button class="btn btn-primary btn-sm" data-pick-cand="${i}">Select</button>
      </div>`
      )
      .join('');
    document.querySelectorAll('[data-pick-cand]').forEach((btn) => {
      btn.addEventListener('click', () => openConfirmModal(candidates[Number(btn.dataset.pickCand)]));
    });
  } catch (err) {
    $('scanResults').innerHTML = `<div class="muted small">${esc(err.message)}</div>`;
  }
});

$('confirmMcpExecuteBtn').addEventListener('click', async () => {
  const c = state.pendingConfirmCandidate;
  if (!c) return;
  $('confirmMcpExecuteBtn').disabled = true;
  $('confirmMcpExecuteBtn').textContent = 'Connecting…';
  try {
    await api('/api/mcp/confirm', {
      method: 'POST',
      body: JSON.stringify({
        serverId: c.serverId || (c.id?.startsWith('scan-') ? undefined : c.id),
        name: c.name,
        url: c.url,
        healthUrl: c.healthUrl,
        authType: c.authType,
      }),
    });
    $('confirmMcpModal').classList.add('hidden');
    toast(`Connected & confirmed: ${c.name}`);
    await bootstrap();
  } catch (err) {
    toast(`Connection failed: ${err.message}`);
  } finally {
    $('confirmMcpExecuteBtn').disabled = false;
    $('confirmMcpExecuteBtn').textContent = '✓ Confirm & Connect';
  }
});

$('disconnectMcpBtn').addEventListener('click', async () => {
  await api('/api/mcp/disconnect', { method: 'POST' });
  toast('Disconnected from MCP server');
  await bootstrap();
});

$('addServerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/mcp/servers', {
      method: 'POST',
      body: JSON.stringify({
        name: $('srvName').value,
        url: $('srvUrl').value,
        authType: $('srvAuthType').value,
        customApiKey: $('srvKey').value || undefined,
      }),
    });
    $('addServerForm').reset();
    toast('Saved custom MCP server');
    await bootstrap();
  } catch (err) {
    toast(err.message);
  }
});

$('checkOllamaBtn').addEventListener('click', async () => {
  const status = await api(`/api/ollama/status?url=${encodeURIComponent($('cfgOllamaUrl').value)}`);
  state.data.ollama = status;
  renderSettingsModal();
  toast(status.online ? `Ollama online (${status.models.length} models)` : 'Ollama still offline — run ollama serve');
});

$('modelsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/settings/models', {
    method: 'POST',
    body: JSON.stringify({
      ollamaUrl: $('cfgOllamaUrl').value,
      plannerModel: $('cfgPlannerModel').value,
      authorizerModel: $('cfgAuthorizerModel').value,
      synthesizerModel: $('cfgSynthesizerModel').value,
    }),
  });
  toast('Saved local LLM model settings');
  await bootstrap();
});

$('logsSearch').addEventListener('input', loadLogs);
$('logsCategory').addEventListener('change', loadLogs);
$('refreshLogsBtn').addEventListener('click', loadLogs);
$('clearLogsBtn').addEventListener('click', async () => {
  await api('/api/logs', { method: 'DELETE' });
  toast('Logs cleared');
  await loadLogs();
});

bootstrap();
