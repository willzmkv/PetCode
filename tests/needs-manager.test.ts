import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { DEFAULT_CONFIG } from '../src/contracts/config';
import type { PetSpeciesId } from '../src/contracts/pet';
import { writeHandoffReport } from '../src/pet-engine/handoff-writer';
import { INITIAL_NEEDS, NeedsManager } from '../src/pet-engine/needs-manager';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('NeedsManager', () => {
  it('decays energy proportionally to workDurationMinutes and triggers energy exhaustion at 0', () => {
    const nm = new NeedsManager({ ...DEFAULT_CONFIG, workDurationMinutes: 100 });
    nm.advanceTime(50, true, false);
    expect(nm.getNeeds().energy).toBeCloseTo(50, 1);
    expect(nm.getNeeds().hunger).toBeCloseTo(10, 1);
    expect(nm.getNeeds().hydration).toBeCloseTo(40, 1);
    expect(nm.getPendingExhaustionPrompt('Snoopy')).toBeNull();

    nm.advanceTime(50, true, false);
    expect(nm.getNeeds().energy).toBe(0);
    const prompt = nm.getPendingExhaustionPrompt('Snoopy');
    expect(prompt?.reason).toBe('energy');
    expect(prompt?.message).toContain('Snoopy');

    nm.dismissExhaustion('energy');
    expect(nm.getPendingExhaustionPrompt('Snoopy')).toBeNull();
  });

  it('recovers energy during sleep (+25/min) and resets energy alert once above 10%', () => {
    const nm = new NeedsManager(DEFAULT_CONFIG, {
      needs: { ...INITIAL_NEEDS, energy: 0 },
      dismissedEnergyAlert: true,
    });

    // Small sleep <= 10% keeps dismissedEnergyAlert until above threshold
    nm.advanceTime(0.4, false, true);
    expect(nm.getNeeds().energy).toBe(10);
    nm.setSimulatedEnergyPct(0);
    expect(nm.getPendingExhaustionPrompt('Snoopy')).toBeNull();

    // Sleep > 10% resets dismissedEnergyAlert
    nm.advanceTime(1, false, true);
    expect(nm.getNeeds().energy).toBe(25);
    nm.setSimulatedEnergyPct(0);
    expect(nm.getPendingExhaustionPrompt('Snoopy')?.reason).toBe('energy');

    // Full sleep clamps at 100
    nm.advanceTime(10, false, true);
    expect(nm.getNeeds().energy).toBe(100);
  });

  it('resets energy to 100 on wake only when energy <= 0', () => {
    const exhausted = new NeedsManager(DEFAULT_CONFIG, {
      needs: { ...INITIAL_NEEDS, energy: 0 },
      dismissedEnergyAlert: true,
    });
    exhausted.applyCareAction({ type: 'wake' });
    expect(exhausted.getNeeds().energy).toBe(100);
    exhausted.setSimulatedEnergyPct(0);
    expect(exhausted.getPendingExhaustionPrompt('Snoopy')?.reason).toBe('energy');

    const rested = new NeedsManager(DEFAULT_CONFIG, {
      needs: { ...INITIAL_NEEDS, energy: 45 },
    });
    rested.applyCareAction({ type: 'wake' });
    expect(rested.getNeeds().energy).toBe(45);
  });

  it('decays hunger and mood during idle time and ignores non-positive/non-finite advanceTime', () => {
    const nm = new NeedsManager(DEFAULT_CONFIG);
    nm.advanceTime(0, true, false);
    nm.advanceTime(-5, true, false);
    nm.advanceTime(Number.NaN, true, false);
    nm.advanceTime(Number.POSITIVE_INFINITY, true, false);
    expect(nm.getNeeds()).toEqual(INITIAL_NEEDS);

    nm.advanceTime(10, false, false);
    expect(nm.getNeeds().hunger).toBe(80);
    expect(nm.getNeeds().mood).toBe(75);
    expect(nm.getNeeds().energy).toBe(100);
    expect(nm.getNeeds().hydration).toBe(90);
  });

  it('feeds hunger proportionally to prompt length and @file attachments up to +45 cap', () => {
    const nm = new NeedsManager(DEFAULT_CONFIG, { needs: { ...INITIAL_NEEDS, hunger: 10 } });
    nm.applyCareAction({ type: 'feed', charCount: 20, attachedFiles: 0 });
    expect(nm.getNeeds().hunger).toBe(15); // +5 for short prompt (< 80)

    nm.applyCareAction({ type: 'feed', charCount: 150, attachedFiles: 0 });
    expect(nm.getNeeds().hunger).toBe(30); // +15 for medium prompt (80..300)

    nm.applyCareAction({ type: 'feed', charCount: 400, attachedFiles: 1 });
    expect(nm.getNeeds().hunger).toBe(60); // +30 for rich prompt + file

    // Multi-file cap: 30 + (5 - 1) * 8 = 62 -> capped at +45 => 60 + 45 = 105 -> clamped to 100
    const multi = new NeedsManager(DEFAULT_CONFIG, { needs: { ...INITIAL_NEEDS, hunger: 20 } });
    multi.applyCareAction({ type: 'feed', charCount: 10, attachedFiles: 5 });
    expect(multi.getNeeds().hunger).toBe(65); // 20 + 45

    // Two files: 30 + (2 - 1) * 8 = +38
    const twoFiles = new NeedsManager(DEFAULT_CONFIG, { needs: { ...INITIAL_NEEDS, hunger: 20 } });
    twoFiles.applyCareAction({ type: 'feed', charCount: 10, attachedFiles: 2 });
    expect(twoFiles.getNeeds().hunger).toBe(58);
  });

  it('applies water, bath, play, pet, and heal care actions properly', () => {
    const nm = new NeedsManager(DEFAULT_CONFIG, {
      needs: { energy: 80, hunger: 50, hygiene: 20, hydration: 30, mood: 40, health: 45 },
      consecutiveErrors: 4,
    });

    nm.applyCareAction({ type: 'water' });
    expect(nm.getNeeds().hydration).toBe(65);

    nm.applyCareAction({ type: 'bath' });
    expect(nm.getNeeds().hygiene).toBe(100);

    nm.applyCareAction({ type: 'play' });
    expect(nm.getNeeds().mood).toBe(55);

    nm.applyCareAction({ type: 'pet' });
    expect(nm.getNeeds().mood).toBe(65);

    nm.applyCareAction({ type: 'heal' });
    expect(nm.getNeeds().health).toBe(70);
    expect(nm.getConsecutiveErrors()).toBe(0);
  });

  it('handles prompt_submitted, task_done, and critical_error agent events', () => {
    const nm = new NeedsManager(DEFAULT_CONFIG, {
      needs: { ...INITIAL_NEEDS, hunger: 40, hygiene: 90, mood: 50, health: 80 },
      consecutiveErrors: 2,
    });

    nm.applyAgentEvent({ type: 'prompt_submitted', charCount: 120, attachedFiles: 0 });
    expect(nm.getNeeds().hunger).toBe(55); // +15
    expect(nm.getNeeds().hygiene).toBe(88.5); // -1.5

    nm.applyAgentEvent({ type: 'task_done', success: false });
    expect(nm.getNeeds().mood).toBe(40); // -10
    expect(nm.getConsecutiveErrors()).toBe(2);

    nm.applyAgentEvent({ type: 'task_done', success: true });
    expect(nm.getConsecutiveErrors()).toBe(0);
    expect(nm.getNeeds().mood).toBe(52); // +12
    expect(nm.getNeeds().health).toBe(90); // +10

    nm.applyAgentEvent({ type: 'critical_error', message: 'crash' });
    expect(nm.getNeeds().mood).toBe(40); // -12
    expect(nm.getNeeds().health).toBe(75); // -15
  });

  it('fires token exhaustion prompt once when crossing threshold and resets only when dropping below threshold', () => {
    const nm = new NeedsManager({ ...DEFAULT_CONFIG, tokenBudget: 1000, exhaustionThresholdPct: 85 });
    nm.applyAgentEvent({ type: 'token_usage', tokensUsed: 850 });
    const prompt = nm.getPendingExhaustionPrompt('Snoopy');
    expect(prompt?.reason).toBe('tokens');
    expect(prompt?.message).toContain('Snoopy');

    nm.dismissExhaustion('tokens');
    nm.applyAgentEvent({ type: 'token_usage', tokensUsed: 900 });
    expect(nm.getPendingExhaustionPrompt('Snoopy')).toBeNull();

    // Still at threshold (85%) -> remains dismissed
    nm.applyAgentEvent({ type: 'token_usage', tokensUsed: 850 });
    expect(nm.getPendingExhaustionPrompt('Snoopy')).toBeNull();

    // Drops below threshold (84% < 85%) -> resets dismissed state
    nm.applyAgentEvent({ type: 'token_usage', tokensUsed: 840 });
    expect(nm.getPendingExhaustionPrompt('Snoopy')).toBeNull();

    // Crosses threshold again -> warns once more
    nm.applyAgentEvent({ type: 'token_usage', tokensUsed: 860 });
    expect(nm.getPendingExhaustionPrompt('Snoopy')?.reason).toBe('tokens');
  });

  it('drops health by -20 on 3rd consecutive failure and -10 per extra failure beyond 3', () => {
    const nm = new NeedsManager(DEFAULT_CONFIG);
    nm.applyAgentEvent({ type: 'tool_result', ok: false });
    nm.applyAgentEvent({ type: 'tool_result', ok: false });
    expect(nm.getConsecutiveErrors()).toBe(2);
    expect(nm.getNeeds().health).toBe(100);
    expect(nm.getNeeds().hygiene).toBe(84);
    expect(nm.getNeeds().mood).toBe(76);

    nm.applyAgentEvent({ type: 'tool_result', ok: false });
    expect(nm.getConsecutiveErrors()).toBe(3);
    expect(nm.getNeeds().health).toBe(80);

    // 3 extra failures beyond the 3rd (6 total): 80 - 3 * 10 = 50
    for (let i = 0; i < 3; i++) nm.applyAgentEvent({ type: 'tool_result', ok: false });
    expect(nm.getConsecutiveErrors()).toBe(6);
    expect(nm.getNeeds().health).toBe(50);

    // 1 more failure (4 extra beyond the 3rd, 7 total): 50 - 10 = 40 (< 50 sick threshold)
    nm.applyAgentEvent({ type: 'tool_result', ok: false });
    expect(nm.getConsecutiveErrors()).toBe(7);
    expect(nm.getNeeds().health).toBe(40);
    expect(nm.getNeeds().health).toBeLessThan(50);

    // Successful tool_result resets consecutive error counter
    nm.applyAgentEvent({ type: 'tool_result', ok: true });
    expect(nm.getConsecutiveErrors()).toBe(0);
  });

  it('clamps initial persisted needs, validates updateConfig bounds, and serializes state cleanly', () => {
    const nm = new NeedsManager(
      { ...DEFAULT_CONFIG, workDurationMinutes: 0, tokenBudget: 100, exhaustionThresholdPct: 120 },
      {
        needs: { energy: 150, hunger: -10, hygiene: 55.555, hydration: 90, mood: 80, health: 100 },
        tokensUsed: -50,
        consecutiveErrors: -2,
      }
    );

    expect(nm.getNeeds()).toEqual({
      energy: 100,
      hunger: 0,
      hygiene: 55.56,
      hydration: 90,
      mood: 80,
      health: 100,
    });
    expect(nm.getWorkTimer().workDurationMinutes).toBe(1);
    expect(nm.getTokens().budget).toBe(1000);
    expect(nm.getTokens().thresholdPct).toBe(99);
    expect(nm.getTokens().used).toBe(0);
    expect(nm.getConsecutiveErrors()).toBe(0);

    const cfg = { ...DEFAULT_CONFIG, workDurationMinutes: 200 };
    nm.updateConfig(cfg);
    cfg.workDurationMinutes = 999; // Mutating caller object must not mutate internal config
    expect(nm.getWorkTimer().workDurationMinutes).toBe(200);

    nm.updateConfig({ ...DEFAULT_CONFIG, workDurationMinutes: -5, tokenBudget: 500, exhaustionThresholdPct: 5 });
    expect(nm.getWorkTimer().workDurationMinutes).toBe(1);
    expect(nm.getTokens().budget).toBe(1000);
    expect(nm.getTokens().thresholdPct).toBe(10);

    const serialized = nm.serialize();
    const restored = new NeedsManager(DEFAULT_CONFIG, serialized);
    expect(restored.serialize()).toEqual(serialized);
  });

  it('preserves sub-tick precision across 250ms (4 FPS) real-time ticks without rounding freeze or drift', () => {
    const dtMinutes = 0.25 / 60;

    // 2400 active ticks = 10 minutes at 4 FPS with DEFAULT_CONFIG (workDurationMinutes: 480)
    const active = new NeedsManager(DEFAULT_CONFIG);
    for (let i = 0; i < 2400; i++) active.advanceTime(dtMinutes, true, false);
    expect(active.getNeeds().energy).toBeCloseTo(97.92, 2);
    expect(active.getNeeds().hydration).toBeCloseTo(80, 2);
    expect(active.getNeeds().hunger).toBeCloseTo(70, 2);
    expect(active.serialize().needs.energy).toBeCloseTo(100 - (100 / 480) * 10, 8);

    // 240 idle ticks = 1 minute at 4 FPS
    const idle = new NeedsManager(DEFAULT_CONFIG);
    for (let i = 0; i < 240; i++) idle.advanceTime(dtMinutes, false, false);
    expect(idle.getNeeds().hunger).toBeCloseTo(84.5, 2);
    expect(idle.getNeeds().mood).toBeCloseTo(79.5, 2);

    // 240 sleeping ticks = 1 minute at 4 FPS from 0 energy
    const sleeping = new NeedsManager(DEFAULT_CONFIG, {
      needs: { ...INITIAL_NEEDS, energy: 0 },
    });
    for (let i = 0; i < 240; i++) sleeping.advanceTime(dtMinutes, false, true);
    expect(sleeping.getNeeds().energy).toBeCloseTo(25, 2);
  });

  it('snaps IEEE-754 near-zero energy residuals to 0 after 14,400 ticks at 60m workDuration and recovers on wake', () => {
    const nm = new NeedsManager({ ...DEFAULT_CONFIG, workDurationMinutes: 60 });
    const dtMinutes = 0.25 / 60;
    for (let i = 0; i < 14_400; i++) {
      nm.advanceTime(dtMinutes, true, false);
    }

    expect(nm.serialize().needs.energy).toBe(0);
    expect(nm.getNeeds().energy).toBe(0);
    expect(nm.getPendingExhaustionPrompt('Snoopy')?.reason).toBe('energy');

    nm.applyCareAction({ type: 'wake' });
    expect(nm.getNeeds().energy).toBe(100);
    expect(nm.getPendingExhaustionPrompt('Snoopy')).toBeNull();
  });

  it('freezes INITIAL_NEEDS, aligns sanitizeConfig to schema bounds, and syncs token alert on construction', () => {
    expect(Object.isFrozen(INITIAL_NEEDS)).toBe(true);

    const nm = new NeedsManager(
      {
        ...DEFAULT_CONFIG,
        workDurationMinutes: 2000.7,
        tokenBudget: 1500.6,
        exhaustionThresholdPct: 84.6,
      },
      {
        tokensUsed: 1200, // 80% of 1501 < 85%
        dismissedTokenAlert: true,
      }
    );

    expect(nm.getWorkTimer().workDurationMinutes).toBe(1440);
    expect(nm.getTokens().budget).toBe(1501);
    expect(nm.getTokens().thresholdPct).toBe(85);
    // Stale dismissedTokenAlert was reset by constructor syncTokenAlertState()
    expect(nm.serialize().dismissedTokenAlert).toBe(false);

    nm.applyAgentEvent({ type: 'token_usage', tokensUsed: 1280, tokenBudget: 1500.4 });
    expect(nm.getTokens().budget).toBe(1500);
    expect(nm.getPendingExhaustionPrompt('Snoopy')?.reason).toBe('tokens');

    // Fractional low bounds also round & clamp cleanly
    const roundedLow = new NeedsManager({
      ...DEFAULT_CONFIG,
      workDurationMinutes: 1.4,
      tokenBudget: Number.NaN,
      exhaustionThresholdPct: Number.POSITIVE_INFINITY,
    });
    expect(roundedLow.getWorkTimer().workDurationMinutes).toBe(1);
    expect(roundedLow.getTokens().budget).toBe(DEFAULT_CONFIG.tokenBudget);
    expect(roundedLow.getTokens().thresholdPct).toBe(DEFAULT_CONFIG.exhaustionThresholdPct);
  });

  it('handles NaN and negative inputs safely and prioritizes token exhaustion before energy exhaustion', () => {
    const nm = new NeedsManager(
      { ...DEFAULT_CONFIG, tokenBudget: 1000, exhaustionThresholdPct: 85 },
      { needs: { ...INITIAL_NEEDS, hunger: 40 } }
    );

    nm.applyCareAction({ type: 'feed', charCount: Number.NaN, attachedFiles: -3 });
    expect(nm.getNeeds().hunger).toBe(45); // treated as 0 chars, 0 files -> +5

    nm.applyAgentEvent({ type: 'token_usage', tokensUsed: 900, tokenBudget: Number.NaN });
    nm.applyAgentEvent({ type: 'token_usage', tokensUsed: Number.NaN });
    expect(nm.getTokens().used).toBe(900);
    expect(nm.getTokens().budget).toBe(1000);

    nm.setSimulatedEnergyPct(Number.NaN);
    expect(nm.getNeeds().energy).toBe(100);

    // Trigger both token and energy exhaustion simultaneously
    nm.setSimulatedEnergyPct(0);
    expect(nm.getPendingExhaustionPrompt('Snoopy')?.reason).toBe('tokens');
    nm.dismissExhaustion('tokens');
    expect(nm.getPendingExhaustionPrompt('Snoopy')?.reason).toBe('energy');
    nm.dismissExhaustion('energy');
    expect(nm.getPendingExhaustionPrompt('Snoopy')).toBeNull();
  });
});

