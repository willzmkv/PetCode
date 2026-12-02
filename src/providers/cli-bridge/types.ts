import type { AgentEvent } from '../../contracts/events';
import type { ToolApprovalRequest } from '../../tools/types';
import type { TokenUsageStats } from '../types';

export interface CliProcessHandle {
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  exited: Promise<number>;
  kill: () => void;
}

export type CliSpawnFn = (
  command: string,
  args: string[],
  options: { cwd: string; stdin: string }
) => Promise<CliProcessHandle>;

export interface CliBridgeHandlers {
  onAgentEvent: (event: AgentEvent) => void;
  onStreamDelta: (chunk: { kind: 'text' | 'thinking'; text: string }) => void;
  onLog: (line: string) => void;
  onApprovalRequired: (request: ToolApprovalRequest) => Promise<boolean>;
}

export interface CliBridgeTurnInput {
  prompt: string;
  cwd: string;
  model?: string;
  sessionId?: string;
  signal?: AbortSignal;
  handlers: CliBridgeHandlers;
}

export interface CliBridgeTurnOutput {
  text: string;
  sessionId?: string;
  usage?: TokenUsageStats;
  success: boolean;
}

/** Shared subprocess spawner passing prompts via stdin cleanly (safe across Windows/POSIX quoting). */
export const defaultCliSpawn: CliSpawnFn = async (command, args, options) => {
  const proc = Bun.spawn([command, ...args], {
    cwd: options.cwd,
    stdin: new TextEncoder().encode(options.stdin),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    stdout: proc.stdout,
    stderr: proc.stderr,
    exited: proc.exited,
    kill: () => proc.kill(),
  };
};

/** Wire AbortSignal to a CLI child process and drain stderr safely alongside stdout parsing. */
export async function runWithAbortAndStderr(
  proc: CliProcessHandle,
  signal: AbortSignal | undefined,
  consumeStdout: () => Promise<void>
): Promise<{ exitCode: number; stderrText: string }> {
  const onAbort = () => proc.kill();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const stderrPromise = new Response(proc.stderr).text();
    await consumeStdout();
    const [exitCode, stderrText] = await Promise.all([proc.exited, stderrPromise]);
    return { exitCode, stderrText: stderrText.trim() };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}
