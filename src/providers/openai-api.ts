import type { FetchLike } from '../auth/oauth-pkce';
import { parseSseStream } from './sse';
import {
  assertHttpOk,
  safeParseJsonObject,
  type ChatMessage,
  type ChatToolCall,
  type LlmProvider,
  type ModelStreamCallbacks,
  type ModelTurnRequest,
  type ModelTurnResponse,
  type TokenUsageStats,
} from './types';

export interface OpenAiApiProviderOptions {
  getBearerToken: () => Promise<string | undefined>;
  fetchFn?: FetchLike;
  baseUrl?: string;
}

function toOpenAiMessages(
  systemPrompt: string,
  messages: readonly ChatMessage[]
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [{ role: 'system', content: systemPrompt }];

  for (const msg of messages) {
    if (msg.role === 'user') {
      out.push({ role: 'user', content: msg.text });
    } else if (msg.role === 'assistant') {
      const entry: Record<string, unknown> = {
        role: 'assistant',
        content: msg.text || null,
      };
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        entry.tool_calls = msg.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: {
            name: call.name,
            arguments: JSON.stringify(call.arguments),
          },
        }));
      }
      out.push(entry);
    } else if (msg.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: msg.callId,
        content: msg.output,
      });
    }
  }

  return out;
}

/** Direct OpenAI Chat Completions streaming provider using API key or bearer OAuth token. */
export class OpenAiApiProvider implements LlmProvider {
  readonly id = 'openai-api' as const;
  private readonly fetchFn: FetchLike;
  private readonly baseUrl: string;

  constructor(private readonly options: OpenAiApiProviderOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.baseUrl = (options.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
  }

  async completeTurn(
    request: ModelTurnRequest,
    callbacks?: ModelStreamCallbacks
  ): Promise<ModelTurnResponse> {
    const token = await this.options.getBearerToken();
    if (!token) {
      throw new Error(
        'Credencial OpenAI não configurada. Use /auth login openai-api <chave> ou defina OPENAI_API_KEY.'
      );
    }

    const res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: request.signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        model: request.model,
        messages: toOpenAiMessages(request.systemPrompt, request.messages),
        tools: request.tools.map((tool) => ({
          type: 'function',
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          },
        })),
        stream: true,
        stream_options: { include_usage: true },
        ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
      }),
    });

    await assertHttpOk(res, 'OpenAI API');
    if (!res.body) {
      throw new Error('OpenAI API retornou resposta sem corpo.');
    }

    const textParts: string[] = [];
    const partialToolCalls = new Map<number, { id: string; name: string; argsJson: string }>();
    let usage: TokenUsageStats | undefined;

    await parseSseStream(res.body, (frame) => {
      if (frame.data === '[DONE]') return;
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(frame.data) as Record<string, unknown>;
      } catch {
        return;
      }

      if (payload.usage) {
        const u = payload.usage as {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
        const inputTokens = u.prompt_tokens ?? 0;
        const outputTokens = u.completion_tokens ?? 0;
        usage = {
          inputTokens,
          outputTokens,
          totalTokens: u.total_tokens ?? inputTokens + outputTokens,
        };
      }

      const choices = payload.choices as
        | Array<{
            delta?: {
              content?: string;
              tool_calls?: Array<{
                index?: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
          }>
        | undefined;

      const delta = choices?.[0]?.delta;
      if (!delta) return;

      if (delta.content) {
        textParts.push(delta.content);
        callbacks?.onTextDelta?.(delta.content);
      }

      for (const tc of delta.tool_calls ?? []) {
        const idx = tc.index ?? 0;
        const entry = partialToolCalls.get(idx) ?? {
          id: tc.id ?? `openai_call_${idx}`,
          name: '',
          argsJson: '',
        };
        if (tc.id) entry.id = tc.id;
        if (tc.function?.name) entry.name += tc.function.name;
        if (tc.function?.arguments) entry.argsJson += tc.function.arguments;
        partialToolCalls.set(idx, entry);
      }
    });

    const toolCalls: ChatToolCall[] = [...partialToolCalls.entries()]
      .sort(([a], [b]) => a - b)
      .filter(([, item]) => Boolean(item.name))
      .map(([, item]) => ({
        id: item.id,
        name: item.name,
        arguments: safeParseJsonObject(item.argsJson),
      }));

    return {
      text: textParts.join(''),
      toolCalls,
      ...(usage ? { usage } : {}),
    };
  }
}
