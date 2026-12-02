import { cp, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import type {
  DiscoverSkillsOptions,
  LoadedSkill,
  ParsedSkillDocument,
  SkillEntry,
  SkillMentionResolution,
  SkillOrigin,
} from './types';

const PROJECT_SKILL_SUBDIRS = [
  join('.petcode', 'skills'),
  join('.agents', 'skills'),
  join('.claude', 'skills'),
  join('.codex', 'skills'),
] as const;

const GLOBAL_SKILL_SUBDIRS = [
  join('.agents', 'skills'),
  join('.claude', 'skills'),
  join('.codex', 'skills'),
  join('.petcode', 'skills'),
] as const;

/** Normalize a skill display name or folder name into a shell-safe lookup slug. */
export function toSkillSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function extractFallbackDescription(body: string): string {
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('```')) continue;
    return line.slice(0, 200);
  }
  return 'Skill sem descrição.';
}

/** Parse optional YAML frontmatter (`name`, `description`) and strip BOM/CRLF safely. */
export function parseSkillFrontmatter(raw: string, fallbackName: string): ParsedSkillDocument {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  let name = fallbackName.trim() || 'skill';
  let description = '';
  let body = normalized.trim();

  if (lines[0]?.trim() === '---') {
    let endIdx = -1;
    for (let i = 1; i < lines.length; i += 1) {
      if (lines[i]?.trim() === '---') {
        endIdx = i;
        break;
      }
    }

    if (endIdx > 0) {
      const yamlLines = lines.slice(1, endIdx);
      body = lines
        .slice(endIdx + 1)
        .join('\n')
        .trim();

      let currentKey: string | null = null;
      let multilineBuffer: string[] = [];

      const flushMultiline = () => {
        if (!currentKey) return;
        const joined = multilineBuffer.join(' ').replace(/\s+/g, ' ').trim();
        if (currentKey === 'name' && joined) name = joined;
        if (currentKey === 'description' && joined) description = joined;
        currentKey = null;
        multilineBuffer = [];
      };

      for (const line of yamlLines) {
        if (currentKey && /^\s+/.test(line)) {
          multilineBuffer.push(line.trim());
          continue;
        }
        flushMultiline();

        const sepIdx = line.indexOf(':');
        if (sepIdx <= 0) continue;
        const key = line.slice(0, sepIdx).trim().toLowerCase();
        const rawVal = line.slice(sepIdx + 1).trim();

        if (rawVal === '|' || rawVal === '>' || rawVal === '|-' || rawVal === '>-') {
          currentKey = key;
          multilineBuffer = [];
          continue;
        }

        const value = unquoteYamlScalar(rawVal);
        if (key === 'name' && value) name = value;
        if (key === 'description' && value) description = value;
      }
      flushMultiline();
    }
  }

  return {
    name,
    description: description || extractFallbackDescription(body),
    body,
  };
}

async function existsAsDirectory(targetPath: string): Promise<boolean> {
  try {
    const info = await stat(targetPath);
    return info.isDirectory();
  } catch {
    return false;
  }
}

async function readHeadText(filePath: string): Promise<string | null> {
  try {
    const content = await readFile(filePath, 'utf8');
    // Limit header parsing slice on very large docs while keeping frontmatter complete.
    return content.slice(0, 8192);
  } catch {
    return null;
  }
}

interface SearchRoot {
  dir: string;
  origin: SkillOrigin;
  label: string;
}

function buildSearchRoots(options: DiscoverSkillsOptions): SearchRoot[] {
  const cwd = resolve(options.cwd ?? process.cwd());
  const home = resolve(options.homeDir ?? homedir());
  const roots: SearchRoot[] = [];

  for (const sub of PROJECT_SKILL_SUBDIRS) {
    roots.push({ dir: join(cwd, sub), origin: 'project', label: sub.replace(/\\/g, '/') });
  }
  for (const sub of GLOBAL_SKILL_SUBDIRS) {
    roots.push({
      dir: join(home, sub),
      origin: 'global',
      label: `~/${sub.replace(/\\/g, '/')}`,
    });
  }
  for (const extra of options.extraDirs ?? []) {
    if (extra.trim()) {
      const resolved = resolve(cwd, extra.trim());
      roots.push({ dir: resolved, origin: 'custom', label: resolved });
    }
  }

  const deduped: SearchRoot[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    const norm = root.dir.toLowerCase();
    if (!seen.has(norm)) {
      seen.add(norm);
      deduped.push(root);
    }
  }
  return deduped;
}

