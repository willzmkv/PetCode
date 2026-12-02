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

function mapAgyToolToEvent(name: string, params: Record<string, unknown>): AgentEvent {
  const lower = name.toLowerCase();
  const target = String(
    params.Path ?? params.path ?? params.file_path ?? params.DirectoryPath ?? params.Query ?? 'workspace'
  );

  if (lower === 'run_command' || lower === 'bash') {
    return { type: 'tool_exec', command: String(params.CommandLine ?? params.command ?? 'command') };
  }
  if (
    lower === 'write_file' ||
    lower === 'write_to_file' ||
    lower === 'edit_file' ||
    lower === 'replace_file_content' ||
    lower === 'multi_replace_file_content'
  ) {
    return { type: 'tool_write', target };
  }
  if (
    lower === 'read_file' ||
    lower === 'view_file' ||
    lower === 'grep_search' ||
    lower === 'find_by_name' ||
    lower === 'list_dir'
  ) {
    return { type: 'tool_read', target };
  }
  return { type: 'thinking_start', detail: `Agy tool: ${name}` };
}

/**
 * Official Antigravity (`agy`) CLI subprocess bridge (`agy --output-format stream-json --mode accept-edits`).
 * Uses the user's authenticated Antigravity session cleanly without reading or extracting internal credentials.
 */
export class AgyCliBridge {
  constructor(private readonly spawnFn: CliSpawnFn = defaultCliSpawn) {}

  async runTurn(input: CliBridgeTurnInput): Promise<CliBridgeTurnOutput> {
    const args: string[] = ['--output-format', 'stream-json', '--mode', 'accept-edits'];
    if (input.sessionId) {
      args.push('--conversation', input.sessionId);
    }
    if (input.model && input.model !== 'default') {
      args.push('--model', input.model);
    }
    // Attach prompt cleanly to `--print=` per agy CLI specification to handle any leading flags/newlines safely.
    args.push(`--print=${input.prompt}`);

    input.handlers.onAgentEvent({ type: 'thinking_start', detail: input.prompt });

    let proc;
    try {
      proc = await this.spawnFn('agy', args, { cwd: input.cwd, stdin: '' });
    } catch (err) {
      const msg = `Falha ao iniciar agy CLI: ${err instanceof Error ? err.message : String(err)}`;
      input.handlers.onAgentEvent({ type: 'critical_error', message: msg });
      throw new Error(msg);
    }

    let sessionId = input.sessionId;
    let streamedBuffer = '';
    let resultText = '';
    let resultError: string | null = null;
    let usage: TokenUsageStats | undefined;

    const { exitCode, stderrText } = await runWithAbortAndStderr(
      proc,
      input.signal,
      () =>
        parseNdjsonStream(proc.stdout, (obj) => {
          const eventType = obj.event;
          if (typeof obj.conversation_id === 'string' && obj.conversation_id) {
            sessionId = obj.conversation_id;
          }

          if (eventType === 'step_update') {
            const step = obj.step_update as Record<string, unknown> | undefined;
            if (!step) return;

            if (typeof step.conversation_id === 'string' && step.conversation_id) {
              sessionId = step.conversation_id;
            }

            const stepType = step.step_type;
            const state = step.state;

            if (stepType === 'agent_response') {
              if (typeof step.text_delta === 'string' && step.text_delta) {
                streamedBuffer += step.text_delta;
                input.handlers.onStreamDelta({ kind: 'text', text: step.text_delta });
              }
              const stepUsage = step.usage as
                | { input_tokens?: number; output_tokens?: number; total_tokens?: number }
                | undefined;
              if (stepUsage) {
                const inputTokens = stepUsage.input_tokens ?? 0;
                const outputTokens = stepUsage.output_tokens ?? 0;
                usage = {
                  inputTokens,
                  outputTokens,
                  totalTokens: stepUsage.total_tokens ?? inputTokens + outputTokens,
                };
              }
              return;
            }

            if (stepType === 'tool') {
              const toolName = String(step.tool_name ?? 'tool');
              const toolInfo = step.tool_info as
                | { parameters?: Record<string, unknown> }
                | undefined;
              const params = toolInfo?.parameters ?? {};

              if (state === 'ACTIVE') {
                input.handlers.onAgentEvent(mapAgyToolToEvent(toolName, params));
                input.handlers.onLog(`[agy tool] ${toolName}`);
              } else if (state === 'DONE') {
                input.handlers.onAgentEvent({ type: 'tool_result', ok: true });
              } else if (state === 'ERROR' || state === 'FAILED') {
                input.handlers.onAgentEvent({ type: 'tool_result', ok: false });
              }
            }
            return;
          }

          if (eventType === 'result') {
            const res = obj.result as Record<string, unknown> | undefined;
            if (!res) return;
            if (typeof res.conversation_id === 'string' && res.conversation_id) {
              sessionId = res.conversation_id;
            }
            if (typeof res.response === 'string') {
              resultText = res.response;
            }
            if (typeof res.status === 'string' && res.status !== 'SUCCESS') {
              resultError = String(res.error ?? `agy result status: ${res.status}`);
            }
            const resUsage = res.usage as
              | { input_tokens?: number; output_tokens?: number; total_tokens?: number }
              | undefined;
            if (resUsage) {
              const inputTokens = resUsage.input_tokens ?? 0;
              const outputTokens = resUsage.output_tokens ?? 0;
              usage = {
                inputTokens,
                outputTokens,
                totalTokens: resUsage.total_tokens ?? inputTokens + outputTokens,
              };
              input.handlers.onAgentEvent({
                type: 'token_usage',
                tokensUsed: usage.totalTokens,
              });
            }
          }
        })
    );

    const finalText = (resultText || streamedBuffer).trimEnd();
    if (finalText && !streamedBuffer) {
      input.handlers.onStreamDelta({ kind: 'text', text: finalText });
    }

    if (input.signal?.aborted) {
      input.handlers.onAgentEvent({ type: 'task_done', success: false, summary: 'Cancelado' });
      return { text: finalText, sessionId, usage, success: false };
    }

    if (resultError || exitCode !== 0) {
      const msg = resultError || stderrText || finalText || `agy CLI encerrou com código ${exitCode}`;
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
