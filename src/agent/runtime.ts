import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { AuthStore, maskSecret } from '../auth/auth-store';
import {
  defaultCliRunner,
  probeCliAuthStatus,
  runOfficialCliLogin,
  runOfficialCliLogout,
  type CliCommandRunner,
  type CliProviderId,
} from '../auth/cli-status';
import {
  GOOGLE_GEMINI_SCOPE,
  GOOGLE_OAUTH_AUTH_URL,
  GOOGLE_OAUTH_TOKEN_URL,
  parseGoogleDesktopClientSecret,
  refreshOAuthToken,
  runPkceLoopbackLogin,
  type FetchLike,
} from '../auth/oauth-pkce';
import { SettingsStore } from '../auth/settings-store';
import {
  DEFAULT_MODELS,
  PROVIDER_IDS,
  type OAuthClientConfig,
  type OAuthCredential,
  type ProviderId,
} from '../auth/types';
import type { HandoffAgentSummary } from '../contracts/events';
import { findLatestHandoffReport, parseHandoffReport } from '../pet-engine/handoff-writer';
import { AnthropicApiProvider } from '../providers/anthropic-api';
import { AgyCliBridge } from '../providers/cli-bridge/agy-cli';
import { ClaudeCliBridge } from '../providers/cli-bridge/claude-cli';
import { CodexCliBridge } from '../providers/cli-bridge/codex-cli';
import type { CliSpawnFn } from '../providers/cli-bridge/types';
import { GoogleGeminiProvider } from '../providers/google-gemini';
import { OpenAiApiProvider } from '../providers/openai-api';
import type { ChatMessage, LlmProvider } from '../providers/types';
import { installLocalSkill, SkillRegistry, toSkillSlug } from '../skills/loader';
import type { SkillEntry } from '../skills/types';
import { LocalToolExecutor } from '../tools/local-tools';
import { compactConversation, generateHandoffSummary } from './compaction';
import { runDirectAgentLoop } from './direct-backend';
import { buildAgentSystemPrompt, preparePromptWithSkills } from './prompt';
import type {
  AgentRunHandlers,
  AgentRuntimeOptions,
  AgentRuntimeState,
  AgentTurnResult,
  CompactionResult,
  ProviderAuthStatus,
  ResumeResult,
} from './types';

function isProviderId(raw: string): raw is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(raw);
}

function isCliProvider(provider: string): provider is CliProviderId {
  return provider === 'claude-cli' || provider === 'codex-cli' || provider === 'agy-cli';
}

/** Unified agent runtime coordinating Skills, Auth/OAuth, Direct SSE Providers, CLI Bridges, and Compaction. */
export class AgentRuntime {
  readonly workspaceRoot: string;
  readonly userConfigDir: string;
  readonly settingsStore: SettingsStore;
  readonly authStore: AuthStore;
  readonly skills: SkillRegistry;

  private readonly env: Record<string, string | undefined>;
  private readonly fetchFn?: FetchLike;
  private readonly openBrowser?: (url: string) => Promise<void> | void;
  private readonly cliRunner: CliCommandRunner;
  private readonly maxToolRounds: number;
  private readonly retainRecentMessages: number;

  private readonly anthropicProvider: AnthropicApiProvider;
  private readonly openAiProvider: OpenAiApiProvider;
  private readonly googleProvider: GoogleGeminiProvider;
  private readonly claudeBridge: ClaudeCliBridge;
  private readonly codexBridge: CodexCliBridge;
  private readonly agyBridge: AgyCliBridge;

  private activeProvider: ProviderId = 'claude-cli';
  private activeModel: string = DEFAULT_MODELS['claude-cli'];
  private history: ChatMessage[] = [];
  private cliSessions: Partial<Record<CliProviderId, string>> = {};
  private connectedProviders: Partial<Record<ProviderId, boolean>> = {};
  private pendingCliContextPrefix: string | null = null;
  private initialized = false;

