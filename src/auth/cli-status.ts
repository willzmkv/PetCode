import type { CliAuthStatusResult } from './types';

export interface CommandRunOutput {
  installed: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CliCommandRunner = (args: string[]) => Promise<CommandRunOutput>;

/** Execute a command cleanly capturing exit code/stdout/stderr and reporting ENOENT cleanly. */
export async function defaultCliRunner(args: string[]): Promise<CommandRunOutput> {
  try {
    const proc = Bun.spawn(args, {
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { installed: true, exitCode, stdout, stderr };
  } catch {
    return { installed: false, exitCode: 127, stdout: '', stderr: 'CLI não encontrada no PATH.' };
  }
}

/** Run interactive browser authentication using official `claude auth login` or `codex login`. */
export async function runOfficialCliLogin(
  provider: 'claude-cli' | 'codex-cli',
  runner: CliCommandRunner = defaultCliRunner
): Promise<{ ok: boolean; message: string }> {
  const args =
    provider === 'claude-cli' ? ['claude', 'auth', 'login'] : ['codex', 'login'];
  const res = await runner(args);
  if (!res.installed) {
    return { ok: false, message: `CLI oficial de ${provider} não está instalada no PATH.` };
  }
  if (res.exitCode !== 0) {
    const detail = (res.stderr || res.stdout).trim() || `exit ${res.exitCode}`;
    return { ok: false, message: `Falha no login de ${provider}: ${detail}` };
  }
  return { ok: true, message: `Login oficial de ${provider} concluído.` };
}

/** Logout via official CLI subcommand (`claude auth logout` / `codex logout`). */
export async function runOfficialCliLogout(
  provider: 'claude-cli' | 'codex-cli',
  runner: CliCommandRunner = defaultCliRunner
): Promise<{ ok: boolean; message: string }> {
  const args =
    provider === 'claude-cli' ? ['claude', 'auth', 'logout'] : ['codex', 'logout'];
  const res = await runner(args);
  if (!res.installed) {
    return { ok: false, message: `CLI oficial de ${provider} não encontrada no PATH.` };
  }
  if (res.exitCode !== 0) {
    return { ok: false, message: (res.stderr || res.stdout).trim() || `Falha ao sair de ${provider}.` };
  }
  return { ok: true, message: `Sessão de ${provider} encerrada.` };
}

/** Check authentication status of official `claude` or `codex` CLIs via their public status subcommands. */
export async function probeCliAuthStatus(
  provider: 'claude-cli' | 'codex-cli',
  runner: CliCommandRunner = defaultCliRunner
): Promise<CliAuthStatusResult> {
  const args =
    provider === 'claude-cli'
      ? ['claude', 'auth', 'status', '--json']
      : ['codex', 'login', 'status'];

  const out = await runner(args);
  if (!out.installed) {
    return {
      provider,
      installed: false,
      loggedIn: false,
      detail: 'CLI não encontrada no PATH.',
    };
  }

  const combined = `${out.stdout}\n${out.stderr}`.trim();

  if (provider === 'claude-cli') {
    try {
      const parsed = JSON.parse(out.stdout) as {
        loggedIn?: boolean;
        email?: string;
        authMethod?: string;
      };
      const loggedIn = Boolean(parsed.loggedIn);
      const label = [parsed.authMethod, parsed.email].filter(Boolean).join(' · ');
      return {
        provider,
        installed: true,
        loggedIn,
        ...(label ? { accountLabel: label } : {}),
        detail: loggedIn ? label || 'Autenticado' : 'Não autenticado',
      };
    } catch {
      // Fall through to exitCode/text check if `--json` returns plain text.
    }
  }

  const loggedIn =
    out.exitCode === 0 && !/\b(?:not logged in|unauthenticated|logged out)\b/i.test(combined);
  return {
    provider,
    installed: true,
    loggedIn,
    detail: combined || (loggedIn ? 'Autenticado' : 'Não autenticado'),
  };
}
