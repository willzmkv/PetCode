import { Box, Text } from 'ink';
import React from 'react';

/** Confirmation banner shown when token or energy exhaustion reaches its alert threshold. */
export const ExhaustionBanner: React.FC<{ message: string }> = ({ message }) => (
  <Box borderStyle="single" paddingX={1} marginBottom={1}>
    <Text bold>{message} [S/n]</Text>
  </Box>
);
