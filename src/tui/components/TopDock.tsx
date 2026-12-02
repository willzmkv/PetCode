import React from 'react';
import type { PetSnapshot } from '../../contracts/events';
import { PetLcdPanel } from './PetLcdPanel';

/** Top-docked compact pet LCD and vital bars for medium-width terminals (60..104 cols). */
export const TopDock: React.FC<{ snapshot: PetSnapshot }> = React.memo(({ snapshot }) => (
  <PetLcdPanel snapshot={snapshot} />
));