  constructor(options: AgentRuntimeOptions = {}) {
    this.workspaceRoot = resolve(options.workspaceRoot ?? process.cwd());
    const userDir = options.userConfigDir ?? join(options.homeDir ?? homedir(), '.petcode');
    this.userConfigDir = userDir;
    this.env = options.env ?? process.env;
    this.fetchFn = options.fetchFn;
    this.openBrowser = options.openBrowser;
    this.cliRunner = options.cliRunner ?? defaultCliRunner;
    this.maxToolRounds = options.maxToolRounds ?? 24;
    this.retainRecentMessages = options.retainRecentMessages ?? 6;

    this.settingsStore = new SettingsStore(userDir);
    this.authStore = new AuthStore(userDir);
    this.skills = new SkillRegistry({
      cwd: this.workspaceRoot,
      homeDir: options.homeDir,
    });

    this.anthropicProvider = new AnthropicApiProvider({
      getApiKey: async () => this.authStore.resolveApiKey('anthropic-api', await this.authStore.load(), this.env),
      fetchFn: this.fetchFn,
    });

    this.openAiProvider = new OpenAiApiProvider({
      getBearerToken: async () => {
        const data = await this.authStore.load();
        const apiKey = this.authStore.resolveApiKey('openai-api', data, this.env);
        if (apiKey) return apiKey;
        const oauth = data.oauth['openai-api'];
        if (!oauth) return undefined;
        const fresh = await this.ensureFreshOAuth('openai-api', oauth);
        return fresh.accessToken;
      },
      fetchFn: this.fetchFn,
    });

    this.googleProvider = new GoogleGeminiProvider({
      getAuthHeader: async () => {
        const data = await this.authStore.load();
        const oauth = data.oauth['google-oauth'];
        if (oauth) {
          const fresh = await this.ensureFreshOAuth('google-oauth', oauth);
          return { type: 'bearer', value: fresh.accessToken };
        }
        const apiKey = this.authStore.resolveApiKey('google-oauth', data, this.env);
        if (apiKey) return { type: 'apiKey', value: apiKey };
        return undefined;
      },
      fetchFn: this.fetchFn,
    });

    const spawnFn: CliSpawnFn | undefined = options.cliSpawnFn;
    this.claudeBridge = new ClaudeCliBridge(spawnFn);
    this.codexBridge = new CodexCliBridge(spawnFn);
    this.agyBridge = new AgyCliBridge(spawnFn);
  }

  /** Load settings, index global/project skills (e.g. `~/.agents/skills`), and detect default active provider. */
  async init(): Promise<void> {
    const settings = await this.settingsStore.load();
    this.skills.updateOptions({
      disabledSkills: settings.disabledSkills,
      extraDirs: settings.extraSkillDirs,
    });
    await this.skills.reload();

    const report = await this.getAuthStatusReport();

    if (settings.activeProvider) {
      this.activeProvider = settings.activeProvider;
      this.activeModel = settings.activeModel ?? DEFAULT_MODELS[settings.activeProvider];
      this.initialized = true;
      return;
    }

    const firstConnected = report.find((item) => item.configured);
    this.activeProvider = firstConnected ? firstConnected.provider : 'claude-cli';
    this.activeModel = DEFAULT_MODELS[this.activeProvider];
    this.initialized = true;
  }

  getState(): AgentRuntimeState {
    const cliSessionId = isCliProvider(this.activeProvider)
      ? this.cliSessions[this.activeProvider]
      : undefined;

    return {
      provider: this.activeProvider,
      model: this.activeModel,
      ...(cliSessionId ? { cliSessionId } : {}),
      historyLength: this.history.length,
      skillsCount: this.skills.listAll().length,
      enabledSkillsCount: this.skills.listEnabled().length,
      connectedProviders: { ...this.connectedProviders },
      hasAnyAuth: Object.values(this.connectedProviders).some(Boolean),
    };
  }

  async hasGoogleOAuthClientConfig(): Promise<boolean> {
    return Boolean(await this.resolveGoogleOAuthClientConfig());
  }

