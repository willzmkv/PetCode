import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { HandoffAgentSummary } from '../contracts/events';
import type { PetNeeds, PetSpeciesId } from '../contracts/pet';

/** Input payload used to generate a Markdown session handoff report. */
export interface HandoffReportInput {
  petId: PetSpeciesId;
  petName: string;
  reason: 'tokens' | 'energy';
  needs: PetNeeds;
  workTimer: {
    workDurationMinutes: number;
    remainingMinutes: number;
    percentRemaining: number;
  };
  tokens: {
    used: number;
    budget: number;
    percentUsed: number;
    thresholdPct: number;
  };
  recentEvents: string[];
  touchedFiles: string[];
  agentSummary?: HandoffAgentSummary;
  now?: Date;
}

export interface ParsedHandoffReport {
  goal: string;
  completed: string[];
  decisions: string[];
  nextSteps: string[];
  touchedFiles: string[];
  recentEvents: string[];
  provider?: string;
  model?: string;
  sessionId?: string;
  rawMarkdown: string;
}

const MAX_COLLISION_ATTEMPTS = 10_000;

function sanitizeLine(value: string): string {
  return value.replace(/\r\n?/g, '\n').replace(/\n+/g, ' ').trim();
}

function safeNum(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function formatInlineCode(text: string): string {
  let maxRun = 0;
  for (const match of text.matchAll(/`+/g)) {
    if (match[0].length > maxRun) maxRun = match[0].length;
  }
  const fence = '`'.repeat(maxRun + 1);
  const needsPad = text.startsWith('`') || text.endsWith('`');
  return needsPad ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

function isAlreadyExistsError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'EEXIST';
}

/**
 * Write a Markdown handoff report under `<baseDir>/handoffs/YYYY-MM-DD-HHmm-<petId>-handoff.md`
 * with LF line endings and collision-safe exclusive creation.
 */
export async function writeHandoffReport(
  baseDir: string,
  input: HandoffReportInput
): Promise<string> {
  const handoffDir = join(baseDir, 'handoffs');
  await mkdir(handoffDir, { recursive: true });

  const dt = input.now && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const fileStamp = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}-${pad(dt.getHours())}${pad(dt.getMinutes())}`;
  const localStamp = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}:${pad(dt.getSeconds())}`;
  const safePetId = input.petId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'pet';
  const safePetName = sanitizeLine(input.petName) || 'Pet';
  const baseName = `${fileStamp}-${safePetId}-handoff`;

  const cleanFiles = input.touchedFiles.map(sanitizeLine).filter(Boolean);
  const filesSection = cleanFiles.length
    ? cleanFiles.map((f) => `- ${formatInlineCode(f)}`).join('\n')
    : '- Nenhum arquivo modificado nesta sessão.';

  const cleanEvents = input.recentEvents.map(sanitizeLine).filter(Boolean).slice(-15);
  const eventsSection = cleanEvents.length
    ? cleanEvents.map((e) => `- ${e}`).join('\n')
    : '- Sessão iniciada sem eventos registrados.';

  const tokensUsed = safeNum(input.tokens.used, 0);
  const tokenBudget = safeNum(input.tokens.budget, 0);
  const tokenPercent = safeNum(input.tokens.percentUsed, 0);
  const remainingMinutes = safeNum(input.workTimer.remainingMinutes, 0);
  const workDurationMinutes = safeNum(input.workTimer.workDurationMinutes, 0);
  const energy = safeNum(input.needs.energy, 0);
  const hunger = safeNum(input.needs.hunger, 0);
  const hygiene = safeNum(input.needs.hygiene, 0);
  const hydration = safeNum(input.needs.hydration, 0);
  const mood = safeNum(input.needs.mood, 0);
  const health = safeNum(input.needs.health, 0);

  const reasonLine =
    input.reason === 'tokens'
      ? `Exaustão de tokens (${tokenPercent}% de ${tokenBudget})`
      : 'Energia do turno encerrada (0%)';

  const summaryLines: string[] = [];
  if (input.agentSummary) {
    const s = input.agentSummary;
    const completedBullets =
      s.completed.length > 0 ? s.completed.map((item) => `- ${item}`) : ['- Nenhuma etapa finalizada registrada'];
    const decisionsBullets =
      s.decisions.length > 0 ? s.decisions.map((item) => `- ${item}`) : ['- Nenhuma decisão crítica registrada'];
    const nextBullets =
      s.nextSteps.length > 0 ? s.nextSteps.map((item) => `- [ ] ${item}`) : ['- [ ] Continuar tarefa com `/resume`'];

    summaryLines.push(
      '## Resumo de Continuidade',
      `- **Objetivo**: ${s.goal}`,
      ...(s.provider ? [`- **Provedor**: ${s.provider}${s.model ? ` (${s.model})` : ''}`] : []),
      ...(s.sessionId ? [`- **SessionID**: ${s.sessionId}`] : []),
      `- **Origem do Resumo**: ${s.generatedBy === 'llm' ? 'LLM' : 'Fallback local'}`,
      '',
      '### Concluído',
      ...completedBullets,
      '',
      '### Decisões Técnicas',
      ...decisionsBullets,
      '',
      '### Próximos Passos Planejados',
      ...nextBullets,
      ''
    );
  }

  const metadataBlock = input.agentSummary
    ? [
        '```petcode-handoff-json',
        JSON.stringify(
          {
            goal: input.agentSummary.goal,
            completed: input.agentSummary.completed,
            decisions: input.agentSummary.decisions,
            nextSteps: input.agentSummary.nextSteps,
            touchedFiles: input.touchedFiles,
            recentEvents: input.recentEvents,
            ...(input.agentSummary.provider ? { provider: input.agentSummary.provider } : {}),
            ...(input.agentSummary.model ? { model: input.agentSummary.model } : {}),
            ...(input.agentSummary.sessionId ? { sessionId: input.agentSummary.sessionId } : {}),
          },
          null,
          2
        ),
        '```',
        '',
      ]
    : [];

  const md = [
    `# PetCode Handoff — ${safePetName} (${safePetId})`,
    '',
    `- **Data/Hora**: ${localStamp} (${dt.toISOString()})`,
    `- **Motivo da Pausa**: ${reasonLine}`,
    `- **Tokens**: ${tokensUsed} / ${tokenBudget} (${tokenPercent}%)`,
    `- **Energia**: ${energy}% (${remainingMinutes} min restantes de ${workDurationMinutes} min)`,
    `- **Fome / Contexto**: ${hunger}% | **Higiene**: ${hygiene}% | **Hidratação**: ${hydration}% | **Humor**: ${mood}% | **Saúde**: ${health}%`,
    '',
    ...summaryLines,
    '## Arquivos Tocados',
    filesSection,
    '',
    '## Últimas Atividades da Sessão',
    eventsSection,
    '',
    '## Próximos Passos para Retomada',
    `- [ ] Carregar este arquivo ao retomar com \`/resume\` para restaurar o contexto do ${safePetName}`,
    '- [ ] Revisar os últimos arquivos listados acima antes de editar',
    '- [ ] Rodar `/wake` (ou iniciar novo turno) após descanso se a energia tiver zerado',
    '',
    ...metadataBlock,
  ].join('\n');

  for (let attempt = 1; attempt <= MAX_COLLISION_ATTEMPTS; attempt += 1) {
    const suffix = attempt === 1 ? '' : `-${attempt}`;
    const filePath = join(handoffDir, `${baseName}${suffix}.md`);
    try {
      await writeFile(filePath, md, { encoding: 'utf8', flag: 'wx' });
      return filePath;
    } catch (err) {
      if (isAlreadyExistsError(err)) continue;
      throw err;
    }
  }

  throw new Error(
    `Unable to write unique handoff report for "${safePetId}" after ${MAX_COLLISION_ATTEMPTS} attempts`
  );
}

function extractBulletsUnderHeading(markdown: string, headings: readonly string[]): string[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let active = false;
  const collected: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^#{1,6}\s+/.test(trimmed)) {
      const headingText = trimmed.replace(/^#{1,6}\s+/, '').trim().toLowerCase();
      active = headings.some((h) => h.toLowerCase() === headingText);
      continue;
    }
    if (!active) continue;
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      const val = trimmed.slice(2).replace(/^\[[ xX]\]\s*/, '').trim();
      if (val && !val.startsWith('Nenhum')) {
        collected.push(val);
      }
    }
  }
  return collected;
}

