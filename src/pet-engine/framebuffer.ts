import {
  SPRITE_HEIGHT,
  SPRITE_WIDTH,
  type PetAsset,
  type PetStateName,
  type SpriteFrame,
} from '../contracts/pet';
import { getOverlayPlacement, type OverlaySubMode } from './overlays';
import { EMERGENCY_PET, resolveStateAnimation } from './sprite-loader';

export const LCD_WIDTH = 48;
export const LCD_HEIGHT = 36;
export const LCD_FLOOR_Y = 34;
export const PET_BASE_Y = LCD_FLOOR_Y - SPRITE_HEIGHT;
export const PET_CENTER_X = Math.floor((LCD_WIDTH - SPRITE_WIDTH) / 2);

export interface ComposeSceneInput {
  asset: PetAsset;
  state: PetStateName;
  frameIndex: number;
  tick: number;
  walkOffsetX: number;
  subMode?: OverlaySubMode;
  showFrontFloorProp?: boolean;
}

/** 1-bit monochrome 48x36 LCD framebuffer for composing pet sprites, floor line, and pixel overlays. */
export class Framebuffer48x36 {
  readonly width = LCD_WIDTH;
  readonly height = LCD_HEIGHT;
  private readonly pixels: Uint8Array = new Uint8Array(LCD_WIDTH * LCD_HEIGHT);

  private resolveIndex(x: number, y: number): number {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
    const ix = Math.round(x) || 0;
    const iy = Math.round(y) || 0;
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return -1;
    return iy * this.width + ix;
  }

  private blitActiveChars(matrix: readonly string[], offsetX: number, offsetY: number): void {
    if (!Number.isFinite(offsetX) || !Number.isFinite(offsetY)) return;
    const baseX = Math.round(offsetX) || 0;
    const baseY = Math.round(offsetY) || 0;
    for (let r = 0; r < matrix.length; r++) {
      const row = matrix[r];
      for (let c = 0; c < row.length; c++) {
        if (row[c] === '#') {
          this.setPixel(baseX + c, baseY + r, true);
        }
      }
    }
  }

  /** Reset all framebuffer pixels to off. */
  clear(): void {
    this.pixels.fill(0);
  }

  /** Set a pixel at rounded coordinates; ignores negative, out-of-bounds, and non-finite coordinates. */
  setPixel(x: number, y: number, on: boolean): void {
    const idx = this.resolveIndex(x, y);
    if (idx < 0) return;
    this.pixels[idx] = on ? 1 : 0;
  }

  /** Read a pixel at rounded coordinates; returns false for negative, out-of-bounds, or non-finite coordinates. */
  getPixel(x: number, y: number): boolean {
    const idx = this.resolveIndex(x, y);
    return idx >= 0 && this.pixels[idx] === 1;
  }

  /** Draw the dotted LCD ground line along y=34. */
  drawFloor(): void {
    for (let x = 2; x <= 45; x += 2) {
      this.setPixel(x, LCD_FLOOR_Y, true);
    }
  }

  /** Blit a 32x24 sprite frame onto the framebuffer at the given offset. */
  blitSprite(frame: SpriteFrame, offsetX: number, offsetY: number): void {
    this.blitActiveChars(frame, offsetX, offsetY);
  }

  /** Blit a pixel overlay matrix clamped strictly inside [0..47, 0..33] above the LCD floor. */
  blitOverlay(matrix: readonly string[], x: number, y: number): void {
    if (matrix.length === 0 || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const h = matrix.length;
    let w = 0;
    for (const row of matrix) {
      if (row.length > w) w = row.length;
    }
    if (w === 0) return;

    const clampedX = Math.max(0, Math.min(this.width - w, Math.round(x) || 0));
    const clampedY = Math.max(0, Math.min(LCD_FLOOR_Y - h, Math.round(y) || 0));
    this.blitActiveChars(matrix, clampedX, clampedY);
  }

  /** Compose the full layered scene (floor, clamped pet sprite, and state overlay). */
  composeScene(input: ComposeSceneInput): void {
    this.clear();
    this.drawFloor();

    const anim = resolveStateAnimation(input.asset, input.state);
    const frames = anim.frames.length > 0 ? anim.frames : EMERGENCY_PET.states.idle.frames;
    const rawFrameIndex = Number.isFinite(input.frameIndex) ? Math.floor(input.frameIndex) : 0;
    const frameIndex = ((rawFrameIndex % frames.length) + frames.length) % frames.length;
    const frame = frames[frameIndex];

    const maxPetX = this.width - SPRITE_WIDTH;
    const rawOffsetX = Number.isFinite(input.walkOffsetX)
      ? Math.round(input.walkOffsetX) || 0
      : PET_CENTER_X;
    const petX = Math.max(0, Math.min(maxPetX, rawOffsetX));
    this.blitSprite(frame, petX, PET_BASE_Y);

    const nativeAnim = input.asset.states[input.state];
    const hasNativeState = Boolean(nativeAnim && nativeAnim.frames.length > 0);
    const shouldShowFrontFloorProp =
      input.showFrontFloorProp ?? (!hasNativeState || input.asset.id !== 'snoopy');
    const overlay = getOverlayPlacement(input.state, input.tick, input.subMode ?? 'dots');
    if (!overlay) return;

    if (overlay.placement === 'bubble') {
      const bx = petX + input.asset.bubbleOffset.dx;
      const by = PET_BASE_Y + input.asset.bubbleOffset.dy;
      this.blitOverlay(overlay.matrix, bx, by);
    } else if (shouldShowFrontFloorProp) {
      // Non-Snoopy sprites and idle-based fallbacks do not embed floor props inside sprite frames.
      this.blitOverlay(
        overlay.matrix,
        Math.max(0, petX - 2),
        LCD_FLOOR_Y - overlay.matrix.length
      );
    }
  }
}