  async getAuthStatusReport(): Promise<ProviderAuthStatus[]> {
    const [authData, claudeStat, codexStat, agyStat, googleClient] = await Promise.all([
      this.authStore.load(),
      probeCliAuthStatus('claude-cli', this.cliRunner),
      probeCliAuthStatus('codex-cli', this.cliRunner),
      probeCliAuthStatus('agy-cli', this.cliRunner),
      this.resolveGoogleOAuthClientConfig(),
    ]);

    const antKey = this.authStore.resolveApiKey('anthropic-api', authData, this.env);
    const oaiKey = this.authStore.resolveApiKey('openai-api', authData, this.env);
    const oaiOAuth = authData.oauth['openai-api'];
    const gooOAuth = authData.oauth['google-oauth'];
    const gooKey = this.authStore.resolveApiKey('google-oauth', authData, this.env);

    const statuses: ProviderAuthStatus[] = [
      {
        provider: 'claude-cli',
        active: this.activeProvider === 'claude-cli',
        configured: claudeStat.loggedIn,
        method: 'Browser CLI (claude auth login)',
        detail: claudeStat.detail,
        cliStatus: claudeStat,
      },
      {
        provider: 'codex-cli',
        active: this.activeProvider === 'codex-cli',
        configured: codexStat.loggedIn,
        method: 'Browser/Device CLI (codex login)',
        detail: codexStat.detail,
        cliStatus: codexStat,
      },
      {
        provider: 'agy-cli',
        active: this.activeProvider === 'agy-cli',
        configured: agyStat.loggedIn,
        method: 'Antigravity CLI (agy)',
        detail: agyStat.detail,
        cliStatus: agyStat,
      },
      {
        provider: 'google-oauth',
        active: this.activeProvider === 'google-oauth',
        configured: Boolean(gooOAuth || gooKey),
        method: gooOAuth || googleClient ? 'OAuth 2.0 PKCE' : 'API Key',
        detail: gooOAuth
          ? `OAuth conectado (expira em ${new Date(gooOAuth.expiresAt).toLocaleTimeString()})`
          : gooKey
            ? `GEMINI_API_KEY (${maskSecret(gooKey)})`
            : googleClient
              ? 'Client OAuth pronto — [Enter] abre navegador'
              : 'Não autenticado',
      },
      {
        provider: 'anthropic-api',
        active: this.activeProvider === 'anthropic-api',
        configured: Boolean(antKey),
        method: 'API Key',
        detail: antKey ? `Chave ${maskSecret(antKey)}` : 'Não configurada',
      },
      {
        provider: 'openai-api',
        active: this.activeProvider === 'openai-api',
        configured: Boolean(oaiOAuth || oaiKey),
        method: oaiOAuth ? 'OAuth 2.0' : 'API Key',
        detail: oaiOAuth
          ? `OAuth conectado (${maskSecret(oaiOAuth.accessToken)})`
          : oaiKey
            ? `Chave ${maskSecret(oaiKey)}`
            : 'Não configurada',
      },
    ];

    for (const item of statuses) {
      this.connectedProviders[item.provider] = item.configured;
    }
    return statuses;
  }

