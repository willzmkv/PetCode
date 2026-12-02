export type LayoutMode = 'sidebar' | 'topdock' | 'compact';

const DEFAULT_COLUMNS = 120;

/** Clamp a percentage value to a rounded integer within [0..100]. */
export function clampPercent(pct: number): number {
  if (!Number.isFinite(pct)) return 0;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

/** Determine the responsive Layout A mode from terminal column count. */
export function getLayoutMode(columns: number): LayoutMode {
  const safeCols = Number.isFinite(columns) ? columns : DEFAULT_COLUMNS;
  if (safeCols >= 105) return 'sidebar';
  if (safeCols >= 60) return 'topdock';
  return 'compact';
}

/** Render a fixed-width monochrome ASCII progress bar for a [0..100] percentage. */
export function formatBar(pct: number, width = 10): string {
  const safeWidth = Number.isFinite(width) ? Math.max(0, Math.floor(width)) : 10;
  if (safeWidth === 0) return '';
  const clamped = clampPercent(pct);
  const filled = Math.round((clamped / 100) * safeWidth);
  return '█'.repeat(filled) + '░'.repeat(safeWidth - filled);
}

/** Format a non-negative minute duration as a zero-padded `HHhMM` string. */
export function formatMinutes(totalMinutes: number): string {
  const mins = Number.isFinite(totalMinutes) ? Math.max(0, Math.round(totalMinutes)) : 0;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}h${String(m).padStart(2, '0')}`;
}
