import { afterEach, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthStore, maskSecret } from '../src/auth/auth-store';
import { probeCliAuthStatus } from '../src/auth/cli-status';
import {
  generatePkcePair,
  parseGoogleDesktopClientSecret,
  refreshOAuthToken,
  runPkceLoopbackLogin,
} from '../src/auth/oauth-pkce';
import { SettingsStore } from '../src/auth/settings-store';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('auth & settings stores', () => {
  it('persists SettingsStore and AuthStore atomically with env precedence and secret masking', async () => {
    const root = await makeTempDir('petcode-auth-');
    const settings = new SettingsStore(root);
    const auth = new AuthStore(root);

    const initialSettings = await settings.load();
    expect(initialSettings.disabledSkills).toEqual([]);

    await settings.save({
      activeProvider: 'google-oauth',
      activeModel: 'gemini-2.5-flash',
      disabledSkills: ['sample'],
      extraSkillDirs: [],
    });
    expect((await settings.load()).activeProvider).toBe('google-oauth');

    await auth.setApiKey('anthropic-api', 'sk-ant-api03-1234567890abcdef');
    expect(auth.resolveApiKey('anthropic-api', await auth.load(), {})).toBe(
      'sk-ant-api03-1234567890abcdef'
    );
    expect(
      auth.resolveApiKey('anthropic-api', await auth.load(), {
        ANTHROPIC_API_KEY: 'sk-ant-env-override-xyz',
      })
    ).toBe('sk-ant-env-override-xyz');

    expect(maskSecret('sk-ant-api03-1234567890abcdef')).toBe('sk-ant...cdef');
    expect(maskSecret('short')).toBe('***');
  });
});

describe('OAuth PKCE & Google Desktop client secret', () => {
  it('generates valid S256 PKCE verifier/challenge and parses Google client_secret.json', async () => {
    const pkce = generatePkcePair();
    expect(pkce.verifier.length).toBeGreaterThanOrEqual(43);
    const expectedChallenge = createHash('sha256').update(pkce.verifier).digest('base64url');
    expect(pkce.challenge).toBe(expectedChallenge);
    expect(pkce.state.length).toBeGreaterThanOrEqual(16);

    const root = await makeTempDir('petcode-gsec-');
    const secPath = join(root, 'client_secret.json');
    await writeFile(
      secPath,
      JSON.stringify({
        installed: {
          client_id: 'test-client.apps.googleusercontent.com',
          client_secret: 'test-secret',
          auth_uri: 'https://accounts.google.com/o/oauth2/v2/auth',
          token_uri: 'https://oauth2.googleapis.com/token',
        },
      }),
      'utf8'
    );

    const parsed = await parseGoogleDesktopClientSecret(secPath);
    expect(parsed.clientId).toBe('test-client.apps.googleusercontent.com');
    expect(parsed.clientSecret).toBe('test-secret');
  });

  it('completes OAuth loopback PKCE exchange and refreshes expiring tokens', async () => {
    const fetchCalls: Array<{ url: string; body: string }> = [];
    const nowMs = 1_700_000_000_000;

    const cred = await runPkceLoopbackLogin(
      {
        clientId: 'client-123',
        clientSecret: 'secret-456',
        authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenEndpoint: 'https://oauth2.googleapis.com/token',
        scope: 'https://www.googleapis.com/auth/generative-language.retriever',
        timeoutMs: 5000,
      },
      {
        now: () => nowMs,
        openBrowser: async (authUrl) => {
          const u = new URL(authUrl);
          const redirectUri = u.searchParams.get('redirect_uri')!;
          const state = u.searchParams.get('state')!;
          expect(u.searchParams.get('code_challenge_method')).toBe('S256');
          const res = await fetch(`${redirectUri}?code=auth-code-999&state=${state}`);
          expect(res.status).toBe(200);
        },
        fetchFn: async (url: string | URL | Request, init?: RequestInit) => {
          fetchCalls.push({ url: String(url), body: String(init?.body ?? '') });
          return new Response(
            JSON.stringify({
              access_token: 'access-tok-1',
              refresh_token: 'refresh-tok-1',
              expires_in: 3600,
              token_type: 'Bearer',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        },
      }
    );

    expect(cred.accessToken).toBe('access-tok-1');
    expect(cred.refreshToken).toBe('refresh-tok-1');
    expect(cred.expiresAt).toBe(nowMs + 3_600_000);
    expect(fetchCalls[0].body).toContain('code=auth-code-999');
    expect(fetchCalls[0].body).toContain('code_verifier=');

    const refreshed = await refreshOAuthToken(cred, {
      now: () => cred.expiresAt - 10_000,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            access_token: 'access-tok-2',
            expires_in: 7200,
          }),
          { status: 200 }
        ),
    });

    expect(refreshed.accessToken).toBe('access-tok-2');
    expect(refreshed.refreshToken).toBe('refresh-tok-1');
  });
});

describe('CLI auth status probing', () => {
  it('parses claude-cli JSON status, codex-cli text status, and missing binaries safely', async () => {
    const claudeOk = await probeCliAuthStatus('claude-cli', async () => ({
      installed: true,
      exitCode: 0,
      stdout: JSON.stringify({ loggedIn: true, email: 'user@example.com', authMethod: 'claude.ai' }),
      stderr: '',
    }));
    expect(claudeOk.installed).toBe(true);
    expect(claudeOk.loggedIn).toBe(true);
    expect(claudeOk.accountLabel).toContain('user@example.com');

    const codexMissing = await probeCliAuthStatus('codex-cli', async () => ({
      installed: false,
      exitCode: 127,
      stdout: '',
      stderr: 'ENOENT',
    }));
    expect(codexMissing.installed).toBe(false);
    expect(codexMissing.loggedIn).toBe(false);

    const agyOk = await probeCliAuthStatus('agy-cli', async () => ({
      installed: true,
      exitCode: 0,
      stdout: 'gemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-high\tClaude Opus 5.5\n',
      stderr: '',
    }));
    expect(agyOk.installed).toBe(true);
    expect(agyOk.loggedIn).toBe(true);
    expect(agyOk.detail).toContain('2 modelos');
  });

  it('persists reusable OAuth client config in AuthStore for one-click browser re-login', async () => {
    const root = await makeTempDir('petcode-oauth-cfg-');
    const auth = new AuthStore(root);
    await auth.setOAuthClientConfig('google-oauth', {
      clientId: 'saved-desktop.apps.googleusercontent.com',
      clientSecret: 'saved-secret',
    });
    const loaded = await auth.load();
    expect(loaded.oauthClients?.['google-oauth']?.clientId).toBe(
      'saved-desktop.apps.googleusercontent.com'
    );
  });
});
