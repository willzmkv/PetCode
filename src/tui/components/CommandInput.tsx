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

/** Interactive single-line command/prompt input with piped non-TTY fallback support. */
export const CommandInput: React.FC<CommandInputProps> = ({
  placeholder = 'Digite /help ou prompt...',
  onSubmit,
  onInputEnd,
}) => {
  const [value, setValue] = useState('');
  const valueRef = useRef('');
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
        setValue('');
        onSubmitRef.current(current);
        return;
      }

      if (key.backspace || key.delete) {
        const chars = [...valueRef.current];
        if (chars.length > 0) {
          const next = chars.slice(0, -1).join('');
          valueRef.current = next;
          setValue(next);
        }
        return;
      }

      if (!key.ctrl && !key.meta && input) {
        const parts = input.split(/\r\n|\r|\n/);
        for (let i = 0; i < parts.length - 1; i += 1) {
          const line = valueRef.current + stripControlChars(parts[i]);
          valueRef.current = '';
          setValue('');
          onSubmitRef.current(line);
        }
        const tail = stripControlChars(parts[parts.length - 1]);
        if (tail.length > 0) {
          const next = valueRef.current + tail;
          valueRef.current = next;
          setValue(next);
        }
      }
    },
    { isActive: rawModeActive }
  );

  // Fallback line reader when stdin is piped/non-TTY so headless runs do not fail on raw mode.
  useEffect(() => {
    if (rawModeActive) return;

    let pipeBuffer = '';
    const onData = (chunk: Buffer | string) => {
      pipeBuffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      const lines = pipeBuffer.split(/\r\n|\r|\n/);
      pipeBuffer = lines.pop() ?? '';
      for (const line of lines) {
        onSubmitRef.current(stripControlChars(line));
      }
    };

    const onEnd = () => {
      if (pipeBuffer.length > 0) {
        const remaining = stripControlChars(pipeBuffer);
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
