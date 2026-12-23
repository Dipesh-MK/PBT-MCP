import {
  clearAllOverrides,
  getModuleOverrides,
  getPlanById,
  getToolOverrides,
  setModuleOverride,
  setToolOverride,
} from '../db/database.js';
import { ALL_TOOLS, toolInputJsonSchema } from '../tools/registry.js';
import {
  MODULES,
  TOOL_PRESETS,
  type ModuleId,
  type TenantRecord,
  type ToolCard,
  type ToolDefinition,
} from '../tools/types.js';

export interface AccessDecision {
  allowed: boolean;
  reason?: string;
  source: 'tenant_inactive' | 'tool_override' | 'module_override' | 'plan' | 'credit_exhausted';
}

const MODULE_LABEL_MAP = new Map<ModuleId, string>(MODULES.map((m) => [m.id, m.label]));

export function evaluateToolAccess(
  tenant: TenantRecord,
  tool: ToolDefinition,
  options?: { moduleOverrides?: Map<string, boolean>; toolOverrides?: Map<string, boolean>; estimatedCredits?: number }
): AccessDecision {
  if (tenant.active !== 1) {
    return {
      allowed: false,
      source: 'tenant_inactive',
      reason: `Tenant "${tenant.name}" is suspended/inactive. Contact billing to reactivate access.`,
    };
  }

  const modOverrides = options?.moduleOverrides ?? getModuleOverrides(tenant.id);
  const toolOverrides = options?.toolOverrides ?? getToolOverrides(tenant.id);
  const plan = getPlanById(tenant.plan_id);

  let baseAllowed = false;
  let source: AccessDecision['source'] = 'plan';

  if (toolOverrides.has(tool.name)) {
    baseAllowed = toolOverrides.get(tool.name)!;
    source = 'tool_override';
  } else if (modOverrides.has(tool.module)) {
    baseAllowed = modOverrides.get(tool.module)!;
    source = 'module_override';
  } else {
    baseAllowed = Boolean(plan?.included_modules.includes(tool.module));
    source = 'plan';
  }

  if (!baseAllowed) {
    const modLabel = MODULE_LABEL_MAP.get(tool.module) || tool.module;
    const reason =
      source === 'tool_override'
        ? `Tool "${tool.name}" is explicitly disabled for tenant "${tenant.name}".`
        : source === 'module_override'
          ? `Module "${modLabel}" is disabled for tenant "${tenant.name}".`
          : `Requires "${tool.minPlan}" plan or higher (current plan: "${tenant.plan_id}"). Upgrade or enable module "${modLabel}" in Admin Console.`;
    return { allowed: false, source, reason };
  }

  const creditsNeeded = options?.estimatedCredits ?? 0;
  if (creditsNeeded > 0 && tenant.credits_used + creditsNeeded > tenant.credit_limit) {
    return {
      allowed: false,
      source: 'credit_exhausted',
      reason: `Insufficient message credits: need ${creditsNeeded}, remaining ${Math.max(0, tenant.credit_limit - tenant.credits_used)} of ${tenant.credit_limit}.`,
    };
  }

  return { allowed: true, source };
}

