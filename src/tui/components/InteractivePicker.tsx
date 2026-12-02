import { Box, Text, type Key } from 'ink';
import React from 'react';

export interface PickerOption {
  id: string;
  label: string;
  description: string;
  badge?: string;
}

export interface ListPickerProps {
  mode: 'list';
  title: string;
  subtitle?: string;
  options: readonly PickerOption[];
  selectedIndex: number;
  allowNumberShortcuts?: boolean;
  maxVisible?: number;
}

export interface TextPromptPickerProps {
  mode: 'text';
  title: string;
  subtitle?: string;
  value: string;
  placeholder?: string;
  secret?: boolean;
}

export type InteractivePickerProps = ListPickerProps | TextPromptPickerProps;

const DEFAULT_MAX_VISIBLE = 7;

export function stripPickerCtrl(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
}

/** Pure keyboard handler for list-mode `InteractivePicker`. */
export function processListPickerKey(options: {
  len: number;
  currentIndex: number;
  allowNumberShortcuts: boolean;
  input: string;
  key: Key;
}):
  | { type: 'move'; nextIndex: number }
  | { type: 'select'; index: number }
  | { type: 'cancel' }
  | { type: 'noop' } {
  const { len, currentIndex, allowNumberShortcuts, input, key } = options;
  if (key.escape) return { type: 'cancel' };
  if (len === 0) return { type: 'noop' };

  if (key.upArrow) {
    return { type: 'move', nextIndex: (currentIndex - 1 + len) % len };
  }
  if (key.downArrow) {
    return { type: 'move', nextIndex: (currentIndex + 1) % len };
  }
  if (key.return || key.tab) {
    return { type: 'select', index: Math.min(currentIndex, len - 1) };
  }
  if (allowNumberShortcuts && /^[1-9]$/.test(input)) {
    const idx = Number(input) - 1;
    if (idx >= 0 && idx < len) {
      return { type: 'select', index: idx };
    }
  }
  return { type: 'noop' };
}

/** Pure keyboard handler for text/secret-mode `InteractivePicker`. */
export function processTextPickerKey(options: {
  currentValue: string;
  allowEmpty: boolean;
  input: string;
  key: Key;
}):
  | { type: 'update'; nextValue: string }
  | { type: 'submit'; value: string }
  | { type: 'cancel' }
  | { type: 'noop' } {
  const { currentValue, allowEmpty, input, key } = options;
  if (key.escape) return { type: 'cancel' };
  if (key.return) {
    const trimmed = currentValue.trim();
    if (trimmed.length === 0 && !allowEmpty) return { type: 'noop' };
    return { type: 'submit', value: trimmed };
  }
  if (key.backspace || key.delete) {
    const chars = [...currentValue];
    if (chars.length === 0) return { type: 'noop' };
    return { type: 'update', nextValue: chars.slice(0, -1).join('') };
  }
  if (key.ctrl || key.meta) return { type: 'noop' };
  if (input) {
    const cleaned = stripPickerCtrl(input);
    if (cleaned) {
      return { type: 'update', nextValue: currentValue + cleaned };
    }
  }
  return { type: 'noop' };
}

/**
 * Monochrome keyboard-driven overlay picker rendered above CommandInput.
 * Controlled synchronously by the host so rapid keystrokes never race with passive React effects.
 */
export const InteractivePicker: React.FC<InteractivePickerProps> = (props) => {
  if (props.mode === 'text') {
    const displayed = props.secret ? '*'.repeat([...props.value].length) : props.value;
    return (
      <Box borderStyle="single" flexDirection="column" paddingX={1} marginBottom={1}>
        <Text bold wrap="truncate-end">
          {props.title}
        </Text>
        {props.subtitle && (
          <Text dimColor wrap="truncate-end">
            {props.subtitle}
          </Text>
        )}
        <Box marginTop={1}>
          {props.value.length === 0 ? (
            <Text>
              &gt; <Text bold>|</Text>
              <Text dimColor>{props.placeholder ?? 'Digite aqui...'}</Text>
            </Text>
          ) : (
            <Text>
              &gt; {displayed}
              <Text bold>|</Text>
            </Text>
          )}
        </Box>
        <Text dimColor wrap="truncate-end">
          [Enter] confirmar · [Esc] voltar
        </Text>
      </Box>
    );
  }

  const maxVis = Math.max(1, props.maxVisible ?? DEFAULT_MAX_VISIBLE);
  const safeSel = Math.max(0, Math.min(props.selectedIndex, Math.max(0, props.options.length - 1)));
  const winStart = Math.max(
    0,
    Math.min(safeSel - Math.floor(maxVis / 2), Math.max(0, props.options.length - maxVis))
  );
  const visible = props.options.slice(winStart, winStart + maxVis);
  const hidden = Math.max(0, props.options.length - visible.length);

  return (
    <Box borderStyle="single" flexDirection="column" paddingX={1} marginBottom={1}>
      <Text bold wrap="truncate-end">
        {props.title}
      </Text>
      {props.subtitle && (
        <Text dimColor wrap="truncate-end">
          {props.subtitle}
        </Text>
      )}
      <Box flexDirection="column" marginTop={1}>
        {visible.map((opt, i) => {
          const globalIdx = winStart + i;
          const isSelected = globalIdx === safeSel;
          const hotkey =
            props.allowNumberShortcuts !== false && globalIdx < 9 ? `[${globalIdx + 1}] ` : '';
          const badgePart = opt.badge ? `${opt.badge} ` : '';
          return (
            <Text key={opt.id} bold={isSelected} inverse={isSelected} wrap="truncate-end">
              {isSelected ? '▸ ' : '  '}
              {hotkey}
              {badgePart}
              {opt.label} — {opt.description}
            </Text>
          );
        })}
      </Box>
      <Text dimColor wrap="truncate-end">
        {safeSel + 1}/{props.options.length}
        {hidden > 0 ? ` (+${hidden})` : ''} · [↑↓] mover · [1-9] atalho · [Enter] confirmar ·
        [Esc] sair
      </Text>
    </Box>
  );
};
