import { DEFAULT_MODELS, PROVIDER_IDS, type ProviderId } from '../auth/types';
import { PET_SPECIES } from '../contracts/pet';
import { SIM_SUBCOMMANDS } from '../simulator/agent-simulator';
import type { SkillEntry } from '../skills/types';
import { COMMAND_SPECS, CONFIG_FIELD_SPECS } from './command-parser';

export type AutocompleteCategory = 'command' | 'arg' | 'config' | 'file' | 'skill';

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

const PROVIDER_DESCRIPTIONS: Record<(typeof PROVIDER_IDS)[number], string> = {
  'claude-cli': 'Anthropic via navegador oficial (claude auth)',
  'codex-cli': 'OpenAI via navegador/device oficial (codex login)',
  'agy-cli': 'Antigravity CLI (Gemini / Claude Opus/Sonnet via sessão agy)',
  'google-oauth': 'Google Gemini via OAuth 2.0 PKCE ou API Key',
  'anthropic-api': 'Anthropic Messages API (ANTHROPIC_API_KEY)',
  'openai-api': 'OpenAI API (OPENAI_API_KEY / OAuth)',
};

const MODEL_PRESETS: ReadonlyArray<{ label: string; description: string }> = [
  { label: 'claude-cli', description: 'Claude Code CLI (login navegador)' },
  { label: 'codex-cli', description: 'Codex CLI (login navegador/device)' },
  { label: 'agy-cli', description: 'Antigravity CLI (modelo padrão da sessão agy)' },
  { label: 'agy-cli/gemini-4-neon-high', description: 'Gemini via Antigravity CLI (agy)' },
  { label: 'agy-cli/claude-sonnet-5-5-high', description: 'Claude Sonnet via Antigravity CLI (agy)' },
  {
    label: `google-oauth/${DEFAULT_MODELS['google-oauth']}`,
    description: 'Gemini 2.5 Flash via Google OAuth',
  },
  {
    label: `anthropic-api/${DEFAULT_MODELS['anthropic-api']}`,
    description: 'Claude Sonnet via API Key',
  },
  {
    label: `openai-api/${DEFAULT_MODELS['openai-api']}`,
    description: 'GPT-4o via OpenAI API',
  },
];

const SKILLS_SUBCOMMANDS: ReadonlyArray<{
  name: string;
  takesArgs: boolean;
  description: string;
}> = [
  { name: 'list', takesArgs: false, description: 'Listar skills descobertas' },
  { name: 'add', takesArgs: true, description: 'Instalar skill local (.md ou pasta)' },
  { name: 'enable', takesArgs: true, description: 'Reabilitar uma skill desativada' },
  { name: 'disable', takesArgs: true, description: 'Desabilitar uma skill' },
  { name: 'reload', takesArgs: false, description: 'Reescanear pastas de skills' },
];

function getSkillSuggestions(
  rawQuery: string,
  skills: readonly SkillEntry[],
  mode: 'dollar' | 'command_arg' | 'enable' | 'disable'
): AutocompleteSuggestion[] {
  const q = rawQuery.toLowerCase();
  const pool =
    mode === 'enable'
      ? skills.filter((s) => s.disabled)
      : mode === 'disable' || mode === 'dollar' || mode === 'command_arg'
        ? skills.filter((s) => !s.disabled)
        : skills;

  const prefix: SkillEntry[] = [];
  const sub: SkillEntry[] = [];
  for (const s of pool) {
    const slugLower = s.slug.toLowerCase();
    const nameLower = s.name.toLowerCase();
    if (slugLower.startsWith(q) || nameLower.startsWith(q)) {
      prefix.push(s);
    } else if (
      q.length === 0 ||
      slugLower.includes(q) ||
      nameLower.includes(q) ||
      s.description.toLowerCase().includes(q)
    ) {
      sub.push(s);
    }
  }

  return [...prefix, ...sub].slice(0, MAX_FILE_SUGGESTIONS).map((s) => {
    const label = mode === 'dollar' ? `$${s.slug}` : s.slug;
    const insertText =
      mode === 'dollar' || mode === 'command_arg' ? `${label} ` : s.slug;
    return {
      id: `skill:${mode}:${s.slug}`,
      label,
      insertText,
      description: `${s.origin === 'project' ? '[proj] ' : ''}${s.description}`,
      category: 'skill',
      autoSubmitOnEnter: mode === 'enable' || mode === 'disable',
    };
  });
}

function getSkillsCommandSuggestions(
  completedArgs: readonly string[],
  activeToken: string,
  workspaceFiles: readonly string[],
  skills: readonly SkillEntry[]
): AutocompleteSuggestion[] {
  if (completedArgs.length === 0) {
    const q = activeToken.toLowerCase();
    return SKILLS_SUBCOMMANDS.filter((s) => s.name.startsWith(q) || s.name.includes(q)).map(
      (spec) => ({
        id: `skills-sub:${spec.name}`,
        label: spec.name,
        insertText: spec.takesArgs ? `${spec.name} ` : spec.name,
        description: spec.description,
        category: 'arg',
        autoSubmitOnEnter: !spec.takesArgs,
      })
    );
  }
  const sub = completedArgs[0]?.toLowerCase();
  if (completedArgs.length === 1) {
    if (sub === 'enable') return getSkillSuggestions(activeToken, skills, 'enable');
    if (sub === 'disable') return getSkillSuggestions(activeToken, skills, 'disable');
    if (sub === 'add') return getFileSuggestions(activeToken, workspaceFiles, 'plain_path');
  }
  return [];
}