/** Parse a handoff Markdown file (v2 structured JSON block or v1 headings fallback) for `/resume`. */
export function parseHandoffReport(markdown: string): ParsedHandoffReport {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const jsonMatch = normalized.match(/```petcode-handoff-json\s*\n([\s\S]*?)\n```/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1]) as Partial<ParsedHandoffReport>;
      return {
        goal: parsed.goal ?? 'Retomar sessão anterior do PetCode',
        completed: Array.isArray(parsed.completed) ? parsed.completed : [],
        decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
        nextSteps: Array.isArray(parsed.nextSteps) ? parsed.nextSteps : [],
        touchedFiles: Array.isArray(parsed.touchedFiles) ? parsed.touchedFiles : [],
        recentEvents: Array.isArray(parsed.recentEvents) ? parsed.recentEvents : [],
        ...(parsed.provider ? { provider: parsed.provider } : {}),
        ...(parsed.model ? { model: parsed.model } : {}),
        ...(parsed.sessionId ? { sessionId: parsed.sessionId } : {}),
        rawMarkdown: markdown,
      };
    } catch {
      // Fall back to heading parser below if fenced JSON was manually edited.
    }
  }

  return {
    goal: 'Retomar sessão anterior do PetCode',
    completed: extractBulletsUnderHeading(normalized, ['Concluído']),
    decisions: extractBulletsUnderHeading(normalized, ['Decisões Técnicas']),
    nextSteps: extractBulletsUnderHeading(normalized, [
      'Próximos Passos Planejados',
      'Próximos Passos para Retomada',
    ]),
    touchedFiles: extractBulletsUnderHeading(normalized, ['Arquivos Tocados']),
    recentEvents: extractBulletsUnderHeading(normalized, [
      'Últimas Atividades da Sessão',
      'Eventos Recentes',
    ]),
    rawMarkdown: markdown,
  };
}

/** Locate the most recently modified `.md` handoff file inside `<storageRootDir>/handoffs`. */
export async function findLatestHandoffReport(
  storageRootDir: string
): Promise<string | null> {
  const handoffDir = join(storageRootDir, 'handoffs');
  let names: string[];
  try {
    names = await readdir(handoffDir);
  } catch {
    return null;
  }

  const mdFiles = names.filter((n) => n.toLowerCase().endsWith('.md'));
  if (mdFiles.length === 0) return null;

  const stats = await Promise.all(
    mdFiles.map(async (name) => {
      const fullPath = join(handoffDir, name);
      try {
        const info = await stat(fullPath);
        return { fullPath, name, mtimeMs: info.mtimeMs };
      } catch {
        return null;
      }
    })
  );

  const valid = stats.filter(
    (item): item is { fullPath: string; name: string; mtimeMs: number } => item !== null
  );
  if (valid.length === 0) return null;

  valid.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
  return valid[0].fullPath;
}
