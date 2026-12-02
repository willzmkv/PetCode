import { PET_SPECIES } from '../contracts/pet';
import { SIM_SUBCOMMANDS } from '../simulator/agent-simulator';
import { COMMAND_SPECS, CONFIG_FIELD_SPECS } from './command-parser';

export type AutocompleteCategory = 'command' | 'arg' | 'config' | 'file';

export interface AutocompleteSuggestion {
  id: string;
  label: string;
  insertText: string;
  description: string;
  category: AutocompleteCategory;
  autoSubmitOnEnter: boolean;
}

interface SimSubcommandSpec {
  name: (typeof SIM_SUBCOMMANDS)[number];
  takesArgs: boolean;
  description: string;
}

const SIM_SUBCOMMAND_META: Record<
  (typeof SIM_SUBCOMMANDS)[number],
  { takesArgs: boolean; description: string }
> = {
  thinking: { takesArgs: false, description: 'Nuvem de pensamento (...)' },
  idea: { takesArgs: false, description: 'Lâmpada de ideia (1.5s)' },
  read: { takesArgs: true, description: 'Simular leitura de arquivo' },
  write: { takesArgs: true, description: 'Simular escrita em arquivo' },
  exec: { takesArgs: true, description: 'Simular execução de comando' },
  error: { takesArgs: false, description: 'Simular erro de ferramenta' },
  done: { takesArgs: false, description: 'Finalizar tarefa com sucesso' },
  tokens: { takesArgs: true, description: 'Ajustar % de tokens (ex: 85)' },
  energy: { takesArgs: true, description: 'Ajustar % de energia (ex: 0)' },
  workflow: { takesArgs: false, description: 'Rodar fluxo completo simulado' },
};

const SIM_SUBCOMMAND_SPECS: readonly SimSubcommandSpec[] = SIM_SUBCOMMANDS.map((name) => ({
  name,
  ...SIM_SUBCOMMAND_META[name],
}));

const PET_SPECIES_DESCRIPTIONS: Record<(typeof PET_SPECIES)[number], string> = {
  snoopy: 'Beagle clássico extraído da prancha',
  coelho: 'Coelho orelhudo saltitante',
  cachorro: 'Cachorro orelhudo amigável',
  gato: 'Gato de orelhas pontudas',
  galinha: 'Galinha com crista e asas',
};

const MAX_FILE_SUGGESTIONS = 20;

interface TokenContext {
  preceding: string;
  activeToken: string;
}

function extractTrailingToken(input: string): TokenContext {
  if (input.length === 0 || /\s$/.test(input)) {
    return { preceding: input, activeToken: '' };
  }
  const match = input.match(/^([\s\S]*\s)?(\S*)$/);
  return {
    preceding: match?.[1] ?? '',
    activeToken: match?.[2] ?? '',
  };
}

function getSlashCommandSuggestions(queryToken: string): AutocompleteSuggestion[] {
  const q = queryToken.toLowerCase();
  const prefixMatches = COMMAND_SPECS.filter((spec) => spec.name.startsWith(q));
  const substringMatches = COMMAND_SPECS.filter(
    (spec) => !spec.name.startsWith(q) && spec.name.includes(q)
  );
  const ordered = [...prefixMatches, ...substringMatches];

  if (ordered.length === 1 && ordered[0].name === q && !ordered[0].takesArgs) {
    return [];
  }

  return ordered.map((spec) => ({
    id: `cmd:${spec.name}`,
    label: spec.name,
    insertText: spec.takesArgs ? `${spec.name} ` : spec.name,
    description: spec.description,
    category: 'command',
    autoSubmitOnEnter: !spec.takesArgs,
  }));
}

function normalizePathQuery(raw: string): string {
  return raw.replace(/\\/g, '/').toLowerCase();
}

function getFileSuggestions(
  rawQuery: string,
  workspaceFiles: readonly string[],
  mode: 'at_mention' | 'plain_path'
): AutocompleteSuggestion[] {
  const q = normalizePathQuery(rawQuery);
  const seen = new Set<string>();
  const tiered: Array<{ tier: number; depth: number; path: string }> = [];

  for (const rawFile of workspaceFiles) {
    const normalized = rawFile.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);

    const lower = normalized.toLowerCase();
    const lastSlash = lower.lastIndexOf('/');
    const base = lastSlash === -1 ? lower : lower.slice(lastSlash + 1);
    const depth = normalized.split('/').length;

    let tier = -1;
    if (q.length === 0 || lower === q) {
      tier = 0;
    } else if (lower.startsWith(q)) {
      tier = 1;
    } else if (base.startsWith(q)) {
      tier = 2;
    } else if (lower.includes(q)) {
      tier = 3;
    }

    if (tier !== -1) {
      tiered.push({ tier, depth, path: normalized });
    }
  }

  tiered.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.depth !== b.depth) return a.depth - b.depth;
    return a.path.localeCompare(b.path);
  });

  return tiered.slice(0, MAX_FILE_SUGGESTIONS).map(({ path }) => {
    const label = mode === 'at_mention' ? `@${path}` : path;
    return {
      id: `file:${mode}:${path}`,
      label,
      insertText: mode === 'at_mention' ? `${label} ` : path,
      description: 'Arquivo do workspace',
      category: 'file',
      autoSubmitOnEnter: mode === 'plain_path',
    };
  });
}

