import { Box, Text } from 'ink';
import React from 'react';

const MAX_VISIBLE_LOGS = 18;

/** Scroll-capped event log stream displaying the most recent TUI activity messages. */
export const EventStream: React.FC<{ logs: string[] }> = ({ logs }) => {
  const visible = logs.slice(-MAX_VISIBLE_LOGS);
  return (
    <Box flexDirection="column" flexGrow={1} paddingX={1}>
      {visible.map((entry, idx) => (
        <Text key={`${idx}-${entry}`} wrap="wrap">
          {entry}
        </Text>
      ))}
    </Box>
  );
};
