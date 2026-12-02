import type { PetStateName } from '../contracts/pet';

export type OverlaySubMode = 'dots' | 'idea' | 'none';

export interface OverlayPlacement {
  matrix: string[];
  placement: 'bubble' | 'front_floor';
}

function makeThoughtBubble(dotCount: 1 | 2 | 3): string[] {
  const dots =
    dotCount === 1
      ? '#  ##          #'
      : dotCount === 2
        ? '#  ##  ##      #'
        : '#  ##  ##  ##  #';
  return [
    '   ##########   ',
    ' ##          ## ',
    '#              #',
    dots.padEnd(16, ' ').slice(0, 15) + '#',
    dots.padEnd(16, ' ').slice(0, 15) + '#',
    '#              #',
    ' ##          ## ',
    '   ##########   ',
    '     ##         ',
    '    ##          ',
    '   #            ',
  ];
}

const IDEA_BUBBLE = [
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
];

const SLEEP_Z_LOW = [
  '        ',
  '        ',
  ' ####   ',
  '   #    ',
  '  #     ',
  ' ####   ',
];

const SLEEP_Z_HIGH = [
  '   #### ',
  '     #  ',
  '    #   ',
  '   #### ',
  ' ###    ',
  ' ###    ',
];

const HEART_BUBBLE = [
  '  ##  ##  ',
  ' ######## ',
  ' ######## ',
  '  ######  ',
  '   ####   ',
  '    ##    ',
];

const BANG_ONE = [
  '  ##  ',
  '  ##  ',
  '  ##  ',
  '  ##  ',
  '      ',
  '  ##  ',
];

const BANG_TWO = [
  ' ##  ## ',
  ' ##  ## ',
  ' ##  ## ',
  ' ##  ## ',
  '        ',
  ' ##  ## ',
];

const SICK_DIZZY = [
  '  ####  ',
  ' #    # ',
  '   ## # ',
  ' #  #   ',
  '  ##    ',
];

const BOOK_PROP = [
  '########',
  '#  ##  #',
  '#  ##  #',
  '########',
];

const NOTEBOOK_PROP = [
  ' #######',
  ' # ### #',
  ' # ### #',
  '########',
];

const BOWL_PROP = [
  '        ',
  '########',
  ' ###### ',
  '  ####  ',
];

const CUP_PROP = [
  '  ####  ',
  '  #  ## ',
  '  ####  ',
  '  ####  ',
];

const BATH_BUBBLES = [
  ' #   ## ',
  '###  ## ',
  ' #    # ',
  '   ##   ',
];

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
    const phase = (Math.floor(safeTick / 2) % 3) + 1;
    return { matrix: makeThoughtBubble(phase as 1 | 2 | 3), placement: 'bubble' };
  }

  if (state === 'sleeping') {
    return { matrix: safeTick % 4 < 2 ? SLEEP_Z_LOW : SLEEP_Z_HIGH, placement: 'bubble' };
  }

  return STATIC_OVERLAYS[state] ?? null;
}