export function buildToolCardsForTenant(tenant: TenantRecord): {
  tenant: {
    id: string;
    name: string;
    plan_id: string;
    enforcement_mode: string;
    pbt_mode: string;
    credit_limit: number;
    credits_used: number;
    credits_remaining: number;
  };
  summary: {
    totalTools: number;
    allowedCount: number;
    blockedCount: number;
    allowedModules: string[];
  };
  cards: ToolCard[];
  openAiFunctions: Array<{ type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }>;
  systemPromptContext: string;
} {
  const modOverrides = getModuleOverrides(tenant.id);
  const toolOverrides = getToolOverrides(tenant.id);

  const cards: ToolCard[] = ALL_TOOLS.map((tool) => {
    const decision = evaluateToolAccess(tenant, tool, { moduleOverrides: modOverrides, toolOverrides });
    const jsonSchema = toolInputJsonSchema(tool);
    const requiredFields = Array.isArray(jsonSchema.required) ? (jsonSchema.required as string[]) : [];
    const modLabel = MODULE_LABEL_MAP.get(tool.module) || tool.module;
    const chatbotContext = decision.allowed
      ? `${tool.title} (${tool.name}): ${tool.summary} Cost: ${tool.creditCostLabel}. Risk: ${tool.riskLevel}. Endpoint: ${tool.httpMethod} ${tool.pbtEndpoint}.`
      : `[LOCKED] ${tool.title} (${tool.name}): ${decision.reason}`;

    return {
      name: tool.name,
      title: tool.title,
      module: tool.module,
      moduleLabel: modLabel,
      minPlan: tool.minPlan,
      allowed: decision.allowed,
      reason: decision.reason,
      summary: tool.summary,
      description: tool.description,
      pbtEndpoint: tool.pbtEndpoint,
      httpMethod: tool.httpMethod,
      riskLevel: tool.riskLevel,
      readOnly: tool.readOnly,
      destructive: tool.destructive,
      creditCostLabel: tool.creditCostLabel,
      supportsDryRun: Boolean(tool.supportsDryRun),
      requiredFields,
      examplePrompts: tool.examplePrompts,
      defaultArgs: tool.defaultArgs || {},
      inputSchema: jsonSchema,
      chatbotContext,
    };
  });

  const allowedCards = cards.filter((c) => c.allowed);
  const allowedModules = Array.from(new Set(allowedCards.map((c) => c.module)));

  const openAiFunctions = allowedCards.map((c) => ({
    type: 'function' as const,
    function: {
      name: c.name,
      description: `${c.title}: ${c.description} [${c.creditCostLabel}]`,
      parameters: c.inputSchema,
    },
  }));

  const contextLines = [
    `# PoweredByText (PBT) Assistant Capabilities`,
    `Tenant: ${tenant.name} | Plan: ${tenant.plan_id.toUpperCase()} | Mode: ${tenant.pbt_mode} | Credits Remaining: ${Math.max(0, tenant.credit_limit - tenant.credits_used)}/${tenant.credit_limit}`,
    `Enforcement Mode: ${tenant.enforcement_mode} (${allowedCards.length}/${cards.length} tools enabled)`,
    ``,
    `## Enabled Tool Cards`,
    ...allowedCards.map((c) => `- **${c.title}** (\`${c.name}\`) [${c.moduleLabel}] — ${c.summary} (${c.creditCostLabel}, risk: ${c.riskLevel})`),
  ];

  if (tenant.enforcement_mode === 'upsell' && cards.length > allowedCards.length) {
    contextLines.push(
      ``,
      `## Locked Capabilities (Upgrade Available)`,
      ...cards.filter((c) => !c.allowed).map((c) => `- ~~${c.title}~~ (\`${c.name}\`) — ${c.reason}`)
    );
  }

  return {
    tenant: {
      id: tenant.id,
      name: tenant.name,
      plan_id: tenant.plan_id,
      enforcement_mode: tenant.enforcement_mode,
      pbt_mode: tenant.pbt_mode,
      credit_limit: tenant.credit_limit,
      credits_used: tenant.credits_used,
      credits_remaining: Math.max(0, tenant.credit_limit - tenant.credits_used),
    },
    summary: {
      totalTools: cards.length,
      allowedCount: allowedCards.length,
      blockedCount: cards.length - allowedCards.length,
      allowedModules,
    },
    cards,
    openAiFunctions,
    systemPromptContext: contextLines.join('\n'),
  };
}

export function applyPresetToTenant(tenantId: string, presetId: string): boolean {
  const preset = TOOL_PRESETS.find((p) => p.id === presetId);
  if (!preset) return false;
  clearAllOverrides(tenantId);
  const allowedSet = new Set(preset.modules);
  for (const mod of MODULES) {
    setModuleOverride(tenantId, mod.id, allowedSet.has(mod.id));
  }
  if (preset.readOnlyOnly) {
    for (const tool of ALL_TOOLS) {
      if (allowedSet.has(tool.module) && !tool.readOnly) {
        setToolOverride(tenantId, tool.name, false);
      }
    }
  }
  return true;
}

export function getTenantAccessSnapshot(tenant: TenantRecord) {
  const plan = getPlanById(tenant.plan_id);
  const modOverrides = getModuleOverrides(tenant.id);
  const toolOverrides = getToolOverrides(tenant.id);

  const modules = MODULES.map((m) => {
    const planIncluded = Boolean(plan?.included_modules.includes(m.id));
    const override = modOverrides.has(m.id) ? modOverrides.get(m.id)! : null;
    const effective = override !== null ? override : planIncluded;
    const tools = ALL_TOOLS.filter((t) => t.module === m.id).map((t) => {
      const toolOverride = toolOverrides.has(t.name) ? toolOverrides.get(t.name)! : null;
      const decision = evaluateToolAccess(tenant, t, { moduleOverrides: modOverrides, toolOverrides });
      return {
        name: t.name,
        title: t.title,
        httpMethod: t.httpMethod,
        pbtEndpoint: t.pbtEndpoint,
        riskLevel: t.riskLevel,
        readOnly: t.readOnly,
        destructive: t.destructive,
        creditCostLabel: t.creditCostLabel,
        override: toolOverride,
        allowed: decision.allowed,
        source: decision.source,
        reason: decision.reason,
      };
    });
    return {
      ...m,
      planIncluded,
      override,
      effective,
      tools,
    };
  });

  return {
    modules,
    moduleOverrides: Object.fromEntries(modOverrides),
    toolOverrides: Object.fromEntries(toolOverrides),
  };
}