  async login(providerInput: string, credentialArg?: string): Promise<{ ok: boolean; message: string }> {
    const normalized = providerInput.trim().toLowerCase();
    if (!isProviderId(normalized)) {
      return {
        ok: false,
        message: `Provedor desconhecido: "${providerInput}". Válidos: ${PROVIDER_IDS.join(', ')}.`,
      };
    }

    if (isCliProvider(normalized)) {
      const res = await runOfficialCliLogin(normalized, this.cliRunner);
      if (res.ok) {
        this.connectedProviders[normalized] = true;
        await this.switchActiveProvider(normalized);
      }
      return res;
    }

    if (normalized === 'anthropic-api' || normalized === 'openai-api') {
      if (!credentialArg?.trim()) {
        const envHint = normalized === 'anthropic-api' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY';
        return {
          ok: false,
          message: `Informe a chave (/auth login ${normalized} <sua-chave>) ou defina ${envHint}.`,
        };
      }
      await this.authStore.setApiKey(normalized, credentialArg);
      this.connectedProviders[normalized] = true;
      await this.switchActiveProvider(normalized);
      return {
        ok: true,
        message: `Chave salva para ${normalized} (${maskSecret(credentialArg)}). Provedor ativado.`,
      };
    }

    // google-oauth: accepts either Gemini API key (`AIza...`), path to Google Desktop client_secret.json,
    // saved/auto-detected OAuth client config, or GOOGLE_OAUTH_CLIENT_ID from env for browser PKCE flow.
    const arg = credentialArg?.trim();
    if (arg && /^AIza[A-Za-z0-9_-]{10,}$/.test(arg)) {
      await this.authStore.setApiKey('google-oauth', arg);
      this.connectedProviders['google-oauth'] = true;
      await this.switchActiveProvider('google-oauth');
      return {
        ok: true,
        message: `Chave Gemini salva (${maskSecret(arg)}). Provedor google-oauth ativado.`,
      };
    }

    const clientCfg = await this.resolveGoogleOAuthClientConfig(arg);
    if (!clientCfg) {
      return {
        ok: false,
        message:
          'Informe o caminho do client_secret.json OAuth Desktop (ou salve client_secret_*.json no workspace / .petcode), GOOGLE_OAUTH_CLIENT_ID, uma chave AIza..., ou conecte via agy-cli.',
      };
    }

    const cred = await runPkceLoopbackLogin(
      {
        clientId: clientCfg.clientId,
        clientSecret: clientCfg.clientSecret,
        authorizationEndpoint: clientCfg.authorizationEndpoint ?? GOOGLE_OAUTH_AUTH_URL,
        tokenEndpoint: clientCfg.tokenEndpoint ?? GOOGLE_OAUTH_TOKEN_URL,
        scope: GOOGLE_GEMINI_SCOPE,
      },
      { fetchFn: this.fetchFn, openBrowser: this.openBrowser }
    );
    await this.authStore.setOAuthClientConfig('google-oauth', clientCfg);
    await this.authStore.setOAuthCredential('google-oauth', cred);
    this.connectedProviders['google-oauth'] = true;
    await this.switchActiveProvider('google-oauth');
    return {
      ok: true,
      message: 'Google OAuth autenticado via navegador com sucesso! Provedor ativado.',
    };
  }

  async logout(providerInput: string): Promise<{ ok: boolean; message: string }> {
    const normalized = providerInput.trim().toLowerCase();
    if (!isProviderId(normalized)) {
      return { ok: false, message: `Provedor inválido: "${providerInput}".` };
    }
    if (isCliProvider(normalized)) {
      delete this.cliSessions[normalized];
      const res = await runOfficialCliLogout(normalized, this.cliRunner);
      if (res.ok) {
        this.connectedProviders[normalized] = false;
      }
      return res;
    }
    await this.authStore.clearProvider(normalized);
    this.connectedProviders[normalized] = false;
    return { ok: true, message: `Credenciais locais removidas para ${normalized}.` };
  }

  async setModel(spec: string): Promise<{ provider: ProviderId; model: string }> {
    const clean = spec.trim();
    if (!clean) {
      return { provider: this.activeProvider, model: this.activeModel };
    }

    const slashIdx = clean.indexOf('/');
    if (slashIdx > 0) {
      const pCandidate = clean.slice(0, slashIdx).toLowerCase();
      const modelCandidate = clean.slice(slashIdx + 1).trim();
      if (!isProviderId(pCandidate)) {
        throw new Error(`Provedor inválido em "${clean}". Válidos: ${PROVIDER_IDS.join(', ')}.`);
      }
      this.activeProvider = pCandidate;
      this.activeModel = modelCandidate || DEFAULT_MODELS[pCandidate];
    } else if (isProviderId(clean.toLowerCase())) {
      const nextProvider = clean.toLowerCase() as ProviderId;
      this.activeProvider = nextProvider;
      this.activeModel = DEFAULT_MODELS[nextProvider];
    } else {
      this.activeModel = clean;
    }

    await this.settingsStore.update({
      activeProvider: this.activeProvider,
      activeModel: this.activeModel,
    });
    return { provider: this.activeProvider, model: this.activeModel };
  }

