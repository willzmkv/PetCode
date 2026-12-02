import { Box, Text } from 'ink';
import React from 'react';
import type { PetSnapshot } from '../../contracts/events';
import { StatusBars } from './StatusBars';

/** Top-docked compact pet LCD and vital bars for medium-width terminals (60..104 cols). */
export const TopDock: React.FC<{ snapshot: PetSnapshot }> = React.memo(({ snapshot }) => {
  return (
    <Box flexDirection="column" borderStyle="single" paddingX={1}>
      <Text bold>
        PET: {snapshot.petName.toUpperCase()} [{snapshot.stateLabel}]
      </Text>
      <Box flexDirection="column">
        {snapshot.frameAsciiLines.map((line, i) => (
          <Text key={i}>{line}</Text>
        ))}
      </Box>
      <StatusBars snapshot={snapshot} />
    </Box>
  );
});
