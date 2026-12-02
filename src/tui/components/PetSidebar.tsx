import React from 'react';
import type { PetSnapshot } from '../../contracts/events';
import { PetLcdPanel } from './PetLcdPanel';

const SIDEBAR_HINTS = [
  '/feed /water /bath /play /pet /sleep /wake /heal',
  '/switch-pet /config /sim /status /help /quit',
  '/auth /model /skills /compact /resume ($skill)',
] as const;

/** Fixed 52-column left sidebar displaying the monochrome half-block LCD, status bars, and hints. */
export const PetSidebar: React.FC<{ snapshot: PetSnapshot }> = React.memo(({ snapshot }) => (
  <PetLcdPanel
    snapshot={snapshot}
    width={52}
    flexShrink={0}
    frameMarginY={1}
    footerLines={SIDEBAR_HINTS}
  />
));
