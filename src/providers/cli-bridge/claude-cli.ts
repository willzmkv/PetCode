import type { AgentEvent } from '../../contracts/events';
import { parseNdjsonStream } from '../sse';
import type { TokenUsageStats } from '../types';
import {
  defaultCliSpawn,
  runWithAbortAndStderr,
  type CliBridgeTurnInput,
  type CliBridgeTurnOutput,
  type CliSpawnFn,
} from './types';

function mapClaudeToolToEvent(name: string, input: Record<string, unknown>): AgentEvent {
  const lower = name.toLowerCase();
  const target = String(
    input.file_path ?? input.path ?? input.pattern ?? input.skill ?? input.url ?? 'workspace'
  );

  if (lower === 'bash' || lower === 'shell') {
    return { type: 'tool_exec', command: String(input.command ?? 'bash') };
  }
  if (lower === 'write' || lower === 'edit' || lower === 'multiedit' || lower === 'notebookedit') {
    return { type: 'tool_write', target };
  }
  if (lower === 'read' || lower === 'view' || lower === 'glob' || lower === 'grep' || lower === 'skill') {
    return { type: 'tool_read', target };
  }
  return { type: 'thinking_start', detail: `Tool: ${name}` };
}

/**
 * Official Anthropic Claude Code CLI subprocess bridge (`claude -p --output-format stream-json`).
 * Preserves browser-managed consumer/team login via `claude auth login` without touching private tokens.
 */
export class ClaudeCliBridge {
  constructor(private readonly spawnFn: CliSpawnFn = defaultCliSpawn) {}

  async runTurn(input: CliBridgeTurnInput): Promise<CliBridgeTurnOutput> {
    const args: string[] = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-mode',
      'acceptEdits',
    ];

    if (input.sessionId) {
      args.push('--resume', input.sessionId);
    }
    if (input.model && input.model !== 'default') {
      args.push('--model', input.model);
    }

    input.handlers.onAgentEvent({ type: 'thinking_start', detail: input.prompt });

    let proc;
    try {
      proc = await this.spawnFn('claude', args, { cwd: input.cwd, stdin: input.prompt });
    } catch (err) {
      const msg = `Falha ao iniciar claude CLI: ${err instanceof Error ? err.message : String(err)}`;
      input.handlers.onAgentEvent({ type: 'critical_error', message: msg });
      throw new Error(msg);
    }

    let sessionId = input.sessionId;
    let streamedViaPartialText = false;
    let streamedViaPartialThinking = false;
    let textBuffer = '';
    let resultText = '';
    let isErrorResult = false;
    let usage: TokenUsageStats | undefined;

    const { exitCode, stderrText } = await runWithAbortAndStderr(
      proc,
      input.signal,
      () =>
        parseNdjsonStream(proc.stdout, (obj) => {
          const type = obj.type;
          if (typeof obj.session_id === 'string' && obj.session_id) {
            sessionId = obj.session_id;
          }

          if (type === 'stream_event') {
            const ev = obj.event as
              | {
                  type?: string;
                  delta?: { type?: string; text?: string; thinking?: string };
                }
              | undefined;
            if (ev?.type === 'content_block_delta' && ev.delta) {
              if (ev.delta.type === 'text_delta' && ev.delta.text) {
                streamedViaPartialText = true;
                textBuffer += ev.delta.text;
                input.handlers.onStreamDelta({ kind: 'text', text: ev.delta.text });
              } else if (ev.delta.type === 'thinking_delta' && ev.delta.thinking) {
                streamedViaPartialThinking = true;
                input.handlers.onStreamDelta({ kind: 'thinking', text: ev.delta.thinking });
              }
            }
            return;
          }

          if (type === 'assistant') {
            const msg = obj.message as { content?: Array<Record<string, unknown>> } | undefined;
            for (const block of msg?.content ?? []) {
              if (block.type === 'thinking' && typeof block.thinking === 'string') {
                if (!streamedViaPartialThinking && block.thinking) {
                  input.handlers.onStreamDelta({ kind: 'thinking', text: block.thinking });
                }
              } else if (block.type === 'text' && typeof block.text === 'string') {
                textBuffer = block.text;
                if (!streamedViaPartialText && block.text) {
                  input.handlers.onStreamDelta({ kind: 'text', text: block.text });
                }
              } else if (block.type === 'tool_use' && typeof block.name === 'string') {
                const toolInput = (block.input as Record<string, unknown> | undefined) ?? {};
                input.handlers.onAgentEvent(mapClaudeToolToEvent(block.name, toolInput));
                input.handlers.onLog(`[claude tool] ${block.name}`);
              }
            }
            return;
          }

          if (type === 'user') {
            const msg = obj.message as { content?: Array<Record<string, unknown>> } | undefined;
            for (const block of msg?.content ?? []) {
              if (block.type === 'tool_result') {
                input.handlers.onAgentEvent({
                  type: 'tool_result',
                  ok: !block.is_error,
                });
              }
            }
            return;
          }

          if (type === 'result') {
            isErrorResult = Boolean(obj.is_error);
            if (typeof obj.result === 'string') {
              resultText = obj.result;
            }
            const u = obj.usage as { input_tokens?: number; output_tokens?: number } | undefined;
            if (u) {
              const inputTokens = u.input_tokens ?? 0;
              const outputTokens = u.output_tokens ?? 0;
              usage = {
                inputTokens,
                outputTokens,
                totalTokens: inputTokens + outputTokens,
              };
              input.handlers.onAgentEvent({
                type: 'token_usage',
                tokensUsed: usage.totalTokens,
              });
            }
          }
        })
    );

    const finalText = textBuffer || resultText;
    if (finalText && !streamedViaPartialText && textBuffer === '' && resultText) {
      input.handlers.onStreamDelta({ kind: 'text', text: resultText });
    }

    if (input.signal?.aborted) {
      input.handlers.onAgentEvent({ type: 'task_done', success: false, summary: 'Cancelado' });
      return { text: finalText, sessionId, usage, success: false };
    }

    const success = !isErrorResult && exitCode === 0;
    if (!success) {
      const msg = stderrText || finalText || `claude CLI encerrou com código ${exitCode}`;
      input.handlers.onAgentEvent({ type: 'critical_error', message: msg });
      throw new Error(msg);
    }

    input.handlers.onAgentEvent({ type: 'task_done', success: true });
    return {
      text: finalText,
      sessionId,
      usage,
      success: true,
    };
  }
}
