import { afterEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  findLatestHandoffReport,
  parseHandoffReport,
  writeHandoffReport,
} from '../src/pet-engine/handoff-writer';
import { PetEngine } from '../src/pet-engine/pet-engine';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('extended handoff report writer & parser', () => {
  it('writes and parses structured LLM handoff metadata cleanly', async () => {
    const storageDir = await makeTempDir('petcode-handoff-');
    const filePath = await writeHandoffReport(storageDir, {
      petId: 'snoopy',
      petName: 'Snoopy',
      reason: 'tokens',
      needs: { energy: 70, hunger: 80, hygiene: 90, hydration: 85, mood: 75, health: 100 },
      workTimer: { workDurationMinutes: 480, remainingMinutes: 240, percentRemaining: 50 },
      tokens: { used: 175000, budget: 200000, percentUsed: 87.5, thresholdPct: 85 },
      recentEvents: ['tool_read src/index.ts', 'tool_write src/agent/runtime.ts'],
      touchedFiles: ['src/index.ts', 'src/agent/runtime.ts'],
      agentSummary: {
        goal: 'Integrar núcleo agêntico no PetCode',
        completed: ['Loader de skills concluído', 'Tools locais implementadas'],
        decisions: ['Usar OAuth PKCE com loopback em 127.0.0.1'],
        nextSteps: ['Conectar App.tsx ao AgentRuntime', 'Rodar testes TUI'],
        provider: 'claude-cli',
        model: 'sonnet',
        sessionId: 'sess-xyz-123',
        generatedBy: 'llm',
      },
      now: new Date('2026-12-02T10:00:00Z'),
    });

    const latest = await findLatestHandoffReport(storageDir);
    expect(latest).toBe(filePath);

    const parsed = parseHandoffReport(await Bun.file(filePath).text());
    expect(parsed.goal).toBe('Integrar núcleo agêntico no PetCode');
    expect(parsed.completed).toContain('Loader de skills concluído');
    expect(parsed.nextSteps).toContain('Conectar App.tsx ao AgentRuntime');
    expect(parsed.sessionId).toBe('sess-xyz-123');
    expect(parsed.provider).toBe('claude-cli');
    expect(parsed.touchedFiles).toContain('src/agent/runtime.ts');
  });

  it('passes agentSummary through PetEngine confirm_handoff CareAction', async () => {
    const storageDir = await makeTempDir('petcode-engine-hf-');
    const engine = new PetEngine({ storageDir });
    await engine.init();

    engine.dispatchAgentEvent({
      type: 'token_usage',
      tokensUsed: 180_000,
      tokenBudget: 200_000,
    });

    const result = await engine.dispatchCareAction({
      type: 'confirm_handoff',
      accepted: true,
      agentSummary: {
        goal: 'Refatorar parser',
        completed: ['Leitura inicial'],
        decisions: ['Preservar API antiga'],
        nextSteps: ['Adicionar testes'],
        generatedBy: 'fallback',
      },
    });

    expect(result.handoffPath).toBeDefined();
    const md = await Bun.file(result.handoffPath!).text();
    expect(md).toContain('Refatorar parser');
    expect(md).toContain('Adicionar testes');
  });

  it('parses legacy v1 handoff reports without JSON block cleanly', async () => {
    const root = await makeTempDir('petcode-legacy-hf-');
    await mkdir(join(root, 'handoffs'), { recursive: true });
    const legacyPath = join(root, 'handoffs', 'handoff-2026-12-01.md');
    await writeFile(
      legacyPath,
      [
        '# PetCode — Relatório de Exaustão',
        '',
        '## Arquivos Tocados',
        '- src/tui/App.tsx',
        '',
        '## Eventos Recentes',
        '- tool_write: src/tui/App.tsx',
      ].join('\n'),
      'utf8'
    );

    const parsed = parseHandoffReport(await Bun.file(legacyPath).text());
    expect(parsed.touchedFiles).toContain('src/tui/App.tsx');
    expect(parsed.recentEvents).toContain('tool_write: src/tui/App.tsx');
  });
});
