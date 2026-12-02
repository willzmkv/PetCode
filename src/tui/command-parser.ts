import { PetCodeConfigSchema, type PetCodeConfig } from '../contracts/config';
import type { CareAction } from '../contracts/events';
import { PET_SPECIES } from '../contracts/pet';

/** Discriminated union representing a parsed user TUI input line. */
export type ParsedCommand =
  | { kind: 'care'; action: CareAction }
  | { kind: 'sim'; subcommand: string; args: string[] }
  | { kind: 'meta'; command: 'help' | 'quit' | 'status' }
  | { kind: 'error'; message: string }
  | { kind: 'prompt'; text: string; charCount: number; attachedFiles: number };

type SimpleCareType = 'water' | 'bath' | 'play' | 'pet' | 'sleep' | 'wake' | 'heal';
type MetaCommandName = 'help' | 'quit' | 'status';

const SIMPLE_CARE_COMMANDS = new Map<string, SimpleCareType>([
  ['/water', 'water'],
  ['/bath', 'bath'],
  ['/play', 'play'],
  ['/pet', 'pet'],
  ['/sleep', 'sleep'],
  ['/wake', 'wake'],
  ['/heal', 'heal'],
]);

const META_COMMANDS = new Map<string, MetaCommandName>([
  ['/help', 'help'],
  ['/quit', 'quit'],
  ['/exit', 'quit'],
  ['/status', 'status'],
]);

type ConfigFieldValidator = (patch: Partial<PetCodeConfig>, value: number) => string | null;

const CONFIG_FIELDS = new Map<string, ConfigFieldValidator>([
  [
    'workHours',
    (patch, num) => {
      const rawMinutes = num * 60;
      if (rawMinutes < 1 || rawMinutes > 1440) {
        return 'workHours deve resultar entre 1 e 1440 minutos (ex: 0.5 a 24).';
      }
      const minutes = Math.round(rawMinutes);
      if (!PetCodeConfigSchema.shape.workDurationMinutes.safeParse(minutes).success) {
        return 'workHours inválido para workDurationMinutes (1..1440).';
      }
      patch.workDurationMinutes = minutes;
      return null;
    },
  ],
  [
    'workMinutes',
    (patch, num) => {
      if (!PetCodeConfigSchema.shape.workDurationMinutes.safeParse(num).success) {
        return 'workMinutes deve ser um inteiro entre 1 e 1440.';
      }
      patch.workDurationMinutes = num;
      return null;
    },
  ],
  [
    'tokenBudget',
    (patch, num) => {
      if (!PetCodeConfigSchema.shape.tokenBudget.safeParse(num).success) {
        return 'tokenBudget deve ser um inteiro >= 1000.';
      }
      patch.tokenBudget = num;
      return null;
    },
  ],
  [
    'exhaustionPct',
    (patch, num) => {
      if (!PetCodeConfigSchema.shape.exhaustionThresholdPct.safeParse(num).success) {
        return 'exhaustionPct deve ser um inteiro entre 10 e 99.';
      }
      patch.exhaustionThresholdPct = num;
      return null;
    },
  ],
  [
    'autonomySeconds',
    (patch, num) => {
      if (!PetCodeConfigSchema.shape.autonomyIdleSeconds.safeParse(num).success) {
        return 'autonomySeconds deve ser um inteiro entre 3 e 300.';
      }
      patch.autonomyIdleSeconds = num;
      return null;
    },
  ],
]);

const CONFIG_USAGE =
  'Use: /config workHours=8 workMinutes=480 tokenBudget=200000 exhaustionPct=85 autonomySeconds=10';
const SIM_USAGE =
  'Use: /sim <thinking|idea|read|write|exec|error|done|tokens|energy|workflow>';

function countAttachedFiles(text: string): number {
  return (text.match(/(?:^|\s)@\S+/g) ?? []).length;
}

function parseConfigTokens(tokens: string[]): ParsedCommand {
  if (tokens.length === 0) {
    return { kind: 'error', message: CONFIG_USAGE };
  }

  const patch: Partial<PetCodeConfig> = {};
  for (const token of tokens) {
    const eqIndex = token.indexOf('=');
    if (eqIndex <= 0 || eqIndex === token.length - 1 || token.indexOf('=', eqIndex + 1) !== -1) {
      return { kind: 'error', message: `Token inválido em /config: "${token}". Use chave=valor.` };
    }

    const key = token.slice(0, eqIndex);
    const rawValue = token.slice(eqIndex + 1);
    const validator = CONFIG_FIELDS.get(key);
    if (!validator) {
      return {
        kind: 'error',
        message: `Chave inválida em /config: "${key}". Chaves válidas: ${[...CONFIG_FIELDS.keys()].join(', ')}.`,
      };
    }

    const num = Number(rawValue);
    if (!Number.isFinite(num)) {
      return { kind: 'error', message: `Valor numérico inválido para ${key}: "${rawValue}".` };
    }

    const errorMessage = validator(patch, num);
    if (errorMessage) {
      return { kind: 'error', message: errorMessage };
    }
  }

  return { kind: 'care', action: { type: 'update_config', patch } };
}

/**
 * Parse a TUI input line into a structured care action, simulator command, meta command,
 * validation error, or plain-text agent prompt.
 */
export function parseCommandInput(raw: string): ParsedCommand {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { kind: 'error', message: 'Digite um comando ou prompt.' };
  }

  if (!trimmed.startsWith('/')) {
    return {
      kind: 'prompt',
      text: trimmed,
      charCount: trimmed.length,
      attachedFiles: countAttachedFiles(trimmed),
    };
  }

  const [rawHead, ...rest] = trimmed.split(/\s+/);
  const head = rawHead.toLowerCase();

  const simpleCare = SIMPLE_CARE_COMMANDS.get(head);
  if (simpleCare) {
    return { kind: 'care', action: { type: simpleCare } };
  }

  const meta = META_COMMANDS.get(head);
  if (meta) {
    return { kind: 'meta', command: meta };
  }

  switch (head) {
    case '/feed': {
      const body = trimmed.slice(rawHead.length).trim();
      return {
        kind: 'care',
        action: {
          type: 'feed',
          charCount: body.length,
          attachedFiles: countAttachedFiles(body),
          label: body,
        },
      };
    }
    case '/switch-pet': {
      const rawTarget = rest[0]?.toLowerCase();
      const target = PET_SPECIES.find((species) => species === rawTarget);
      if (rest.length !== 1 || !target) {
        return { kind: 'error', message: `Use: /switch-pet <${PET_SPECIES.join('|')}>` };
      }
      return { kind: 'care', action: { type: 'switch_pet', petId: target } };
    }
    case '/config':
      return parseConfigTokens(rest);
    case '/sim': {
      const sub = rest[0]?.toLowerCase();
      if (!sub) {
        return { kind: 'error', message: SIM_USAGE };
      }
      return { kind: 'sim', subcommand: sub, args: rest.slice(1) };
    }
    default:
      return { kind: 'error', message: `Comando desconhecido: ${head}. Digite /help.` };
  }
}
