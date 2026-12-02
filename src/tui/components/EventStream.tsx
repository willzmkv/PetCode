import { Box, Text } from 'ink';
import React from 'react';

const MAX_VISIBLE_LOGS = 18;

/** Log entry carrying a monotonic unique ID for stable React keys across rolling windows. */
export interface LogEntry {
  id: number;
  text: string;
}

/** Scroll-capped event log stream displaying the most recent TUI activity messages. */
export const EventStream: React.FC<{ logs: ReadonlyArray<string | LogEntry> }> = ({ logs }) => {
  const visible = logs.slice(-MAX_VISIBLE_LOGS);
  return (
    <Box flexDirection="column" flexGrow={1} paddingX={1}>
      {visible.map((entry, idx) => {
        if (typeof entry === 'string') {
          return (
            <Text key={`${idx}-${entry}`} wrap="wrap">
              {entry}
            </Text>
          );
        }
        return (
          <Text key={entry.id} wrap="wrap">
            {entry.text}
          </Text>
        );
      })}
    </Box>
  );
};
