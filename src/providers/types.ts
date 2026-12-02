import type { FetchLike } from '../auth/oauth-pkce';
import type { ToolJsonSchemaSpec } from '../tools/types';

export interface ChatToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type ChatMessage =
  | { role: 'user'; text: string }
  | {
      role: 'assistant';
      text: string;
      thinking?: string;
      toolCalls?: ChatToolCall[];
    }
  | {
      role: 'tool';
      callId: string;
      name: string;
      output: string;
      isError?: boolean;
    };

export interface TokenUsageStats {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface ModelTurnRequest {
  model: string;
  systemPrompt: string;
  messages: readonly ChatMessage[];
  tools: readonly ToolJsonSchemaSpec[];
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface ModelStreamCallbacks {
  onTextDelta?: (delta: string) => void;
  onThinkingDelta?: (delta: string) => void;
}

export interface ModelTurnResponse {
  text: string;
  thinking?: string;
  toolCalls: ChatToolCall[];
  usage?: TokenUsageStats;
}

export interface LlmProvider {
  readonly id: 'anthropic-api' | 'openai-api' | 'google-oauth';
  completeTurn(
    request: ModelTurnRequest,
    callbacks?: ModelStreamCallbacks
  ): Promise<ModelTurnResponse>;
}

export interface HttpProviderDeps {
  fetchFn?: FetchLike;
}

export async function assertHttpOk(res: Response, providerLabel: string): Promise<void> {
  if (res.ok) return;
  const errText = (await res.text().catch(() => '')).slice(0, 600);
  throw new Error(`${providerLabel} HTTP ${res.status}: ${errText || res.statusText}`);
}

export function safeParseJsonObject(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return { _raw: raw };
  }
}
