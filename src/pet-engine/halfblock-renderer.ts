export interface ReadableFramebuffer {
  readonly width: number;
  readonly height: number;
  getPixel(x: number, y: number): boolean;
}

function pixelPairToHalfBlock(top: boolean, bottom: boolean): string {
  if (top && bottom) return '█';
  if (top) return '▀';
  if (bottom) return '▄';
  return ' ';
}

/**
 * Convert a 48x36 monochrome framebuffer into 18 lines of 48 Unicode Half-Block
 * characters with zero ANSI escape codes so terminal theme colors are inherited.
 */
export function renderHalfBlocks(fb: ReadableFramebuffer): string[] {
  const lines: string[] = [];
  for (let y = 0; y < fb.height; y += 2) {
    let row = '';
    for (let x = 0; x < fb.width; x++) {
      row += pixelPairToHalfBlock(fb.getPixel(x, y), fb.getPixel(x, y + 1));
    }
    lines.push(row);
  }
  return lines;
}
