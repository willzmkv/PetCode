import { describe, expect, it } from 'bun:test';
import { SPRITE_HEIGHT, SPRITE_WIDTH, type PetAsset, type PetStateAnimation, type PetStateName } from '../src/contracts/pet';
import { Framebuffer48x36, LCD_HEIGHT, LCD_WIDTH, PET_BASE_Y } from '../src/pet-engine/framebuffer';
import { getOverlayPlacement } from '../src/pet-engine/overlays';
import { EMERGENCY_PET, loadPetAsset } from '../src/pet-engine/sprite-loader';

const makeBlankFrame = (): string[] =>
  Array.from({ length: SPRITE_HEIGHT }, () => '.'.repeat(SPRITE_WIDTH));

const makeTopLeftMarkerFrame = (): string[] =>
  Array.from({ length: SPRITE_HEIGHT }, (_, idx) =>
    idx === 0 ? '#' + '.'.repeat(SPRITE_WIDTH - 1) : '.'.repeat(SPRITE_WIDTH)
  );

const makeSyntheticAsset = (
  id: string,
  states: Partial<Record<PetStateName, PetStateAnimation>> & { idle: PetStateAnimation },
  bubbleOffset = { dx: 18, dy: -9 }
): PetAsset => ({
  id,
  name: id,
  species: id,
  version: 1,
  frameWidth: SPRITE_WIDTH,
  frameHeight: SPRITE_HEIGHT,
  anchor: 'bottom-center',
  bubbleOffset,
  states,
});

