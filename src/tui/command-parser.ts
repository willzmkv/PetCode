import type { z } from 'zod';
import { PetCodeConfigSchema, type PetCodeConfig } from '../contracts/config';
import type { CareAction } from '../contracts/events';
import { PET_SPECIES } from '../contracts/pet';
import { SIM_SUBCOMMANDS } from '../simulator/agent-simulator';

/** Discriminated union representing a parsed user TUI input line. */
export type ParsedCommand =
  | { kind: 'care'; action: CareAction }
  | { kind: 'sim'; subcommand: string; args: string[] }
  | { kind: 'meta'; command: 'help' | 'quit' | 'status' }
  | {
      kind: 'auth';
      subcommand: 'status' | 'login' | 'logout';
      provider?: string;
      credential?: string;
    }
  | { kind: 'model'; spec?: string }
  | {
      kind: 'skills';
      subcommand: 'list' | 'add' | 'enable' | 'disable' | 'reload';
      arg?: string;
    }
  | { kind: 'skill'; name: string; prompt?: string }
  | { kind: 'compact' }
  | { kind: 'resume'; filePath?: string }
  | { kind: 'abort' }
  | { kind: 'error'; message: string }
  | { kind: 'prompt'; text: string; charCount: number; attachedFiles: number };

type SimpleCareType = 'water' | 'bath' | 'play' | 'pet' | 'sleep' | 'wake' | 'heal';
type MetaCommandName = 'help' | 'quit' | 'status';
type NumericConfigField =
  | 'workDurationMinutes'
  | 'tokenBudget'
  | 'exhaustionThresholdPct'
  | 'autonomyIdleSeconds';

export interface CommandSpec {
  name: string;
  takesArgs: boolean;
  description: string;
  sampleArg?: string;
}

export interface ConfigFieldSpec {
  key: string;
  field: NumericConfigField;
  description: string;
}

interface ConfigFieldDescriptor {
  field: NumericConfigField;
  schema: z.ZodType<number>;
  description: string;
  errorMessage: string;
  precheck?: (num: number) => string | null;
  transform?: (num: number) => number;
}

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

const CONFIG_FIELDS = new Map<string, ConfigFieldDescriptor>([
  [
    'workHours',
    {
      field: 'workDurationMinutes',
      schema: PetCodeConfigSchema.shape.workDurationMinutes,
      description: 'Duração do turno em horas (ex: 8)',
      errorMessage: 'workHours inválido para workDurationMinutes (1..1440).',
      precheck: (num) => {
        const rawMinutes = num * 60;
        return rawMinutes < 1 || rawMinutes > 1440
          ? 'workHours deve resultar entre 1 e 1440 minutos (ex: 0.5 a 24).'
          : null;
      },
      transform: (num) => Math.round(num * 60),
    },
  ],
  [
    'workMinutes',
    {
      field: 'workDurationMinutes',
      schema: PetCodeConfigSchema.shape.workDurationMinutes,
      description: 'Duração do turno em minutos (1..1440)',
      errorMessage: 'workMinutes deve ser um inteiro entre 1 e 1440.',
    },
  ],
  [
    'tokenBudget',
    {
      field: 'tokenBudget',
      schema: PetCodeConfigSchema.shape.tokenBudget,
      description: 'Orçamento de tokens (>= 1000)',
      errorMessage: 'tokenBudget deve ser um inteiro >= 1000.',
    },
  ],
  [
    'exhaustionPct',
    {
      field: 'exhaustionThresholdPct',
      schema: PetCodeConfigSchema.shape.exhaustionThresholdPct,
      description: 'Alerta de exaustão em % (10..99)',
      errorMessage: 'exhaustionPct deve ser um inteiro entre 10 e 99.',
    },
  ],
  [
    'autonomySeconds',
    {
      field: 'autonomyIdleSeconds',
      schema: PetCodeConfigSchema.shape.autonomyIdleSeconds,
      description: 'Tempo ocioso para autonomia (3..300s)',
      errorMessage: 'autonomySeconds deve ser um inteiro entre 3 e 300.',
    },
  ],
]);

