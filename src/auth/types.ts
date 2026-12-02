export const PROVIDER_IDS = [
  'claude-cli',
  'codex-cli',
  'agy-cli',
  'google-oauth',
  'anthropic-api',
  'openai-api',
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export type ApiKeyProviderId = 'anthropic-api' | 'openai-api' | 'google-oauth';
export type OAuthProviderId = 'google-oauth' | 'openai-api';

export const DEFAULT_MODELS: Record<ProviderId, string> = {
  'claude-cli': 'default',
  'codex-cli': 'default',
  'agy-cli': 'default',
  'google-oauth': 'gemini-2.5-flash',
  'anthropic-api': 'claude-sonnet-4-20250514',
  'openai-api': 'gpt-4o',
};

export interface OAuthClientConfig {
  clientId: string;
  clientSecret?: string;
  authorizationEndpoint?: string;
  tokenEndpoint?: string;
}

export interface OAuthCredential {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  clientId: string;
  clientSecret?: string;
  tokenEndpoint: string;
  scope?: string;
}

export interface PersistedAuthData {
  apiKeys: Partial<Record<ApiKeyProviderId, string>>;
  oauth: Partial<Record<OAuthProviderId, OAuthCredential>>;
  oauthClients?: Partial<Record<OAuthProviderId, OAuthClientConfig>>;
}

export interface PersistedAgentSettings {
  activeProvider?: ProviderId;
  activeModel?: string;
  disabledSkills: string[];
  extraSkillDirs: string[];
}

export interface CliAuthStatusResult {
  provider: 'claude-cli' | 'codex-cli' | 'agy-cli';
  installed: boolean;
  loggedIn: boolean;
  accountLabel?: string;
  detail: string;
}
