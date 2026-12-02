import { describe, expect, it } from 'bun:test';
import {
  SPRITE_HEIGHT,
  SPRITE_WIDTH,
  type PetAsset,
  type PetStateAnimation,
  type PetStateName,
} from '../src/contracts/pet';
import {
  Framebuffer48x36,
  LCD_HEIGHT,
  LCD_WIDTH,
  PET_BASE_Y,
  PET_CENTER_X,
} from '../src/pet-engine/framebuffer';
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

const collectLitPixels = (fb: Framebuffer48x36): boolean[] => {
  const out: boolean[] = [];
  for (let y = 0; y < fb.height; y++) {
    for (let x = 0; x < fb.width; x++) {
      out.push(fb.getPixel(x, y));
    }
  }
  return out;
};

describe('Framebuffer48x36', () => {
  it('draws floor at row y=34 and pet anchored right above it', () => {
    const fb = new Framebuffer48x36();
    fb.composeScene({
      asset: EMERGENCY_PET,
      state: 'idle',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: PET_CENTER_X,
    });
    expect(fb.width).toBe(LCD_WIDTH);
    expect(fb.height).toBe(LCD_HEIGHT);
    expect(PET_BASE_Y).toBe(10);
    expect(PET_CENTER_X).toBe(8);
    // Floor at y=34 has alternating active pixels
    expect(fb.getPixel(2, 34)).toBe(true);
    expect(fb.getPixel(3, 34)).toBe(false);
    expect(fb.getPixel(44, 34)).toBe(true);
    expect(fb.getPixel(0, 34)).toBe(false);
    expect(fb.getPixel(46, 34)).toBe(false);
    // Pet bottom row at y = 10 + 23 = 33
    expect(fb.getPixel(16, 33)).toBe(true);
  });

  it('clears previous frame contents across consecutive composeScene calls, clear(), and setPixel(..., false)', () => {
    const markerAnim: PetStateAnimation = {
      fps: 2,
      loop: true,
      frames: [makeTopLeftMarkerFrame()],
    };
    const markerAsset = makeSyntheticAsset('marker', { idle: markerAnim });
    const fb = new Framebuffer48x36();

    // First compose: thinking bubble at right edge + pet shifted to x=16
    fb.composeScene({
      asset: markerAsset,
      state: 'thinking',
      frameIndex: 0,
      tick: 2,
      walkOffsetX: 16,
    });
    expect(fb.getPixel(16, PET_BASE_Y)).toBe(true);
    let bubbleLit = false;
    for (let x = 32; x < LCD_WIDTH; x++) {
      if (fb.getPixel(x, 1)) bubbleLit = true;
    }
    expect(bubbleLit).toBe(true);

    // Second compose on same instance: idle at x=0 must clear prior bubble & x=16 marker
    fb.composeScene({
      asset: markerAsset,
      state: 'idle',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 0,
    });
    expect(fb.getPixel(0, PET_BASE_Y)).toBe(true);
    expect(fb.getPixel(16, PET_BASE_Y)).toBe(false);
    for (let y = 0; y < PET_BASE_Y; y++) {
      for (let x = 0; x < LCD_WIDTH; x++) {
        expect(fb.getPixel(x, y)).toBe(false);
      }
    }

    // setPixel(x, y, false) turns off only the target pixel
    fb.setPixel(5, 5, true);
    fb.setPixel(6, 5, true);
    fb.setPixel(5, 5, false);
    expect(fb.getPixel(5, 5)).toBe(false);
    expect(fb.getPixel(6, 5)).toBe(true);

    // clear() resets all pixels
    fb.clear();
    expect(collectLitPixels(fb).some(Boolean)).toBe(false);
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

  it('cycles thinking cloud dots 1 -> 2 -> 3 across even/odd ticks, handles negative/NaN ticks, and supports idea/none subModes', () => {
    const o0 = getOverlayPlacement('thinking', 0, 'dots');
    const o1 = getOverlayPlacement('thinking', 1, 'dots');
    const o2 = getOverlayPlacement('thinking', 2, 'dots');
    const o3 = getOverlayPlacement('thinking', 3, 'dots');
    const o4 = getOverlayPlacement('thinking', 4, 'dots');
    const o5 = getOverlayPlacement('thinking', 5, 'dots');
    const o6 = getOverlayPlacement('thinking', 6, 'dots');
    expect(o0?.placement).toBe('bubble');
    expect(o1?.matrix).toEqual(o0?.matrix);
    expect(o3?.matrix).toEqual(o2?.matrix);
    expect(o5?.matrix).toEqual(o4?.matrix);
    expect(o0?.matrix).not.toEqual(o2?.matrix);
    expect(o2?.matrix).not.toEqual(o4?.matrix);
    expect(o0?.matrix).not.toEqual(o4?.matrix);
    expect(o6?.matrix).toEqual(o0?.matrix);

    // Negative and NaN ticks clamp safely to phase 1 (tick 0)
    expect(getOverlayPlacement('thinking', -1, 'dots')?.matrix).toEqual(o0?.matrix);
    expect(getOverlayPlacement('thinking', Number.NaN, 'dots')?.matrix).toEqual(o0?.matrix);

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
    const sleep1 = getOverlayPlacement('sleeping', 1);
    const sleep2 = getOverlayPlacement('sleeping', 2);
    const sleep3 = getOverlayPlacement('sleeping', 3);
    expect(sleep0?.placement).toBe('bubble');
    expect(sleep1?.matrix).toEqual(sleep0?.matrix);
    expect(sleep3?.matrix).toEqual(sleep2?.matrix);
    expect(sleep0?.matrix).not.toEqual(sleep2?.matrix);
    expect(getOverlayPlacement('sleeping', -2)?.matrix).toEqual(sleep0?.matrix);
    expect(getOverlayPlacement('sleeping', Number.NaN)?.matrix).toEqual(sleep0?.matrix);

    expect(getOverlayPlacement('interacting', 0)?.placement).toBe('bubble');
    expect(getOverlayPlacement('startled', 0)?.placement).toBe('bubble');
    expect(getOverlayPlacement('surprised', 0)?.placement).toBe('bubble');
    expect(getOverlayPlacement('sick', 0)?.placement).toBe('bubble');
    expect(getOverlayPlacement('bathing', 0)?.placement).toBe('bubble');
  });

  it('renders front_floor overlays for fallback, empty-frames, or non-snoopy assets and honors showFrontFloorProp override', async () => {
    const frontFloorStates: PetStateName[] = ['reading', 'writing', 'eating', 'drinking'];
    for (const state of frontFloorStates) {
      expect(getOverlayPlacement(state, 0)?.placement).toBe('front_floor');
    }

    // Non-snoopy synthetic asset with native state still gets front_floor prop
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

    // Real snoopy native reading skips front_floor BOOK_PROP (identical to showFrontFloorProp: false)
    const snoopy = await loadPetAsset('snoopy');
    fb.composeScene({
      asset: snoopy,
      state: 'reading',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 8,
    });
    const snoopyDefaultPixels = collectLitPixels(fb);
    expect(fb.getPixel(6, 30)).toBe(false);
    expect(fb.getPixel(7, 30)).toBe(false);
    expect(fb.getPixel(9, 30)).toBe(false);

    fb.composeScene({
      asset: snoopy,
      state: 'reading',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 8,
      showFrontFloorProp: false,
    });
    expect(collectLitPixels(fb)).toEqual(snoopyDefaultPixels);

    // Explicit showFrontFloorProp: true forces BOOK_PROP even on native snoopy
    fb.composeScene({
      asset: snoopy,
      state: 'reading',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 8,
      showFrontFloorProp: true,
    });
    expect(fb.getPixel(6, 30)).toBe(true);
    expect(fb.getPixel(7, 30)).toBe(true);
    expect(fb.getPixel(9, 30)).toBe(true);

    // Snoopy missing native reading (fallback) AND snoopy with empty frames[] both draw BOOK_PROP
    const { reading: _omitted, ...snoopyWithoutReadingStates } = snoopy.states;
    const snoopyMissingReading: PetAsset = {
      ...snoopy,
      states: snoopyWithoutReadingStates as PetAsset['states'],
    };
    fb.composeScene({
      asset: snoopyMissingReading,
      state: 'reading',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 8,
    });
    expect(fb.getPixel(6, 30)).toBe(true);
    expect(fb.getPixel(7, 30)).toBe(true);
    expect(fb.getPixel(9, 30)).toBe(true);

    const snoopyEmptyReading: PetAsset = {
      ...snoopy,
      states: {
        ...snoopy.states,
        reading: { fps: 2, loop: true, frames: [] },
      },
    };
    fb.composeScene({
      asset: snoopyEmptyReading,
      state: 'reading',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 8,
    });
    expect(fb.getPixel(6, 30)).toBe(true);
    expect(fb.getPixel(7, 30)).toBe(true);
    expect(fb.getPixel(9, 30)).toBe(true);

    // Real coelho asset composes reading scene with BOOK_PROP pixels (overridable with showFrontFloorProp: false)
    const coelho = await loadPetAsset('coelho');
    fb.composeScene({
      asset: coelho,
      state: 'reading',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 8,
    });
    expect(fb.getPixel(6, 30)).toBe(true);
    expect(fb.getPixel(7, 30)).toBe(true);
    expect(fb.getPixel(9, 30)).toBe(true);
    expect(fb.getPixel(1, 34)).toBe(false);
    expect(fb.getPixel(3, 34)).toBe(false);

    fb.composeScene({
      asset: coelho,
      state: 'reading',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 8,
      showFrontFloorProp: false,
    });
    expect(fb.getPixel(6, 30)).toBe(false);
    expect(fb.getPixel(7, 30)).toBe(false);
    expect(fb.getPixel(9, 30)).toBe(false);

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

  it('handles out-of-bounds, non-integer, NaN/Infinity, jagged overlays, and empty frames safely', () => {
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
    fb.blitOverlay(['##'], Number.NaN, 10);
    fb.blitOverlay(['##'], 10, Number.POSITIVE_INFINITY);
    fb.blitSprite(makeTopLeftMarkerFrame(), Number.NaN, 10);
    fb.blitSprite(makeTopLeftMarkerFrame(), 10, Number.NEGATIVE_INFINITY);

    for (let y = 0; y < LCD_HEIGHT; y++) {
      for (let x = 0; x < LCD_WIDTH; x++) {
        expect(fb.getPixel(x, y)).toBe(false);
      }
    }

    // Jagged overlay rows clamp using max row width so wider trailing rows aren't clipped
    fb.blitOverlay(['#', '####'], 47, 0);
    expect(fb.getPixel(44, 0)).toBe(true);
    expect(fb.getPixel(44, 1)).toBe(true);
    expect(fb.getPixel(47, 1)).toBe(true);
    fb.clear();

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

    // NaN walkOffsetX and frameIndex fall back to PET_CENTER_X and frame 0
    const markerAnim: PetStateAnimation = {
      fps: 2,
      loop: true,
      frames: [makeTopLeftMarkerFrame()],
    };
    fb.composeScene({
      asset: makeSyntheticAsset('marker', { idle: markerAnim }),
      state: 'idle',
      frameIndex: Number.NaN,
      tick: 0,
      walkOffsetX: Number.NaN,
    });
    expect(fb.getPixel(PET_CENTER_X, PET_BASE_Y)).toBe(true);

    // Unsafe asset with empty frames list falls back to EMERGENCY_PET cleanly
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
    expect(fb.getPixel(16, 33)).toBe(true);
  });
});
