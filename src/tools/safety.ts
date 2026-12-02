import { isAbsolute, relative, resolve } from 'node:path';

export interface PathResolution {
  ok: boolean;
  absPath: string;
  relPath: string;
  error?: string;
}

export interface ShellSafetyAssessment {
  destructive: boolean;
  severity: 'safe' | 'high' | 'critical';
  reasons: string[];
}

function isWithinBase(baseDir: string, candidateAbs: string): boolean {
  const rel = relative(resolve(baseDir), candidateAbs);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Resolve a user/model supplied path inside `workspaceRoot` (or an optional read-only allowlist root).
 * Prevents directory traversal outside permitted roots.
 */
export function resolveWorkspacePath(
  workspaceRoot: string,
  rawPath: string,
  extraAllowedRoots: readonly string[] = []
): PathResolution {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { ok: false, absPath: '', relPath: '', error: 'Caminho vazio.' };
  }

  const rootAbs = resolve(workspaceRoot);
  const absPath = resolve(rootAbs, trimmed);

  if (isWithinBase(rootAbs, absPath)) {
    const rel = relative(rootAbs, absPath).replace(/\\/g, '/') || '.';
    return { ok: true, absPath, relPath: rel };
  }

  for (const extra of extraAllowedRoots) {
    if (extra && isWithinBase(extra, absPath)) {
      return { ok: true, absPath, relPath: absPath.replace(/\\/g, '/') };
    }
  }

  return {
    ok: false,
    absPath: '',
    relPath: '',
    error: `Acesso fora do workspace bloqueado: "${rawPath}".`,
  };
}

/** Strip quoted string literals so tools like `rg "rm -rf" src` do not trigger false positives. */
function stripQuotedLiterals(command: string): string {
  let out = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < command.length) {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
        out += ' ';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ' ';
      continue;
    }
    out += ch;
  }
  return out;
}

interface SafetyRule {
  pattern: RegExp;
  reason: string;
  severity: 'high' | 'critical';
}

const DESTRUCTIVE_RULES: readonly SafetyRule[] = [
  {
    pattern: /\brm\s+(?:[^\n]*\s)?-(?:[a-zA-Z]*[rRf][a-zA-Z]*)\b/,
    reason: 'Remoção recursiva/forçada via rm',
    severity: 'critical',
  },
  {
    pattern: /\brm\s+--(?:recursive|force)\b/i,
    reason: 'Remoção recursiva/forçada via rm',
    severity: 'critical',
  },
  {
    pattern: /\b(?:remove-item|ri|del|erase|rd|rmdir)\b[^\n]*(?:-(?:r|rec|recurse|fo|force)\b|\/[sq]\b|\*)/i,
    reason: 'Remoção recursiva ou em massa via shell/PowerShell',
    severity: 'critical',
  },
  {
    pattern: /\bgit\s+reset\s+--hard\b/i,
    reason: 'git reset --hard descarta alterações não commitadas',
    severity: 'high',
  },
  {
    pattern: /\bgit\s+clean\b[^\n]*(?:-[a-zA-Z]*f|--force)/i,
    reason: 'git clean -f remove arquivos não rastreados permanentemente',
    severity: 'high',
  },
  {
    pattern: /\bgit\s+push\b[^\n]*(?:--force(?:-with-lease)?\b|\s-f\b)/i,
    reason: 'git push --force sobrescreve histórico remoto',
    severity: 'critical',
  },
  {
    pattern: /\bgit\s+branch\b[^\n]*\s-D\b/,
    reason: 'git branch -D apaga branch sem checar merge',
    severity: 'high',
  },
  {
    pattern: /\bgit\s+(?:checkout\s+--\s+\.|restore\s+(?:--\s+)?\.)(?:\s|$)/i,
    reason: 'Descarta alterações locais do working tree',
    severity: 'high',
  },
  {
    pattern: /\b(?:format|diskpart|mkfs|shutdown|reboot|stop-computer|restart-computer)\b/i,
    reason: 'Comando administrativo de sistema ou disco',
    severity: 'critical',
  },
  {
    pattern: /\bdd\s+if=/i,
    reason: 'Escrita direta de blocos via dd',
    severity: 'critical',
  },
  {
    pattern: /\b(?:taskkill\b[^\n]*\/f\b|kill\s+-9\b)/i,
    reason: 'Encerramento forçado de processo',
    severity: 'high',
  },
  {
    pattern: /\bchmod\b[^\n]*-R\s+777\b/i,
    reason: 'Alteração recursiva ampla de permissões (chmod -R 777)',
    severity: 'high',
  },
];

/** Classify whether a shell command performs destructive operations requiring TUI confirmation. */
export function analyzeShellSafety(command: string): ShellSafetyAssessment {
  const sanitized = stripQuotedLiterals(command);
  const reasons: string[] = [];
  let maxSeverity: 'safe' | 'high' | 'critical' = 'safe';

  for (const rule of DESTRUCTIVE_RULES) {
    if (rule.pattern.test(sanitized)) {
      if (!reasons.includes(rule.reason)) {
        reasons.push(rule.reason);
      }
      if (rule.severity === 'critical') {
        maxSeverity = 'critical';
      } else if (maxSeverity === 'safe') {
        maxSeverity = 'high';
      }
    }
  }

  return {
    destructive: reasons.length > 0,
    severity: maxSeverity,
    reasons,
  };
}
