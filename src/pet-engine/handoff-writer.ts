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

function sanitizeLine(value: string): string {
  return value.replace(/\r\n?/g, '\n').replace(/\n+/g, ' ').trim();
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
  const stamp = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}-${pad(dt.getHours())}${pad(dt.getMinutes())}`;
  const safePetId = input.petId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'pet';
  const baseName = `${stamp}-${safePetId}-handoff`;

  const filesSection = input.touchedFiles.length
    ? input.touchedFiles.map((f) => `- \`${sanitizeLine(f)}\``).join('\n')
    : '- Nenhum arquivo modificado nesta sessão.';

  const eventsSection = input.recentEvents.length
    ? input.recentEvents
        .slice(-15)
        .map((e) => `- ${sanitizeLine(e)}`)
        .join('\n')
    : '- Sessão iniciada sem eventos registrados.';

  const reasonLine =
    input.reason === 'tokens'
      ? `Exaustão de tokens (${input.tokens.percentUsed}% de ${input.tokens.budget})`
      : 'Energia do turno encerrada (0%)';

  const md = [
    `# PetCode Handoff — ${sanitizeLine(input.petName)} (${input.petId})`,
    '',
    `- **Data/Hora**: ${dt.toISOString()}`,
    `- **Motivo da Pausa**: ${reasonLine}`,
    `- **Energia**: ${input.needs.energy}% (${input.workTimer.remainingMinutes} min restantes de ${input.workTimer.workDurationMinutes} min)`,
    `- **Fome / Contexto**: ${input.needs.hunger}% | **Higiene**: ${input.needs.hygiene}% | **Hidratação**: ${input.needs.hydration}% | **Humor**: ${input.needs.mood}% | **Saúde**: ${input.needs.health}%`,
    '',
    '## Arquivos Tocados',
    filesSection,
    '',
    '## Últimas Atividades da Sessão',
    eventsSection,
    '',
    '## Próximos Passos para Retomada',
    `- [ ] Carregar este arquivo ao retomar com \`/feed\` para nutrir o contexto do ${sanitizeLine(input.petName)}`,
    '- [ ] Revisar os últimos arquivos listados acima antes de editar',
    '- [ ] Rodar `/wake` (ou iniciar novo turno) após descanso se a energia tiver zerado',
    '',
  ].join('\n');

  let attempt = 1;
  while (true) {
    const suffix = attempt === 1 ? '' : `-${attempt}`;
    const filePath = join(handoffDir, `${baseName}${suffix}.md`);
    try {
      await writeFile(filePath, md, { encoding: 'utf8', flag: 'wx' });
      return filePath;
    } catch (err) {
      if (isAlreadyExistsError(err)) {
        attempt += 1;
        continue;
      }
      throw err;
    }
  }
}
