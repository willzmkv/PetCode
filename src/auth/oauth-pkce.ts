import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { OAuthCredential } from './types';

export const GOOGLE_OAUTH_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_GEMINI_SCOPE =
  'https://www.googleapis.com/auth/generative-language.retriever';

export interface PkcePair {
  verifier: string;
  challenge: string;
  state: string;
}

export interface GoogleDesktopClientConfig {
  clientId: string;
  clientSecret?: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
}

export interface PkceLoginConfig {
  clientId: string;
  clientSecret?: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  scope: string;
  timeoutMs?: number;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface OAuthDeps {
  fetchFn?: FetchLike;
  openBrowser?: (url: string) => Promise<void> | void;
  now?: () => number;
}

const GoogleClientSecretSchema = z.object({
  installed: z
    .object({
      client_id: z.string().min(1),
      client_secret: z.string().optional(),
      auth_uri: z.string().url().optional(),
      token_uri: z.string().url().optional(),
    })
    .optional(),
  web: z
    .object({
      client_id: z.string().min(1),
      client_secret: z.string().optional(),
      auth_uri: z.string().url().optional(),
      token_uri: z.string().url().optional(),
    })
    .optional(),
});

const TokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().optional(),
  expires_in: z.number().positive().optional(),
  scope: z.string().optional(),
});

/** Generate RFC 7636 PKCE verifier, S256 challenge, and CSRF state. */
export function generatePkcePair(): PkcePair {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(16).toString('base64url');
  return { verifier, challenge, state };
}

/** Parse Google Cloud OAuth Desktop `client_secret.json` credentials cleanly. */
export async function parseGoogleDesktopClientSecret(
  filePath: string
): Promise<GoogleDesktopClientConfig> {
  const raw = await readFile(filePath, 'utf8');
  const parsed = GoogleClientSecretSchema.parse(JSON.parse(raw));
  const block = parsed.installed ?? parsed.web;
  if (!block) {
    throw new Error('Arquivo JSON não contém seção "installed" ou "web" de cliente OAuth.');
  }
  return {
    clientId: block.client_id,
    clientSecret: block.client_secret,
    authorizationEndpoint: block.auth_uri ?? GOOGLE_OAUTH_AUTH_URL,
    tokenEndpoint: block.token_uri ?? GOOGLE_OAUTH_TOKEN_URL,
  };
}

/** Open an http/https URL in the OS default browser without shell argument splitting issues. */
export async function openSystemBrowser(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) {
    throw new Error('URL OAuth inválida.');
  }

  if (process.platform === 'win32') {
    const psEscaped = url.replace(/'/g, "''");
    const proc = Bun.spawn(
      ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', `Start-Process '${psEscaped}'`],
      { stdout: 'ignore', stderr: 'ignore' }
    );
    await proc.exited;
    return;
  }

  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const proc = Bun.spawn([opener, url], { stdout: 'ignore', stderr: 'ignore' });
  await proc.exited;
}

/** Execute browser OAuth 2.0 Authorization Code + PKCE login with ephemeral localhost loopback. */
export async function runPkceLoopbackLogin(
  config: PkceLoginConfig,
  deps: OAuthDeps = {}
): Promise<OAuthCredential> {
  const fetchFn = deps.fetchFn ?? fetch;
  const openBrowser = deps.openBrowser ?? openSystemBrowser;
  const now = deps.now ?? Date.now;
  const pkce = generatePkcePair();
  const timeoutMs = config.timeoutMs ?? 180_000;

  let resolveCode!: (code: string) => void;
  let rejectCode!: (err: Error) => void;
  const codePromise = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname !== '/callback') {
        return new Response('Not found', { status: 404 });
      }

      const error = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');

      if (error) {
        rejectCode(new Error(`OAuth recusado: ${error}`));
        return new Response('<h1>Autenticacao cancelada</h1><p>Voce pode fechar esta aba.</p>', {
          status: 400,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }

      if (!code || state !== pkce.state) {
        rejectCode(new Error('Callback OAuth inválido (state/code ausente ou incorreto).'));
        return new Response('<h1>Erro de validacao OAuth</h1>', {
          status: 400,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }

      resolveCode(code);
      return new Response(
        '<h1>PetCode conectado!</h1><p>Autenticacao concluida. Volte para o terminal.</p>',
        { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
      );
    },
  });

  const redirectUri = `http://127.0.0.1:${server.port}/callback`;
  const authUrl = new URL(config.authorizationEndpoint);
  authUrl.searchParams.set('client_id', config.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', config.scope);
  authUrl.searchParams.set('state', pkce.state);
  authUrl.searchParams.set('code_challenge', pkce.challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    timer = setTimeout(() => {
      rejectCode(new Error('Tempo limite aguardando login OAuth no navegador.'));
    }, timeoutMs);

    await openBrowser(authUrl.toString());
    const code = await codePromise;

    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.clientId,
      code,
      code_verifier: pkce.verifier,
      redirect_uri: redirectUri,
    });
    if (config.clientSecret) {
      form.set('client_secret', config.clientSecret);
    }

    const tokenRes = await fetchFn(config.tokenEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text().catch(() => '');
      throw new Error(`Falha ao trocar código OAuth (HTTP ${tokenRes.status}): ${errText}`);
    }

    const tokenData = TokenResponseSchema.parse(await tokenRes.json());
    return {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: now() + (tokenData.expires_in ?? 3600) * 1000,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      tokenEndpoint: config.tokenEndpoint,
      scope: tokenData.scope ?? config.scope,
    };
  } finally {
    if (timer) clearTimeout(timer);
    server.stop(true);
  }
}

/** Refresh an expiring OAuth credential transparently when within 60 seconds of expiry. */
export async function refreshOAuthToken(
  cred: OAuthCredential,
  deps: Pick<OAuthDeps, 'fetchFn' | 'now'> = {}
): Promise<OAuthCredential> {
  const now = deps.now ?? Date.now;
  if (now() + 60_000 < cred.expiresAt) {
    return cred;
  }
  if (!cred.refreshToken) {
    throw new Error('Token OAuth expirado sem refresh_token. Faça login novamente.');
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: cred.clientId,
    refresh_token: cred.refreshToken,
  });
  if (cred.clientSecret) {
    form.set('client_secret', cred.clientSecret);
  }

  const res = await fetchFn(cred.tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Falha no refresh OAuth (HTTP ${res.status}): ${errText}`);
  }

  const refreshed = TokenResponseSchema.parse(await res.json());
  return {
    ...cred,
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token ?? cred.refreshToken,
    expiresAt: now() + (refreshed.expires_in ?? 3600) * 1000,
    scope: refreshed.scope ?? cred.scope,
  };
}
