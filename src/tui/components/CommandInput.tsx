import { Box, Text, useInput, useStdin } from 'ink';
import React, { useEffect, useRef, useState } from 'react';

export interface CommandInputProps {
  placeholder?: string;
  onSubmit: (value: string) => void;
  onInputEnd?: () => void;
}

function stripControlChars(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
}

interface ChunkSplitResult {
  completedLines: string[];
  remainder: string;
  trailingCr: boolean;
}

/**
 * Split a chunk into complete lines while collapsing CRLF pairs split across
 * adjacent chunk boundaries (`\r` at end of chunk 1 + `\n` at start of chunk 2).
 */
function splitChunkLines(
  prefix: string,
  rawChunk: string,
  hadTrailingCr: boolean
): ChunkSplitResult {
  const normalized =
    hadTrailingCr && rawChunk.startsWith('\n') ? rawChunk.slice(1) : rawChunk;
  if (normalized.length === 0) {
    return { completedLines: [], remainder: prefix, trailingCr: false };
  }
  const trailingCr = normalized.endsWith('\r');
  const parts = (prefix + normalized).split(/\r\n|\r|\n/);
  const remainder = parts.pop() ?? '';
  return {
    completedLines: parts.map(stripControlChars),
    remainder: stripControlChars(remainder),
    trailingCr,
  };
}

/** Interactive single-line command/prompt input with piped non-TTY fallback support. */
export const CommandInput: React.FC<CommandInputProps> = ({
  placeholder = 'Digite /help ou prompt...',
  onSubmit,
  onInputEnd,
}) => {
  const [value, setValue] = useState('');
  const valueRef = useRef('');
  const pendingCrRef = useRef(false);
  const onSubmitRef = useRef(onSubmit);
  const onInputEndRef = useRef(onInputEnd);
  const { isRawModeSupported, stdin } = useStdin();
  const rawModeActive = Boolean(isRawModeSupported);

  onSubmitRef.current = onSubmit;
  onInputEndRef.current = onInputEnd;

  useInput(
    (input, key) => {
      if (key.return) {
        const current = valueRef.current;
        valueRef.current = '';
        pendingCrRef.current = true;
        setValue('');
        onSubmitRef.current(current);
        return;
      }

      if (key.backspace || key.delete) {
        pendingCrRef.current = false;
        const chars = [...valueRef.current];
        if (chars.length > 0) {
          const next = chars.slice(0, -1).join('');
          valueRef.current = next;
          setValue(next);
        }
        return;
      }

      if (key.ctrl || key.meta) {
        pendingCrRef.current = false;
        return;
      }

      if (input) {
        const split = splitChunkLines(valueRef.current, input, pendingCrRef.current);
        pendingCrRef.current = split.trailingCr;

        if (split.completedLines.length > 0) {
          valueRef.current = split.remainder;
          setValue(split.remainder);
          for (const line of split.completedLines) {
            onSubmitRef.current(line);
          }
          return;
        }

        if (split.remainder !== valueRef.current) {
          valueRef.current = split.remainder;
          setValue(split.remainder);
        }
      }
    },
    { isActive: rawModeActive }
  );

  // Fallback line reader when stdin is piped/non-TTY so headless runs do not fail on raw mode.
  useEffect(() => {
    if (rawModeActive) return;

    let pipeBuffer = '';
    let pipePendingCr = false;

    const onData = (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      const split = splitChunkLines(pipeBuffer, text, pipePendingCr);
      pipeBuffer = split.remainder;
      pipePendingCr = split.trailingCr;
      for (const line of split.completedLines) {
        onSubmitRef.current(line);
      }
    };

    const onEnd = () => {
      pipePendingCr = false;
      if (pipeBuffer.length > 0) {
        const remaining = pipeBuffer;
        pipeBuffer = '';
        onSubmitRef.current(remaining);
      }
      onInputEndRef.current?.();
    };

    stdin.setEncoding('utf8');
    stdin.on('data', onData);
    stdin.on('end', onEnd);
    stdin.resume();

    return () => {
      stdin.off('data', onData);
      stdin.off('end', onEnd);
      stdin.pause();
    };
  }, [rawModeActive, stdin]);

  return (
    <Box borderStyle="single" paddingX={1}>
      <Text>
        &gt; {value.length > 0 ? value : <Text dimColor>{placeholder}</Text>}
      </Text>
    </Box>
  );
};