function formatConnectionBadge(
  provider: ProviderId,
  connectedProviders?: Partial<Record<ProviderId, boolean>>
): string {
  if (!connectedProviders || connectedProviders[provider] === undefined) return '';
  return connectedProviders[provider] ? '[Conectado] ' : '[Desconectado] ';
}

function getAuthSuggestions(
  completedArgs: readonly string[],
  activeToken: string,
  connectedProviders?: Partial<Record<ProviderId, boolean>>
): AutocompleteSuggestion[] {
  const subs = [
    { name: 'status', takesArgs: false, description: 'Exibir status de conexão e chaves' },
    { name: 'login', takesArgs: true, description: 'Conectar provedor via navegador/OAuth/API' },
    { name: 'logout', takesArgs: true, description: 'Remover sessão ou credencial' },
  ];
  if (completedArgs.length === 0) {
    const q = activeToken.toLowerCase();
    return subs
      .filter((s) => s.name.startsWith(q) || s.name.includes(q))
      .map((s) => ({
        id: `auth-sub:${s.name}`,
        label: s.name,
        insertText: s.takesArgs ? `${s.name} ` : s.name,
        description: s.description,
        category: 'arg',
        autoSubmitOnEnter: !s.takesArgs,
      }));
  }
  const sub = completedArgs[0]?.toLowerCase();
  if (completedArgs.length === 1 && (sub === 'login' || sub === 'logout')) {
    const q = activeToken.toLowerCase();
    return PROVIDER_IDS.filter((p) => p.includes(q)).map((provider) => {
      const immediate =
        sub === 'logout' ||
        provider === 'claude-cli' ||
        provider === 'codex-cli' ||
        provider === 'agy-cli';
      const badge = formatConnectionBadge(provider, connectedProviders);
      return {
        id: `auth-prov:${sub}:${provider}`,
        label: provider,
        insertText: immediate ? provider : `${provider} `,
        description: `${badge}${PROVIDER_DESCRIPTIONS[provider]}`,
        category: 'arg',
        autoSubmitOnEnter: immediate,
      };
    });
  }
  return [];
}

function getModelSuggestions(
  completedArgs: readonly string[],
  activeToken: string,
  connectedProviders?: Partial<Record<ProviderId, boolean>>
): AutocompleteSuggestion[] {
  if (completedArgs.length >= 1) return [];
  const q = activeToken.toLowerCase();
  return MODEL_PRESETS.filter((p) => p.label.toLowerCase().includes(q)).map((p) => {
    const prov = p.label.split('/')[0] as ProviderId;
    const badge = formatConnectionBadge(prov, connectedProviders);
    return {
      id: `model:${p.label}`,
      label: p.label,
      insertText: p.label,
      description: `${badge}${p.description}`,
      category: 'arg',
      autoSubmitOnEnter: true,
    };
  });
}

function getResumeSuggestions(
  completedArgs: readonly string[],
  activeToken: string,
  workspaceFiles: readonly string[]
): AutocompleteSuggestion[] {
  if (completedArgs.length >= 1) return [];
  const mdFiles = workspaceFiles.filter((f) => f.toLowerCase().endsWith('.md'));
  const handoffMd = mdFiles.filter((f) => f.replace(/\\/g, '/').includes('handoffs/'));
  const otherMd = mdFiles.filter((f) => !f.replace(/\\/g, '/').includes('handoffs/'));
  return [
    ...getFileSuggestions(activeToken, handoffMd, 'plain_path'),
    ...getFileSuggestions(activeToken, otherMd, 'plain_path'),
  ].slice(0, MAX_FILE_SUGGESTIONS);
}

/**
 * Compute ranked autocomplete suggestions for the currently edited input string.
 * Pure and stateless so it can be shared between tests and Ink components.
 */
export function getAutocompleteSuggestions(
  input: string,
  workspaceFiles: readonly string[] = [],
  skills: readonly SkillEntry[] = [],
  connectedProviders?: Partial<Record<ProviderId, boolean>>
): AutocompleteSuggestion[] {
  if (input.length === 0) return [];

  const { preceding, activeToken } = extractTrailingToken(input);

  // Active `@file` token takes priority in prompts, `/feed`, and command arguments.
  if (activeToken.startsWith('@')) {
    return getFileSuggestions(activeToken.slice(1), workspaceFiles, 'at_mention');
  }

  // Active `$skill` token triggers skill completion in any prompt or argument.
  if (activeToken.startsWith('$')) {
    return getSkillSuggestions(activeToken.slice(1), skills, 'dollar');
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
  if (head === '/skill' && completedArgs.length === 0) {
    return getSkillSuggestions(activeToken, skills, 'command_arg');
  }
  if (head === '/skills') {
    return getSkillsCommandSuggestions(completedArgs, activeToken, workspaceFiles, skills);
  }
  if (head === '/auth') {
    return getAuthSuggestions(completedArgs, activeToken, connectedProviders);
  }
  if (head === '/model') {
    return getModelSuggestions(completedArgs, activeToken, connectedProviders);
  }
  if (head === '/resume') {
    return getResumeSuggestions(completedArgs, activeToken, workspaceFiles);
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
