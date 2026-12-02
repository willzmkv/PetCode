import type { PetStateName } from '../contracts/pet';

export type OverlaySubMode = 'dots' | 'idea' | 'none';

export interface OverlayPlacement {
  matrix: readonly string[];
  placement: 'bubble' | 'front_floor';
}

function makeThoughtBubble(dotsLine: string): readonly string[] {
  return [
    '   ##########   ',
    ' ##          ## ',
    '#              #',
    dotsLine,
    dotsLine,
    '#              #',
    ' ##          ## ',
    '   ##########   ',
    '     ##         ',
    '    ##          ',
    '   #            ',
  ] as const;
}

const THOUGHT_BUBBLES: readonly (readonly string[])[] = [
  makeThoughtBubble('#  ##          #'),
  makeThoughtBubble('#  ##  ##      #'),
  makeThoughtBubble('#  ##  ##  ##  #'),
] as const;

const IDEA_BUBBLE: readonly string[] = [
  '   ##########   ',
  ' ##    ##    ## ',
  '#     ####     #',
  '#    ##  ##    #',
  '#     ####     #',
  '#      ##      #',
  ' ##          ## ',
  '   ##########   ',
  '     ##         ',
  '    ##          ',
] as const;

const SLEEP_Z_LOW: readonly string[] = [
  '        ',
  '        ',
  ' ####   ',
  '   #    ',
  '  #     ',
  ' ####   ',
] as const;

const SLEEP_Z_HIGH: readonly string[] = [
  '   #### ',
  '     #  ',
  '    #   ',
  '   #### ',
  ' ###    ',
  ' ###    ',
] as const;

const HEART_BUBBLE: readonly string[] = [
  '  ##  ##  ',
  ' ######## ',
  ' ######## ',
  '  ######  ',
  '   ####   ',
  '    ##    ',
] as const;

const BANG_ONE: readonly string[] = [
  '  ##  ',
  '  ##  ',
  '  ##  ',
  '  ##  ',
  '      ',
  '  ##  ',
] as const;

const BANG_TWO: readonly string[] = [
  ' ##  ## ',
  ' ##  ## ',
  ' ##  ## ',
  ' ##  ## ',
  '        ',
  ' ##  ## ',
] as const;

const SICK_DIZZY: readonly string[] = [
  '  ####  ',
  ' #    # ',
  '   ## # ',
  ' #  #   ',
  '  ##    ',
] as const;

const BOOK_PROP: readonly string[] = [
  '########',
  '#  ##  #',
  '#  ##  #',
  '########',
] as const;

const NOTEBOOK_PROP: readonly string[] = [
  ' #######',
  ' # ### #',
  ' # ### #',
  '########',
] as const;

const BOWL_PROP: readonly string[] = [
  '        ',
  '########',
  ' ###### ',
  '  ####  ',
] as const;

const CUP_PROP: readonly string[] = [
  '  ####  ',
  '  #  ## ',
  '  ####  ',
  '  ####  ',
] as const;

const BATH_BUBBLES: readonly string[] = [
  ' #   ## ',
  '###  ## ',
  ' #    # ',
  '   ##   ',
] as const;

const STATIC_OVERLAYS: Partial<Record<PetStateName, OverlayPlacement>> = {
  interacting: { matrix: HEART_BUBBLE, placement: 'bubble' },
  startled: { matrix: BANG_ONE, placement: 'bubble' },
  surprised: { matrix: BANG_TWO, placement: 'bubble' },
  sick: { matrix: SICK_DIZZY, placement: 'bubble' },
  reading: { matrix: BOOK_PROP, placement: 'front_floor' },
  writing: { matrix: NOTEBOOK_PROP, placement: 'front_floor' },
  eating: { matrix: BOWL_PROP, placement: 'front_floor' },
  drinking: { matrix: CUP_PROP, placement: 'front_floor' },
  bathing: { matrix: BATH_BUBBLES, placement: 'bubble' },
};

/** Return the pixel matrix and placement target for a state's overlay at the given tick, or null. */
export function getOverlayPlacement(
  state: PetStateName,
  tick: number,
  subMode: OverlaySubMode = 'dots'
): OverlayPlacement | null {
  if (subMode === 'none') return null;

  const safeTick = Number.isFinite(tick) ? Math.max(0, Math.floor(tick)) : 0;

  if (state === 'thinking') {
    if (subMode === 'idea') return { matrix: IDEA_BUBBLE, placement: 'bubble' };
    const phaseIndex = Math.floor(safeTick / 2) % THOUGHT_BUBBLES.length;
    return { matrix: THOUGHT_BUBBLES[phaseIndex], placement: 'bubble' };
  }

  if (state === 'sleeping') {
    return { matrix: safeTick % 4 < 2 ? SLEEP_Z_LOW : SLEEP_Z_HIGH, placement: 'bubble' };
  }

  return STATIC_OVERLAYS[state] ?? null;
}
