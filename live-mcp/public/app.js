const state = {
  plans: [],
  presets: [],
  modules: [],
  tenants: [],
  serverSettings: { bindActiveTenant: true, activeTenantId: 'tenant-ent' },
  activeTenantId: null,
  activeTenantDetail: null,
  cardsData: null,
  expandedModules: new Set(['messages', 'groups']),
};

const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function riskBadge(risk) {
  if (risk === 'safe') return '<span class="badge badge-emerald">SAFE</span>';
  if (risk === 'moderate') return '<span class="badge badge-sky">MODERATE</span>';
  if (risk === 'high') return '<span class="badge badge-amber">HIGH</span>';
  return '<span class="badge badge-rose">DESTRUCTIVE</span>';
}

async function loadBootstrap() {
  const [health, plansRes, presetsRes, modulesRes, tenantsRes, serverSettings] = await Promise.all([
    api('/api/health'),
    api('/api/plans'),
    api('/api/presets'),
    api('/api/modules'),
    api('/api/tenants'),
    api('/api/server-settings'),
  ]);
  $('sidebarTotalTools').textContent = health.tools;
  state.plans = plansRes.plans;
  state.presets = presetsRes.presets;
  state.modules = modulesRes.modules;
  state.tenants = tenantsRes.tenants;
  state.serverSettings = serverSettings;

  if (!state.activeTenantId || !state.tenants.some((t) => t.id === state.activeTenantId)) {
    state.activeTenantId =
      state.tenants.find((t) => t.id === serverSettings.activeTenantId)?.id ||
      state.tenants.find((t) => t.id === 'tenant-ent')?.id ||
      state.tenants[0]?.id;
  }

  populatePlanSelects();
  populateCardsModuleFilter();
  renderPresetButtons();
  await loadActiveTenant();
}

function populatePlanSelects() {
  const html = state.plans.map((p) => `<option value="${p.id}">${escapeHtml(p.name)} ($${p.price_monthly}/mo)</option>`).join('');
  $('cfgPlan').innerHTML = html;
  $('newTenantPlan').innerHTML = html;
}

function populateCardsModuleFilter() {
  $('cardsFilterModule').innerHTML =
    '<option value="all">All Modules</option>' +
    state.modules.map((m) => `<option value="${m.id}">${escapeHtml(m.icon)} ${escapeHtml(m.label)}</option>`).join('');
}

