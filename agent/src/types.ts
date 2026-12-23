export type AuthType = 'none' | 'bearer' | 'x-api-key';

export interface McpServerConfig {
  id: string;
  name: string;
  url: string;
  authType: AuthType;
  customApiKey?: string;
  healthUrl?: string;
  builtIn?: boolean;
}

export interface ToolCardItem {
  name: string;
  title: string;
  module: string;
  summary: string;
  description: string;
  allowed: boolean;
  reason?: string;
  riskLevel: string;
  creditCostLabel: string;
  httpMethod?: string;
  endpoint?: string;
  requiredFields: string[];
  examplePrompts: string[];
  inputSchema: Record<string, unknown>;
}

export interface ConfirmedConnection {
  serverId: string;
  serverName: string;
  url: string;
  authType: AuthType;
  serverInfo?: { name?: string; version?: string };
  protocolVersion?: string;
  connectedAt: string;
  assignedTenantName: string;
  assignedPlan: string;
  assignedEnforcement: string;
  tools: ToolCardItem[];
  source: 'pbt_capabilities' | 'mcp_tools_list';
}

export interface ModelSettings {
  ollamaUrl: string;
  plannerModel: string;
  authorizerModel: string;
  synthesizerModel: string;
}

export type LogCategory =
  | 'discovery'
  | 'connection'
  | 'planner'
  | 'authorizer'
  | 'tool_call'
  | 'tool_result'
  | 'chatbot'
  | 'error'
  | 'system';

export interface AgentLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'success';
  category: LogCategory;
  model?: string;
  runId?: string;
  title: string;
  detail: unknown;
}

export interface RequestedToolCall {
  name: string;
  arguments: Record<string, unknown>;
  reason: string;
}

export interface AuthDecision {
  name: string;
  authorized: boolean;
  reason: string;
}

export interface PlannerIteration {
  iteration: number;
  mode: 'initial_plan' | 'revise_plan' | 'review_results';
  model: string;
  status: 'running' | 'completed' | 'failed';
  reasoning: string;
  action: 'request_tools' | 'finish';
  requestedTools: RequestedToolCall[];
  finalAnswer?: string | null;
  triggerNote?: string;
  durationMs?: number;
  error?: string;
}

export interface AuthorizerIteration {
  iteration: number;
  model: string;
  status: 'running' | 'completed' | 'failed';
  verdict: 'approved' | 'partial' | 'rejected';
  reasoning: string;
  decisions: AuthDecision[];
  durationMs?: number;
  error?: string;
}

export interface ToolExecutionNodeData {
  id: string;
  round: number;
  name: string;
  title: string;
  status: 'pending' | 'running' | 'success' | 'failed' | 'denied';
  authorized: boolean;
  authReason: string;
  arguments: Record<string, unknown>;
  output?: unknown;
  isError?: boolean;
  durationMs?: number;
  error?: string;
}

export interface WorkflowEventEdge {
  from: string;
  to: string;
  label: string;
  kind: 'forward' | 'reject_loop' | 'result_loop' | 'output' | 'error';
  active?: boolean;
}

export interface AgentRunTrace {
  id: string;
  mode: 'cyclic_workflow';
  query: string;
  createdAt: string;
  completedAt?: string;
  status: 'running' | 'completed' | 'failed';
  activeStage: 'idle' | 'agent1_plan' | 'agent1_revise' | 'agent1_review' | 'agent2_auth' | 'tools' | 'output' | 'done';
  activeModel?: string;
  activeLoopLabel?: string;
  assignedTenantName: string;
  mcpServerName: string;
  mcpUrl: string;
  maxRevisions: number;
  maxToolRounds: number;
  loopStats: {
    plannerPasses: number;
    authorizerPasses: number;
    rejections: number;
    toolRounds: number;
    toolsExecuted: number;
    toolsFailed: number;
  };
  agent1: {
    model: string;
    systemPromptRole: string;
    status: 'pending' | 'running' | 'completed' | 'failed';
    iterations: PlannerIteration[];
  };
  agent2: {
    model: string;
    systemPromptRole: string;
    status: 'pending' | 'running' | 'completed' | 'skipped' | 'failed';
    iterations: AuthorizerIteration[];
  };
  tools: ToolExecutionNodeData[];
  output: {
    status: 'pending' | 'completed' | 'failed';
    answer: string;
    model: string;
  };
  edges: WorkflowEventEdge[];
}

export interface AgentStateFile {
  servers: McpServerConfig[];
  models: ModelSettings;
  connection: ConfirmedConnection | null;
  logs: AgentLogEntry[];
  runs: AgentRunTrace[];
}
