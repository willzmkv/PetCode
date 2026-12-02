import { describe, expect, it } from 'bun:test';
import { Framebuffer48x36 } from '../src/pet-engine/framebuffer';
import { renderHalfBlocks, type ReadableFramebuffer } from '../src/pet-engine/halfblock-renderer';
import { loadPetAsset } from '../src/pet-engine/sprite-loader';

describe('halfblock-renderer', () => {
  it('renders an all-empty framebuffer as 18 lines of 48 spaces', () => {
    const fb = new Framebuffer48x36();
    const lines = renderHalfBlocks(fb);
    expect(lines).toHaveLength(18);
    expect(lines).toEqual(Array.from({ length: 18 }, () => ' '.repeat(48)));
  });

  it('renders 48x36 into exact 48x18 lines using only Half-Blocks without ANSI color escapes', () => {
    const fb = new Framebuffer48x36();
    fb.setPixel(0, 0, true);
    fb.setPixel(0, 1, true); // -> █
    fb.setPixel(1, 0, true); // -> ▀
    fb.setPixel(2, 1, true); // -> ▄

    const lines = renderHalfBlocks(fb);
    expect(lines).toHaveLength(18);
    for (const line of lines) {
      expect(line).toHaveLength(48);
      expect(line.includes('\x1b')).toBe(false);
      expect(line).toMatch(/^[█▀▄ ]+$/);
    }
    expect(lines[0].startsWith('█▀▄ ')).toBe(true);
  });

  it('accepts any ReadableFramebuffer implementation structurally', () => {
    const readable: ReadableFramebuffer = {
      width: 4,
      height: 4,
      getPixel: (x, y) =>
        (x === 0 && (y === 0 || y === 1)) ||
        (x === 1 && y === 0) ||
        (x === 2 && y === 3),
    };
    expect(renderHalfBlocks(readable)).toEqual(['█▀  ', '  ▄ ']);
  });

  it('renders full composed scenes deterministically with only [█▀▄ ] characters and zero ANSI escapes', async () => {
    const snoopy = await loadPetAsset('snoopy');
    const coelho = await loadPetAsset('coelho');
    const fb = new Framebuffer48x36();

    const scenes = [
      { asset: snoopy, state: 'thinking' as const, frameIndex: 0, tick: 2, walkOffsetX: 8 },
      { asset: snoopy, state: 'walk_right' as const, frameIndex: 1, tick: 4, walkOffsetX: 14 },
      { asset: coelho, state: 'reading' as const, frameIndex: 0, tick: 1, walkOffsetX: 8 },
      { asset: coelho, state: 'sleeping' as const, frameIndex: 1, tick: 3, walkOffsetX: 8 },
    ];

    for (const scene of scenes) {
      fb.composeScene(scene);
      const firstRender = renderHalfBlocks(fb);
      const secondRender = renderHalfBlocks(fb);
      expect(firstRender).toEqual(secondRender);
      expect(firstRender).toHaveLength(18);
      for (const line of firstRender) {
        expect(line).toHaveLength(48);
        expect(line).toMatch(/^[█▀▄ ]+$/);
        expect(/\x1b/.test(line)).toBe(false);
      }
      // Floor at pixel row y=34 (top of half-block row 17) with empty y=35 renders as '▀' on even x in 2..44
      expect(firstRender[17][2]).toBe('▀');
      expect(firstRender[17][3]).toBe(' ');
      expect(firstRender[17][44]).toBe('▀');
    }
  });
});
