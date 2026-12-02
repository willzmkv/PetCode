import type { FetchLike } from '../auth/oauth-pkce';
import { parseSseStream } from './sse';
import {
  assertHttpOk,
  type ChatMessage,
  type ChatToolCall,
  type LlmProvider,
  type ModelStreamCallbacks,
  type ModelTurnRequest,
  type ModelTurnResponse,
  type TokenUsageStats,
} from './types';

export type GeminiAuthHeader =
  | { type: 'bearer'; value: string }
  | { type: 'apiKey'; value: string };

export interface GoogleGeminiProviderOptions {
  getAuthHeader: () => Promise<GeminiAuthHeader | undefined>;
  fetchFn?: FetchLike;
  baseUrl?: string;
}

type GeminiPart =
  | { text: string; thought?: boolean }
  | { functionCall: { name: string; args?: Record<string, unknown> } }
  | { functionResponse: { name: string; response: { output: string; isError?: boolean } } };

function toGeminiContents(
  messages: readonly ChatMessage[]
): Array<{ role: 'user' | 'model'; parts: GeminiPart[] }> {
  const out: Array<{ role: 'user' | 'model'; parts: GeminiPart[] }> = [];

  for (const msg of messages) {
    if (msg.role === 'user') {
      out.push({ role: 'user', parts: [{ text: msg.text }] });
      continue;
    }

    if (msg.role === 'tool') {
      const part: GeminiPart = {
        functionResponse: {
          name: msg.name,
          response: {
            output: msg.output,
            ...(msg.isError ? { isError: true } : {}),
          },
        },
      };
      const prev = out[out.length - 1];
      if (prev && prev.role === 'user') {
        prev.parts.push(part);
      } else {
        out.push({ role: 'user', parts: [part] });
      }
      continue;
    }

    const parts: GeminiPart[] = [];
    if (msg.text) parts.push({ text: msg.text });
    for (const call of msg.toolCalls ?? []) {
      parts.push({ functionCall: { name: call.name, args: call.arguments } });
    }
    if (parts.length > 0) {
      out.push({ role: 'model', parts });
    }
  }

  return out;
}

/** Google Gemini SSE streaming provider supporting OAuth 2.0 Bearer tokens and API keys. */
export class GoogleGeminiProvider implements LlmProvider {
  readonly id = 'google-oauth' as const;
  private readonly fetchFn: FetchLike;
  private readonly baseUrl: string;
  private callSeq = 0;

  constructor(private readonly options: GoogleGeminiProviderOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.baseUrl = (options.baseUrl ?? 'https://generativelanguage.googleapis.com').replace(
      /\/$/,
      ''
    );
  }

  async completeTurn(
    request: ModelTurnRequest,
    callbacks?: ModelStreamCallbacks
  ): Promise<ModelTurnResponse> {
    const auth = await this.options.getAuthHeader();
    if (!auth) {
      throw new Error(
        'Google OAuth / GEMINI_API_KEY não configurada. Use /auth login google-oauth [client_secret.json] ou defina GEMINI_API_KEY.'
      );
    }

    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (auth.type === 'bearer') {
      headers.authorization = `Bearer ${auth.value}`;
    } else {
      headers['x-goog-api-key'] = auth.value;
    }

    const endpoint = `${this.baseUrl}/v1beta/models/${encodeURIComponent(
      request.model
    )}:streamGenerateContent?alt=sse`;

    const res = await this.fetchFn(endpoint, {
      method: 'POST',
      signal: request.signal,
      headers,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: request.systemPrompt }] },
        contents: toGeminiContents(request.messages),
        tools:
          request.tools.length > 0
            ? [
                {
                  functionDeclarations: request.tools.map((tool) => ({
                    name: tool.name,
                    description: tool.description,
                    parameters: tool.parameters,
                  })),
                },
              ]
            : undefined,
      }),
    });

    await assertHttpOk(res, 'Google Gemini API');
    if (!res.body) {
      throw new Error('Google Gemini API retornou resposta sem corpo.');
    }

    const textParts: string[] = [];
    const thinkingParts: string[] = [];
    const toolCalls: ChatToolCall[] = [];
    let usage: TokenUsageStats | undefined;

    await parseSseStream(res.body, (frame) => {
      if (frame.data === '[DONE]') return;
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(frame.data) as Record<string, unknown>;
      } catch {
        return;
      }

      const usageMeta = payload.usageMetadata as
        | {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            totalTokenCount?: number;
          }
        | undefined;
      if (usageMeta) {
        const inputTokens = usageMeta.promptTokenCount ?? 0;
        const outputTokens = usageMeta.candidatesTokenCount ?? 0;
        usage = {
          inputTokens,
          outputTokens,
          totalTokens: usageMeta.totalTokenCount ?? inputTokens + outputTokens,
        };
      }

      const candidates = payload.candidates as
        | Array<{ content?: { parts?: GeminiPart[] } }>
        | undefined;
      const parts = candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if ('text' in part && part.text) {
          if (part.thought) {
            thinkingParts.push(part.text);
            callbacks?.onThinkingDelta?.(part.text);
          } else {
            textParts.push(part.text);
            callbacks?.onTextDelta?.(part.text);
          }
        } else if ('functionCall' in part && part.functionCall?.name) {
          this.callSeq += 1;
          toolCalls.push({
            id: `gemini_call_${this.callSeq}`,
            name: part.functionCall.name,
            arguments: part.functionCall.args ?? {},
          });
        }
      }
    });

    const thinking = thinkingParts.join('');
    return {
      text: textParts.join(''),
      ...(thinking ? { thinking } : {}),
      toolCalls,
      ...(usage ? { usage } : {}),
    };
  }
}
