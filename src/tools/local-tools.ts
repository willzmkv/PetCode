import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { z } from 'zod';
import { loadSkillContent } from '../skills/loader';
import { analyzeShellSafety, resolveWorkspacePath } from './safety';
import type {
  LocalToolExecutorOptions,
  LocalToolName,
  ToolExecutionResult,
  ToolJsonSchemaSpec,
} from './types';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.worktrees',
  '.petcode',
  'dist',
  '__pycache__',
  '.pytest_cache',
  '.superpowers',
]);

const DEFAULT_MAX_OUTPUT_CHARS = 16_000;
const DEFAULT_SHELL_TIMEOUT_MS = 60_000;
const MAX_WALK_FILES = 4000;
const MAX_GREP_HITS = 100;

export const LOCAL_TOOL_SPECS: readonly ToolJsonSchemaSpec[] = [
  {
    name: 'read_file',
    description: 'Lê conteúdo de um arquivo do workspace com numeração de linhas opcional.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Caminho relativo ou absoluto do arquivo.' },
        startLine: { type: 'integer', description: 'Linha inicial (1-indexed).' },
        endLine: { type: 'integer', description: 'Linha final inclusiva.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    description: 'Cria ou sobrescreve um arquivo inteiro dentro do workspace.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Caminho do arquivo a gravar.' },
        content: { type: 'string', description: 'Conteúdo completo UTF-8 do arquivo.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'edit_file',
    description: 'Substitui um trecho exato em um arquivo existente do workspace.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Caminho do arquivo.' },
        target: { type: 'string', description: 'Texto exato existente a substituir.' },
        replacement: { type: 'string', description: 'Novo conteúdo substituto.' },
        replaceAll: { type: 'boolean', description: 'Substituir todas as ocorrências (padrão false).' },
      },
      required: ['path', 'target', 'replacement'],
    },
  },
  {
    name: 'glob',
    description: 'Lista arquivos do workspace que casam com um padrão glob.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Padrão glob (ex: src/**/*.ts).' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'grep',
    description: 'Busca texto literal ou regex nos arquivos do workspace.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Expressão ou substring a localizar.' },
        isRegex: { type: 'boolean', description: 'Interpretar query como regex.' },
        pathPrefix: { type: 'string', description: 'Subdiretório opcional.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'bash',
    description: 'Executa um comando shell no diretório atual do workspace.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Comando shell a executar.' },
      },
      required: ['command'],
    },
  },
  {
    name: 'load_skill',
    description: 'Carrega as instruções completas de uma skill do catálogo por nome.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nome ou slug da skill.' },
      },
      required: ['name'],
    },
  },
];

const ReadFileArgs = z.object({
  path: z.string().min(1),
  startLine: z.number().int().min(1).optional(),
  endLine: z.number().int().min(1).optional(),
});

const WriteFileArgs = z.object({
  path: z.string().min(1),
  content: z.string(),
});

const EditFileArgs = z.object({
  path: z.string().min(1),
  target: z.string().min(1),
  replacement: z.string(),
  replaceAll: z.boolean().optional(),
});

const GlobArgs = z.object({
  pattern: z.string().min(1),
});

const GrepArgs = z.object({
  query: z.string().min(1),
  isRegex: z.boolean().optional(),
  pathPrefix: z.string().optional(),
});

const BashArgs = z.object({
  command: z.string().min(1),
});

const LoadSkillArgs = z.object({
  name: z.string().min(1),
});

function truncateOutput(text: string, maxChars = DEFAULT_MAX_OUTPUT_CHARS): string {
  if (text.length <= maxChars) return text;
  const head = text.slice(0, Math.floor(maxChars * 0.65));
  const tail = text.slice(-Math.floor(maxChars * 0.25));
  return `${head}\n...[saída truncada (${text.length - maxChars} chars omitidos)]...\n${tail}`;
}