/**
 * Scan workspace, global (`~/.agents/skills`, etc.), and configured skill roots,
 * returning deduplicated skill descriptors ordered by priority layer then slug.
 */
export async function discoverSkills(options: DiscoverSkillsOptions = {}): Promise<SkillEntry[]> {
  const roots = buildSearchRoots(options);
  const disabledSet = new Set(
    (options.disabledSkills ?? []).map((item) => toSkillSlug(item)).filter(Boolean)
  );
  const bySlug = new Map<string, SkillEntry>();

  for (const root of roots) {
    if (!(await existsAsDirectory(root.dir))) continue;

    let items;
    try {
      items = await readdir(root.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    const sortedItems = [...items].sort((a, b) => a.name.localeCompare(b.name));
    for (const item of sortedItems) {
      if (item.name.startsWith('.')) continue;

      let skillFilePath: string;
      let baseDir: string;
      let fallbackName: string;

      if (item.isDirectory()) {
        baseDir = join(root.dir, item.name);
        skillFilePath = join(baseDir, 'SKILL.md');
        fallbackName = item.name;
      } else if (item.isFile() && extname(item.name).toLowerCase() === '.md') {
        baseDir = root.dir;
        skillFilePath = join(root.dir, item.name);
        fallbackName = basename(item.name, extname(item.name));
      } else {
        continue;
      }

      const head = await readHeadText(skillFilePath);
      if (head === null) continue;

      const parsed = parseSkillFrontmatter(head, fallbackName);
      const slug = toSkillSlug(parsed.name) || toSkillSlug(fallbackName);
      if (!slug || bySlug.has(slug)) continue;

      const [hasScripts, hasReferences] = item.isDirectory()
        ? await Promise.all([
            existsAsDirectory(join(baseDir, 'scripts')),
            existsAsDirectory(join(baseDir, 'references')),
          ])
        : [false, false];

      bySlug.set(slug, {
        name: parsed.name,
        slug,
        description: parsed.description,
        filePath: skillFilePath,
        baseDir,
        origin: root.origin,
        sourceLabel: root.label,
        disabled: disabledSet.has(slug) || disabledSet.has(toSkillSlug(fallbackName)),
        hasScripts,
        hasReferences,
      });
    }
  }

  return [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

/** Read and parse a skill document completely on demand. */
export async function loadSkillContent(entry: SkillEntry): Promise<LoadedSkill> {
  const content = await readFile(entry.filePath, 'utf8');
  const parsed = parseSkillFrontmatter(content, entry.name);
  return {
    entry,
    content,
    body: parsed.body,
  };
}

/** Find a skill matching either exact name or normalized slug (case-insensitive). */
export function findSkillEntry(
  skills: readonly SkillEntry[],
  query: string
): SkillEntry | undefined {
  const clean = query.trim().replace(/^\$/, '');
  const lower = clean.toLowerCase();
  const slug = toSkillSlug(clean);
  return skills.find(
    (entry) =>
      entry.name.toLowerCase() === lower ||
      entry.slug === slug ||
      basename(entry.baseDir).toLowerCase() === lower
  );
}

/**
 * Resolve `$skill` tokens inside free-form prompt text.
 * Unknown uppercase/shell variables (e.g. `$HOME`) and currency tokens (`$100`) are ignored.
 */
export function resolveSkillMentions(
  text: string,
  skills: readonly SkillEntry[]
): SkillMentionResolution {
  const matched: SkillEntry[] = [];
  const disabled: string[] = [];
  const seenSlugs = new Set<string>();
  const regex = /(?:^|\s)\$([A-Za-z][A-Za-z0-9_.-]*)/g;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const token = match[1];
    const found = findSkillEntry(skills, token);
    if (!found || seenSlugs.has(found.slug)) continue;
    seenSlugs.add(found.slug);
    if (found.disabled) {
      disabled.push(found.slug);
    } else {
      matched.push(found);
    }
  }

  return { matched, disabled };
}

/** Build the compact progressive-disclosure catalog included in system prompts. */
export function formatSkillsPromptCatalog(skills: readonly SkillEntry[]): string {
  const enabled = skills.filter((entry) => !entry.disabled);
  if (enabled.length === 0) {
    return 'Nenhuma skill ativa descoberta.';
  }

  const lines = enabled.map(
    (entry) => `- ${entry.slug}: ${entry.description} [arquivo: ${entry.filePath}]`
  );
  return [
    'Skills disponíveis (chame `load_skill` ou `read_file` no `SKILL.md` antes de seguir uma skill):',
    ...lines,
  ].join('\n');
}

/**
 * Install a local skill folder (containing `SKILL.md`) or standalone `.md` file
 * into `targetRoot/<slug>/SKILL.md` (defaults to `<cwd>/.petcode/skills`).
 */
export async function installLocalSkill(
  sourcePath: string,
  targetRoot: string = join(process.cwd(), '.petcode', 'skills')
): Promise<SkillEntry> {
  const absSource = resolve(sourcePath);
  const info = await stat(absSource);

  let sourceSkillFile: string;
  let fallbackName: string;
  let isDir = false;

  if (info.isDirectory()) {
    isDir = true;
    sourceSkillFile = join(absSource, 'SKILL.md');
    fallbackName = basename(absSource);
    await stat(sourceSkillFile);
  } else if (info.isFile() && extname(absSource).toLowerCase() === '.md') {
    sourceSkillFile = absSource;
    fallbackName = basename(absSource, extname(absSource));
  } else {
    throw new Error('Caminho inválido: informe uma pasta com SKILL.md ou um arquivo .md.');
  }

  const raw = await readFile(sourceSkillFile, 'utf8');
  const parsed = parseSkillFrontmatter(raw, fallbackName);
  const slug = toSkillSlug(parsed.name) || toSkillSlug(fallbackName);
  if (!slug) {
    throw new Error('Não foi possível determinar o nome da skill.');
  }

  const destDir = join(resolve(targetRoot), slug);
  await mkdir(destDir, { recursive: true });
  const destFile = join(destDir, 'SKILL.md');

  if (isDir) {
    await cp(absSource, destDir, { recursive: true, force: true });
  } else {
    await writeFile(destFile, raw, 'utf8');
  }

  const [hasScripts, hasReferences] = await Promise.all([
    existsAsDirectory(join(destDir, 'scripts')),
    existsAsDirectory(join(destDir, 'references')),
  ]);

  return {
    name: parsed.name,
    slug,
    description: parsed.description,
    filePath: destFile,
    baseDir: destDir,
    origin: 'project',
    sourceLabel: targetRoot.replace(/\\/g, '/'),
    disabled: false,
    hasScripts,
    hasReferences,
  };
}

/** Stateful registry caching discovered skills and supporting live reloads/filtering. */
export class SkillRegistry {
  private entries: SkillEntry[] = [];
  private options: DiscoverSkillsOptions;

  constructor(options: DiscoverSkillsOptions = {}) {
    this.options = { ...options };
  }

  updateOptions(patch: Partial<DiscoverSkillsOptions>): void {
    this.options = { ...this.options, ...patch };
  }

  async reload(): Promise<SkillEntry[]> {
    this.entries = await discoverSkills(this.options);
    return this.entries;
  }

  listAll(): readonly SkillEntry[] {
    return this.entries;
  }

  listEnabled(): SkillEntry[] {
    return this.entries.filter((entry) => !entry.disabled);
  }

  find(query: string): SkillEntry | undefined {
    return findSkillEntry(this.entries, query);
  }
}
