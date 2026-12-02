import { Box, Text } from 'ink';
import React from 'react';
import type { PetSnapshot } from '../../contracts/events';
import { StatusBars } from './StatusBars';

export interface PetLcdPanelProps {
  snapshot: PetSnapshot;
  width?: number;
  flexShrink?: number;
  frameMarginY?: number;
  footerLines?: readonly string[];
}

/** Shared monochrome half-block LCD panel used by PetSidebar and TopDock. */
export const PetLcdPanel: React.FC<PetLcdPanelProps> = React.memo(
  ({ snapshot, width, flexShrink, frameMarginY = 0, footerLines }) => (
    <Box
      flexDirection="column"
      width={width}
      flexShrink={flexShrink}
      borderStyle="single"
      paddingX={1}
    >
      <Text bold>
        PET: {snapshot.petName.toUpperCase()} [{snapshot.stateLabel}]
      </Text>
      <Box flexDirection="column" marginY={frameMarginY}>
        {snapshot.frameAsciiLines.map((line, i) => (
          <Text key={i}>{line}</Text>
        ))}
      </Box>
      <StatusBars snapshot={snapshot} />
      {footerLines && footerLines.length > 0 && (
        <Box flexDirection="column" marginTop={1}>
          {footerLines.map((line, i) => (
            <Text key={i} dimColor>
              {line}
            </Text>
          ))}
        </Box>
      )}
    </Box>
  )
);