async function walkWorkspaceFiles(rootDir: string): Promise<string[]> {
  const results: string[] = [];
  const stack: string[] = [rootDir];

  while (stack.length > 0 && results.length < MAX_WALK_FILES) {
    const current = stack.pop()!;
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const item of entries) {
      if (results.length >= MAX_WALK_FILES) break;
      if (item.isDirectory()) {
        if (!IGNORED_DIRS.has(item.name)) {
          stack.push(join(current, item.name));
        }
      } else if (item.isFile()) {
        const rel = relative(rootDir, join(current, item.name)).replace(/\\/g, '/');
        results.push(rel);
      }
    }
  }

  return results.sort((a, b) => a.localeCompare(b));
}

/** Execute the 7 local PetCode agent tools cleanly while emitting PetEngine telemetry events. */
export class LocalToolExecutor {
  private readonly options: LocalToolExecutorOptions;

  constructor(options: LocalToolExecutorOptions) {
    this.options = options;
  }

  async execute(
    toolName: LocalToolName,
    rawArgs: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<ToolExecutionResult> {
    if (signal?.aborted) {
      return { ok: false, output: 'Execução cancelada.' };
    }

    try {
      switch (toolName) {
        case 'read_file':
          return await this.runReadFile(rawArgs);
        case 'write_file':
          return await this.runWriteFile(rawArgs);
        case 'edit_file':
          return await this.runEditFile(rawArgs);
        case 'glob':
          return await this.runGlob(rawArgs);
        case 'grep':
          return await this.runGrep(rawArgs);
        case 'bash':
          return await this.runBash(rawArgs, signal);
        case 'load_skill':
          return await this.runLoadSkill(rawArgs);
        default:
          return { ok: false, output: `Ferramenta desconhecida: ${String(toolName)}` };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.options.onAgentEvent?.({ type: 'tool_result', ok: false, summary: message });
      return { ok: false, output: message };
    }
  }

  private getAllowedSkillRoots(): string[] {
    return this.options.skills.listAll().map((entry) => entry.baseDir);
  }

  private emitResult(ok: boolean, summary: string): void {
    this.options.onAgentEvent?.({ type: 'tool_result', ok, summary });
  }

  private async runReadFile(rawArgs: Record<string, unknown>): Promise<ToolExecutionResult> {
    const args = ReadFileArgs.parse(rawArgs);
    const resolved = resolveWorkspacePath(
      this.options.workspaceRoot,
      args.path,
      this.getAllowedSkillRoots()
    );
    if (!resolved.ok) {
      this.emitResult(false, resolved.error!);
      return { ok: false, output: resolved.error! };
    }

    this.options.onAgentEvent?.({ type: 'tool_read', target: resolved.relPath });
    const raw = await readFile(resolved.absPath, 'utf8');
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const start = args.startLine ?? 1;
    const end = Math.min(args.endLine ?? Math.min(lines.length, start + 399), lines.length);
    const slice = lines.slice(start - 1, end);
    const numbered = slice.map((line, i) => `${start + i}: ${line}`).join('\n');

    this.emitResult(true, `Lido ${resolved.relPath} (${slice.length} linhas)`);
    return {
      ok: true,
      output: truncateOutput(numbered),
      touchedFile: resolved.relPath,
    };
  }

  private async runWriteFile(rawArgs: Record<string, unknown>): Promise<ToolExecutionResult> {
    const args = WriteFileArgs.parse(rawArgs);
    const resolved = resolveWorkspacePath(this.options.workspaceRoot, args.path);
    if (!resolved.ok) {
      this.emitResult(false, resolved.error!);
      return { ok: false, output: resolved.error! };
    }

    this.options.onAgentEvent?.({ type: 'tool_write', target: resolved.relPath });
    await mkdir(dirname(resolved.absPath), { recursive: true });
    await writeFile(resolved.absPath, args.content, 'utf8');
    this.emitResult(true, `Arquivo gravado: ${resolved.relPath}`);
    return {
      ok: true,
      output: `Gravado ${resolved.relPath} (${args.content.length} caracteres).`,
      touchedFile: resolved.relPath,
    };
  }

  private async runEditFile(rawArgs: Record<string, unknown>): Promise<ToolExecutionResult> {
    const args = EditFileArgs.parse(rawArgs);
    const resolved = resolveWorkspacePath(this.options.workspaceRoot, args.path);
    if (!resolved.ok) {
      this.emitResult(false, resolved.error!);
      return { ok: false, output: resolved.error! };
    }

    this.options.onAgentEvent?.({ type: 'tool_write', target: resolved.relPath });
    const current = await readFile(resolved.absPath, 'utf8');
    const normalizedCurrent = current.includes('\r\n') ? current.replace(/\r\n/g, '\n') : current;
    const normalizedTarget = args.target.replace(/\r\n/g, '\n');
    const parts = normalizedCurrent.split(normalizedTarget);
    const count = parts.length - 1;

    if (count === 0) {
      const msg = `Trecho target não encontrado em ${resolved.relPath}.`;
      this.emitResult(false, msg);
      return { ok: false, output: msg };
    }
    if (count > 1 && !args.replaceAll) {
      const msg = `Trecho encontrado ${count} vezes em ${resolved.relPath}; envie mais contexto ou replaceAll=true.`;
      this.emitResult(false, msg);
      return { ok: false, output: msg };
    }

    const updated = args.replaceAll
      ? parts.join(args.replacement)
      : parts[0] + args.replacement + parts.slice(1).join(normalizedTarget);
    const lineEndingPreserved = current.includes('\r\n')
      ? updated.replace(/\n/g, '\r\n')
      : updated;

    await writeFile(resolved.absPath, lineEndingPreserved, 'utf8');
    this.emitResult(true, `Editado ${resolved.relPath}`);
    return {
      ok: true,
      output: `Editado ${resolved.relPath} (${args.replaceAll ? count : 1} substituição).`,
      touchedFile: resolved.relPath,
    };
  }

  private async runGlob(rawArgs: Record<string, unknown>): Promise<ToolExecutionResult> {
    const args = GlobArgs.parse(rawArgs);
    this.options.onAgentEvent?.({ type: 'tool_read', target: args.pattern });

    const allFiles = await walkWorkspaceFiles(this.options.workspaceRoot);
    const matcher = new Bun.Glob(args.pattern.replace(/\\/g, '/'));
    const matched = allFiles.filter((relPath) => matcher.match(relPath)).slice(0, 200);

    this.emitResult(true, `${matched.length} arquivo(s) para ${args.pattern}`);
    return {
      ok: true,
      output: matched.length > 0 ? matched.join('\n') : 'Nenhum arquivo encontrado.',
    };
  }

  private async runGrep(rawArgs: Record<string, unknown>): Promise<ToolExecutionResult> {
    const args = GrepArgs.parse(rawArgs);
    this.options.onAgentEvent?.({ type: 'tool_read', target: args.query });

    let prefix = '';
    if (args.pathPrefix) {
      const resolvedPrefix = resolveWorkspacePath(this.options.workspaceRoot, args.pathPrefix);
      if (!resolvedPrefix.ok) {
        this.emitResult(false, resolvedPrefix.error!);
        return { ok: false, output: resolvedPrefix.error! };
      }
      prefix = resolvedPrefix.relPath === '.' ? '' : resolvedPrefix.relPath.replace(/\/$/, '') + '/';
    }

    const regex = args.isRegex ? new RegExp(args.query) : null;
    const files = await walkWorkspaceFiles(this.options.workspaceRoot);
    const hits: string[] = [];

    for (const relPath of files) {
      if (prefix && !relPath.startsWith(prefix)) continue;
      if (hits.length >= MAX_GREP_HITS) break;

      const absPath = join(this.options.workspaceRoot, relPath);
      try {
        const info = await stat(absPath);
        if (info.size > 512_000) continue;
        const text = await readFile(absPath, 'utf8');
        if (text.includes('\0')) continue;
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i];
          const found = regex ? regex.test(line) : line.includes(args.query);
          if (found) {
            hits.push(`${relPath}:${i + 1}: ${line.trimEnd()}`);
            if (hits.length >= MAX_GREP_HITS) break;
          }
        }
      } catch {
        continue;
      }
    }

    this.emitResult(true, `${hits.length} ocorrência(s) para "${args.query}"`);
    return {
      ok: true,
      output: hits.length > 0 ? truncateOutput(hits.join('\n')) : 'Nenhuma ocorrência encontrada.',
    };
  }