  async reloadSkills(): Promise<SkillEntry[]> {
    const settings = await this.settingsStore.load();
    this.skills.updateOptions({
      disabledSkills: settings.disabledSkills,
      extraDirs: settings.extraSkillDirs,
    });
    return this.skills.reload();
  }

  async addSkill(sourcePath: string): Promise<SkillEntry> {
    const entry = await installLocalSkill(
      resolve(this.workspaceRoot, sourcePath),
      join(this.workspaceRoot, '.petcode', 'skills')
    );
    await this.reloadSkills();
    return entry;
  }

  async setSkillEnabled(name: string, enabled: boolean): Promise<{ ok: boolean; message: string }> {
    const found = this.skills.find(name);
    if (!found) {
      return { ok: false, message: `Skill "${name}" não encontrada.` };
    }
    const settings = await this.settingsStore.load();
    const disabledSet = new Set(settings.disabledSkills.map(toSkillSlug));
    if (enabled) {
      disabledSet.delete(found.slug);
    } else {
      disabledSet.add(found.slug);
    }
    await this.settingsStore.update({ disabledSkills: [...disabledSet] });
    await this.reloadSkills();
    return {
      ok: true,
      message: `Skill "${found.slug}" ${enabled ? 'habilitada' : 'desabilitada'}.`,
    };
  }

  /** Execute a user prompt (expanding `$skill` or optional `/skill <name>`) through active backend. */
  async runTurn(
    rawPrompt: string,
    handlers: AgentRunHandlers,
    signal?: AbortSignal,
    explicitSkillQuery?: string
  ): Promise<AgentTurnResult> {
    if (!this.initialized) {
      await this.init();
    }

    const prep = await preparePromptWithSkills(
      rawPrompt,
      this.skills.listAll(),
      explicitSkillQuery
    );

    if (prep.missingExplicitSkill) {
      throw new Error(`Skill "${prep.missingExplicitSkill}" não encontrada ou está desabilitada.`);
    }
    if (prep.loadedSkills.length > 0) {
      handlers.onLog(
        `[skills] ${prep.loadedSkills.map((s) => `$${s.slug}`).join(', ')}`
      );
    }
    if (prep.disabledSkills.length > 0) {
      handlers.onLog(`[aviso] Skill desabilitada ignorada: ${prep.disabledSkills.join(', ')}`);
    }

    const turnPrompt = this.pendingCliContextPrefix
      ? `${this.pendingCliContextPrefix}\n\n${prep.augmentedPrompt}`
      : prep.augmentedPrompt;

    if (isCliProvider(this.activeProvider)) {
      const bridge = this.getCliBridge(this.activeProvider);
      const out = await bridge.runTurn({
        prompt: turnPrompt,
        cwd: this.workspaceRoot,
        model: this.activeModel,
        sessionId: this.cliSessions[this.activeProvider],
        signal,
        handlers,
      });

      this.pendingCliContextPrefix = null;
      if (out.sessionId) {
        this.cliSessions[this.activeProvider] = out.sessionId;
      }

      if (!signal?.aborted && (rawPrompt.trim() || out.text.trim())) {
        this.history.push({ role: 'user', text: rawPrompt });
        this.history.push({ role: 'assistant', text: out.text });
      }

      return {
        text: out.text,
        aborted: Boolean(signal?.aborted) || !out.success,
        provider: this.activeProvider,
        model: this.activeModel,
        sessionId: out.sessionId,
        usage: out.usage,
        rounds: 1,
      };
    }

    const directProvider = this.getDirectProvider(this.activeProvider);
    const toolsExecutor = new LocalToolExecutor({
      workspaceRoot: this.workspaceRoot,
      skills: this.skills,
      onAgentEvent: handlers.onAgentEvent,
      onApprovalRequired: handlers.onApprovalRequired,
    });

    this.pendingCliContextPrefix = null;
    const systemPrompt = buildAgentSystemPrompt({
      workspaceRoot: this.workspaceRoot,
      skills: this.skills.listAll(),
    });

    return runDirectAgentLoop({
      provider: directProvider,
      providerId: this.activeProvider,
      model: this.activeModel,
      systemPrompt,
      history: this.history,
      userPrompt: prep.augmentedPrompt,
      toolsExecutor,
      handlers,
      maxRounds: this.maxToolRounds,
      signal,
    });
  }