describe('writeHandoffReport', () => {
  it('writes a detailed markdown handoff report in .petcode/handoffs with LF line endings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-handoff-'));
    tempDirs.push(dir);
    const nm = new NeedsManager(DEFAULT_CONFIG);
    const now = new Date(2026, 11, 1, 9, 5, 0);
    const outPath = await writeHandoffReport(dir, {
      petId: 'snoopy',
      petName: 'Snoopy',
      reason: 'tokens',
      needs: nm.getNeeds(),
      workTimer: nm.getWorkTimer(),
      tokens: { used: 170000, budget: 200000, percentUsed: 85, thresholdPct: 85 },
      recentEvents: ['[thinking] Analisando config', '[tool_write] src/config.ts'],
      touchedFiles: ['src/config.ts'],
      now,
    });

    expect(basename(outPath)).toBe('2026-12-01-0905-snoopy-handoff.md');
    expect(existsSync(outPath)).toBe(true);
    const content = readFileSync(outPath, 'utf8');
    expect(content).not.toContain('\r\n');
    expect(content).toContain('# PetCode Handoff — Snoopy (snoopy)');
    expect(content).toContain('Exaustão de tokens (85% de 200000)');
    expect(content).toContain('src/config.ts');
    expect(content).toContain('Próximos Passos para Retomada');
  });

  it('disambiguates same-minute filename collisions without overwriting and handles energy reason & empty lists', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-handoff-collision-'));
    tempDirs.push(dir);
    const nm = new NeedsManager(DEFAULT_CONFIG, { needs: { ...INITIAL_NEEDS, energy: 0 } });
    const now = new Date(2026, 11, 1, 14, 30, 0);

    const first = await writeHandoffReport(dir, {
      petId: 'gato',
      petName: 'Gato',
      reason: 'energy',
      needs: nm.getNeeds(),
      workTimer: nm.getWorkTimer(),
      tokens: nm.getTokens(),
      recentEvents: [],
      touchedFiles: [],
      now,
    });

    const second = await writeHandoffReport(dir, {
      petId: 'gato',
      petName: 'Gato',
      reason: 'energy',
      needs: nm.getNeeds(),
      workTimer: nm.getWorkTimer(),
      tokens: nm.getTokens(),
      recentEvents: Array.from({ length: 20 }, (_, i) => `event-${i + 1}`),
      touchedFiles: [],
      now,
    });

    expect(first).not.toBe(second);
    expect(basename(first)).toBe('2026-12-01-1430-gato-handoff.md');
    expect(existsSync(first)).toBe(true);
    expect(existsSync(second)).toBe(true);

    const firstContent = readFileSync(first, 'utf8');
    expect(firstContent).toContain('Energia do turno encerrada (0%)');
    expect(firstContent).toContain('Nenhum arquivo modificado nesta sessão.');
    expect(firstContent).toContain('Sessão iniciada sem eventos registrados.');

    const secondContent = readFileSync(second, 'utf8');
    expect(secondContent).not.toContain('- event-5\n');
    expect(secondContent).toContain('- event-6');
    expect(secondContent).toContain('- event-20');
    expect(secondContent).toContain(`- **Tokens**: ${nm.getTokens().used} / ${nm.getTokens().budget} (${nm.getTokens().percentUsed}%)`);
  });

  it('supports concurrent Promise.all writes, dynamic backtick fencing, header sanitization, local+ISO date, and NaN guards', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-handoff-concurrent-'));
    tempDirs.push(dir);
    const now = new Date(2026, 11, 1, 16, 45, 9);

    const paths = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        writeHandoffReport(dir, {
          petId: 'snoopy\n# Injected' as unknown as PetSpeciesId,
          petName: 'Snoopy\nLine',
          reason: 'energy',
          needs: {
            energy: Number.NaN,
            hunger: 50,
            hygiene: 60,
            hydration: 70,
            mood: 80,
            health: 90,
          },
          workTimer: {
            workDurationMinutes: Number.NaN,
            remainingMinutes: Number.NaN,
            percentRemaining: Number.NaN,
          },
          tokens: {
            used: Number.NaN,
            budget: Number.NaN,
            percentUsed: Number.NaN,
            thresholdPct: 85,
          },
          recentEvents: ['   ', '\n\n', `evento\r\nlinha ${idx}`],
          touchedFiles: ['   ', '`weird`file.ts', 'plain\nname.ts'],
          now,
        })
      )
    );

    expect(new Set(paths).size).toBe(5);
    const content = readFileSync(paths[0], 'utf8');
    expect(content).not.toContain('\r\n');
    expect(content).not.toContain('\n# Injected');
    expect(content).toContain('# PetCode Handoff — Snoopy Line (snoopy___Injected)');
    expect(content).toContain(`2026-12-01 16:45:09 (${now.toISOString()})`);
    expect(content).toContain('- **Tokens**: 0 / 0 (0%)');
    expect(content).toContain('- **Energia**: 0% (0 min restantes de 0 min)');
    expect(content).toContain('- `` `weird`file.ts ``');
    expect(content).toContain('- `plain name.ts`');
    expect(content).not.toContain('\n- \n');
    expect(content).not.toContain('\n- ``\n');
  });
});

describe('NeedsManager getRawNeeds', () => {
  it('exposes exact unrounded sub-tick precision while getNeeds() rounds for display', () => {
    const nm = new NeedsManager({ ...DEFAULT_CONFIG, workDurationMinutes: 100 });
    // At 250ms active tick: energy drops by 100 / 100 * (0.25/60) = 0.004166... per tick
    // After 23,999 ticks, raw energy is ~0.004166... (> 0), whereas getNeeds().energy rounds to 0.00
    for (let i = 0; i < 23_999; i++) {
      nm.advanceTime(0.25 / 60, true, false);
    }
    const raw = nm.getRawNeeds();
    const display = nm.getNeeds();
    expect(raw.energy).toBeGreaterThan(0);
    expect(display.energy).toBe(0);

    // Returning a defensive copy does not mutate internal state
    raw.energy = 99;
    expect(nm.getRawNeeds().energy).toBeLessThan(0.01);
  });
});
