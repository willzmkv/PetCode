import { describe, expect, it } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PET_SPECIES,
  PET_STATES,
  SPRITE_HEIGHT,
  SPRITE_WIDTH,
  type PetAsset,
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

    const explicitWalkLeft = makeAnim('###', 6);
    const withExplicitWalkLeft = makeAsset({
      idle: makeAnim('#', 3),
      walk_right: makeAnim('##', 4),
      walk_left: explicitWalkLeft,
    });
    expect(resolveStateAnimation(withExplicitWalkLeft, 'walk_left')).toEqual(explicitWalkLeft);
  });

  it('falls back to EMERGENCY_PET idle when an unsafe asset is missing idle', () => {
    const unsafeAsset = {
      id: 'broken',
      name: 'Broken',
      species: 'broken',
      version: 1,
      frameWidth: SPRITE_WIDTH,
      frameHeight: SPRITE_HEIGHT,
      anchor: 'bottom-center',
      bubbleOffset: { dx: 18, dy: -9 },
      states: {},
    } as unknown as PetAsset;

    expect(resolveStateAnimation(unsafeAsset, 'writing')).toEqual(EMERGENCY_PET.states.idle);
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

    expect(() => validatePetAsset(null)).toThrow(/Invalid pet asset "unknown"/);
    expect(() => validatePetAsset([], 'custom-arr')).toThrow(/Invalid pet asset "custom-arr"/);

    const manyBadRows = Array.from({ length: 24 }, () => '.');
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
          idle: { fps: 2, loop: true, frames: [manyBadRows] },
        },
      })
    ).toThrow(/\(\+\d+ more\)/);
  });

  it('rejects missing, malformed, and ID-mismatched pet JSON files with pet id context', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'petcode-loader-'));
    try {
      await expect(loadPetAsset('coelho', tempDir)).rejects.toThrow(
        /Failed to read pet asset "coelho".*coelho\.pet\.json/i
      );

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

      await writeFile(
        join(tempDir, 'cachorro.pet.json'),
        JSON.stringify({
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
          },
        }),
        'utf8'
      );
      await expect(loadPetAsset('cachorro', tempDir)).rejects.toThrow(
        /mismatch.*cachorro.*coelho/i
      );
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('loads all 5 initial pet assets cleanly', async () => {
    const groundedStates: PetStateName[] = [
      'idle',
      'eating',
      'drinking',
      'sad',
      'sleeping',
      'waking',
    ];
    for (const petId of PET_SPECIES) {
      const asset = await loadPetAsset(petId);
      expect(asset.id).toBe(petId);
      expect(asset.frameWidth).toBe(32);
      expect(asset.frameHeight).toBe(24);
      for (const state of PET_STATES) {
        expect(asset.states[state]).toBeDefined();
        expect(resolveStateAnimation(asset, state).frames.length).toBeGreaterThan(0);
      }
      for (const grounded of groundedStates) {
        for (const frame of resolveStateAnimation(asset, grounded).frames) {
          expect(frame[SPRITE_HEIGHT - 1]).toContain('#');
        }
      }
      if (petId !== 'snoopy') {
        const sleepFrames = resolveStateAnimation(asset, 'sleeping').frames;
        expect(sleepFrames.length).toBeGreaterThanOrEqual(2);
        expect(sleepFrames[0]).not.toEqual(sleepFrames[1]);
      }
    }
  });

  it('resolves default assets relative to package install dir even when process.cwd() is elsewhere', async () => {
    const prevCwd = process.cwd();
    const emptyDir = await mkdtemp(join(tmpdir(), 'petcode-other-cwd-'));
    try {
      process.chdir(emptyDir);
      const asset = await loadPetAsset('snoopy');
      expect(asset.id).toBe('snoopy');
      expect(asset.name).toBe('Snoopy');
    } finally {
      process.chdir(prevCwd);
      await rm(emptyDir, { recursive: true, force: true });
    }
  });

  it('orients walk_right facing right and walk_left facing left across all 5 pets', async () => {
    const overlap = (a: string[], b: string[]): number => {
      let count = 0;
      for (let r = 0; r < a.length; r++) {
        for (let c = 0; c < a[r].length; c++) {
          if (a[r][c] === '#' && b[r][c] === '#') count += 1;
        }
      }
      return count;
    };

    const snoopy = await loadPetAsset('snoopy');
    const snoopyIdle = snoopy.states.idle.frames[0];
    const snoopyMirroredIdle = mirrorFrameHorizontal(snoopyIdle);
    for (const f of resolveStateAnimation(snoopy, 'walk_right').frames) {
      expect(overlap(f, snoopyMirroredIdle)).toBeGreaterThan(overlap(f, snoopyIdle));
    }
    for (const f of resolveStateAnimation(snoopy, 'walk_left').frames) {
      expect(overlap(f, snoopyIdle)).toBeGreaterThan(overlap(f, snoopyMirroredIdle));
    }

    for (const id of ['coelho', 'cachorro', 'gato', 'galinha'] as const) {
      const asset = await loadPetAsset(id);
      const wr0 = resolveStateAnimation(asset, 'walk_right').frames[0];
      const wl0 = resolveStateAnimation(asset, 'walk_left').frames[0];
      expect(wl0).toEqual(mirrorFrameHorizontal(wr0));

      const xs = (rows: string[], maxRow: number): number[] => {
        const out: number[] = [];
        for (let r = 0; r < maxRow; r++) {
          for (let c = 0; c < rows[r].length; c++) {
            if (rows[r][c] === '#') out.push(c);
          }
        }
        return out;
      };
      const mean = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
      expect(mean(xs(wr0, 12))).toBeGreaterThan(mean(xs(wr0, 24)));
      expect(mean(xs(wl0, 12))).toBeLessThan(mean(xs(wl0, 24)));
    }
  });
});
