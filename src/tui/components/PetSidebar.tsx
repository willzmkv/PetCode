import { Box, Text } from 'ink';
import React from 'react';
import type { PetSnapshot } from '../../contracts/events';
import { StatusBars } from './StatusBars';

/** Fixed 52-column left sidebar displaying the monochrome half-block LCD, status bars, and hints. */
export const PetSidebar: React.FC<{ snapshot: PetSnapshot }> = React.memo(({ snapshot }) => {
  return (
    <Box flexDirection="column" flexShrink={0} width={52} borderStyle="single" paddingX={1}>
      <Text bold>
        PET: {snapshot.petName.toUpperCase()} [{snapshot.stateLabel}]
      </Text>
      <Box flexDirection="column" marginY={1}>
        {snapshot.frameAsciiLines.map((line, i) => (
          <Text key={i}>{line}</Text>
        ))}
      </Box>
      <StatusBars snapshot={snapshot} />
      <Box marginTop={1}>
        <Text dimColor>/feed /water /bath /play /pet /sleep /config /sim</Text>
      </Box>
    </Box>
  );
});