/** Canonical command catalog shared between parser and interactive autocomplete. */
export const COMMAND_SPECS: readonly CommandSpec[] = [
  { name: '/feed', takesArgs: true, description: 'Alimentar pet com texto ou @arquivo', sampleArg: '@src/index.ts' },
  { name: '/water', takesArgs: false, description: 'Dar água (+hidratação)' },
  { name: '/bath', takesArgs: false, description: 'Dar banho (+higiene 100%)' },
  { name: '/play', takesArgs: false, description: 'Brincar (+humor)' },
  { name: '/pet', takesArgs: false, description: 'Fazer carinho (+humor)' },
  { name: '/sleep', takesArgs: false, description: 'Colocar pet para dormir' },
  { name: '/wake', takesArgs: false, description: 'Acordar pet / iniciar novo turno' },
  { name: '/heal', takesArgs: false, description: 'Medicar pet (+saúde)' },
  { name: '/switch-pet', takesArgs: true, description: 'Trocar espécie do pet', sampleArg: 'snoopy' },
  { name: '/config', takesArgs: true, description: 'Ajustar turno, tokens e autonomia', sampleArg: 'workHours=8' },
  { name: '/auth', takesArgs: false, description: 'Login oficial OAuth/CLI e status' },
  { name: '/model', takesArgs: false, description: 'Alternar provedor/modelo ativo' },
  { name: '/skills', takesArgs: false, description: 'Listar ou gerenciar skills (add/enable/disable)' },
  { name: '/skill', takesArgs: true, description: 'Executar tarefa com uma skill', sampleArg: 'brainstorming' },
  { name: '/compact', takesArgs: false, description: 'Dar banho e compactar histórico via LLM' },
  { name: '/resume', takesArgs: false, description: 'Retomar sessão salva (.md)' },
  { name: '/abort', takesArgs: false, description: 'Cancelar execução atual do agente' },
  { name: '/sim', takesArgs: true, description: 'Simular eventos de agente', sampleArg: 'thinking' },
  { name: '/status', takesArgs: false, description: 'Exibir resumo atual do pet' },
  { name: '/help', takesArgs: false, description: 'Listar comandos disponíveis' },
  { name: '/quit', takesArgs: false, description: 'Salvar estado e sair' },
  { name: '/exit', takesArgs: false, description: 'Sair do PetCode' },
];

/** Canonical `/config` field specs derived from CONFIG_FIELDS. */
export const CONFIG_FIELD_SPECS: readonly ConfigFieldSpec[] = [...CONFIG_FIELDS.entries()].map(
  ([key, desc]) => ({
    key,
    field: desc.field,
    description: desc.description,
  })
);

const CONFIG_USAGE =
  'Use: /config workHours=8 workMinutes=480 tokenBudget=200000 exhaustionPct=85 autonomySeconds=10';
const SIM_USAGE = `Use: /sim <${SIM_SUBCOMMANDS.join('|')}>`;

type TokenizeResult = { ok: true; tokens: string[] } | { ok: false; error: string };

/** Split structured command arguments while preserving quoted substrings and escaped spaces/quotes. */
function tokenizeArgs(rawArgs: string): TokenizeResult {
  const tokens: string[] = [];
  let current = '';
  let hasToken = false;
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < rawArgs.length; i += 1) {
    const ch = rawArgs[i];

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === '\\' && i + 1 < rawArgs.length) {
        const next = rawArgs[i + 1];
        if (next === '"' || next === '\\') {
          current += next;
          i += 1;
          continue;
        }
      }
      if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (ch === '\\' && i + 1 < rawArgs.length) {
      const next = rawArgs[i + 1];
      if (next === '\\' || next === '"' || next === "'" || /\s/.test(next)) {
        current += next;
        hasToken = true;
        i += 1;
        continue;
      }
    }

    current += ch;
    hasToken = true;
  }

  if (quote !== null) {
    return { ok: false, error: 'Aspas não fechadas no comando.' };
  }

  if (hasToken) {
    tokens.push(current);
  }

  return { ok: true, tokens };
}

function countAttachedFiles(text: string): number {
  return (text.match(/(?:^|\s)@\S+/g) ?? []).length;
}

function isBareFilePath(text: string): boolean {
  return !/\s/.test(text) && (/[\\/]/.test(text) || /\.[a-zA-Z0-9]{1,8}$/.test(text));
}