  /** Compact older history via LLM (when direct provider is active) or deterministic extraction. */
  async compactHistory(signal?: AbortSignal): Promise<CompactionResult> {
    const directProvider = isCliProvider(this.activeProvider)
      ? undefined
      : this.getDirectProvider(this.activeProvider);

    const beforeCount = this.history.length;
    const res = await compactConversation({
      messages: this.history,
      retainRecentCount: this.retainRecentMessages,
      provider: directProvider,
      model: directProvider ? this.activeModel : undefined,
      signal,
    });

    if (res.compacted) {
      this.history = res.nextMessages;
      if (isCliProvider(this.activeProvider)) {
        delete this.cliSessions[this.activeProvider];
        this.pendingCliContextPrefix = res.summaryText;
      }
    }

    return {
      compacted: res.compacted,
      beforeCount,
      afterCount: res.nextMessages.length,
      usedLlm: res.usedLlm,
      summaryText: res.summaryText,
    };
  }

  /** Produce an LLM continuity summary for exhaustion handoff reports, falling back offline safely. */
  async prepareHandoffSummary(
    reason: 'tokens' | 'energy',
    telemetry: { recentEvents: readonly string[]; touchedFiles: readonly string[] },
    signal?: AbortSignal
  ): Promise<HandoffAgentSummary> {
    const directProvider = isCliProvider(this.activeProvider)
      ? undefined
      : this.getDirectProvider(this.activeProvider);
    const sessionId = isCliProvider(this.activeProvider)
      ? this.cliSessions[this.activeProvider]
      : undefined;

    return generateHandoffSummary({
      messages: this.history,
      reason,
      recentEvents: telemetry.recentEvents,
      touchedFiles: telemetry.touchedFiles,
      provider: directProvider,
      providerName: this.activeProvider,
      model: this.activeModel,
      sessionId,
      signal,
    });
  }

