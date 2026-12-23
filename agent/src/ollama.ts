import { getState } from './store.js';

export interface OllamaModelInfo {
  name: string;
  sizeBytes?: number;
  parameterSize?: string;
  family?: string;
}

export interface OllamaStatus {
  online: boolean;
  url: string;
  models: OllamaModelInfo[];
  error?: string;
  startHint?: string;
}

export async function checkOllamaStatus(urlOverride?: string): Promise<OllamaStatus> {
  const url = (urlOverride || getState().models.ollamaUrl).replace(/\/$/, '');
  try {
    const res = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) {
      return {
        online: false,
        url,
        models: [],
        error: `Ollama returned HTTP ${res.status}`,
        startHint: 'Run "ollama serve" in a terminal and click Refresh.',
      };
    }
    const json = (await res.json()) as {
      models?: Array<{ name: string; size?: number; details?: { parameter_size?: string; family?: string } }>;
    };
    const models = (json.models || []).map((m) => ({
      name: m.name,
      sizeBytes: m.size,
      parameterSize: m.details?.parameter_size,
      family: m.details?.family,
    }));
    return { online: true, url, models };
  } catch (err) {
    return {
      online: false,
      url,
      models: [],
      error: err instanceof Error ? err.message : 'Unable to reach Ollama',
      startHint: 'Run "ollama serve" in a terminal to start your local LLM runtime.',
    };
  }
}

export interface OllamaChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Isolated single-shot chat call to Ollama.
 * Every agent stage passes its own system prompt and clean message list
 * so Planner, Authorizer, and Synthesizer contexts never mix.
 */
export async function ollamaChat(options: {
  model: string;
  messages: OllamaChatMessage[];
  formatJson?: boolean;
  temperature?: number;
  timeoutMs?: number;
}): Promise<{ content: string; durationMs: number }> {
  const url = getState().models.ollamaUrl.replace(/\/$/, '');
  const started = Date.now();
  const res = await fetch(`${url}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: options.model,
      messages: options.messages,
      stream: false,
      ...(options.formatJson ? { format: 'json' } : {}),
      options: {
        temperature: options.temperature ?? 0.1,
        num_ctx: 8192,
      },
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Ollama error (${res.status}) on model "${options.model}": ${body || res.statusText}`);
  }
  const data = (await res.json()) as { message?: { content?: string } };
  const content = data.message?.content ?? '';
  return { content, durationMs: Date.now() - started };
}

export function extractJsonObject<T = Record<string, unknown>>(text: string): T {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) return JSON.parse(fence[1].trim()) as T;
    const first = trimmed.indexOf('{');
    const last = trimmed.lastIndexOf('}');
    if (first >= 0 && last > first) {
      return JSON.parse(trimmed.slice(first, last + 1)) as T;
    }
    throw new Error(`Model did not return valid JSON: ${trimmed.slice(0, 300)}`);
  }
}