function renderPresetButtons() {
  $('presetButtons').innerHTML = state.presets
    .map(
      (p) => `
      <button class="preset-btn" data-preset="${p.id}">
        <div class="preset-title">${escapeHtml(p.name)}</div>
        <div class="preset-desc">${escapeHtml(p.description)}</div>
      </button>`
    )
    .join('');
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/tenants/${state.activeTenantId}/apply-preset`, {
          method: 'POST',
          body: JSON.stringify({ presetId: btn.dataset.preset }),
        });
        showToast(`Applied preset: ${btn.dataset.preset}`);
        await refreshAll();
      } catch (err) {
        showToast(err.message);
      }
    });
  });
}

async function loadActiveTenant() {
  if (!state.activeTenantId) return;
  const [detail, cardsData, tenantsRes] = await Promise.all([
    api(`/api/tenants/${state.activeTenantId}`),
    api(`/api/tenants/${state.activeTenantId}/tool-cards`),
    api('/api/tenants'),
  ]);
  state.tenants = tenantsRes.tenants;
  state.activeTenantDetail = detail;
  state.cardsData = cardsData;
  renderTopbar();
  renderOverview();
  renderAccessMatrix();
  renderToolCards();
  renderPlaygroundSelect();
}

async function refreshAll() {
  await loadActiveTenant();
  await Promise.all([loadAuditLogs(), loadWebhooks()]);
}

function renderTopbar() {
  const select = $('tenantSelect');
  select.innerHTML = state.tenants
    .map((t) => `<option value="${t.id}" ${t.id === state.activeTenantId ? 'selected' : ''}>${escapeHtml(t.name)}</option>`)
    .join('');

  const t = state.activeTenantDetail.tenant;
  const s = state.cardsData.summary;
  $('topPlanBadge').textContent = t.plan_id.toUpperCase();
  $('topModeBadge').textContent = t.pbt_mode.toUpperCase();
  $('topModeBadge').className = `badge ${t.pbt_mode === 'production' ? 'badge-rose' : t.pbt_mode === 'sandbox' ? 'badge-sky' : 'badge-emerald'}`;
  $('topEnforcementBadge').textContent = t.enforcement_mode.toUpperCase();
  $('topEnforcementBadge').className = `badge ${t.enforcement_mode === 'strict' ? 'badge-amber' : 'badge-indigo'}`;
  $('topCredits').textContent = `${t.credits_used.toLocaleString()} / ${t.credit_limit.toLocaleString()}`;
  $('topAllowedCount').textContent = `${s.allowedCount} / ${s.totalTools}`;
  const bindBtn = $('bindToggleBtn');
  if (bindBtn) {
    const on = Boolean(state.serverSettings?.bindActiveTenant);
    bindBtn.textContent = on ? '🟢 /mcp Bound: ON' : '🔒 /mcp Key Required';
    bindBtn.title = on
      ? `Connected agents without a key automatically receive "${t.name}" permissions (configured strictly on MCP side). Click to require Bearer API keys.`
      : 'Strict multi-tenant mode: clients must pass Authorization: Bearer <api_key>. Click to bind /mcp to Active Tenant for local demos.';
  }
}

function renderOverview() {
  const t = state.activeTenantDetail.tenant;
  const s = state.cardsData.summary;
  $('kpiGrid').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Allowed Tools</div>
      <div class="kpi-val">${s.allowedCount} <span class="muted" style="font-size:15px">/ ${s.totalTools}</span></div>
      <div class="kpi-sub">${s.blockedCount} blocked by plan/overrides</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Enabled Modules</div>
      <div class="kpi-val">${s.allowedModules.length} <span class="muted" style="font-size:15px">/ ${state.modules.length}</span></div>
      <div class="kpi-sub">Mode: ${escapeHtml(t.enforcement_mode)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Credits Remaining</div>
      <div class="kpi-val">${t.credits_remaining.toLocaleString()}</div>
      <div class="kpi-sub">${t.credits_used.toLocaleString()} used of ${t.credit_limit.toLocaleString()}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">PBT Environment</div>
      <div class="kpi-val" style="text-transform:capitalize">${escapeHtml(t.pbt_mode)}</div>
      <div class="kpi-sub">${t.has_client_secret ? 'OAuth2 secret stored' : 'Mock or awaiting credentials'}</div>
    </div>
  `;

  $('activeTenantStatusBadge').textContent = t.active ? 'Active' : 'Suspended';
  $('activeTenantStatusBadge').className = `badge ${t.active ? 'badge-emerald' : 'badge-rose'}`;
  $('cfgName').value = t.name;
  $('cfgPlan').value = t.plan_id;
  $('cfgEnforcement').value = t.enforcement_mode;
  $('cfgPbtMode').value = t.pbt_mode;
  $('cfgCreditLimit').value = t.credit_limit;
  $('cfgActive').value = String(t.active);
  $('cfgAccountId').value = t.pbt_account_id || '';
  $('cfgOrgunitId').value = t.pbt_default_orgunit_id || '';
  $('cfgGroupId').value = t.pbt_default_group_id || '';
  $('cfgClientId').value = t.pbt_client_id || '';
  $('cfgClientSecret').value = '';

  const origin = window.location.origin;
  $('connectApiKey').textContent = t.api_key;
  $('connectHttpSnippet').textContent = JSON.stringify(
    {
      mcpServers: {
        poweredbytext: {
          url: `${origin}/mcp`,
          headers: { Authorization: `Bearer ${t.api_key}` },
        },
      },
    },
    null,
    2
  );
  $('connectStdioSnippet').textContent = JSON.stringify(
    {
      mcpServers: {
        poweredbytext: {
          command: 'node',
          args: ['dist/transports/stdio.js'],
          env: { PBT_MCP_API_KEY: t.api_key },
        },
      },
    },
    null,
    2
  );
  $('connectCardsCurl').textContent = `curl -H "Authorization: Bearer ${t.api_key}" ${origin}/api/mcp/capabilities`;

  $('tenantsTableBody').innerHTML = state.tenants
    .map(
      (row) => `
      <tr>
        <td><strong>${escapeHtml(row.name)}</strong>${row.active ? '' : ' <span class="badge badge-rose">Suspended</span>'}</td>
        <td><span class="badge badge-indigo">${escapeHtml(row.plan_id)}</span></td>
        <td><span class="badge ${row.enforcement_mode === 'strict' ? 'badge-amber' : 'badge-sky'}">${escapeHtml(row.enforcement_mode)}</span></td>
        <td>${escapeHtml(row.pbt_mode)}</td>
        <td>${row.summary.allowedCount} / ${row.summary.totalTools}</td>
        <td>${row.credits_used.toLocaleString()} / ${row.credit_limit.toLocaleString()}</td>
        <td><code>${escapeHtml(row.api_key)}</code></td>
        <td><button class="btn btn-secondary btn-sm" data-switch-tenant="${row.id}">${row.id === state.activeTenantId ? 'Selected' : 'Switch'}</button></td>
      </tr>`
    )
    .join('');

  document.querySelectorAll('[data-switch-tenant]').forEach((b) => {
    b.addEventListener('click', async () => {
      state.activeTenantId = b.dataset.switchTenant;
      state.serverSettings = await api('/api/server-settings', {
        method: 'PATCH',
        body: JSON.stringify({ activeTenantId: state.activeTenantId }),
      });
      showToast(`MCP Active API set to ${state.serverSettings.activeTenantName}`);
      await refreshAll();
    });
  });
}

