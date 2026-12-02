import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { readValidatedJson, writeAtomicJson } from './json-file';
import type {
  ApiKeyProviderId,
  OAuthClientConfig,
  OAuthCredential,
  OAuthProviderId,
  PersistedAuthData,
} from './types';

const OAuthClientConfigSchema = z.object({
  clientId: z.string().min(1),
  clientSecret: z.string().optional(),
  authorizationEndpoint: z.string().url().optional(),
  tokenEndpoint: z.string().url().optional(),
});

const OAuthCredentialSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
  expiresAt: z.number().finite(),
  clientId: z.string().min(1),
  clientSecret: z.string().optional(),
  tokenEndpoint: z.string().url(),
  scope: z.string().optional(),
});

const PersistedAuthSchema = z.object({
  apiKeys: z
    .object({
      'anthropic-api': z.string().optional(),
      'openai-api': z.string().optional(),
      'google-oauth': z.string().optional(),
    })
    .default({}),
  oauth: z
    .object({
      'google-oauth': OAuthCredentialSchema.optional(),
      'openai-api': OAuthCredentialSchema.optional(),
    })
    .default({}),
  oauthClients: z
    .object({
      'google-oauth': OAuthClientConfigSchema.optional(),
      'openai-api': OAuthClientConfigSchema.optional(),
    })
    .optional(),
});

function emptyAuthData(): PersistedAuthData {
  return { apiKeys: {}, oauth: {}, oauthClients: {} };
}

/** Mask API keys and bearer tokens cleanly so secrets never leak into logs or EventStream. */
export function maskSecret(secret: string): string {
  const clean = secret.trim();
  if (clean.length < 12) return '***';
  return `${clean.slice(0, 6)}...${clean.slice(-4)}`;
}

/** Isolated credential vault stored under `~/.petcode/auth.json` (never inside repo `.petcode/`). */
export class AuthStore {
  readonly filePath: string;

  constructor(private readonly baseDir: string = join(homedir(), '.petcode')) {
    this.filePath = join(this.baseDir, 'auth.json');
  }

  load(): Promise<PersistedAuthData> {
    return readValidatedJson(
      this.filePath,
      (raw) => PersistedAuthSchema.parse(raw),
      emptyAuthData
    );
  }

  async save(next: PersistedAuthData): Promise<PersistedAuthData> {
    const validated = PersistedAuthSchema.parse(next);
    await writeAtomicJson(this.filePath, validated, 0o600);
    return validated;
  }

  async setApiKey(provider: ApiKeyProviderId, apiKey: string): Promise<void> {
    const trimmed = apiKey.trim();
    if (!trimmed) throw new Error('API key vazia.');
    const current = await this.load();
    await this.save({
      ...current,
      apiKeys: { ...current.apiKeys, [provider]: trimmed },
    });
  }

  async setOAuthCredential(
    provider: OAuthProviderId,
    cred: OAuthCredential
  ): Promise<void> {
    const current = await this.load();
    await this.save({
      ...current,
      oauth: { ...current.oauth, [provider]: cred },
    });
  }

  async setOAuthClientConfig(
    provider: OAuthProviderId,
    config: OAuthClientConfig
  ): Promise<void> {
    const current = await this.load();
    await this.save({
      ...current,
      oauthClients: { ...(current.oauthClients ?? {}), [provider]: config },
    });
  }

  async clearProvider(provider: ApiKeyProviderId | OAuthProviderId): Promise<void> {
    const current = await this.load();
    const nextApiKeys = { ...current.apiKeys };
    const nextOAuth = { ...current.oauth };
    delete nextApiKeys[provider];
    if (provider === 'google-oauth' || provider === 'openai-api') {
      delete nextOAuth[provider];
    }
    await this.save({
      apiKeys: nextApiKeys,
      oauth: nextOAuth,
      ...(current.oauthClients ? { oauthClients: current.oauthClients } : {}),
    });
  }

  resolveApiKey(
    provider: ApiKeyProviderId,
    persisted: PersistedAuthData,
    env: Record<string, string | undefined> = process.env
  ): string | undefined {
    const envVar =
      provider === 'anthropic-api'
        ? env.ANTHROPIC_API_KEY
        : provider === 'openai-api'
          ? env.OPENAI_API_KEY
          : env.GEMINI_API_KEY ?? env.GOOGLE_API_KEY;

    return envVar?.trim() || persisted.apiKeys[provider]?.trim() || undefined;
  }
}
