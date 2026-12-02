import { Box, Text, useInput, useStdin, type Key } from 'ink';
import React, { useEffect, useRef, useState } from 'react';
import type { ProviderId } from '../../auth/types';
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
  onOpenModelPicker?: () => void;
  onInterceptKey?: (input: string, key: Key) => boolean;
  workspaceFiles?: readonly string[];
  skills?: readonly SkillEntry[];
  connectedProviders?: Partial<Record<ProviderId, boolean>>;
  statusHint?: string;
  disabled?: boolean;
  suggestionsEnabled?: boolean;
  maxVisibleSuggestions?: number;
  showDescriptions?: boolean;
}

const DEFAULT_MAX_VISIBLE_SUGGESTIONS = 6;
const MAX_COMMAND_HISTORY = 50;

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

function shouldRecordHistory(line: string, suggestionsEnabled: boolean): boolean {
  const trimmed = line.trim();
  if (!trimmed || !suggestionsEnabled) return false;
  // Never store inline API keys from `/auth login <provider> <secret>` inside history recall.
  if (/^\/auth\s+login\s+\S+\s+\S+/i.test(trimmed)) return false;
  return true;
}

/** Interactive single-line command/prompt input with visible caret, cursor editing, history, and autocomplete. */
export const CommandInput: React.FC<CommandInputProps> = ({
  placeholder = 'Digite /help ou prompt...',
  onSubmit,
  onInputEnd,
  onEscapeWhenIdle,
  onOpenModelPicker,
  onInterceptKey,
  workspaceFiles = [],
  skills = [],
  connectedProviders,
  statusHint,
  disabled = false,
  suggestionsEnabled = true,
  maxVisibleSuggestions = DEFAULT_MAX_VISIBLE_SUGGESTIONS,
  showDescriptions = true,
}) => {
  const [value, setValue] = useState('');
  const [cursor, setCursor] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [dismissedForValue, setDismissedForValue] = useState<string | null>(null);

  const valueRef = useRef('');
  const cursorRef = useRef(0);
  const selectedIndexRef = useRef(0);
  const dismissedForValueRef = useRef<string | null>(null);
  const pendingCrRef = useRef(false);
  const historyRef = useRef<string[]>([]);
  const historyIdxRef = useRef(-1);
  const draftBeforeHistoryRef = useRef('');

  const onSubmitRef = useRef(onSubmit);
  const onInputEndRef = useRef(onInputEnd);
  const onEscapeWhenIdleRef = useRef(onEscapeWhenIdle);
  const onOpenModelPickerRef = useRef(onOpenModelPicker);
  const onInterceptKeyRef = useRef(onInterceptKey);
  const workspaceFilesRef = useRef(workspaceFiles);
  const skillsRef = useRef(skills);
  const connectedProvidersRef = useRef(connectedProviders);
  const suggestionsEnabledRef = useRef(suggestionsEnabled);

  const { isRawModeSupported, stdin } = useStdin();
  const rawModeActive = Boolean(isRawModeSupported);

  onSubmitRef.current = onSubmit;
  onInputEndRef.current = onInputEnd;
  onEscapeWhenIdleRef.current = onEscapeWhenIdle;
  onOpenModelPickerRef.current = onOpenModelPicker;
  onInterceptKeyRef.current = onInterceptKey;
  workspaceFilesRef.current = workspaceFiles;
  skillsRef.current = skills;
  connectedProvidersRef.current = connectedProviders;
  suggestionsEnabledRef.current = suggestionsEnabled;

  const updateInputState = (nextValue: string, nextCursor = [...nextValue].length) => {
    const maxPos = [...nextValue].length;
    const clampedCursor = Math.max(0, Math.min(nextCursor, maxPos));
    valueRef.current = nextValue;
    cursorRef.current = clampedCursor;
    selectedIndexRef.current = 0;
    dismissedForValueRef.current = null;
    setValue(nextValue);
    setCursor(clampedCursor);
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
      skillsRef.current,
      connectedProvidersRef.current
    );
  };

  const commitSubmitted = (line: string) => {
    if (shouldRecordHistory(line, suggestionsEnabledRef.current)) {
      const hist = historyRef.current;
      if (hist[hist.length - 1] !== line) {
        hist.push(line);
        if (hist.length > MAX_COMMAND_HISTORY) {
          hist.shift();
        }
      }
    }
    historyIdxRef.current = -1;
    draftBeforeHistoryRef.current = '';
    onSubmitRef.current(line);
  };

  useInput(
    (input, key) => {
      if (onInterceptKeyRef.current?.(input, key)) {
        pendingCrRef.current = false;
        return;
      }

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

      if (key.leftArrow) {
        pendingCrRef.current = false;
        const nextPos = Math.max(0, cursorRef.current - 1);
        cursorRef.current = nextPos;
        setCursor(nextPos);
        return;
      }

      if (key.rightArrow) {
        pendingCrRef.current = false;
        const maxPos = [...valueRef.current].length;
        const nextPos = Math.min(maxPos, cursorRef.current + 1);
        cursorRef.current = nextPos;
        setCursor(nextPos);
        return;
      }

      if (key.upArrow) {
        pendingCrRef.current = false;
        const active = getActiveSuggestions(valueRef.current);
        if (active.length > 0) {
          const nextIdx = (selectedIndexRef.current - 1 + active.length) % active.length;
          selectedIndexRef.current = nextIdx;
          setSelectedIndex(nextIdx);
          return;
        }
        const hist = historyRef.current;
        if (hist.length > 0) {
          if (historyIdxRef.current === -1) {
            draftBeforeHistoryRef.current = valueRef.current;
            historyIdxRef.current = hist.length - 1;
          } else if (historyIdxRef.current > 0) {
            historyIdxRef.current -= 1;
          }
          updateInputState(hist[historyIdxRef.current]);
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
          return;
        }
        const hist = historyRef.current;
        if (historyIdxRef.current !== -1) {
          if (historyIdxRef.current < hist.length - 1) {
            historyIdxRef.current += 1;
            updateInputState(hist[historyIdxRef.current]);
          } else {
            historyIdxRef.current = -1;
            updateInputState(draftBeforeHistoryRef.current);
          }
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
            updateInputState('', 0);
            pendingCrRef.current = true;
            commitSubmitted(completed);
          } else {
            pendingCrRef.current = false;
            updateInputState(completed);
          }
          return;
        }

        const current = valueRef.current;
        updateInputState('', 0);
        pendingCrRef.current = true;
        commitSubmitted(current);
        return;
      }

      if (key.backspace || key.delete) {
        pendingCrRef.current = false;
        const chars = [...valueRef.current];
        const cur = Math.max(0, Math.min(cursorRef.current, chars.length));
        if (cur > 0) {
          const nextChars = [...chars.slice(0, cur - 1), ...chars.slice(cur)];
          updateInputState(nextChars.join(''), cur - 1);
        }
        return;
      }

      if (key.ctrl && input.toLowerCase() === 'p') {
        pendingCrRef.current = false;
        onOpenModelPickerRef.current?.();
        return;
      }

      if (key.ctrl || key.meta) {
        pendingCrRef.current = false;
        return;
      }

      if (input) {
        const hasLineBreak = /[\r\n]/.test(input);
        if (!hasLineBreak && !(pendingCrRef.current && input.startsWith('\n'))) {
          pendingCrRef.current = false;
          const inserted = [...stripControlChars(input)];
          if (inserted.length > 0) {
            const chars = [...valueRef.current];
            const cur = Math.max(0, Math.min(cursorRef.current, chars.length));
            const nextChars = [...chars.slice(0, cur), ...inserted, ...chars.slice(cur)];
            historyIdxRef.current = -1;
            updateInputState(nextChars.join(''), cur + inserted.length);
          }
          return;
        }

        const split = splitChunkLines(valueRef.current, input, pendingCrRef.current);
        pendingCrRef.current = split.trailingCr;

        if (split.completedLines.length > 0) {
          updateInputState(split.remainder);
          for (const line of split.completedLines) {
            commitSubmitted(line);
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
        commitSubmitted(line);
      }
    };

    const onEnd = () => {
      pipePendingCr = false;
      if (pipeBuffer.length > 0) {
        const remaining = pipeBuffer;
        pipeBuffer = '';
        commitSubmitted(remaining);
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
    rawModeActive && !disabled && suggestionsEnabled && dismissedForValue !== value
      ? getAutocompleteSuggestions(value, workspaceFiles, skills, connectedProviders)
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

  const chars = [...value];
  const safeCursor = Math.max(0, Math.min(cursor, chars.length));
  const beforeCursor = chars.slice(0, safeCursor).join('');
  const afterCursor = chars.slice(safeCursor).join('');

  const defaultHint =
    '[Enter] enviar · [/] comandos · [$] skills · [@] arquivos · [←→] cursor · [↑↓] histórico';
  const renderedHint =
    suggestions.length > 0
      ? `[↑↓] mover (${safeSelected + 1}/${suggestions.length}) · [Tab] completar · [Enter] usar · [Esc] fechar`
      : statusHint ?? defaultHint;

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
          <Text dimColor wrap="truncate-end">
            {hiddenCount > 0
              ? `(+${hiddenCount} ${hiddenCount === 1 ? 'opção' : 'opções'} · ${safeSelected + 1}/${suggestions.length})`
              : `${safeSelected + 1}/${suggestions.length} ${suggestions.length === 1 ? 'opção' : 'opções'}`}
          </Text>
        </Box>
      )}
      <Box borderStyle="single" paddingX={1}>
        {value.length === 0 ? (
          <Text>
            &gt; <Text bold>|</Text>
            <Text dimColor>{placeholder}</Text>
          </Text>
        ) : (
          <Text>
            &gt; {beforeCursor}
            <Text bold>|</Text>
            {afterCursor}
          </Text>
        )}
      </Box>
      {rawModeActive && (
        <Box paddingX={1}>
          <Text dimColor wrap="truncate-end">
            {renderedHint}
          </Text>
        </Box>
      )}
    </Box>
  );
};