function getSwitchPetSuggestions(
  completedArgs: readonly string[],
  activeToken: string
): AutocompleteSuggestion[] {
  if (completedArgs.length >= 1) {
    return [];
  }
  const q = activeToken.toLowerCase();
  const matches = PET_SPECIES.filter((species) => species.includes(q));
  const prefix = matches.filter((s) => s.startsWith(q));
  const rest = matches.filter((s) => !s.startsWith(q));
  return [...prefix, ...rest].map((species) => ({
    id: `pet:${species}`,
    label: species,
    insertText: species,
    description: PET_SPECIES_DESCRIPTIONS[species],
    category: 'arg',
    autoSubmitOnEnter: true,
  }));
}

function getSimSuggestions(
  completedArgs: readonly string[],
  activeToken: string,
  workspaceFiles: readonly string[]
): AutocompleteSuggestion[] {
  if (completedArgs.length === 0) {
    const q = activeToken.toLowerCase();
    const prefix = SIM_SUBCOMMAND_SPECS.filter((s) => s.name.startsWith(q));
    const sub = SIM_SUBCOMMAND_SPECS.filter((s) => !s.name.startsWith(q) && s.name.includes(q));
    const ordered = [...prefix, ...sub];
    if (ordered.length === 1 && ordered[0].name === q && !ordered[0].takesArgs) {
      return [];
    }
    return ordered.map((spec) => ({
      id: `sim:${spec.name}`,
      label: spec.name,
      insertText: spec.takesArgs ? `${spec.name} ` : spec.name,
      description: spec.description,
      category: 'arg',
      autoSubmitOnEnter: !spec.takesArgs,
    }));
  }

  const subcommand = completedArgs[0]?.toLowerCase();
  if ((subcommand === 'read' || subcommand === 'write') && completedArgs.length === 1) {
    return getFileSuggestions(activeToken, workspaceFiles, 'plain_path');
  }

  return [];
}

function getConfigSuggestions(
  completedArgs: readonly string[],
  activeToken: string
): AutocompleteSuggestion[] {
  if (activeToken.includes('=')) {
    return [];
  }

  const usedFields = new Set<string>();
  for (const token of completedArgs) {
    const eqIdx = token.indexOf('=');
    const key = eqIdx === -1 ? token : token.slice(0, eqIdx);
    const spec = CONFIG_FIELD_SPECS.find((item) => item.key === key);
    if (spec) {
      usedFields.add(spec.field);
    }
  }

  const q = activeToken.toLowerCase();
  const available = CONFIG_FIELD_SPECS.filter((spec) => !usedFields.has(spec.field));
  const prefix = available.filter((s) => s.key.toLowerCase().startsWith(q));
  const rest = available.filter(
    (s) => !s.key.toLowerCase().startsWith(q) && s.key.toLowerCase().includes(q)
  );

  return [...prefix, ...rest].map((spec) => ({
    id: `config:${spec.key}`,
    label: `${spec.key}=`,
    insertText: `${spec.key}=`,
    description: spec.description,
    category: 'config',
    autoSubmitOnEnter: false,
  }));
}

/**
 * Compute ranked autocomplete suggestions for the currently edited input string.
 * Pure and stateless so it can be shared between tests and Ink components.
 */
export function getAutocompleteSuggestions(
  input: string,
  workspaceFiles: readonly string[] = []
): AutocompleteSuggestion[] {
  if (input.length === 0) return [];

  const { preceding, activeToken } = extractTrailingToken(input);

  // Active `@file` token takes priority in prompts, `/feed`, and command arguments.
  if (activeToken.startsWith('@')) {
    return getFileSuggestions(activeToken.slice(1), workspaceFiles, 'at_mention');
  }

  const trimmedStart = input.trimStart();
  if (!trimmedStart.startsWith('/')) {
    return [];
  }

  // First token after leading whitespace (no whitespace separating command head yet)
  if (preceding.trim().length === 0) {
    return getSlashCommandSuggestions(activeToken);
  }

  // Structured command arguments: parse completed tokens strictly before activeToken
  const completedTokens = preceding.trim().split(/\s+/);
  const head = completedTokens[0]?.toLowerCase();
  const completedArgs = completedTokens.slice(1);

  if (head === '/switch-pet') {
    return getSwitchPetSuggestions(completedArgs, activeToken);
  }
  if (head === '/sim') {
    return getSimSuggestions(completedArgs, activeToken, workspaceFiles);
  }
  if (head === '/config') {
    return getConfigSuggestions(completedArgs, activeToken);
  }

  return [];
}

/**
 * Apply the chosen suggestion to `input` by replacing only the trailing active token.
 */
export function applyAutocompleteSuggestion(
  input: string,
  suggestion: AutocompleteSuggestion
): string {
  const { preceding } = extractTrailingToken(input);
  return `${preceding}${suggestion.insertText}`;
}
