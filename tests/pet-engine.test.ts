import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PetSnapshot } from '../src/contracts/events';
import { SPRITE_HEIGHT, SPRITE_WIDTH, type PetAsset, type SpriteFrame } from '../src/contracts/pet';
import { PetEngine } from '../src/pet-engine/pet-engine';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function makeSolidFrame(rowIndex: number): SpriteFrame {
  return Array.from({ length: SPRITE_HEIGHT }, (_, r) =>
    r === rowIndex || r === SPRITE_HEIGHT - 1 ? '#'.repeat(SPRITE_WIDTH) : '.'.repeat(SPRITE_WIDTH)
  );
}

function makeDistinctSnoopyAsset(): PetAsset {
  return {
    id: 'snoopy',
    name: 'Snoopy',
    species: 'beagle',
    version: 1,
    frameWidth: SPRITE_WIDTH,
    frameHeight: SPRITE_HEIGHT,
    anchor: 'bottom-center',
    bubbleOffset: { dx: 18, dy: -9 },
    states: {
      idle: {
        fps: 4,
        loop: true,
        frames: [makeSolidFrame(2), makeSolidFrame(4), makeSolidFrame(6)],
      },
      waking: {
        fps: 4,
        loop: false,
        frames: [makeSolidFrame(8), makeSolidFrame(10), makeSolidFrame(12)],
      },
      startled: {
        fps: 4,
        loop: false,
        frames: [makeSolidFrame(14), makeSolidFrame(16)],
      },
    },
  };
}

