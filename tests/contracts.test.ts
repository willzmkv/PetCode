import { describe, expect, it } from 'bun:test';
import { DEFAULT_CONFIG, PetCodeConfigSchema } from '../src/contracts/config';
import {
  PET_STATES,
  PetAssetSchema,
  SPRITE_HEIGHT,
  SPRITE_WIDTH,
} from '../src/contracts/pet';

const makeValidFrame = (): string[] =>
  Array.from({ length: SPRITE_HEIGHT }, () => '.'.repeat(SPRITE_WIDTH));

describe('contracts', () => {
  it('defines all 19 canonical pet states', () => {
    expect(PET_STATES).toHaveLength(19);
    expect(PET_STATES).toContain('idle');
    expect(PET_STATES).toContain('thinking');
    expect(PET_STATES).toContain('writing');
    expect(PET_STATES).toContain('interacting');
  });

  it('validates default config values', () => {
    const parsed = PetCodeConfigSchema.parse(DEFAULT_CONFIG);
    expect(parsed.activePet).toBe('snoopy');
    expect(parsed.workDurationMinutes).toBe(480);
    expect(parsed.tokenBudget).toBe(200_000);
    expect(parsed.exhaustionThresholdPct).toBe(85);
    expect(parsed.autonomyIdleSeconds).toBe(10);
  });

  it('accepts a valid minimal pet asset with only idle state (24x32 rows)', () => {
    const minimalAsset = {
      id: 'snoopy',
      name: 'Snoopy',
      species: 'beagle',
      version: 1,
      frameWidth: 32,
      frameHeight: 24,
      anchor: 'bottom-center',
      bubbleOffset: { dx: 18, dy: -9 },
      states: {
        idle: {
          fps: 3,
          loop: true,
          frames: [makeValidFrame()],
        },
      },
    };
    const res = PetAssetSchema.safeParse(minimalAsset);
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.states.idle?.fps).toBe(3);
      expect(res.data.states.thinking).toBeUndefined();
    }
  });

  it('rejects a pet asset when the idle state is missing', () => {
    const missingIdleAsset = {
      id: 'snoopy',
      name: 'Snoopy',
      species: 'beagle',
      version: 1,
      frameWidth: 32,
      frameHeight: 24,
      anchor: 'bottom-center',
      bubbleOffset: { dx: 18, dy: -9 },
      states: {
        thinking: {
          fps: 4,
          loop: true,
          frames: [makeValidFrame()],
        },
      },
    };
    const res = PetAssetSchema.safeParse(missingIdleAsset);
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues.some((issue) => issue.message.includes('idle'))).toBe(true);
    }
  });

  it('rejects sprite frames with invalid dimensions', () => {
    const badAsset = {
      id: 'snoopy',
      name: 'Snoopy',
      species: 'beagle',
      version: 1,
      frameWidth: 32,
      frameHeight: 24,
      anchor: 'bottom-center',
      bubbleOffset: { dx: 18, dy: -9 },
      states: {
        idle: {
          fps: 3,
          loop: true,
          frames: [['.'.repeat(10)]],
        },
      },
    };
    const res = PetAssetSchema.safeParse(badAsset);
    expect(res.success).toBe(false);
  });

  it('rejects sprite frames containing characters other than "." and "#"', () => {
    const badCharsFrame = makeValidFrame();
    badCharsFrame[0] = 'X' + '.'.repeat(SPRITE_WIDTH - 1);
    const badAsset = {
      id: 'snoopy',
      name: 'Snoopy',
      species: 'beagle',
      version: 1,
      frameWidth: 32,
      frameHeight: 24,
      anchor: 'bottom-center',
      bubbleOffset: { dx: 18, dy: -9 },
      states: {
        idle: {
          fps: 3,
          loop: true,
          frames: [badCharsFrame],
        },
      },
    };
    const res = PetAssetSchema.safeParse(badAsset);
    expect(res.success).toBe(false);
  });
});