function renderAccessMatrix() {
  const modules = state.activeTenantDetail.access.modules;
  $('accessMatrixContainer').innerHTML = modules
    .map((m) => {
      const expanded = state.expandedModules.has(m.id);
      const ov = m.override;
      return `
      <div class="module-card">
        <div class="module-head" data-toggle-mod="${m.id}">
          <div class="module-title">
            <span style="font-size:18px">${m.icon}</span>
            <div>
              <strong>${escapeHtml(m.label)}</strong>
              <span class="badge ${m.effective ? 'badge-emerald' : 'badge-rose'}" style="margin-left:8px">${m.effective ? 'ENABLED' : 'LOCKED'}</span>
              <span class="badge badge-indigo" style="margin-left:4px">Min: ${m.minPlan}</span>
              <div class="muted" style="font-size:12px">${escapeHtml(m.description)} (${m.tools.length} ${m.tools.length === 1 ? 'tool' : 'tools'})</div>
            </div>
          </div>
          <div class="tri-group" data-stop-prop>
            <button class="tri-btn ${ov === null ? 'active-default' : ''}" data-mod-ov="${m.id}" data-val="null">Plan (${m.planIncluded ? 'ON' : 'OFF'})</button>
            <button class="tri-btn ${ov === true ? 'active-on' : ''}" data-mod-ov="${m.id}" data-val="true">Force ON</button>
            <button class="tri-btn ${ov === false ? 'active-off' : ''}" data-mod-ov="${m.id}" data-val="false">Force OFF</button>
          </div>
        </div>
        <div class="module-tools ${expanded ? '' : 'collapsed'}">
          ${m.tools
            .map(
              (t) => `
            <div class="tool-row">
              <div>
                <strong>${escapeHtml(t.title)}</strong>
                <code style="color:#38bdf8;font-size:11px;margin-left:6px">${escapeHtml(t.name)}</code>
                ${riskBadge(t.riskLevel)}
                <div class="muted" style="font-size:11.5px">${escapeHtml(t.httpMethod)} ${escapeHtml(t.pbtEndpoint)} · ${escapeHtml(t.creditCostLabel)} · ${t.allowed ? '<span style="color:#6ee7b7">Allowed</span>' : `<span style="color:#fda4af">Blocked (${escapeHtml(t.source)})</span>`}</div>
              </div>
              <div class="tri-group">
                <button class="tri-btn ${t.override === null ? 'active-default' : ''}" data-tool-ov="${t.name}" data-val="null">Inherit</button>
                <button class="tri-btn ${t.override === true ? 'active-on' : ''}" data-tool-ov="${t.name}" data-val="true">ON</button>
                <button class="tri-btn ${t.override === false ? 'active-off' : ''}" data-tool-ov="${t.name}" data-val="false">OFF</button>
              </div>
            </div>`
            )
            .join('')}
        </div>
      </div>`;
    })
    .join('');

  document.querySelectorAll('[data-stop-prop]').forEach((el) => {
    el.addEventListener('click', (e) => e.stopPropagation());
  });
  document.querySelectorAll('[data-toggle-mod]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = el.dataset.toggleMod;
      if (state.expandedModules.has(id)) state.expandedModules.delete(id);
      else state.expandedModules.add(id);
      renderAccessMatrix();
    });
  });
  document.querySelectorAll('[data-mod-ov]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const val = btn.dataset.val === 'null' ? null : btn.dataset.val === 'true';
      await api(`/api/tenants/${state.activeTenantId}/overrides/modules/${btn.dataset.modOv}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: val }),
      });
      showToast(`Module ${btn.dataset.modOv} override updated`);
      await loadActiveTenant();
    });
  });
  document.querySelectorAll('[data-tool-ov]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const val = btn.dataset.val === 'null' ? null : btn.dataset.val === 'true';
      await api(`/api/tenants/${state.activeTenantId}/overrides/tools/${btn.dataset.toolOv}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: val }),
      });
      showToast(`Tool ${btn.dataset.toolOv} override updated`);
      await loadActiveTenant();
    });
  });
}

