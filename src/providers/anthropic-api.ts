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
} from './types';

export interface AnthropicApiProviderOptions {
  getApiKey: () => Promise<string | undefined>;
  fetchFn?: FetchLike;
  baseUrl?: string;
}

type AnthropicMessageBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };

function toAnthropicMessages(
  messages: readonly ChatMessage[]
): Array<{ role: 'user' | 'assistant'; content: AnthropicMessageBlock[] }> {
  const out: Array<{ role: 'user' | 'assistant'; content: AnthropicMessageBlock[] }> = [];

  for (const msg of messages) {
    if (msg.role === 'user') {
      out.push({ role: 'user', content: [{ type: 'text', text: msg.text }] });
      continue;
    }

    if (msg.role === 'tool') {
      const block: AnthropicMessageBlock = {
        type: 'tool_result',
        tool_use_id: msg.callId,
        content: msg.output,
        ...(msg.isError ? { is_error: true } : {}),
      };
      const prev = out[out.length - 1];
      if (prev && prev.role === 'user') {
        prev.content.push(block);
      } else {
        out.push({ role: 'user', content: [block] });
      }
      continue;
    }

    const blocks: AnthropicMessageBlock[] = [];
    if (msg.text) {
      blocks.push({ type: 'text', text: msg.text });
    }
    for (const call of msg.toolCalls ?? []) {
      blocks.push({
        type: 'tool_use',
        id: call.id,
        name: call.name,
        input: call.arguments,
      });
    }
    if (blocks.length === 0) {
      blocks.push({ type: 'text', text: ' ' });
    }
    out.push({ role: 'assistant', content: blocks });
  }

  return out;
}

/** Direct Anthropic Messages API streaming provider using official `ANTHROPIC_API_KEY`. */
export class AnthropicApiProvider implements LlmProvider {
  readonly id = 'anthropic-api' as const;
  private readonly fetchFn: FetchLike;
  private readonly baseUrl: string;

  constructor(private readonly options: AnthropicApiProviderOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.baseUrl = (options.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '');
  }

  async completeTurn(
    request: ModelTurnRequest,
    callbacks?: ModelStreamCallbacks
  ): Promise<ModelTurnResponse> {
    const apiKey = await this.options.getApiKey();
    if (!apiKey) {
      throw new Error(
        'ANTHROPIC_API_KEY não configurada. Use /auth login anthropic-api <chave> ou defina ANTHROPIC_API_KEY.'
      );
    }

    const res = await this.fetchFn(`${this.baseUrl}/v1/messages`, {
      method: 'POST',
      signal: request.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: request.model,
        max_tokens: request.maxTokens ?? 4096,
        system: request.systemPrompt,
        messages: toAnthropicMessages(request.messages),
        tools: request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          input_schema: tool.parameters,
        })),
        stream: true,
      }),
    });

    await assertHttpOk(res, 'Anthropic API');
    if (!res.body) {
      throw new Error('Anthropic API retornou resposta sem corpo.');
    }

    const textParts: string[] = [];
    const thinkingParts: string[] = [];
    const activeBlocks = new Map<
      number,
      { type: string; id?: string; name?: string; jsonBuffer: string; initialInput?: Record<string, unknown> }
    >();
    const toolCalls: ChatToolCall[] = [];
    let inputTokens = 0;
    let outputTokens = 0;

    await parseSseStream(res.body, (frame) => {
      if (frame.data === '[DONE]') return;
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(frame.data) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = payload.type;
      if (type === 'message_start') {
        const msg = payload.message as { usage?: { input_tokens?: number; output_tokens?: number } } | undefined;
        inputTokens = msg?.usage?.input_tokens ?? inputTokens;
        outputTokens = msg?.usage?.output_tokens ?? outputTokens;
        return;
      }

      if (type === 'content_block_start') {
        const index = Number(payload.index ?? 0);
        const block = payload.content_block as
          | { type?: string; id?: string; name?: string; input?: Record<string, unknown> }
          | undefined;
        if (block?.type) {
          activeBlocks.set(index, {
            type: block.type,
            id: block.id,
            name: block.name,
            jsonBuffer: '',
            initialInput: block.input,
          });
        }
        return;
      }

      if (type === 'content_block_delta') {
        const index = Number(payload.index ?? 0);
        const delta = payload.delta as
          | { type?: string; text?: string; thinking?: string; partial_json?: string }
          | undefined;
        if (!delta) return;

        if (delta.type === 'text_delta' && delta.text) {
          textParts.push(delta.text);
          callbacks?.onTextDelta?.(delta.text);
        } else if (delta.type === 'thinking_delta' && delta.thinking) {
          thinkingParts.push(delta.thinking);
          callbacks?.onThinkingDelta?.(delta.thinking);
        } else if (delta.type === 'input_json_delta' && delta.partial_json) {
          const entry = activeBlocks.get(index);
          if (entry) entry.jsonBuffer += delta.partial_json;
        }
        return;
      }

      if (type === 'content_block_stop') {
        const index = Number(payload.index ?? 0);
        const entry = activeBlocks.get(index);
        if (entry?.type === 'tool_use' && entry.name) {
          const args = entry.jsonBuffer.trim()
            ? safeParseJsonObject(entry.jsonBuffer)
            : entry.initialInput ?? {};
          toolCalls.push({
            id: entry.id ?? `ant_tool_${index}`,
            name: entry.name,
            arguments: args,
          });
        }
        activeBlocks.delete(index);
        return;
      }

      if (type === 'message_delta') {
        const usage = payload.usage as { output_tokens?: number } | undefined;
        if (typeof usage?.output_tokens === 'number') {
          outputTokens = usage.output_tokens;
        }
        return;
      }

      if (type === 'error') {
        const err = payload.error as { message?: string } | undefined;
        throw new Error(`Anthropic stream error: ${err?.message ?? 'erro desconhecido'}`);
      }
    });

    const thinking = thinkingParts.join('');
    return {
      text: textParts.join(''),
      ...(thinking ? { thinking } : {}),
      toolCalls,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
      },
    };
  }
}