describe('PetEngine', () => {
  it('switches species, reacts to agent thinking/writing, and writes handoff on confirmation', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-engine-'));
    tempDirs.push(dir);
    let now = 1000;
    const engine = new PetEngine({ storageDir: dir, now: () => now });
    await engine.init();

    await engine.dispatchCareAction({ type: 'switch_pet', petId: 'coelho' });
    expect(engine.getSnapshot().petId).toBe('coelho');

    engine.dispatchAgentEvent({ type: 'thinking_start' });
    expect(engine.getSnapshot().state).toBe('thinking');
    expect(engine.getSnapshot().frameAsciiLines).toHaveLength(18);
    expect(engine.getSnapshot().frameAsciiLines[0]).toHaveLength(48);

    engine.dispatchAgentEvent({ type: 'tool_write', target: 'src/app.ts' });
    expect(engine.getSnapshot().state).toBe('writing');

    engine.dispatchAgentEvent({ type: 'token_usage', tokensUsed: 180_000 });
    const snap = engine.getSnapshot();
    expect(snap.pendingExhaustionPrompt?.reason).toBe('tokens');

    const result = await engine.dispatchCareAction({ type: 'confirm_handoff', accepted: true });
    expect(result.handoffPath).toBeDefined();
    expect(existsSync(result.handoffPath!)).toBe(true);
    expect(engine.getSnapshot().state).toBe('sleeping');

    engine.setSimulatedEnergyPct(0);
    expect(engine.getSnapshot().pendingExhaustionPrompt?.reason).toBe('energy');
  });

  it('guards calls before init() with a clear error', async () => {
    const engine = new PetEngine();
    expect(() => engine.getSnapshot()).toThrow('init()');
    expect(() => engine.tick()).toThrow('init()');
    expect(() => engine.dispatchAgentEvent({ type: 'thinking_start' })).toThrow('init()');
    expect(() => engine.setSimulatedEnergyPct(50)).toThrow('init()');
    await expect(engine.dispatchCareAction({ type: 'water' })).rejects.toThrow('init()');
    await expect(engine.flush()).rejects.toThrow('init()');
  });

  it('keeps getSnapshot() pure without advancing ticks, walkOffsetX, or animation frames', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-pure-snap-'));
    const petsDir = mkdtempSync(join(tmpdir(), 'petcode-pets-'));
    tempDirs.push(dir, petsDir);
    writeFileSync(join(petsDir, 'snoopy.pet.json'), JSON.stringify(makeDistinctSnoopyAsset()), 'utf8');

    let now = 1_764_633_600_000;
    const engine = new PetEngine({ storageDir: dir, petsDir, now: () => now });
    await engine.init();

    // Even after autonomyIdleSeconds elapses, getSnapshot() must stay identical across repeated calls
    now += 15_000;
    const s1 = engine.getSnapshot();
    const s2 = engine.getSnapshot();
    const s3 = engine.getSnapshot();
    expect(s1).toEqual(s2);
    expect(s2).toEqual(s3);

    // Tick advances animation frame & state deterministically
    const t1 = engine.tick();
    const t1Snap = engine.getSnapshot();
    expect(t1Snap).toEqual(t1);
  });

  it('resets currentFrameIndex to 0 on state transitions for non-looping waking and startled animations', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-frame-reset-'));
    const petsDir = mkdtempSync(join(tmpdir(), 'petcode-pets-'));
    tempDirs.push(dir, petsDir);
    writeFileSync(join(petsDir, 'snoopy.pet.json'), JSON.stringify(makeDistinctSnoopyAsset()), 'utf8');

    let now = 1000;
    const engine = new PetEngine({ storageDir: dir, petsDir, now: () => now });
    await engine.init();

    const idleFrame0 = engine.getSnapshot().frameAsciiLines;
    now += 250;
    engine.tick(); // idle frame 1
    now += 250;
    const idleTick2 = engine.tick(); // idle frame 2
    expect(idleTick2.frameAsciiLines).not.toEqual(idleFrame0);

    // Transition to waking (loop: false, 3 frames) -> must start at frame 0, not clamped at frame 2!
    await engine.dispatchCareAction({ type: 'wake' });
    const wakeFrame0 = engine.getSnapshot();
    expect(wakeFrame0.state).toBe('waking');

    now += 250;
    const wakeFrame1 = engine.tick();
    expect(wakeFrame1.state).toBe('waking');
    expect(wakeFrame1.frameAsciiLines).not.toEqual(wakeFrame0.frameAsciiLines);

    now += 250;
    const wakeFrame2 = engine.tick();
    expect(wakeFrame2.state).toBe('waking');
    expect(wakeFrame2.frameAsciiLines).not.toEqual(wakeFrame1.frameAsciiLines);

    // Clamps on last frame of non-looping waking
    now += 250;
    const wakeFrame3 = engine.tick();
    expect(wakeFrame3.state).toBe('waking');
    expect(wakeFrame3.frameAsciiLines).toEqual(wakeFrame2.frameAsciiLines);

    // Transition to startled (loop: false, 2 frames) -> must reset to frame 0
    engine.dispatchAgentEvent({ type: 'critical_error', message: 'boom' });
    const startledFrame0 = engine.getSnapshot();
    expect(startledFrame0.state).toBe('startled');

    now += 250;
    const startledFrame1 = engine.tick();
    expect(startledFrame1.state).toBe('startled');
    expect(startledFrame1.frameAsciiLines).not.toEqual(startledFrame0.frameAsciiLines);

    // Expires back to idle after 3s and resets frame index to 0
    now += 3500;
    const backToIdle = engine.tick();
    expect(backToIdle.state).toBe('idle');
    expect(backToIdle.frameAsciiLines).toEqual(idleFrame0);
  });

  it('updates config cleanly, validates bounds, and dismisses exhaustion without sleeping when declined', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-config-'));
    tempDirs.push(dir);
    let now = 1000;
    const engine = new PetEngine({ storageDir: dir, now: () => now });
    await engine.init();

    await engine.dispatchCareAction({
      type: 'update_config',
      patch: { workDurationMinutes: 240, tokenBudget: 100_000, autonomyIdleSeconds: 15 },
    });
    const updatedSnap = engine.getSnapshot();
    expect(updatedSnap.workTimer.workDurationMinutes).toBe(240);
    expect(updatedSnap.tokens.budget).toBe(100_000);

    // Invalid config patch is rejected without mutating valid config
    await expect(
      engine.dispatchCareAction({
        type: 'update_config',
        patch: { tokenBudget: 100 },
      })
    ).rejects.toThrow();
    expect(engine.getSnapshot().tokens.budget).toBe(100_000);

    // Declining handoff dismisses prompt without sleeping
    engine.dispatchAgentEvent({ type: 'token_usage', tokensUsed: 90_000 });
    expect(engine.getSnapshot().pendingExhaustionPrompt?.reason).toBe('tokens');

    await engine.dispatchCareAction({ type: 'confirm_handoff', accepted: false });
    expect(engine.getSnapshot().pendingExhaustionPrompt).toBeNull();
    expect(engine.getSnapshot().state).not.toBe('sleeping');
  });

  it('restores energy to 100 on wake after 0% energy and keeps confirmed exhaustion sleep across token_usage', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-wake-'));
    tempDirs.push(dir);
    let now = 1000;
    const engine = new PetEngine({ storageDir: dir, now: () => now });
    await engine.init();

    // Confirm token exhaustion -> enters sleeping
    engine.dispatchAgentEvent({ type: 'token_usage', tokensUsed: 190_000 });
    await engine.dispatchCareAction({ type: 'confirm_handoff', accepted: true });
    expect(engine.getSnapshot().state).toBe('sleeping');

    // Subsequent passive token_usage does NOT wake confirmed exhaustion sleep
    engine.dispatchAgentEvent({ type: 'token_usage', tokensUsed: 195_000 });
    expect(engine.getSnapshot().state).toBe('sleeping');

    // Active agent work event wakes confirmed exhaustion sleep (when energy > 0)
    engine.dispatchAgentEvent({ type: 'thinking_start' });
    expect(engine.getSnapshot().state).toBe('thinking');

    // Zero energy forces sleeping; wake restores 100% energy and exits sleeping via waking -> idle
    engine.setSimulatedEnergyPct(0);
    expect(engine.getSnapshot().state).toBe('sleeping');
    expect(engine.getSnapshot().pendingExhaustionPrompt?.reason).toBe('energy');

    await engine.dispatchCareAction({ type: 'confirm_handoff', accepted: true });
    expect(engine.getSnapshot().state).toBe('sleeping');

    // Restoring simulated energy above 0% exits exhaustion sleep
    engine.setSimulatedEnergyPct(100);
    expect(engine.getSnapshot().state).toBe('idle');

    // Zero energy again -> wake restores 100% energy and exits sleeping via waking -> idle
    engine.setSimulatedEnergyPct(0);
    await engine.dispatchCareAction({ type: 'wake' });
    const wakingSnap = engine.getSnapshot();
    expect(wakingSnap.needs.energy).toBe(100);
    expect(wakingSnap.state).toBe('waking');
    expect(wakingSnap.pendingExhaustionPrompt).toBeNull();

    now += 2100;
    expect(engine.tick().state).toBe('idle');
  });

  it('falls back to snoopy or EMERGENCY_PET when assets are missing and notifies subscribers', async () => {
    const dir1 = mkdtempSync(join(tmpdir(), 'petcode-fallback-missing-'));
    const missingPetsDir = join(dir1, 'no-such-pets');
    tempDirs.push(dir1);

    const warnings: string[] = [];
    const engine1 = new PetEngine({
      storageDir: dir1,
      petsDir: missingPetsDir,
      onWarning: (msg) => warnings.push(msg),
    });
    await engine1.init();

    expect(warnings.length).toBeGreaterThan(0);
    const snap1 = engine1.getSnapshot();
    expect(snap1.petName).toBe('Pet');
    expect(snap1.frameAsciiLines).toHaveLength(18);
    expect(snap1.frameAsciiLines[0]).toHaveLength(48);

    // Partial petsDir with only snoopy falls back from coelho to snoopy
    const dir2 = mkdtempSync(join(tmpdir(), 'petcode-fallback-snoopy-'));
    const partialPetsDir = mkdtempSync(join(tmpdir(), 'petcode-partial-pets-'));
    tempDirs.push(dir2, partialPetsDir);
    writeFileSync(join(partialPetsDir, 'snoopy.pet.json'), JSON.stringify(makeDistinctSnoopyAsset()), 'utf8');

    const warnings2: string[] = [];
    const engine2 = new PetEngine({
      storageDir: dir2,
      petsDir: partialPetsDir,
      onWarning: (msg) => warnings2.push(msg),
    });
    await engine2.init();

    const received: PetSnapshot[] = [];
    const unsubscribe = engine2.subscribe((s) => received.push(s));

    const switchRes = await engine2.dispatchCareAction({ type: 'switch_pet', petId: 'coelho' });
    expect(switchRes.warning).toBeDefined();
    expect(warnings2.length).toBeGreaterThan(0);
    expect(engine2.getSnapshot().petId).toBe('snoopy');
    expect(engine2.getSnapshot().petName).toBe('Snoopy');
    expect(received).toHaveLength(1);

    unsubscribe();
    engine2.tick();
    expect(received).toHaveLength(1);
  });

  it('reports non-fatal storage write errors as warnings without crashing or losing handoffPath', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-storage-warn-'));
    tempDirs.push(dir);
    const warnings: string[] = [];
    let now = 1000;
    const engine = new PetEngine({
      storageDir: dir,
      now: () => now,
      onWarning: (msg) => warnings.push(msg),
    });
    await engine.init();

    // Block config.json atomic rename by placing a directory at config.json
    mkdirSync(join(dir, 'config.json'));

    const cfgRes = await engine.dispatchCareAction({
      type: 'update_config',
      patch: { workDurationMinutes: 300 },
    });
    expect(cfgRes.warning).toBeDefined();
    expect(warnings.length).toBeGreaterThan(0);
    expect(engine.getSnapshot().workTimer.workDurationMinutes).toBe(300);

    // Handoff write still succeeds and returns handoffPath even when flush() fails on config.json
    engine.dispatchAgentEvent({ type: 'token_usage', tokensUsed: 180_000 });
    const handoffRes = await engine.dispatchCareAction({ type: 'confirm_handoff', accepted: true });
    expect(handoffRes.handoffPath).toBeDefined();
    expect(existsSync(handoffRes.handoffPath!)).toBe(true);
    expect(handoffRes.warning).toBeDefined();
    expect(readFileSync(handoffRes.handoffPath!, 'utf8')).toContain('PetCode Handoff');
    expect(engine.getSnapshot().state).toBe('sleeping');

    // Direct flush() also warns non-fatally without throwing
    await expect(engine.flush()).resolves.toBeUndefined();
  });
});
