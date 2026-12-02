import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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
  now?: Date;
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

  const md = [
    `# PetCode Handoff — ${safePetName} (${safePetId})`,
    '',
    `- **Data/Hora**: ${localStamp} (${dt.toISOString()})`,
    `- **Motivo da Pausa**: ${reasonLine}`,
    `- **Tokens**: ${tokensUsed} / ${tokenBudget} (${tokenPercent}%)`,
    `- **Energia**: ${energy}% (${remainingMinutes} min restantes de ${workDurationMinutes} min)`,
    `- **Fome / Contexto**: ${hunger}% | **Higiene**: ${hygiene}% | **Hidratação**: ${hydration}% | **Humor**: ${mood}% | **Saúde**: ${health}%`,
    '',
    '## Arquivos Tocados',
    filesSection,
    '',
    '## Últimas Atividades da Sessão',
    eventsSection,
    '',
    '## Próximos Passos para Retomada',
    `- [ ] Carregar este arquivo ao retomar com \`/feed\` para nutrir o contexto do ${safePetName}`,
    '- [ ] Revisar os últimos arquivos listados acima antes de editar',
    '- [ ] Rodar `/wake` (ou iniciar novo turno) após descanso se a energia tiver zerado',
    '',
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