function renderToolCards() {
  const q = $('cardsSearch').value.trim().toLowerCase();
  const status = $('cardsFilterStatus').value;
  const mod = $('cardsFilterModule').value;

  const filtered = state.cardsData.cards.filter((c) => {
    if (status === 'allowed' && !c.allowed) return false;
    if (status === 'locked' && c.allowed) return false;
    if (mod !== 'all' && c.module !== mod) return false;
    if (q && !`${c.name} ${c.title} ${c.summary} ${c.pbtEndpoint} ${c.moduleLabel}`.toLowerCase().includes(q)) return false;
    return true;
  });

  $('toolCardsGrid').innerHTML = filtered
    .map(
      (c) => `
      <div class="tool-card ${c.allowed ? '' : 'locked'}">
        <div class="tool-card-head">
          <div>
            <div class="tool-card-title">${escapeHtml(c.title)}</div>
            <div class="tool-card-name">${escapeHtml(c.name)}</div>
          </div>
          <span class="badge ${c.allowed ? 'badge-emerald' : 'badge-rose'}">${c.allowed ? 'ALLOWED' : 'LOCKED'}</span>
        </div>
        <div class="badge-row">
          <span class="badge badge-indigo">${escapeHtml(c.moduleLabel)}</span>
          ${riskBadge(c.riskLevel)}
          <span class="badge badge-sky">${escapeHtml(c.creditCostLabel)}</span>
        </div>
        <div class="tool-card-summary">${escapeHtml(c.summary)}</div>
        ${c.allowed ? '' : `<div style="font-size:11.5px;color:#fda4af">⛔ ${escapeHtml(c.reason || '')}</div>`}
        <div class="tool-card-endpoint">${escapeHtml(c.httpMethod)} ${escapeHtml(c.pbtEndpoint)}</div>
        <div class="tool-card-prompts"><strong>Try asking AI:</strong> “${escapeHtml(c.examplePrompts[0] || c.title)}”</div>
        <div class="tool-card-foot">
          <span class="muted" style="font-size:11px">Required: ${c.requiredFields.length ? escapeHtml(c.requiredFields.join(', ')) : 'none'}</span>
          <button class="btn btn-secondary btn-sm" data-open-pg="${escapeHtml(c.name)}">Test in Playground</button>
        </div>
      </div>`
    )
    .join('');

  document.querySelectorAll('[data-open-pg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab('playground');
      $('pgToolSelect').value = btn.dataset.openPg;
      updatePlaygroundMeta();
    });
  });
}

function renderPlaygroundSelect() {
  const prev = $('pgToolSelect').value;
  $('pgToolSelect').innerHTML = state.cardsData.cards
    .map((c) => `<option value="${c.name}">${c.allowed ? '✅' : '🔒'} ${escapeHtml(c.title)} (${escapeHtml(c.name)})</option>`)
    .join('');
  if (prev && state.cardsData.cards.some((c) => c.name === prev)) {
    $('pgToolSelect').value = prev;
  }
  updatePlaygroundMeta();
}

function updatePlaygroundMeta() {
  const name = $('pgToolSelect').value;
  const card = state.cardsData.cards.find((c) => c.name === name);
  if (!card) return;
  $('pgToolMeta').innerHTML = `
    <div class="badge-row" style="margin-bottom:6px">
      <span class="badge ${card.allowed ? 'badge-emerald' : 'badge-rose'}">${card.allowed ? 'ALLOWED' : 'LOCKED (WILL BLOCK)'}</span>
      ${riskBadge(card.riskLevel)}
      <span class="badge badge-indigo">${escapeHtml(card.moduleLabel)}</span>
      <span class="badge badge-sky">${escapeHtml(card.creditCostLabel)}</span>
    </div>
    <div>${escapeHtml(card.description)}</div>
    ${card.allowed ? '' : `<div style="color:#fda4af;margin-top:6px">⛔ ${escapeHtml(card.reason || '')}</div>`}
  `;
  $('pgArgsInput').value = JSON.stringify(card.defaultArgs || {}, null, 2);
}

