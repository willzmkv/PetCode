import type { ProviderId } from '../auth/types';
import type { ChatMessage, LlmProvider, TokenUsageStats } from '../providers/types';
import { LOCAL_TOOL_SPECS, LocalToolExecutor } from '../tools/local-tools';
import type { LocalToolName } from '../tools/types';
import type { AgentRunHandlers, AgentTurnResult } from './types';

export interface DirectLoopInput {
  provider: LlmProvider;
  providerId: ProviderId;
  model: string;
  systemPrompt: string;
  history: ChatMessage[];
  userPrompt: string;
  toolsExecutor: LocalToolExecutor;
  handlers: AgentRunHandlers;
  maxRounds: number;
  signal?: AbortSignal;
}

function isLocalToolName(name: string): name is LocalToolName {
  return (
    name === 'read_file' ||
    name === 'write_file' ||
    name === 'edit_file' ||
    name === 'glob' ||
    name === 'grep' ||
    name === 'bash' ||
    name === 'load_skill'
  );
}

/**
 * Multi-turn tool-calling loop for direct HTTP providers (`anthropic-api`, `openai-api`, `google-oauth`).
 * Updates `history` strictly after complete user/assistant/tool rounds so aborting mid-round never
 * leaves orphaned tool calls in conversation memory.
 */
export async function runDirectAgentLoop(input: DirectLoopInput): Promise<AgentTurnResult> {
  const working: ChatMessage[] = [...input.history, { role: 'user', text: input.userPrompt }];
  let rounds = 0;
  let lastText = '';
  const allThinking: string[] = [];
  const totalUsage: TokenUsageStats = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

  input.handlers.onAgentEvent({ type: 'thinking_start', detail: input.userPrompt });

  try {
    while (rounds < input.maxRounds) {
      if (input.signal?.aborted) {
        input.history.splice(0, input.history.length, ...working);
        input.handlers.onAgentEvent({ type: 'task_done', success: false, summary: 'Cancelado' });
        return {
          text: lastText,
          ...(allThinking.length > 0 ? { thinking: allThinking.join('\n') } : {}),
          aborted: true,
          provider: input.providerId,
          model: input.model,
          usage: totalUsage.totalTokens > 0 ? totalUsage : undefined,
          rounds,
        };
      }

      rounds += 1;
      let ideaSignaled = false;
      const turnRes = await input.provider.completeTurn(
        {
          model: input.model,
          systemPrompt: input.systemPrompt,
          messages: working,
          tools: [...LOCAL_TOOL_SPECS],
          signal: input.signal,
        },
        {
          onThinkingDelta: (delta) => {
            if (!ideaSignaled) {
              ideaSignaled = true;
              input.handlers.onAgentEvent({ type: 'thinking_idea' });
            }
            allThinking.push(delta);
            input.handlers.onStreamDelta({ kind: 'thinking', text: delta });
          },
          onTextDelta: (delta) => {
            input.handlers.onStreamDelta({ kind: 'text', text: delta });
          },
        }
      );

      if (turnRes.usage) {
        totalUsage.inputTokens += turnRes.usage.inputTokens;
        totalUsage.outputTokens += turnRes.usage.outputTokens;
        totalUsage.totalTokens += turnRes.usage.totalTokens;
        input.handlers.onAgentEvent({
          type: 'token_usage',
          tokensUsed: totalUsage.totalTokens,
        });
      }

      if (turnRes.text) {
        lastText = turnRes.text;
      }

      if (turnRes.toolCalls.length === 0) {
        working.push({
          role: 'assistant',
          text: turnRes.text,
          ...(turnRes.thinking ? { thinking: turnRes.thinking } : {}),
        });
        input.history.splice(0, input.history.length, ...working);
        input.handlers.onAgentEvent({ type: 'task_done', success: true });
        return {
          text: turnRes.text,
          ...(allThinking.length > 0 ? { thinking: allThinking.join('\n') } : {}),
          aborted: false,
          provider: input.providerId,
          model: input.model,
          usage: totalUsage.totalTokens > 0 ? totalUsage : undefined,
          rounds,
        };
      }

      const toolResultMsgs: ChatMessage[] = [];
      for (const call of turnRes.toolCalls) {
        if (input.signal?.aborted) {
          input.history.splice(0, input.history.length, ...working);
          input.handlers.onAgentEvent({ type: 'task_done', success: false, summary: 'Cancelado' });
          return {
            text: lastText,
            ...(allThinking.length > 0 ? { thinking: allThinking.join('\n') } : {}),
            aborted: true,
            provider: input.providerId,
            model: input.model,
            usage: totalUsage.totalTokens > 0 ? totalUsage : undefined,
            rounds,
          };
        }

        input.handlers.onLog(`[tool] ${call.name}`);
        const res = isLocalToolName(call.name)
          ? await input.toolsExecutor.execute(call.name, call.arguments, input.signal)
          : { ok: false, output: `Ferramenta não suportada: ${call.name}` };

        toolResultMsgs.push({
          role: 'tool',
          callId: call.id,
          name: call.name,
          output: res.output,
          isError: !res.ok,
        });
      }

      working.push({
        role: 'assistant',
        text: turnRes.text,
        ...(turnRes.thinking ? { thinking: turnRes.thinking } : {}),
        toolCalls: turnRes.toolCalls,
      });
      working.push(...toolResultMsgs);
      input.handlers.onAgentEvent({ type: 'thinking_start', detail: 'Analisando retorno das ferramentas' });
    }

    input.history.splice(0, input.history.length, ...working);
    const maxMsg = `Limite máximo de ${input.maxRounds} rodadas de ferramenta atingido.`;
    input.handlers.onAgentEvent({ type: 'critical_error', message: maxMsg });
    return {
      text: lastText || maxMsg,
      aborted: false,
      provider: input.providerId,
      model: input.model,
      usage: totalUsage.totalTokens > 0 ? totalUsage : undefined,
      rounds,
    };
  } catch (err) {
    if (input.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      input.history.splice(0, input.history.length, ...working);
      input.handlers.onAgentEvent({ type: 'task_done', success: false, summary: 'Cancelado' });
      return {
        text: lastText,
        aborted: true,
        provider: input.providerId,
        model: input.model,
        usage: totalUsage.totalTokens > 0 ? totalUsage : undefined,
        rounds,
      };
    }

    const msg = err instanceof Error ? err.message : String(err);
    input.handlers.onAgentEvent({ type: 'critical_error', message: msg });
    throw err;
  }
}