describe('Framebuffer48x36', () => {
  it('draws floor at row y=34 and pet anchored right above it', () => {
    const fb = new Framebuffer48x36();
    fb.composeScene({
      asset: EMERGENCY_PET,
      state: 'idle',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 8,
    });
    expect(fb.width).toBe(LCD_WIDTH);
    expect(fb.height).toBe(LCD_HEIGHT);
    // Floor at y=34 has alternating active pixels
    expect(fb.getPixel(2, 34)).toBe(true);
    expect(fb.getPixel(3, 34)).toBe(false);
    expect(fb.getPixel(44, 34)).toBe(true);
    expect(fb.getPixel(0, 34)).toBe(false);
    expect(fb.getPixel(46, 34)).toBe(false);
    // Pet bottom row at y = 10 + 23 = 33
    expect(fb.getPixel(16, 33)).toBe(true);
  });

  it('clamps overlays safely inside 48x36 even with extreme bubbleOffset', () => {
    const fb = new Framebuffer48x36();
    const oddAsset = { ...EMERGENCY_PET, bubbleOffset: { dx: 45, dy: -20 } };
    fb.composeScene({
      asset: oddAsset,
      state: 'thinking',
      frameIndex: 0,
      tick: 2,
      walkOffsetX: 16,
    });
    expect(fb.height).toBe(36);
    expect(fb.width).toBe(48);

    // Bubble pixels must actually land clamped near the top-right edge (x >= 32, y === 0)
    let topRightPixels = 0;
    for (let x = 32; x < LCD_WIDTH; x++) {
      if (fb.getPixel(x, 0)) topRightPixels++;
    }
    expect(topRightPixels).toBeGreaterThan(0);

    // Negative extreme bubbleOffset clamps to top-left (0, 0)
    const leftAsset = { ...EMERGENCY_PET, bubbleOffset: { dx: -50, dy: -50 } };
    fb.composeScene({
      asset: leftAsset,
      state: 'thinking',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 0,
    });
    let topLeftPixels = 0;
    for (let x = 0; x < 16; x++) {
      if (fb.getPixel(x, 0)) topLeftPixels++;
    }
    expect(topLeftPixels).toBeGreaterThan(0);
  });

  it('cycles thinking cloud dots 1 -> 2 -> 3 across ticks and supports idea/none subModes', () => {
    const o0 = getOverlayPlacement('thinking', 0, 'dots');
    const o2 = getOverlayPlacement('thinking', 2, 'dots');
    const o4 = getOverlayPlacement('thinking', 4, 'dots');
    const o6 = getOverlayPlacement('thinking', 6, 'dots');
    expect(o0?.placement).toBe('bubble');
    expect(o0?.matrix).not.toEqual(o2?.matrix);
    expect(o2?.matrix).not.toEqual(o4?.matrix);
    expect(o0?.matrix).not.toEqual(o4?.matrix);
    expect(o6?.matrix).toEqual(o0?.matrix);

    const idea = getOverlayPlacement('thinking', 0, 'idea');
    expect(idea?.placement).toBe('bubble');
    expect(idea?.matrix).not.toEqual(o0?.matrix);
    expect(idea?.matrix).not.toEqual(o2?.matrix);
    expect(idea?.matrix).not.toEqual(o4?.matrix);

    expect(getOverlayPlacement('thinking', 0, 'none')).toBeNull();
    expect(getOverlayPlacement('sleeping', 0, 'none')).toBeNull();
    expect(getOverlayPlacement('happy', 0, 'dots')).toBeNull();
    expect(getOverlayPlacement('idle', 0, 'dots')).toBeNull();

    const sleep0 = getOverlayPlacement('sleeping', 0);
    const sleep2 = getOverlayPlacement('sleeping', 2);
    expect(sleep0?.placement).toBe('bubble');
    expect(sleep0?.matrix).not.toEqual(sleep2?.matrix);
    expect(getOverlayPlacement('interacting', 0)?.placement).toBe('bubble');
    expect(getOverlayPlacement('startled', 0)?.placement).toBe('bubble');
    expect(getOverlayPlacement('surprised', 0)?.placement).toBe('bubble');
    expect(getOverlayPlacement('sick', 0)?.placement).toBe('bubble');
    expect(getOverlayPlacement('bathing', 0)?.placement).toBe('bubble');
  });

  it('renders front_floor overlays for fallback or non-snoopy assets clamped inside [0..47, 0..33]', async () => {
    const frontFloorStates: PetStateName[] = ['reading', 'writing', 'eating', 'drinking'];
    for (const state of frontFloorStates) {
      expect(getOverlayPlacement(state, 0)?.placement).toBe('front_floor');
    }

    // Non-snoopy asset with native state still gets front_floor prop
    const blankAnim: PetStateAnimation = { fps: 2, loop: true, frames: [makeBlankFrame()] };
    const nonSnoopyNative = makeSyntheticAsset('coelho', {
      idle: blankAnim,
      reading: blankAnim,
      writing: blankAnim,
      eating: blankAnim,
      drinking: blankAnim,
    });

    const fb = new Framebuffer48x36();
    for (const state of frontFloorStates) {
      fb.composeScene({
        asset: nonSnoopyNative,
        state,
        frameIndex: 0,
        tick: 0,
        walkOffsetX: 8,
      });
      let propPixels = 0;
      for (let y = 30; y <= 33; y++) {
        for (let x = 6; x <= 13; x++) {
          if (fb.getPixel(x, y)) propPixels++;
        }
      }
      expect(propPixels).toBeGreaterThan(0);
    }

    // Native snoopy state skips redundant front_floor overlay, while snoopy fallback draws it
    const snoopyNative = makeSyntheticAsset('snoopy', {
      idle: blankAnim,
      reading: blankAnim,
    });
    fb.composeScene({
      asset: snoopyNative,
      state: 'reading',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 8,
    });
    let snoopyNativePropPixels = 0;
    for (let y = 30; y <= 33; y++) {
      for (let x = 6; x <= 13; x++) {
        if (fb.getPixel(x, y)) snoopyNativePropPixels++;
      }
    }
    expect(snoopyNativePropPixels).toBe(0);

    fb.composeScene({
      asset: snoopyNative,
      state: 'eating', // falls back to idle
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 8,
    });
    let snoopyFallbackPropPixels = 0;
    for (let y = 30; y <= 33; y++) {
      for (let x = 6; x <= 13; x++) {
        if (fb.getPixel(x, y)) snoopyFallbackPropPixels++;
      }
    }
    expect(snoopyFallbackPropPixels).toBeGreaterThan(0);

    // Real coelho asset composes reading scene with prop clamped inside [0..47, 0..33]
    const coelho = await loadPetAsset('coelho');
    fb.composeScene({
      asset: coelho,
      state: 'reading',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 0,
    });
    // Floor at y=34 must remain undisturbed by front_floor overlays
    expect(fb.getPixel(1, 34)).toBe(false);
    expect(fb.getPixel(3, 34)).toBe(false);

    // Direct blitOverlay at out-of-bounds bottom-right clamps inside [0..47, 0..33]
    fb.clear();
    const book = getOverlayPlacement('reading', 0)!;
    fb.blitOverlay(book.matrix, 47, 35);
    let clampedPropPixels = 0;
    for (let y = 30; y <= 33; y++) {
      for (let x = 40; x <= 47; x++) {
        if (fb.getPixel(x, y)) clampedPropPixels++;
      }
    }
    expect(clampedPropPixels).toBeGreaterThan(0);
    for (let x = 0; x < LCD_WIDTH; x++) {
      expect(fb.getPixel(x, 34)).toBe(false);
      expect(fb.getPixel(x, 35)).toBe(false);
    }
  });

  it('clamps walk_left and walk_right walkOffsetX strictly within [0..16]', () => {
    const markerAnim: PetStateAnimation = {
      fps: 4,
      loop: true,
      frames: [makeTopLeftMarkerFrame()],
    };
    const walker = makeSyntheticAsset('walker', {
      idle: markerAnim,
      walk_right: markerAnim,
      walk_left: markerAnim,
    });

    const fb = new Framebuffer48x36();
    fb.composeScene({
      asset: walker,
      state: 'walk_left',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: -10,
    });
    expect(fb.getPixel(0, PET_BASE_Y)).toBe(true);

    fb.composeScene({
      asset: walker,
      state: 'walk_right',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 99,
    });
    expect(fb.getPixel(16, PET_BASE_Y)).toBe(true);
    expect(fb.getPixel(0, PET_BASE_Y)).toBe(false);
  });

  it('handles out-of-bounds/non-integer/NaN coordinates and empty overlay matrices safely', () => {
    const fb = new Framebuffer48x36();
    fb.setPixel(-1, 0, true);
    fb.setPixel(48, 0, true);
    fb.setPixel(0, -1, true);
    fb.setPixel(0, 36, true);
    fb.setPixel(Number.NaN, 0, true);
    fb.setPixel(0, Number.POSITIVE_INFINITY, true);

    expect(fb.getPixel(-1, 0)).toBe(false);
    expect(fb.getPixel(48, 0)).toBe(false);
    expect(fb.getPixel(0, -1)).toBe(false);
    expect(fb.getPixel(0, 36)).toBe(false);
    expect(fb.getPixel(Number.NaN, 0)).toBe(false);
    expect(fb.getPixel(0, Number.NEGATIVE_INFINITY)).toBe(false);

    fb.blitOverlay([], 10, 10);
    fb.blitOverlay([''], 10, 10);

    for (let y = 0; y < LCD_HEIGHT; y++) {
      for (let x = 0; x < LCD_WIDTH; x++) {
        expect(fb.getPixel(x, y)).toBe(false);
      }
    }

    // Non-integer finite coordinates round consistently between setPixel and getPixel
    fb.setPixel(1.2, 2.8, true);
    expect(fb.getPixel(1, 3)).toBe(true);
    expect(fb.getPixel(1.2, 2.8)).toBe(true);

    // Negative frameIndex and tick wrap cleanly without throwing
    fb.composeScene({
      asset: EMERGENCY_PET,
      state: 'thinking',
      frameIndex: -1,
      tick: -3,
      walkOffsetX: 8,
    });
    expect(fb.getPixel(16, 33)).toBe(true);

    // Unsafe asset with empty frames list does not throw
    const unsafeEmptyFrames = makeSyntheticAsset('unsafe', {
      idle: { fps: 2, loop: true, frames: [] },
    });
    fb.composeScene({
      asset: unsafeEmptyFrames,
      state: 'idle',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 8,
    });
    expect(fb.getPixel(2, 34)).toBe(true);
  });
});
