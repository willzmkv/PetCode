import { Box, Text, useInput, useStdin } from 'ink';
import React, { useEffect, useRef, useState } from 'react';
import type { SkillEntry } from '../../skills/types';
import {
  applyAutocompleteSuggestion,
  getAutocompleteSuggestions,
  type AutocompleteSuggestion,
} from '../autocomplete';

export interface CommandInputProps {
  placeholder?: string;
  onSubmit: (value: string) => void;
  onInputEnd?: () => void;
  onEscapeWhenIdle?: () => void;
  workspaceFiles?: readonly string[];
  skills?: readonly SkillEntry[];
  suggestionsEnabled?: boolean;
  maxVisibleSuggestions?: number;
  showDescriptions?: boolean;
}

const DEFAULT_MAX_VISIBLE_SUGGESTIONS = 6;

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

/** Interactive single-line command/prompt input with monochrome autocomplete and piped non-TTY support. */
export const CommandInput: React.FC<CommandInputProps> = ({
  placeholder = 'Digite /help ou prompt...',
  onSubmit,
  onInputEnd,
  onEscapeWhenIdle,
  workspaceFiles = [],
  skills = [],
  suggestionsEnabled = true,
  maxVisibleSuggestions = DEFAULT_MAX_VISIBLE_SUGGESTIONS,
  showDescriptions = true,
}) => {
  const [value, setValue] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [dismissedForValue, setDismissedForValue] = useState<string | null>(null);

  const valueRef = useRef('');
  const selectedIndexRef = useRef(0);
  const dismissedForValueRef = useRef<string | null>(null);
  const pendingCrRef = useRef(false);
  const onSubmitRef = useRef(onSubmit);
  const onInputEndRef = useRef(onInputEnd);
  const onEscapeWhenIdleRef = useRef(onEscapeWhenIdle);
  const workspaceFilesRef = useRef(workspaceFiles);
  const skillsRef = useRef(skills);
  const suggestionsEnabledRef = useRef(suggestionsEnabled);

  const { isRawModeSupported, stdin } = useStdin();
  const rawModeActive = Boolean(isRawModeSupported);

  onSubmitRef.current = onSubmit;
  onInputEndRef.current = onInputEnd;
  onEscapeWhenIdleRef.current = onEscapeWhenIdle;
  workspaceFilesRef.current = workspaceFiles;
  skillsRef.current = skills;
  suggestionsEnabledRef.current = suggestionsEnabled;

  const updateInputState = (nextValue: string) => {
    valueRef.current = nextValue;
    selectedIndexRef.current = 0;
    dismissedForValueRef.current = null;
    setValue(nextValue);
    setSelectedIndex(0);
    setDismissedForValue(null);
  };

  const getActiveSuggestions = (currentValue: string): AutocompleteSuggestion[] => {
    if (
      !rawModeActive ||
      !suggestionsEnabledRef.current ||
      dismissedForValueRef.current === currentValue
    ) {
      return [];
    }
    return getAutocompleteSuggestions(
      currentValue,
      workspaceFilesRef.current,
      skillsRef.current
    );
  };

  useInput(
    (input, key) => {
      if (key.escape) {
        pendingCrRef.current = false;
        const active = getActiveSuggestions(valueRef.current);
        if (active.length > 0) {
          dismissedForValueRef.current = valueRef.current;
          setDismissedForValue(valueRef.current);
        } else {
          onEscapeWhenIdleRef.current?.();
        }
        return;
      }

      if (key.upArrow) {
        pendingCrRef.current = false;
        const active = getActiveSuggestions(valueRef.current);
        if (active.length > 0) {
          const nextIdx = (selectedIndexRef.current - 1 + active.length) % active.length;
          selectedIndexRef.current = nextIdx;
          setSelectedIndex(nextIdx);
        }
        return;
      }

      if (key.downArrow) {
        pendingCrRef.current = false;
        const active = getActiveSuggestions(valueRef.current);
        if (active.length > 0) {
          const nextIdx = (selectedIndexRef.current + 1) % active.length;
          selectedIndexRef.current = nextIdx;
          setSelectedIndex(nextIdx);
        }
        return;
      }

      if (key.tab) {
        pendingCrRef.current = false;
        const active = getActiveSuggestions(valueRef.current);
        if (active.length > 0) {
          const safeIdx = Math.min(selectedIndexRef.current, active.length - 1);
          const next = applyAutocompleteSuggestion(valueRef.current, active[safeIdx]);
          updateInputState(next);
        }
        return;
      }

      if (key.return) {
        const active = getActiveSuggestions(valueRef.current);
        if (active.length > 0) {
          const safeIdx = Math.min(selectedIndexRef.current, active.length - 1);
          const selected = active[safeIdx];
          const completed = applyAutocompleteSuggestion(valueRef.current, selected);
          if (selected.autoSubmitOnEnter) {
            updateInputState('');
            pendingCrRef.current = true;
            onSubmitRef.current(completed);
          } else {
            pendingCrRef.current = false;
            updateInputState(completed);
          }
          return;
        }

        const current = valueRef.current;
        updateInputState('');
        pendingCrRef.current = true;
        onSubmitRef.current(current);
        return;
      }

      if (key.backspace || key.delete) {
        pendingCrRef.current = false;
        const chars = [...valueRef.current];
        if (chars.length > 0) {
          updateInputState(chars.slice(0, -1).join(''));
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
          updateInputState(split.remainder);
          for (const line of split.completedLines) {
            onSubmitRef.current(line);
          }
          return;
        }

        if (split.remainder !== valueRef.current) {
          updateInputState(split.remainder);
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

  const suggestions =
    rawModeActive && suggestionsEnabled && dismissedForValue !== value
      ? getAutocompleteSuggestions(value, workspaceFiles, skills)
      : [];
  const maxVisible = Math.max(1, maxVisibleSuggestions);
  const safeSelected =
    suggestions.length > 0 ? Math.min(selectedIndex, suggestions.length - 1) : 0;
  const windowStart = Math.max(
    0,
    Math.min(
      safeSelected - Math.floor(maxVisible / 2),
      Math.max(0, suggestions.length - maxVisible)
    )
  );
  const visibleSuggestions = suggestions.slice(windowStart, windowStart + maxVisible);
  const hiddenCount = Math.max(0, suggestions.length - visibleSuggestions.length);

  return (
    <Box flexDirection="column">
      {visibleSuggestions.length > 0 && (
        <Box borderStyle="single" flexDirection="column" paddingX={1}>
          {visibleSuggestions.map((item, idx) => {
            const globalIndex = windowStart + idx;
            const isSelected = globalIndex === safeSelected;
            return (
              <Text
                key={item.id}
                bold={isSelected}
                inverse={isSelected}
                wrap="truncate-end"
              >
                {isSelected ? '▸ ' : '  '}
                {item.label}
                {showDescriptions ? ` — ${item.description}` : ''}
              </Text>
            );
          })}
          {hiddenCount > 0 && (
            <Text dimColor>
              (+{hiddenCount} {hiddenCount === 1 ? 'opção' : 'opções'} · ↑↓ Tab/Enter Esc)
            </Text>
          )}
        </Box>
      )}
      <Box borderStyle="single" paddingX={1}>
        <Text>
          &gt; {value.length > 0 ? value : <Text dimColor>{placeholder}</Text>}
        </Text>
      </Box>
    </Box>
  );
};
