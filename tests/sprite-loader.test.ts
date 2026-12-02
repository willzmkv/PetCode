import { describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PET_SPECIES,
  PET_STATES,
  SPRITE_HEIGHT,
  SPRITE_WIDTH,
  type PetStateAnimation,
  type PetStateName,
} from '../src/contracts/pet';
import {
  EMERGENCY_PET,
  FALLBACK_CHAIN,
  loadPetAsset,
  mirrorFrameHorizontal,
  resolveStateAnimation,
  validatePetAsset,
} from '../src/pet-engine/sprite-loader';

const makeFrame = (firstRowPrefix = '#'): string[] =>
  Array.from({ length: SPRITE_HEIGHT }, (_, idx) =>
    idx === 0 ? firstRowPrefix.padEnd(SPRITE_WIDTH, '.') : '.'.repeat(SPRITE_WIDTH)
  );

const makeAnim = (marker: string, fps = 3): PetStateAnimation => ({
  fps,
  loop: true,
  frames: [makeFrame(marker)],
});

const makeAsset = (
  states: Partial<Record<PetStateName, PetStateAnimation>> & { idle: PetStateAnimation },
  overrides: Record<string, unknown> = {}
) =>
  validatePetAsset({
    id: 'custom',
    name: 'Custom',
    species: 'custom-species',
    version: 1,
    frameWidth: SPRITE_WIDTH,
    frameHeight: SPRITE_HEIGHT,
    anchor: 'bottom-center',
    bubbleOffset: { dx: 18, dy: -9 },
    states,
    ...overrides,
  });

