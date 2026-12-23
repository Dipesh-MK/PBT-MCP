import { zodToJsonSchema } from 'zod-to-json-schema';
import { groupAndKeywordTools } from './modules/groups.js';
import { messagingAndAnalyticsTools } from './modules/messaging.js';
import { organizationTools } from './modules/organization.js';
import { peopleTools } from './modules/people.js';
import type { ToolDefinition } from './types.js';

export const ALL_TOOLS: ToolDefinition[] = [
  ...organizationTools,
  ...groupAndKeywordTools,
  ...peopleTools,
  ...messagingAndAnalyticsTools,
];

export const TOOL_MAP = new Map<string, ToolDefinition>(ALL_TOOLS.map((t) => [t.name, t]));

export function toolInputJsonSchema(tool: ToolDefinition): Record<string, unknown> {
  const schema = zodToJsonSchema(tool.inputSchema, { target: 'jsonSchema7' }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}