async function runPlaygroundTool() {
  const toolName = $('pgToolSelect').value;
  let args = {};
  try {
    args = $('pgArgsInput').value.trim() ? JSON.parse($('pgArgsInput').value) : {};
  } catch (err) {
    showToast(`Invalid JSON: ${err.message}`);
    return;
  }
  $('pgStatusText').textContent = 'Running...';
  try {
    const res = await api(`/api/tenants/${state.activeTenantId}/test-tool`, {
      method: 'POST',
      body: JSON.stringify({ toolName, arguments: args }),
    });
    const r = res.result;
    $('pgResultBadges').innerHTML = `
      <span class="badge ${r.isError ? 'badge-rose' : 'badge-emerald'}">${escapeHtml(r.status)}</span>
      <span class="badge badge-sky">${r.durationMs} ms</span>
      <span class="badge badge-amber">Credits: ${r.creditsCharged}</span>
    `;
    $('pgResultOutput').textContent = JSON.stringify(r.payload, null, 2);
    $('pgStatusText').textContent = '';
    await refreshAll();
  } catch (err) {
    $('pgResultOutput').textContent = err.message;
    $('pgStatusText').textContent = 'Error';
  }
}

async function loadAuditLogs() {
  const onlyActive = $('auditFilterTenant').checked;
  const qs = onlyActive && state.activeTenantId ? `?tenantId=${encodeURIComponent(state.activeTenantId)}&limit=60` : '?limit=60';
  const { logs } = await api(`/api/audit-logs${qs}`);
  $('auditTableBody').innerHTML = logs.length
    ? logs
        .map(
          (l) => `
      <tr>
        <td class="muted">${escapeHtml(l.created_at)}</td>
        <td><code>${escapeHtml(l.tenant_id)}</code></td>
        <td><code>${escapeHtml(l.tool_name)}</code></td>
        <td><span class="badge ${l.allowed ? (l.status === 'error' || l.status === 'validation_error' ? 'badge-amber' : 'badge-emerald') : 'badge-rose'}">${escapeHtml(l.status)}</span></td>
        <td>${l.credits_charged}</td>
        <td>${l.duration_ms} ms</td>
        <td><code>${escapeHtml(l.error_code || '—')}</code></td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="7" class="muted">No audit events recorded yet. Run a tool in the Playground!</td></tr>';
}

async function loadWebhooks() {
  const { events } = await api('/api/webhook-events?limit=25');
  $('webhookEventsList').innerHTML = events.length
    ? events
        .map(
          (e) => `
      <div class="webhook-item">
        <div class="webhook-head">
          <div class="badge-row">
            <span class="badge ${e.event_type === 'inbound' ? 'badge-sky' : e.event_type === 'status' ? 'badge-emerald' : 'badge-indigo'}">${escapeHtml(e.event_type)}</span>
            ${e.status_code ? `<span class="badge badge-amber">Status ${escapeHtml(e.status_code)}</span>` : ''}
            <code style="font-size:11px;color:#94a3b8">${escapeHtml(e.tenant_id)}</code>
          </div>
          <span class="muted" style="font-size:11.5px">${escapeHtml(e.received_at)}</span>
        </div>
        <pre class="code-block">${escapeHtml(JSON.stringify(e.payload, null, 2))}</pre>
      </div>`
        )
        .join('')
    : '<p class="muted">No webhook events yet. Click a Simulate button above.</p>';
}

function switchTab(tabId) {
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabId}`));
  if (tabId === 'observability') {
    loadAuditLogs();
    loadWebhooks();
  }
}

// Event bindings
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

$('tenantSelect').addEventListener('change', async (e) => {
  state.activeTenantId = e.target.value;
  state.serverSettings = await api('/api/server-settings', {
    method: 'PATCH',
    body: JSON.stringify({ activeTenantId: state.activeTenantId }),
  });
  showToast(`MCP Active API set to ${state.serverSettings.activeTenantName}`);
  await refreshAll();
});

$('bindToggleBtn').addEventListener('click', async () => {
  const next = !state.serverSettings?.bindActiveTenant;
  state.serverSettings = await api('/api/server-settings', {
    method: 'PATCH',
    body: JSON.stringify({ bindActiveTenant: next, activeTenantId: state.activeTenantId }),
  });
  showToast(
    next
      ? `/mcp bound to Active Tenant (${state.serverSettings.activeTenantName})`
      : '/mcp now requires explicit Bearer API keys'
  );
  renderTopbar();
});

