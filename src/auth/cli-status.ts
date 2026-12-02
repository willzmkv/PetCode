import { openSystemBrowser } from './oauth-pkce';
import type { CliAuthStatusResult } from './types';

export interface CommandRunOutput {
  installed: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CliCommandRunner = (args: string[]) => Promise<CommandRunOutput>;
export type CliProviderId = 'claude-cli' | 'codex-cli' | 'agy-cli';

/** Execute a command cleanly capturing exit code/stdout/stderr and reporting ENOENT cleanly. */
export async function defaultCliRunner(args: string[]): Promise<CommandRunOutput> {
  try {
    const proc = Bun.spawn(args, {
      stdin: 'ignore',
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

/**
 * Run interactive browser authentication using official CLI subcommands (`claude auth login`,
 * `codex login`), opening printed https:// OAuth URLs cleanly in the system browser if emitted,
 * or probing `agy models` for Antigravity session readiness.
 */
export async function runOfficialCliLogin(
  provider: CliProviderId,
  runner?: CliCommandRunner
): Promise<{ ok: boolean; message: string }> {
  if (provider === 'agy-cli') {
    const status = await probeCliAuthStatus('agy-cli', runner);
    if (!status.installed) {
      return {
        ok: false,
        message: 'CLI `agy` (Antigravity) não encontrada no PATH.',
      };
    }
    if (!status.loggedIn) {
      return {
        ok: false,
        message:
          'Antigravity (`agy`) não retornou modelos autenticados. Abra o app Antigravity e faça login com sua conta Google primeiro.',
      };
    }
    return {
      ok: true,
      message: `Antigravity (agy-cli) autenticado (${status.detail}). Provedor ativado.`,
    };
  }

  const args =
    provider === 'claude-cli' ? ['claude', 'auth', 'login'] : ['codex', 'login'];

  if (runner) {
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

  // Stream stdout/stderr live so if CLI prints an HTTPS login URL, open it cleanly in the browser.
  let proc;
  try {
    proc = Bun.spawn(args, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  } catch {
    return { ok: false, message: `CLI oficial de ${provider} não está instalada no PATH.` };
  }

  let openedUrl = false;
  const watchStream = async (stream: ReadableStream<Uint8Array>): Promise<string> => {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let total = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        total += text;
        if (!openedUrl) {
          const urlMatch = total.match(/https:\/\/[^\s"'<>]+/);
          if (urlMatch) {
            openedUrl = true;
            await openSystemBrowser(urlMatch[0]).catch(() => undefined);
          }
        }
      }
      total += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    return total;
  };

  const [stdout, stderr, exitCode] = await Promise.all([
    watchStream(proc.stdout),
    watchStream(proc.stderr),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    const detail = (stderr || stdout).trim() || `exit ${exitCode}`;
    return { ok: false, message: `Falha no login de ${provider}: ${detail}` };
  }
  return { ok: true, message: `Login oficial de ${provider} concluído.` };
}

/** Logout via official CLI subcommand (`claude auth logout` / `codex logout`). */
export async function runOfficialCliLogout(
  provider: CliProviderId,
  runner: CliCommandRunner = defaultCliRunner
): Promise<{ ok: boolean; message: string }> {
  if (provider === 'agy-cli') {
    return {
      ok: true,
      message: 'Sessão de agy-cli limpa localmente no PetCode (gerenciada pelo app Antigravity).',
    };
  }
  const args =
    provider === 'claude-cli' ? ['claude', 'auth', 'logout'] : ['codex', 'logout'];
  const res = await runner(args);
  if (!res.installed) {
    return { ok: false, message: `CLI oficial de ${provider} não encontrada no PATH.` };
  }
  if (res.exitCode !== 0) {
    return {
      ok: false,
      message: (res.stderr || res.stdout).trim() || `Falha ao sair de ${provider}.`,
    };
  }
  return { ok: true, message: `Sessão de ${provider} encerrada.` };
}

/** Check authentication status of `claude`, `codex`, or `agy` CLIs using only public CLI commands. */
export async function probeCliAuthStatus(
  provider: CliProviderId,
  runner: CliCommandRunner = defaultCliRunner
): Promise<CliAuthStatusResult> {
  const args =
    provider === 'claude-cli'
      ? ['claude', 'auth', 'status', '--json']
      : provider === 'codex-cli'
        ? ['codex', 'login', 'status']
        : ['agy', 'models'];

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

  if (provider === 'agy-cli') {
    const models = out.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !/fetching available models/i.test(l) && /\S+/.test(l));
    const loggedIn = out.exitCode === 0 && models.length > 0;
    const firstId = models[0]?.split(/\s+/)[0] ?? '';
    return {
      provider,
      installed: true,
      loggedIn,
      detail: loggedIn
        ? `${models.length} modelos disponíveis${firstId ? ` (${firstId}...)` : ''}`
        : combined || 'Sem modelos autenticados no Antigravity',
    };
  }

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