  /** Load a handoff `.md` file (or latest inside `<storageRootDir>/handoffs/`) and prime initial session history. */
  async resumeFromHandoff(
    requestedPath: string | undefined,
    storageRootDir: string
  ): Promise<ResumeResult> {
    let targetPath: string | null = null;
    if (requestedPath?.trim()) {
      targetPath = resolve(this.workspaceRoot, requestedPath.trim());
    } else {
      targetPath = await findLatestHandoffReport(storageRootDir);
    }

    if (!targetPath || !existsSync(targetPath)) {
      throw new Error(
        requestedPath?.trim()
          ? `Arquivo de handoff não encontrado: ${requestedPath}`
          : 'Nenhum relatório de handoff encontrado em .petcode/handoffs/.'
      );
    }

    const markdown = await readFile(targetPath, 'utf8');
    const parsed = parseHandoffReport(markdown);
    const contextText = [
      `[Sessão retomada de ${targetPath}]`,
      `Objetivo anterior: ${parsed.goal}`,
      parsed.completed.length > 0 ? `Concluído:\n- ${parsed.completed.join('\n- ')}` : '',
      parsed.decisions.length > 0 ? `Decisões:\n- ${parsed.decisions.join('\n- ')}` : '',
      parsed.touchedFiles.length > 0 ? `Arquivos tocados:\n- ${parsed.touchedFiles.join('\n- ')}` : '',
      parsed.nextSteps.length > 0 ? `Próximos passos:\n- ${parsed.nextSteps.join('\n- ')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    this.history = [
      { role: 'user', text: contextText },
      {
        role: 'assistant',
        text: `Contexto restaurado (${parsed.goal}). Pronto para continuar.`,
      },
    ];

    if (
      parsed.sessionId &&
      parsed.provider &&
      isCliProvider(parsed.provider) &&
      parsed.provider === this.activeProvider
    ) {
      this.cliSessions[parsed.provider] = parsed.sessionId;
      this.pendingCliContextPrefix = null;
    } else {
      this.pendingCliContextPrefix = contextText;
    }

    return {
      ...parsed,
      resumedPath: targetPath,
      activeSkills: this.skills.listEnabled(),
    };
  }

  private getCliBridge(id: CliProviderId) {
    if (id === 'claude-cli') return this.claudeBridge;
    if (id === 'codex-cli') return this.codexBridge;
    return this.agyBridge;
  }

  private getDirectProvider(
    id: 'anthropic-api' | 'openai-api' | 'google-oauth'
  ): LlmProvider {
    if (id === 'anthropic-api') return this.anthropicProvider;
    if (id === 'openai-api') return this.openAiProvider;
    return this.googleProvider;
  }

  private findGoogleClientSecretFile(): string | undefined {
    const searchDirs = Array.from(new Set([this.workspaceRoot, this.userConfigDir]));
    for (const dir of searchDirs) {
      if (!existsSync(dir)) continue;
      try {
        const matches = readdirSync(dir)
          .filter((name) => /^client_secret.*\.json$/i.test(name))
          .sort();
        if (matches[0]) {
          return join(dir, matches[0]);
        }
      } catch {
        // ignore unreadable directories during auto-discovery
      }
    }
    return undefined;
  }

  private async resolveGoogleOAuthClientConfig(
    explicitArg?: string
  ): Promise<OAuthClientConfig | undefined> {
    const clean = explicitArg?.trim();
    if (clean) {
      const candidatePath = resolve(this.workspaceRoot, clean);
      if (existsSync(candidatePath)) {
        const parsed = await parseGoogleDesktopClientSecret(candidatePath);
        return {
          clientId: parsed.clientId,
          clientSecret: parsed.clientSecret,
          authorizationEndpoint: parsed.authorizationEndpoint,
          tokenEndpoint: parsed.tokenEndpoint,
        };
      }
      return {
        clientId: clean,
        clientSecret: this.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim(),
        authorizationEndpoint: GOOGLE_OAUTH_AUTH_URL,
        tokenEndpoint: GOOGLE_OAUTH_TOKEN_URL,
      };
    }

    const envClientId = this.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
    if (envClientId) {
      return {
        clientId: envClientId,
        clientSecret: this.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim(),
        authorizationEndpoint: GOOGLE_OAUTH_AUTH_URL,
        tokenEndpoint: GOOGLE_OAUTH_TOKEN_URL,
      };
    }

    const authData = await this.authStore.load();
    const saved = authData.oauthClients?.['google-oauth'];
    if (saved?.clientId) {
      return saved;
    }

    const existingOAuth = authData.oauth['google-oauth'];
    if (existingOAuth?.clientId) {
      return {
        clientId: existingOAuth.clientId,
        clientSecret: existingOAuth.clientSecret,
        authorizationEndpoint: GOOGLE_OAUTH_AUTH_URL,
        tokenEndpoint: existingOAuth.tokenEndpoint ?? GOOGLE_OAUTH_TOKEN_URL,
      };
    }

    const detectedFile = this.findGoogleClientSecretFile();
    if (detectedFile) {
      try {
        const parsed = await parseGoogleDesktopClientSecret(detectedFile);
        return {
          clientId: parsed.clientId,
          clientSecret: parsed.clientSecret,
          authorizationEndpoint: parsed.authorizationEndpoint,
          tokenEndpoint: parsed.tokenEndpoint,
        };
      } catch {
        return undefined;
      }
    }

    return undefined;
  }

  private async switchActiveProvider(next: ProviderId): Promise<void> {
    if (this.activeProvider !== next) {
      this.activeProvider = next;
      this.activeModel = DEFAULT_MODELS[next];
      await this.settingsStore.update({
        activeProvider: this.activeProvider,
        activeModel: this.activeModel,
      });
    }
  }

  private async ensureFreshOAuth(
    provider: 'google-oauth' | 'openai-api',
    cred: OAuthCredential
  ): Promise<OAuthCredential> {
    const refreshed = await refreshOAuthToken(cred, { fetchFn: this.fetchFn });
    if (refreshed.accessToken !== cred.accessToken) {
      await this.authStore.setOAuthCredential(provider, refreshed);
    }
    return refreshed;
  }
}