$('refreshBtn').addEventListener('click', refreshAll);

$('tenantConfigForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api(`/api/tenants/${state.activeTenantId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        name: $('cfgName').value,
        plan_id: $('cfgPlan').value,
        enforcement_mode: $('cfgEnforcement').value,
        pbt_mode: $('cfgPbtMode').value,
        credit_limit: Number($('cfgCreditLimit').value),
        active: $('cfgActive').value === 'true',
        pbt_account_id: $('cfgAccountId').value || null,
        pbt_default_orgunit_id: $('cfgOrgunitId').value || null,
        pbt_default_group_id: $('cfgGroupId').value || null,
        pbt_client_id: $('cfgClientId').value || null,
        pbt_client_secret: $('cfgClientSecret').value || '',
      }),
    });
    showToast('Tenant settings saved');
    await loadActiveTenant();
  } catch (err) {
    showToast(err.message);
  }
});

$('resetCreditsBtn').addEventListener('click', async () => {
  await api(`/api/tenants/${state.activeTenantId}/reset-credits`, { method: 'POST' });
  showToast('Credits reset to 0');
  await loadActiveTenant();
});

$('deleteTenantBtn').addEventListener('click', async () => {
  if (state.tenants.length <= 1) return showToast('Cannot delete the last tenant.');
  if (!confirm('Delete this tenant permanently?')) return;
  await api(`/api/tenants/${state.activeTenantId}`, { method: 'DELETE' });
  state.activeTenantId = null;
  showToast('Tenant deleted');
  await loadBootstrap();
});

$('clearOverridesBtn').addEventListener('click', async () => {
  await api(`/api/tenants/${state.activeTenantId}/clear-overrides`, { method: 'POST' });
  showToast('Reset all overrides to plan defaults');
  await loadActiveTenant();
});

$('cardsSearch').addEventListener('input', renderToolCards);
$('cardsFilterStatus').addEventListener('change', renderToolCards);
$('cardsFilterModule').addEventListener('change', renderToolCards);

document.querySelectorAll('[data-export]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const type = btn.dataset.export;
    if (type === 'json') {
      $('exportModalTitle').textContent = 'AI Tool Cards (JSON)';
      $('exportModalCode').textContent = JSON.stringify(state.cardsData.cards.filter((c) => c.allowed), null, 2);
    } else if (type === 'openai') {
      $('exportModalTitle').textContent = 'OpenAI Function Calling Schemas';
      $('exportModalCode').textContent = JSON.stringify(state.cardsData.openAiFunctions, null, 2);
    } else {
      $('exportModalTitle').textContent = 'Chatbot System Prompt Context';
      $('exportModalCode').textContent = state.cardsData.systemPromptContext;
    }
    $('exportModal').classList.remove('hidden');
  });
});

$('pgToolSelect').addEventListener('change', updatePlaygroundMeta);
$('pgResetArgsBtn').addEventListener('click', updatePlaygroundMeta);
$('pgRunBtn').addEventListener('click', runPlaygroundTool);
$('auditFilterTenant').addEventListener('change', loadAuditLogs);

document.querySelectorAll('[data-sim-wh]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    await api('/api/webhook-events/simulate', {
      method: 'POST',
      body: JSON.stringify({ eventType: btn.dataset.simWh, tenantId: state.activeTenantId }),
    });
    showToast(`Simulated ${btn.dataset.simWh} webhook`);
    await loadWebhooks();
  });
});

$('openNewTenantBtn').addEventListener('click', () => $('newTenantModal').classList.remove('hidden'));
$('newTenantForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const { tenant } = await api('/api/tenants', {
      method: 'POST',
      body: JSON.stringify({
        name: $('newTenantName').value,
        plan_id: $('newTenantPlan').value,
        enforcement_mode: $('newTenantEnforcement').value,
        pbt_mode: $('newTenantMode').value,
      }),
    });
    $('newTenantModal').classList.add('hidden');
    $('newTenantForm').reset();
    state.activeTenantId = tenant.id;
    showToast(`Created tenant: ${tenant.name}`);
    await loadBootstrap();
  } catch (err) {
    showToast(err.message);
  }
});

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => $(btn.dataset.close).classList.add('hidden'));
});

document.querySelectorAll('[data-copy]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const text = $(btn.dataset.copy).textContent;
    await navigator.clipboard.writeText(text);
    showToast('Copied to clipboard');
  });
});

loadBootstrap().then(() => Promise.all([loadAuditLogs(), loadWebhooks()])).catch((err) => showToast(err.message));
