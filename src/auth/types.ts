export const PROVIDER_IDS = [
  'claude-cli',
  'codex-cli',
  'anthropic-api',
  'openai-api',
  'google-oauth',
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export type ApiKeyProviderId = 'anthropic-api' | 'openai-api' | 'google-oauth';
export type OAuthProviderId = 'google-oauth' | 'openai-api';

export const DEFAULT_MODELS: Record<ProviderId, string> = {
  'claude-cli': 'default',
  'codex-cli': 'default',
  'anthropic-api': 'claude-sonnet-4-20250514',
  'openai-api': 'gpt-4o',
  'google-oauth': 'gemini-2.5-flash',
};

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
}

export interface PersistedAgentSettings {
  activeProvider?: ProviderId;
  activeModel?: string;
  disabledSkills: string[];
  extraSkillDirs: string[];
}

export interface CliAuthStatusResult {
  provider: 'claude-cli' | 'codex-cli';
  installed: boolean;
  loggedIn: boolean;
  accountLabel?: string;
  detail: string;
}