function parseConfigTokens(tokens: string[]): ParsedCommand {
  if (tokens.length === 0) {
    return { kind: 'error', message: CONFIG_USAGE };
  }

  const patch: Partial<PetCodeConfig> = {};
  const seenFields = new Map<NumericConfigField, string>();

  for (const token of tokens) {
    const eqIndex = token.indexOf('=');
    if (eqIndex <= 0 || eqIndex === token.length - 1 || token.indexOf('=', eqIndex + 1) !== -1) {
      return { kind: 'error', message: `Token inválido em /config: "${token}". Use chave=valor.` };
    }

    const key = token.slice(0, eqIndex);
    const rawValue = token.slice(eqIndex + 1);
    const descriptor = CONFIG_FIELDS.get(key);
    if (!descriptor) {
      return {
        kind: 'error',
        message: `Chave inválida em /config: "${key}". Chaves válidas: ${[...CONFIG_FIELDS.keys()].join(', ')}.`,
      };
    }

    const previousKey = seenFields.get(descriptor.field);
    if (previousKey !== undefined) {
      return {
        kind: 'error',
        message: `Campo duplicado ou conflitante em /config: "${previousKey}" e "${key}" alteram ${descriptor.field}.`,
      };
    }
    seenFields.set(descriptor.field, key);

    const num = Number(rawValue);
    if (!Number.isFinite(num)) {
      return { kind: 'error', message: `Valor numérico inválido para ${key}: "${rawValue}".` };
    }

    if (descriptor.precheck) {
      const precheckError = descriptor.precheck(num);
      if (precheckError) {
        return { kind: 'error', message: precheckError };
      }
    }

    const candidate = descriptor.transform ? descriptor.transform(num) : num;
    if (!descriptor.schema.safeParse(candidate).success) {
      return { kind: 'error', message: descriptor.errorMessage };
    }

    patch[descriptor.field] = candidate;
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

  const firstSpaceIdx = trimmed.search(/\s/);
  const rawHead = firstSpaceIdx === -1 ? trimmed : trimmed.slice(0, firstSpaceIdx);
  const rawBody = firstSpaceIdx === -1 ? '' : trimmed.slice(firstSpaceIdx).trim();
  const head = rawHead.toLowerCase();

  const simpleCare = SIMPLE_CARE_COMMANDS.get(head);
  if (simpleCare) {
    if (rawBody.length > 0) {
      return { kind: 'error', message: `O comando ${head} não aceita argumentos.` };
    }
    return { kind: 'care', action: { type: simpleCare } };
  }

  const meta = META_COMMANDS.get(head);
  if (meta) {
    if (rawBody.length > 0) {
      return { kind: 'error', message: `O comando ${head} não aceita argumentos.` };
    }
    return { kind: 'meta', command: meta };
  }

  switch (head) {
    case '/feed': {
      const explicitAtFiles = countAttachedFiles(rawBody);
      const attachedFiles =
        explicitAtFiles > 0 ? explicitAtFiles : isBareFilePath(rawBody) ? 1 : 0;
      return {
        kind: 'care',
        action: {
          type: 'feed',
          charCount: rawBody.length,
          attachedFiles,
          label: rawBody,
        },
      };
    }
    case '/switch-pet': {
      const tokenized = tokenizeArgs(rawBody);
      if (!tokenized.ok) {
        return { kind: 'error', message: tokenized.error };
      }
      const rawTarget = tokenized.tokens[0]?.toLowerCase();
      const target = PET_SPECIES.find((species) => species === rawTarget);
      if (tokenized.tokens.length !== 1 || !target) {
        return { kind: 'error', message: `Use: /switch-pet <${PET_SPECIES.join('|')}>` };
      }
      return { kind: 'care', action: { type: 'switch_pet', petId: target } };
    }
    case '/config': {
      const tokenized = tokenizeArgs(rawBody);
      if (!tokenized.ok) {
        return { kind: 'error', message: tokenized.error };
      }
      return parseConfigTokens(tokenized.tokens);
    }
    case '/sim': {
      const tokenized = tokenizeArgs(rawBody);
      if (!tokenized.ok) {
        return { kind: 'error', message: tokenized.error };
      }
      const sub = tokenized.tokens[0]?.toLowerCase();
      if (!sub) {
        return { kind: 'error', message: SIM_USAGE };
      }
      return { kind: 'sim', subcommand: sub, args: tokenized.tokens.slice(1) };
    }
    case '/auth': {
      const tokenized = tokenizeArgs(rawBody);
      if (!tokenized.ok) {
        return { kind: 'error', message: tokenized.error };
      }
      const sub = (tokenized.tokens[0] ?? 'status').toLowerCase();
      if (sub === 'status') {
        if (tokenized.tokens.length > 1) {
          return { kind: 'error', message: 'Use: /auth status' };
        }
        return { kind: 'auth', subcommand: 'status' };
      }
      if (sub === 'login') {
        const provider = tokenized.tokens[1];
        if (!provider) {
          return { kind: 'error', message: 'Use: /auth login <provedor> [credencial-ou-json]' };
        }
        const cred = tokenized.tokens.slice(2).join(' ').trim();
        return {
          kind: 'auth',
          subcommand: 'login',
          provider,
          ...(cred ? { credential: cred } : {}),
        };
      }
      if (sub === 'logout') {
        const provider = tokenized.tokens[1];
        if (!provider || tokenized.tokens.length > 2) {
          return { kind: 'error', message: 'Use: /auth logout <provedor>' };
        }
        return { kind: 'auth', subcommand: 'logout', provider };
      }
      return {
        kind: 'error',
        message: 'Use: /auth [status | login <provedor> [credencial] | logout <provedor>]',
      };
    }
    case '/model': {
      return rawBody ? { kind: 'model', spec: rawBody } : { kind: 'model' };
    }
    case '/skills': {
      const tokenized = tokenizeArgs(rawBody);
      if (!tokenized.ok) {
        return { kind: 'error', message: tokenized.error };
      }
      const sub = (tokenized.tokens[0] ?? 'list').toLowerCase();
      if (sub === 'list') {
        const filter = tokenized.tokens.slice(1).join(' ').trim();
        return { kind: 'skills', subcommand: 'list', ...(filter ? { arg: filter } : {}) };
      }
      if (sub === 'reload') {
        if (tokenized.tokens.length > 1) {
          return { kind: 'error', message: 'Use: /skills reload' };
        }
        return { kind: 'skills', subcommand: 'reload' };
      }
      if (sub === 'add' || sub === 'enable' || sub === 'disable') {
        const arg = tokenized.tokens.slice(1).join(' ').trim();
        if (!arg) {
          return { kind: 'error', message: `Use: /skills ${sub} <nome-ou-caminho>` };
        }
        return { kind: 'skills', subcommand: sub, arg };
      }
      return {
        kind: 'error',
        message: 'Use: /skills [list [filtro] | add <caminho> | enable <nome> | disable <nome> | reload]',
      };
    }
    case '/skill': {
      if (!rawBody) {
        return { kind: 'error', message: 'Use: /skill <nome> [prompt]' };
      }
      const firstWs = rawBody.search(/\s/);
      const name = (firstWs === -1 ? rawBody : rawBody.slice(0, firstWs)).replace(/^\$/, '');
      const prompt = firstWs === -1 ? '' : rawBody.slice(firstWs).trim();
      if (!name) {
        return { kind: 'error', message: 'Use: /skill <nome> [prompt]' };
      }
      return {
        kind: 'skill',
        name,
        ...(prompt ? { prompt } : {}),
      };
    }
    case '/compact': {
      if (rawBody.length > 0) {
        return { kind: 'error', message: 'O comando /compact não aceita argumentos.' };
      }
      return { kind: 'compact' };
    }
    case '/abort': {
      if (rawBody.length > 0) {
        return { kind: 'error', message: 'O comando /abort não aceita argumentos.' };
      }
      return { kind: 'abort' };
    }
    case '/resume': {
      if (!rawBody) {
        return { kind: 'resume' };
      }
      const tokenized = tokenizeArgs(rawBody);
      if (!tokenized.ok) {
        return { kind: 'error', message: tokenized.error };
      }
      if (tokenized.tokens.length > 1) {
        return { kind: 'error', message: 'Use: /resume [caminho/do/handoff.md]' };
      }
      return { kind: 'resume', filePath: tokenized.tokens[0] };
    }
    default:
      return { kind: 'error', message: `Comando desconhecido: ${head}. Digite /help.` };
  }
}