describe('sprite-loader', () => {
  it('mirrors a 32x24 frame horizontally for walk_left fallback', () => {
    const frame = Array.from({ length: 24 }, (_, idx) =>
      idx === 0 ? '###' + '.'.repeat(29) : '.'.repeat(32)
    );
    const mirrored = mirrorFrameHorizontal(frame);
    expect(mirrored[0]).toBe('.'.repeat(29) + '###');
    expect(mirrored).toHaveLength(24);
  });

  it('defines fallback chains for all 19 canonical pet states', () => {
    for (const state of PET_STATES) {
      expect(Array.isArray(FALLBACK_CHAIN[state])).toBe(true);
    }
    expect(validatePetAsset(EMERGENCY_PET).id).toBe('emergency');
  });

  it('resolves all 19 states via fallback chain even when asset only has idle + walk_right', () => {
    const minimal = makeAsset({
      idle: makeAnim('#', 3),
      walk_right: makeAnim('##', 4),
    });

    for (const state of PET_STATES) {
      const resolved = resolveStateAnimation(minimal, state);
      expect(resolved.frames.length).toBeGreaterThan(0);
    }

    const walkLeft = resolveStateAnimation(minimal, 'walk_left');
    expect(walkLeft.fps).toBe(4);
    expect(walkLeft.frames[0][0].endsWith('##')).toBe(true);
  });

  it('falls back through every state chain deterministically on idle-only and partial assets', () => {
    const idleAnim = makeAnim('#', 2);
    const idleOnly = makeAsset({ idle: idleAnim });

    for (const state of PET_STATES) {
      expect(resolveStateAnimation(idleOnly, state)).toEqual(idleAnim);
    }

    const readingAnim = makeAnim('###');
    const eatingAnim = makeAnim('####');
    const happyAnim = makeAnim('#####');
    const playingAnim = makeAnim('######');
    const sadAnim = makeAnim('#######');
    const surprisedAnim = makeAnim('########');
    const startledAnim = makeAnim('#########');
    const interactingAnim = makeAnim('##########');

    const writingChain = makeAsset({ idle: idleAnim, reading: readingAnim });
    expect(resolveStateAnimation(writingChain, 'writing')).toEqual(readingAnim);

    const drinkingChain = makeAsset({ idle: idleAnim, eating: eatingAnim });
    expect(resolveStateAnimation(drinkingChain, 'drinking')).toEqual(eatingAnim);

    const exerciseFromPlaying = makeAsset({
      idle: idleAnim,
      happy: happyAnim,
      playing: playingAnim,
    });
    expect(resolveStateAnimation(exerciseFromPlaying, 'exercising')).toEqual(playingAnim);

    const exerciseFromHappy = makeAsset({
      idle: idleAnim,
      happy: happyAnim,
    });
    expect(resolveStateAnimation(exerciseFromHappy, 'exercising')).toEqual(happyAnim);
    expect(resolveStateAnimation(exerciseFromHappy, 'bathing')).toEqual(happyAnim);
    expect(resolveStateAnimation(exerciseFromHappy, 'playing')).toEqual(happyAnim);
    expect(resolveStateAnimation(exerciseFromHappy, 'interacting')).toEqual(happyAnim);

    const happyFromInteracting = makeAsset({
      idle: idleAnim,
      interacting: interactingAnim,
    });
    expect(resolveStateAnimation(happyFromInteracting, 'happy')).toEqual(interactingAnim);

    const sickFromSad = makeAsset({ idle: idleAnim, sad: sadAnim });
    expect(resolveStateAnimation(sickFromSad, 'sick')).toEqual(sadAnim);

    const startledFromSurprised = makeAsset({ idle: idleAnim, surprised: surprisedAnim });
    expect(resolveStateAnimation(startledFromSurprised, 'startled')).toEqual(surprisedAnim);

    const surprisedFromStartled = makeAsset({ idle: idleAnim, startled: startledAnim });
    expect(resolveStateAnimation(surprisedFromStartled, 'surprised')).toEqual(startledAnim);
  });

  it('rejects invalid dimensions and missing idle with clear species, state, and frame context', () => {
    const badRowFrame = makeFrame('#');
    badRowFrame[2] = '.'.repeat(31);

    expect(() =>
      validatePetAsset({
        id: 'coelho',
        name: 'Coelho',
        species: 'rabbit',
        version: 1,
        frameWidth: 32,
        frameHeight: 24,
        anchor: 'bottom-center',
        bubbleOffset: { dx: 20, dy: -10 },
        states: {
          idle: { fps: 2, loop: true, frames: [makeFrame('#')] },
          walk_right: { fps: 4, loop: true, frames: [badRowFrame] },
        },
      })
    ).toThrow(/coelho.*rabbit.*walk_right.*0|rabbit.*walk_right.*frames\.0/i);

    const badHeightFrame = makeFrame('#').slice(0, 23);
    expect(() =>
      validatePetAsset({
        id: 'gato',
        name: 'Gato',
        species: 'cat',
        version: 1,
        frameWidth: 32,
        frameHeight: 24,
        anchor: 'bottom-center',
        bubbleOffset: { dx: 18, dy: -9 },
        states: {
          idle: { fps: 2, loop: true, frames: [badHeightFrame] },
        },
      })
    ).toThrow(/gato.*cat.*idle.*0/i);

    expect(() =>
      validatePetAsset({
        id: 'cachorro',
        name: 'Cachorro',
        species: 'dog',
        version: 1,
        frameWidth: 16,
        frameHeight: 24,
        anchor: 'bottom-center',
        bubbleOffset: { dx: 18, dy: -9 },
        states: {
          idle: { fps: 2, loop: true, frames: [makeFrame('#')] },
        },
      })
    ).toThrow(/cachorro.*dog.*frameWidth/i);

    expect(() =>
      validatePetAsset({
        id: 'snoopy',
        name: 'Snoopy',
        species: 'beagle',
        version: 1,
        frameWidth: 32,
        frameHeight: 24,
        anchor: 'bottom-center',
        bubbleOffset: { dx: 18, dy: -9 },
        states: {
          thinking: { fps: 2, loop: true, frames: [makeFrame('#')] },
        },
      })
    ).toThrow(/snoopy.*beagle.*idle/i);
  });

  it('rejects malformed pet JSON files with pet id context', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'petcode-loader-'));
    try {
      await writeFile(
        join(tempDir, 'galinha.pet.json'),
        JSON.stringify({
          name: 'Galinha',
          version: 1,
          frameWidth: 32,
          frameHeight: 24,
          anchor: 'bottom-center',
          bubbleOffset: { dx: 17, dy: -9 },
          states: {
            idle: { fps: 2, loop: true, frames: [makeFrame('#').slice(0, 20)] },
          },
        }),
        'utf8'
      );

      await expect(loadPetAsset('galinha', tempDir)).rejects.toThrow(/galinha/i);

      await writeFile(join(tempDir, 'gato.pet.json'), '{not-valid-json', 'utf8');
      await expect(loadPetAsset('gato', tempDir)).rejects.toThrow(/Invalid JSON.*gato/i);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('loads all 5 initial pet assets cleanly', async () => {
    for (const petId of PET_SPECIES) {
      const asset = await loadPetAsset(petId);
      expect(asset.id).toBe(petId);
      expect(asset.frameWidth).toBe(32);
      expect(asset.frameHeight).toBe(24);
      for (const state of PET_STATES) {
        expect(resolveStateAnimation(asset, state).frames.length).toBeGreaterThan(0);
      }
    }
  });
});
