import { describe, expect, it } from 'bun:test';
import { DEFAULT_CONFIG, PetCodeConfigSchema } from '../src/contracts/config';
import {
  PET_SPECIES,
  PET_STATES,
  PetAssetSchema,
  SPRITE_HEIGHT,
  SPRITE_WIDTH,
} from '../src/contracts/pet';

const makeValidFrame = (): string[] =>
  Array.from({ length: SPRITE_HEIGHT }, () => '.'.repeat(SPRITE_WIDTH));

const makeMinimalAsset = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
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
      fps: 3,
      loop: true,
      frames: [makeValidFrame()],
    },
  },
  ...overrides,
});

describe('contracts', () => {
  it('defines all 5 canonical pet species', () => {
    expect(PET_SPECIES).toHaveLength(5);
    expect([...PET_SPECIES]).toEqual(['snoopy', 'coelho', 'cachorro', 'gato', 'galinha']);
  });

  it('defines all 19 canonical pet states', () => {
    expect(PET_STATES).toHaveLength(19);
    expect(PET_STATES).toContain('idle');
    expect(PET_STATES).toContain('thinking');
    expect(PET_STATES).toContain('writing');
    expect(PET_STATES).toContain('interacting');
  });

  it('validates default config values and boundary limits', () => {
    const parsed = PetCodeConfigSchema.parse(DEFAULT_CONFIG);
    expect(parsed.activePet).toBe('snoopy');
    expect(parsed.workDurationMinutes).toBe(480);
    expect(parsed.tokenBudget).toBe(200_000);
    expect(parsed.exhaustionThresholdPct).toBe(85);
    expect(parsed.autonomyIdleSeconds).toBe(10);

    expect(
      PetCodeConfigSchema.safeParse({
        activePet: 'galinha',
        workDurationMinutes: 1,
        tokenBudget: 1000,
        exhaustionThresholdPct: 10,
        autonomyIdleSeconds: 3,
      }).success
    ).toBe(true);

    expect(
      PetCodeConfigSchema.safeParse({
        activePet: 'coelho',
        workDurationMinutes: 1440,
        tokenBudget: 1000,
        exhaustionThresholdPct: 99,
        autonomyIdleSeconds: 300,
      }).success
    ).toBe(true);
  });

  it('rejects invalid config values and out-of-range boundaries', () => {
    const invalidConfigs = [
      { ...DEFAULT_CONFIG, activePet: 'hamster' },
      { ...DEFAULT_CONFIG, workDurationMinutes: 0 },
      { ...DEFAULT_CONFIG, workDurationMinutes: 1441 },
      { ...DEFAULT_CONFIG, workDurationMinutes: 30.5 },
      { ...DEFAULT_CONFIG, tokenBudget: 999 },
      { ...DEFAULT_CONFIG, tokenBudget: 1000.5 },
      { ...DEFAULT_CONFIG, exhaustionThresholdPct: 9 },
      { ...DEFAULT_CONFIG, exhaustionThresholdPct: 100 },
      { ...DEFAULT_CONFIG, exhaustionThresholdPct: 85.5 },
      { ...DEFAULT_CONFIG, autonomyIdleSeconds: 2 },
      { ...DEFAULT_CONFIG, autonomyIdleSeconds: 301 },
      { ...DEFAULT_CONFIG, autonomyIdleSeconds: 10.5 },
    ];

    for (const candidate of invalidConfigs) {
      expect(PetCodeConfigSchema.safeParse(candidate).success).toBe(false);
    }
  });

  it('accepts a valid minimal pet asset with only idle state (24x32 rows)', () => {
    const res = PetAssetSchema.safeParse(makeMinimalAsset());
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.states.idle.fps).toBe(3);
      expect(res.data.states.thinking).toBeUndefined();
    }
  });

  it('rejects a pet asset when the idle state is missing', () => {
    const missingIdleAsset = makeMinimalAsset({
      states: {
        thinking: {
          fps: 4,
          loop: true,
          frames: [makeValidFrame()],
        },
      },
    });
    const res = PetAssetSchema.safeParse(missingIdleAsset);
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues.some((issue) => issue.message.includes('idle'))).toBe(true);
    }
  });

  it('rejects sprite frames when any row has invalid width', () => {
    const frameWithBadRow = makeValidFrame();
    frameWithBadRow[0] = '.'.repeat(SPRITE_WIDTH - 1);
    const badAsset = makeMinimalAsset({
      states: {
        idle: {
          fps: 3,
          loop: true,
          frames: [frameWithBadRow],
        },
      },
    });
    expect(PetAssetSchema.safeParse(badAsset).success).toBe(false);
  });

  it('rejects sprite frames with wrong row count', () => {
    const shortFrame = makeValidFrame().slice(0, SPRITE_HEIGHT - 1);
    const badAsset = makeMinimalAsset({
      states: {
        idle: {
          fps: 3,
          loop: true,
          frames: [shortFrame],
        },
      },
    });
    expect(PetAssetSchema.safeParse(badAsset).success).toBe(false);
  });

  it('rejects sprite frames containing characters other than "." and "#"', () => {
    const badCharsFrame = makeValidFrame();
    badCharsFrame[0] = 'X' + '.'.repeat(SPRITE_WIDTH - 1);
    const badAsset = makeMinimalAsset({
      states: {
        idle: {
          fps: 3,
          loop: true,
          frames: [badCharsFrame],
        },
      },
    });
    expect(PetAssetSchema.safeParse(badAsset).success).toBe(false);
  });

  it('rejects unknown state keys in states map', () => {
    const badAsset = makeMinimalAsset({
      states: {
        idle: {
          fps: 3,
          loop: true,
          frames: [makeValidFrame()],
        },
        flying: {
          fps: 3,
          loop: true,
          frames: [makeValidFrame()],
        },
      },
    });
    expect(PetAssetSchema.safeParse(badAsset).success).toBe(false);
  });

  it('rejects state animations with empty frames or out-of-range fps', () => {
    const emptyFrames = makeMinimalAsset({
      states: {
        idle: {
          fps: 3,
          loop: true,
          frames: [],
        },
      },
    });
    expect(PetAssetSchema.safeParse(emptyFrames).success).toBe(false);

    for (const badFps of [0, 25]) {
      const badFpsAsset = makeMinimalAsset({
        states: {
          idle: {
            fps: badFps,
            loop: true,
            frames: [makeValidFrame()],
          },
        },
      });
      expect(PetAssetSchema.safeParse(badFpsAsset).success).toBe(false);
    }
  });

  it('rejects invalid asset metadata and non-integer bubbleOffset', () => {
    const badMetadataCases = [
      makeMinimalAsset({ version: 2 }),
      makeMinimalAsset({ frameWidth: 31 }),
      makeMinimalAsset({ frameHeight: 23 }),
      makeMinimalAsset({ anchor: 'top-left' }),
      makeMinimalAsset({ bubbleOffset: { dx: 18.5, dy: -9 } }),
      makeMinimalAsset({ bubbleOffset: { dx: 18, dy: -9.2 } }),
    ];

    for (const candidate of badMetadataCases) {
      expect(PetAssetSchema.safeParse(candidate).success).toBe(false);
    }
  });
});
