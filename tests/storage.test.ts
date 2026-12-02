import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_CONFIG, type PetCodeConfig } from '../src/contracts/config';
import { INITIAL_NEEDS, NeedsManager, type PersistedNeedsState } from '../src/pet-engine/needs-manager';
import { PetStorage } from '../src/pet-engine/storage';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('PetStorage', () => {
  it('saves and reloads config and state atomically without leaking .tmp files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-storage-'));
    tempDirs.push(dir);
    const storage = new PetStorage(dir);

    await storage.saveConfig({ ...DEFAULT_CONFIG, activePet: 'gato', workDurationMinutes: 240 });
    const loadedConfig = await storage.loadConfig();
    expect(loadedConfig.activePet).toBe('gato');
    expect(loadedConfig.workDurationMinutes).toBe(240);

    const state: PersistedNeedsState = {
      needs: { ...INITIAL_NEEDS, energy: 72, hunger: 64 },
      tokensUsed: 12345,
      consecutiveErrors: 2,
      dismissedTokenAlert: false,
      dismissedEnergyAlert: false,
    };
    await storage.saveState(state);
    const loadedState = await storage.loadState();
    expect(loadedState).toEqual(state);

    const files = readdirSync(dir);
    expect(files.some((f) => f.endsWith('.tmp'))).toBe(false);
    expect(readFileSync(join(dir, 'config.json'), 'utf8').endsWith('\n')).toBe(true);
    expect(readFileSync(join(dir, 'state.json'), 'utf8').endsWith('\n')).toBe(true);
  });

  it('returns cloned defaults when config.json or state.json does not exist', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-missing-'));
    tempDirs.push(dir);
    const storage = new PetStorage(dir);

    const cfg1 = await storage.loadConfig();
    expect(cfg1).toEqual(DEFAULT_CONFIG);
    cfg1.workDurationMinutes = 123;
    expect(await storage.loadConfig()).toEqual(DEFAULT_CONFIG);

    const st1 = await storage.loadState();
    expect(st1.needs).toEqual(INITIAL_NEEDS);
    expect(st1.tokensUsed).toBe(0);
    if (st1.needs) st1.needs.energy = 1;
    expect((await storage.loadState()).needs).toEqual(INITIAL_NEEDS);
  });

  it('backs up corrupt config.json and falls back cleanly without crashing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-corrupt-config-'));
    tempDirs.push(dir);
    const storage = new PetStorage(dir);
    await storage.saveConfig(DEFAULT_CONFIG);

    writeFileSync(join(dir, 'config.json'), '{broken json', 'utf8');
    const recovered = await storage.loadConfig();
    expect(recovered).toEqual(DEFAULT_CONFIG);
    const files = readdirSync(dir);
    expect(files.some((f) => f.startsWith('config.json.') && f.endsWith('.corrupt.bak'))).toBe(true);
    expect(existsSync(join(dir, 'config.json'))).toBe(true);
    expect(await storage.loadConfig()).toEqual(DEFAULT_CONFIG);
  });

  it('backs up corrupt state.json and falls back cleanly without creating repeat backups', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-corrupt-state-'));
    tempDirs.push(dir);
    const storage = new PetStorage(dir);

    writeFileSync(join(dir, 'state.json'), '{not valid json', 'utf8');
    const recovered = await storage.loadState();
    expect(recovered.needs).toEqual(INITIAL_NEEDS);
    expect(recovered.tokensUsed).toBe(0);
    expect(recovered.consecutiveErrors).toBe(0);

    const backupsAfterFirst = readdirSync(dir).filter((f) => f.includes('.corrupt.bak'));
    expect(backupsAfterFirst).toHaveLength(1);
    expect(existsSync(join(dir, 'state.json'))).toBe(true);

    // Second load must read the repaired fallback cleanly with zero new backups
    const secondLoad = await storage.loadState();
    expect(secondLoad.needs).toEqual(INITIAL_NEEDS);
    expect(readdirSync(dir).filter((f) => f.includes('.corrupt.bak'))).toHaveLength(1);
  });

  it('backs up invalid/out-of-range schema values in config.json and state.json', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-invalid-schema-'));
    tempDirs.push(dir);
    const storage = new PetStorage(dir);

    // Out-of-range config.json
    writeFileSync(
      join(dir, 'config.json'),
      JSON.stringify({ ...DEFAULT_CONFIG, workDurationMinutes: 0, activePet: 'dragon' }),
      'utf8'
    );
    const recoveredConfig = await storage.loadConfig();
    expect(recoveredConfig).toEqual(DEFAULT_CONFIG);
    expect(readdirSync(dir).some((f) => f.startsWith('config.json.') && f.endsWith('.corrupt.bak'))).toBe(
      true
    );

    // Out-of-range / wrong-type state.json
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({
        needs: { ...INITIAL_NEEDS, energy: -10, health: 200 },
        tokensUsed: -5,
        consecutiveErrors: 'three',
        dismissedTokenAlert: false,
        dismissedEnergyAlert: false,
      }),
      'utf8'
    );
    const recoveredState = await storage.loadState();
    expect(recoveredState.needs).toEqual(INITIAL_NEEDS);
    expect(readdirSync(dir).some((f) => f.startsWith('state.json.') && f.endsWith('.corrupt.bak'))).toBe(
      true
    );
  });

  it('handles concurrent saves cleanly with zero leftover .tmp files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-concurrent-'));
    tempDirs.push(dir);
    const storage = new PetStorage(dir);

    await Promise.all([
      ...Array.from({ length: 10 }, (_, i) =>
        storage.saveConfig({ ...DEFAULT_CONFIG, workDurationMinutes: 100 + i })
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        storage.saveState({
          needs: { ...INITIAL_NEEDS, energy: 50 + i },
          tokensUsed: i * 1000,
          consecutiveErrors: i % 3,
          dismissedTokenAlert: false,
          dismissedEnergyAlert: false,
        })
      ),
    ]);

    const files = readdirSync(dir);
    expect(files.some((f) => f.endsWith('.tmp'))).toBe(false);
    const finalConfig = await storage.loadConfig();
    const finalState = await storage.loadState();
    expect(finalConfig.workDurationMinutes).toBe(109);
    expect(finalState.needs?.energy).toBe(59);
  });

  it('round-trips fractional serialized NeedsManager state through saveState/loadState', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-roundtrip-'));
    tempDirs.push(dir);
    const storage = new PetStorage(dir);
    const nm = new NeedsManager({ ...DEFAULT_CONFIG, workDurationMinutes: 90 });
    nm.advanceTime(17, true, false);
    nm.applyAgentEvent({ type: 'prompt_submitted', charCount: 100, attachedFiles: 0 });
    nm.applyAgentEvent({ type: 'token_usage', tokensUsed: 180_000 });
    nm.dismissExhaustion('tokens');

    const serialized = nm.serialize();
    await storage.saveState(serialized);
    const reloaded = await storage.loadState();
    expect(reloaded).toEqual(serialized);
    expect(readdirSync(dir).some((f) => f.includes('.corrupt.bak'))).toBe(false);
  });

  it('rejects failing writes cleanly without unhandled rejections and keeps subsequent queued writes working', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-write-fail-'));
    tempDirs.push(dir);
    const blockingPath = join(dir, 'not-a-directory');
    writeFileSync(blockingPath, 'occupied', 'utf8');

    const storage = new PetStorage(blockingPath);
    const first = storage.saveConfig(DEFAULT_CONFIG);
    const second = storage.saveConfig({ ...DEFAULT_CONFIG, activePet: 'gato' });
    await expect(first).rejects.toThrow();
    await expect(second).rejects.toThrow();

    // Remove the blocking regular file and confirm the same storage queue recovers cleanly
    rmSync(blockingPath, { force: true });
    await storage.saveConfig({ ...DEFAULT_CONFIG, activePet: 'coelho' });
    expect((await storage.loadConfig()).activePet).toBe('coelho');
  });

  it('rejects invalid payloads in saveConfig/saveState without overwriting valid files on disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-invalid-save-'));
    tempDirs.push(dir);
    const storage = new PetStorage(dir);

    const validConfig: PetCodeConfig = { ...DEFAULT_CONFIG, activePet: 'gato', workDurationMinutes: 120 };
    const validState: PersistedNeedsState = {
      needs: { ...INITIAL_NEEDS, energy: 65 },
      tokensUsed: 5000,
      consecutiveErrors: 1,
      dismissedTokenAlert: false,
      dismissedEnergyAlert: false,
    };
    await storage.saveConfig(validConfig);
    await storage.saveState(validState);

    await expect(
      storage.saveConfig({ ...DEFAULT_CONFIG, workDurationMinutes: 0 })
    ).rejects.toThrow();
    await expect(
      storage.saveState({
        ...validState,
        needs: { ...INITIAL_NEEDS, energy: -5 },
      })
    ).rejects.toThrow();

    expect(await storage.loadConfig()).toEqual(validConfig);
    const loadedState: PersistedNeedsState = await storage.loadState();
    expect(loadedState).toEqual(validState);
  });

  it('creates only one .corrupt.bak across concurrent corrupt loads and avoids clobbering concurrent valid saves', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-concurrent-load-'));
    tempDirs.push(dir);
    const storage = new PetStorage(dir);

    // Concurrent corrupt loads should emit only one backup
    writeFileSync(join(dir, 'config.json'), '{bad json', 'utf8');
    const [c1, c2, c3] = await Promise.all([
      storage.loadConfig(),
      storage.loadConfig(),
      storage.loadConfig(),
    ]);
    expect(c1).toEqual(DEFAULT_CONFIG);
    expect(c2).toEqual(DEFAULT_CONFIG);
    expect(c3).toEqual(DEFAULT_CONFIG);
    expect(readdirSync(dir).filter((f) => f.startsWith('config.json.') && f.endsWith('.corrupt.bak'))).toHaveLength(1);

    // Concurrent corrupt load + valid save must not clobber the valid saved state
    writeFileSync(join(dir, 'state.json'), '{bad state', 'utf8');
    const targetState: PersistedNeedsState = {
      needs: { ...INITIAL_NEEDS, energy: 42 },
      tokensUsed: 9000,
      consecutiveErrors: 2,
      dismissedTokenAlert: false,
      dismissedEnergyAlert: false,
    };
    const [loaded] = await Promise.all([storage.loadState(), storage.saveState(targetState)]);
    const finalState = await storage.loadState();
    expect(finalState).toEqual(targetState);
    expect(loaded.needs.energy === 100 || loaded.needs.energy === 42).toBe(true);
  });

  it('propagates non-ENOENT filesystem errors like EISDIR instead of overwriting directories as corrupt JSON', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-eisdir-'));
    tempDirs.push(dir);
    const storage = new PetStorage(dir);

    mkdirSync(join(dir, 'config.json'));
    await expect(storage.loadConfig()).rejects.toThrow();
    expect(readdirSync(dir).some((f) => f.includes('.corrupt.bak'))).toBe(false);
    expect(existsSync(join(dir, 'config.json'))).toBe(true);
  });
});
