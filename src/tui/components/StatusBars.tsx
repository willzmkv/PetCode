import { Box, Text } from 'ink';
import React from 'react';
import type { PetSnapshot } from '../../contracts/events';
import { clampPercent, formatBar, formatMinutes } from '../layout';

const formatPct = (pct: number): string => String(clampPercent(pct)).padStart(3);

/** Compact 4-line status display of pet vital needs, work timer, and token usage (<= 48 cols). */
export const StatusBars: React.FC<{ snapshot: PetSnapshot }> = React.memo(({ snapshot }) => {
  const { needs, workTimer, tokens } = snapshot;
  return (
    <Box flexDirection="column">
      <Text>
        ENERGIA [{formatBar(needs.energy)}] {formatPct(needs.energy)}% ({formatMinutes(workTimer.remainingMinutes)})
      </Text>
      <Text>
        FOME    [{formatBar(needs.hunger)}] {formatPct(needs.hunger)}%   HUMOR  [{formatBar(needs.mood, 6)}] {formatPct(needs.mood)}%
      </Text>
      <Text>
        HIGIENE [{formatBar(needs.hygiene)}] {formatPct(needs.hygiene)}%   SAUDE  [{formatBar(needs.health, 6)}] {formatPct(needs.health)}%
      </Text>
      <Text>
        HIDRAT  [{formatBar(needs.hydration)}] {formatPct(needs.hydration)}%   TOKENS [{formatBar(tokens.percentUsed, 6)}] {formatPct(tokens.percentUsed)}%
      </Text>
    </Box>
  );
});