  private async runBash(
    rawArgs: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<ToolExecutionResult> {
    const args = BashArgs.parse(rawArgs);
    const safety = analyzeShellSafety(args.command);

    if (safety.destructive) {
      if (!this.options.onApprovalRequired) {
        const msg = `Execução negada: comando destrutivo sem handler de aprovação (${safety.reasons.join('; ')}).`;
        this.emitResult(false, msg);
        return { ok: false, output: msg };
      }
      const approved = await this.options.onApprovalRequired({
        toolName: 'bash',
        command: args.command,
        reasons: safety.reasons,
        severity: safety.severity === 'critical' ? 'critical' : 'high',
      });
      if (!approved) {
        const msg = `Execução negada pelo usuário: ${args.command}`;
        this.emitResult(false, msg);
        return { ok: false, output: msg };
      }
    }

    this.options.onAgentEvent?.({ type: 'tool_exec', command: args.command });

    const shellCmd =
      process.platform === 'win32'
        ? ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', args.command]
        : ['sh', '-c', args.command];

    const proc = Bun.spawn(shellCmd, {
      cwd: this.options.workspaceRoot,
      stdout: 'pipe',
      stderr: 'pipe',
    });

    const timeoutMs = this.options.shellTimeoutMs ?? DEFAULT_SHELL_TIMEOUT_MS;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, timeoutMs);

    const onAbort = () => {
      proc.kill();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const [stdoutText, stderrText, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);

      const combined = [stdoutText.trimEnd(), stderrText.trimEnd()]
        .filter(Boolean)
        .join('\n--- stderr ---\n');

      if (timedOut) {
        const msg = `Comando excedeu timeout de ${timeoutMs}ms.\n${truncateOutput(combined)}`;
        this.emitResult(false, msg);
        return { ok: false, output: msg, exitCode };
      }

      if (signal?.aborted) {
        this.emitResult(false, 'Comando cancelado pelo usuário.');
        return { ok: false, output: 'Comando cancelado pelo usuário.', exitCode };
      }

      const ok = exitCode === 0;
      const rendered = combined || `(exit ${exitCode}, sem saída)`;
      this.emitResult(ok, `bash exit ${exitCode}`);
      return {
        ok,
        output: truncateOutput(rendered),
        exitCode,
      };
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private async runLoadSkill(rawArgs: Record<string, unknown>): Promise<ToolExecutionResult> {
    const args = LoadSkillArgs.parse(rawArgs);
    const entry = this.options.skills.find(args.name);
    if (!entry) {
      const msg = `Skill "${args.name}" não encontrada no catálogo.`;
      this.emitResult(false, msg);
      return { ok: false, output: msg };
    }
    if (entry.disabled) {
      const msg = `Skill "${entry.slug}" está desabilitada.`;
      this.emitResult(false, msg);
      return { ok: false, output: msg };
    }

    this.options.onAgentEvent?.({ type: 'tool_read', target: entry.filePath });
    const loaded = await loadSkillContent(entry);
    this.emitResult(true, `Skill carregada: ${entry.slug}`);
    return {
      ok: true,
      output: `# Skill: ${entry.name} (${entry.slug})\nDiretório: ${entry.baseDir}\n\n${loaded.body}`,
      touchedFile: entry.filePath,
    };
  }
}
