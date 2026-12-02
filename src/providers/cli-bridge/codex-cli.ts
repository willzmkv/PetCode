import { parseNdjsonStream } from '../sse';
import type { TokenUsageStats } from '../types';
import {
  defaultCliSpawn,
  runWithAbortAndStderr,
  type CliBridgeTurnInput,
  type CliBridgeTurnOutput,
  type CliSpawnFn,
} from './types';

/**
 * Official OpenAI Codex CLI subprocess bridge (`codex exec --json`).
 * Preserves browser/device auth via `codex login` inside workspace-write sandbox without touching auth files.
 */
export class CodexCliBridge {
  constructor(private readonly spawnFn: CliSpawnFn = defaultCliSpawn) {}

  async runTurn(input: CliBridgeTurnInput): Promise<CliBridgeTurnOutput> {
    const args: string[] = input.sessionId
      ? ['exec', 'resume', input.sessionId, '--json', '--skip-git-repo-check']
      : ['exec', '--json', '--skip-git-repo-check', '-s', 'workspace-write', '-C', input.cwd];

    if (input.model && input.model !== 'default') {
      args.push('-m', input.model);
    }
    args.push('-');

    input.handlers.onAgentEvent({ type: 'thinking_start', detail: input.prompt });

    let proc;
    try {
      proc = await this.spawnFn('codex', args, { cwd: input.cwd, stdin: input.prompt });
    } catch (err) {
      const msg = `Falha ao iniciar codex CLI: ${err instanceof Error ? err.message : String(err)}`;
      input.handlers.onAgentEvent({ type: 'critical_error', message: msg });
      throw new Error(msg);
    }

    let sessionId = input.sessionId;
    const messageParts: string[] = [];
    let usage: TokenUsageStats | undefined;
    let turnError: string | null = null;

    const { exitCode, stderrText } = await runWithAbortAndStderr(
      proc,
      input.signal,
      () =>
        parseNdjsonStream(proc.stdout, (obj) => {
          const type = obj.type;

          if (type === 'thread.started' && typeof obj.thread_id === 'string') {
            sessionId = obj.thread_id;
            return;
          }

          if (type === 'item.started' || type === 'item.completed') {
            const item = obj.item as Record<string, unknown> | undefined;
            if (!item) return;
            const itemType = item.type;

            if (itemType === 'reasoning' && typeof item.text === 'string' && type === 'item.completed') {
              input.handlers.onAgentEvent({ type: 'thinking_start', detail: item.text });
              input.handlers.onStreamDelta({ kind: 'thinking', text: item.text });
            } else if (
              itemType === 'command_execution' &&
              typeof item.command === 'string'
            ) {
              if (type === 'item.started') {
                input.handlers.onAgentEvent({ type: 'tool_exec', command: item.command });
                input.handlers.onLog(`[codex bash] ${item.command}`);
              } else {
                const ok = Number(item.exit_code ?? 0) === 0;
                input.handlers.onAgentEvent({ type: 'tool_result', ok });
              }
            } else if (itemType === 'file_change' && type === 'item.completed') {
              const changes = item.changes as Array<{ path?: string }> | undefined;
              const target = changes?.[0]?.path ?? 'workspace';
              input.handlers.onAgentEvent({ type: 'tool_write', target });
              input.handlers.onAgentEvent({ type: 'tool_result', ok: true });
              input.handlers.onLog(`[codex edit] ${target}`);
            } else if (itemType === 'agent_message' && typeof item.text === 'string' && type === 'item.completed') {
              messageParts.push(item.text);
              input.handlers.onStreamDelta({ kind: 'text', text: item.text });
            }
            return;
          }

          if (type === 'turn.completed') {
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
            return;
          }

          if (type === 'turn.failed' || type === 'error') {
            const errObj = obj.error as { message?: string } | undefined;
            turnError = errObj?.message ?? String(obj.message ?? 'Erro na execução Codex');
          }
        })
    );

    const finalText = messageParts.join('\n');
    if (input.signal?.aborted) {
      input.handlers.onAgentEvent({ type: 'task_done', success: false, summary: 'Cancelado' });
      return { text: finalText, sessionId, usage, success: false };
    }

    if (turnError || exitCode !== 0) {
      const msg = turnError || stderrText || `codex CLI encerrou com código ${exitCode}`;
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
