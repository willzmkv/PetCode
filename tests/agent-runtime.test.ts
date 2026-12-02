import { afterEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentRuntime } from '../src/agent/runtime';
import type { PetEngine } from '../src/pet-engine/pet-engine';
import type { CliProcessHandle } from '../src/providers/cli-bridge/types';
import type { AgentEvent } from '../src/contracts/events';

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

function sseResponse(frames: string[]): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      for (const frame of frames) ctrl.enqueue(enc.encode(frame));
      ctrl.close();
    },
  });
  return new Response(stream, { status: 200 });
}

function makeCliProc(lines: string[], exitCode = 0): CliProcessHandle {
  const enc = new TextEncoder();
  return {
    stdout: new ReadableStream({
      start(ctrl) {
        for (const l of lines) ctrl.enqueue(enc.encode(`${l}\n`));
        ctrl.close();
      },
    }),
    stderr: new ReadableStream({ start(c) { c.close(); } }),
    exited: Promise.resolve(exitCode),
    kill: () => undefined,
  };
}

describe('AgentRuntime & compaction & resume', () => {
  it('executes multi-turn tool calls, activates $skill mentions, and emits PetEngine events', async () => {
    const root = await makeTempDir('petcode-rt-');
    const ws = join(root, 'ws');
    const userDir = join(root, 'user');
    await mkdir(join(ws, 'src'), { recursive: true });
    await mkdir(join(ws, '.agents', 'skills', 'code-style'), { recursive: true });
    await writeFile(join(ws, 'src', 'a.txt'), 'hello', 'utf8');
    await writeFile(
      join(ws, '.agents', 'skills', 'code-style', 'SKILL.md'),
      '---\nname: code-style\ndescription: Style guide\n---\nAlways check file contents cleanly.\n',
      'utf8'
    );

    let callIndex = 0;
    let firstSystemPrompt = '';
    let firstUserPrompt = '';
    const runtime = new AgentRuntime({
      workspaceRoot: ws,
      userConfigDir: userDir,
      homeDir: userDir,
      env: {},
      fetchFn: async (_url, init) => {
        callIndex += 1;
        const body = JSON.parse(String(init?.body ?? '{}'));
        if (callIndex === 1) {
          firstSystemPrompt = body.system;
          firstUserPrompt = JSON.stringify(body.messages);
          return sseResponse([
            'data: {"type":"message_start","message":{"usage":{"input_tokens":50,"output_tokens":0}}}\n\n',
            'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"read_file","input":{"path":"src/a.txt"}}}\n\n',
            'data: {"type":"content_block_stop","index":0}\n\n',
            'data: {"type":"message_delta","usage":{"output_tokens":15}}\n\n',
            'data: {"type":"message_stop"}\n\n',
          ]);
        }
        return sseResponse([
          'data: {"type":"message_start","message":{"usage":{"input_tokens":70,"output_tokens":0}}}\n\n',
          'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Arquivo contém hello."}}\n\n',
          'data: {"type":"content_block_stop","index":0}\n\n',
          'data: {"type":"message_delta","usage":{"output_tokens":12}}\n\n',
          'data: {"type":"message_stop"}\n\n',
        ]);
      },
      cliRunner: async () => ({ installed: false, exitCode: 127, stdout: '', stderr: '' }),
    });

    await runtime.init();
    await runtime.login('anthropic-api', 'sk-ant-test-key-123456');
    await runtime.setModel('anthropic-api');

    const events: AgentEvent[] = [];
    const chunks: string[] = [];
    const res = await runtime.runTurn('Leia src/a.txt usando $code-style', {
      onAgentEvent: (e) => events.push(e),
      onStreamDelta: (c) => chunks.push(c.text),
      onLog: () => undefined,
      onApprovalRequired: async () => false,
    });

    expect(res.text).toBe('Arquivo contém hello.');
    expect(res.rounds).toBe(2);
    expect(firstSystemPrompt).toContain('code-style');
    expect(firstUserPrompt).toContain('Always check file contents cleanly.');
    expect(events.some((e) => e.type === 'tool_read' && e.target === 'src/a.txt')).toBe(true);
    expect(events.some((e) => e.type === 'task_done' && e.success)).toBe(true);
    expect(events.some((e) => e.type === 'token_usage')).toBe(true);
    expect(chunks.join('')).toBe('Arquivo contém hello.');
  });

  it('asks approval for destructive bash commands inside turn loop and handles denial cleanly', async () => {
    const root = await makeTempDir('petcode-rt-guard-');
    const ws = join(root, 'ws');
    const userDir = join(root, 'user');
    await mkdir(ws, { recursive: true });

    let round = 0;
    const runtime = new AgentRuntime({
      workspaceRoot: ws,
      userConfigDir: userDir,
      homeDir: userDir,
      env: { ANTHROPIC_API_KEY: 'sk-ant-env-123456789' },
      fetchFn: async () => {
        round += 1;
        if (round === 1) {
          return sseResponse([
            'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"b1","name":"bash","input":{"command":"rm -rf ./tmp"}}}\n\n',
            'data: {"type":"content_block_stop","index":0}\n\n',
            'data: {"type":"message_stop"}\n\n',
          ]);
        }
        return sseResponse([
          'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Ok, não executei rm."}}\n\n',
          'data: {"type":"content_block_stop","index":0}\n\n',
          'data: {"type":"message_stop"}\n\n',
        ]);
      },
      cliRunner: async () => ({ installed: false, exitCode: 127, stdout: '', stderr: '' }),
    });

    await runtime.init();
    const asked: string[] = [];
    const res = await runtime.runTurn('Limpe tmp', {
      onAgentEvent: () => undefined,
      onStreamDelta: () => undefined,
      onLog: () => undefined,
      onApprovalRequired: async (req) => {
        asked.push(req.command);
        return false;
      },
    });

    expect(asked).toEqual(['rm -rf ./tmp']);
    expect(res.text).toBe('Ok, não executei rm.');
  });

  it('compacts older turns via LLM preserving recent turns, generates LLM handoff summary, and resumes from .md', async () => {
    const root = await makeTempDir('petcode-compact-');
    const ws = join(root, 'ws');
    const userDir = join(root, 'user');
    const handoffStorage = join(ws, '.petcode');
    await mkdir(handoffStorage, { recursive: true });

    let llmCalls = 0;
    const runtime = new AgentRuntime({
      workspaceRoot: ws,
      userConfigDir: userDir,
      homeDir: userDir,
      retainRecentMessages: 2,
      env: { OPENAI_API_KEY: 'sk-openai-test-123456' },
      fetchFn: async (_url, init) => {
        llmCalls += 1;
        const bodyStr = String(init?.body ?? '');
        if (bodyStr.includes('petcode-handoff-summary')) {
          return sseResponse([
            'data: {"choices":[{"delta":{"content":"{\\"goal\\":\\"Terminar módulo auth\\",\\"completed\\":[\\"Criou OAuth PKCE\\"],\\"decisions\\":[\\"Usar loopback local\\"],\\"nextSteps\\":[\\"Conectar UI\\"]}"}}]}\n\n',
            'data: [DONE]\n\n',
          ]);
        }
        if (bodyStr.includes('Resuma os turnos anteriores')) {
          return sseResponse([
            'data: {"choices":[{"delta":{"content":"Resumo compacto: módulo A pronto."}}]}\n\n',
            'data: [DONE]\n\n',
          ]);
        }
        return sseResponse([
          `data: {"choices":[{"delta":{"content":"Resposta ${llmCalls}"}}]}\n\n`,
          'data: [DONE]\n\n',
        ]);
      },
      cliRunner: async () => ({ installed: false, exitCode: 127, stdout: '', stderr: '' }),
    });

    await runtime.init();
    await runtime.setModel('openai-api');
    const noopHandlers = {
      onAgentEvent: () => undefined,
      onStreamDelta: () => undefined,
      onLog: () => undefined,
      onApprovalRequired: async () => true,
    };

    await runtime.runTurn('Turno 1', noopHandlers);
    await runtime.runTurn('Turno 2', noopHandlers);
    expect(runtime.getState().historyLength).toBe(4);

    const compacted = await runtime.compactHistory();
    expect(compacted.compacted).toBe(true);
    expect(compacted.usedLlm).toBe(true);
    expect(compacted.afterCount).toBe(3); // 1 summary message + 2 retained recent messages
    expect(compacted.summaryText).toContain('Resumo compacto');

    const summary = await runtime.prepareHandoffSummary('tokens', {
      recentEvents: ['tool_read src/auth.ts'],
      touchedFiles: ['src/auth.ts'],
    });
    expect(summary.generatedBy).toBe('llm');
    expect(summary.goal).toBe('Terminar módulo auth');

    const handoffFile = join(handoffStorage, 'handoffs', 'resume-test.md');
    await mkdir(join(handoffStorage, 'handoffs'), { recursive: true });
    await writeFile(
      handoffFile,
      [
        '# Handoff',
        '```petcode-handoff-json',
        JSON.stringify({
          goal: 'Continuar auth',
          completed: ['PKCE ok'],
          decisions: ['Loopback local'],
          nextSteps: ['Testar login'],
          touchedFiles: ['src/auth.ts'],
          sessionId: 'claude-sess-77',
          provider: 'claude-cli',
        }),
        '```',
      ].join('\n'),
      'utf8'
    );

    const resumed = await runtime.resumeFromHandoff(handoffFile, handoffStorage);
    expect(resumed.goal).toBe('Continuar auth');
    expect(runtime.getState().historyLength).toBe(2); // synthetic restored user + assistant anchor
  });

  it('delegates turns cleanly to claude-cli official bridge and propagates sessionId', async () => {
    const root = await makeTempDir('petcode-rt-cli-');
    const ws = join(root, 'ws');
    const userDir = join(root, 'user');
    await mkdir(ws, { recursive: true });

    const runtime = new AgentRuntime({
      workspaceRoot: ws,
      userConfigDir: userDir,
      homeDir: userDir,
      env: {},
      cliRunner: async (args) => {
        if (args[0] === 'claude') {
          return {
            installed: true,
            exitCode: 0,
            stdout: JSON.stringify({ loggedIn: true, email: 'dev@acme.com' }),
            stderr: '',
          };
        }
        return { installed: false, exitCode: 127, stdout: '', stderr: '' };
      },
      cliSpawnFn: async () =>
        makeCliProc([
          JSON.stringify({ type: 'system', session_id: 'claude-s-1' }),
          JSON.stringify({
            type: 'result',
            is_error: false,
            session_id: 'claude-s-1',
            result: 'Feito via Claude CLI',
            usage: { input_tokens: 10, output_tokens: 5 },
          }),
        ]),
    });

    await runtime.init();
    expect(runtime.getState().provider).toBe('claude-cli');

    const res = await runtime.runTurn('Oi Claude', {
      onAgentEvent: () => undefined,
      onStreamDelta: () => undefined,
      onLog: () => undefined,
      onApprovalRequired: async () => false,
    });
    expect(res.text).toBe('Feito via Claude CLI');
    expect(res.sessionId).toBe('claude-s-1');
  });

  it('delegates turns cleanly to agy-cli Antigravity bridge and preserves conversation_id', async () => {
    const root = await makeTempDir('petcode-rt-agy-');
    const ws = join(root, 'ws');
    const userDir = join(root, 'user');
    await mkdir(ws, { recursive: true });

    const seenEvents: AgentEvent[] = [];
    const runtime = new AgentRuntime({
      workspaceRoot: ws,
      userConfigDir: userDir,
      homeDir: userDir,
      env: {},
      cliRunner: async (args) => {
        if (args[0] === 'agy') {
          return {
            installed: true,
            exitCode: 0,
            stdout: 'Available models:\n  gemini-4-neon-high\n  claude-sonnet-5-5-high\n',
            stderr: '',
          };
        }
        return { installed: false, exitCode: 127, stdout: '', stderr: '' };
      },
      cliSpawnFn: async () =>
        makeCliProc([
          JSON.stringify({ event: 'init', conversation_id: 'agy-conv-1' }),
          JSON.stringify({
            event: 'step_update',
            step_update: {
              state: 'DONE',
              step_type: 'agent_response',
              text_delta: 'Olá do Antigravity!',
              usage: { input_tokens: 15, output_tokens: 6, total_tokens: 21 },
            },
          }),
          JSON.stringify({
            event: 'result',
            result: {
              conversation_id: 'agy-conv-1',
              status: 'SUCCESS',
              response: 'Olá do Antigravity!',
              usage: { input_tokens: 15, output_tokens: 6, total_tokens: 21 },
            },
          }),
        ]),
    });

    await runtime.init();
    expect(runtime.getState().provider).toBe('agy-cli');
    expect(runtime.getState().connectedProviders['agy-cli']).toBe(true);

    const res = await runtime.runTurn('Oi Agy', {
      onAgentEvent: (ev) => seenEvents.push(ev),
      onStreamDelta: () => undefined,
      onLog: () => undefined,
      onApprovalRequired: async () => false,
    });
    expect(res.text).toBe('Olá do Antigravity!');
    expect(res.sessionId).toBe('agy-conv-1');
    expect(seenEvents.some((ev) => ev.type === 'token_usage')).toBe(true);
  });

  it('auto-detects workspace client_secret.json and persists reusable OAuth config for 1-click browser login', async () => {
    const root = await makeTempDir('petcode-rt-goauth-');
    const ws = join(root, 'ws');
    const userDir = join(root, 'user');
    await mkdir(ws, { recursive: true });

    const clientSecretPath = join(ws, 'client_secret_test.json');
    await writeFile(
      clientSecretPath,
      JSON.stringify({
        installed: {
          client_id: 'auto-client-123.apps.googleusercontent.com',
          client_secret: 'sec-123',
          auth_uri: 'https://accounts.google.com/o/oauth2/auth',
          token_uri: 'https://oauth2.googleapis.com/token',
        },
      }),
      'utf8'
    );

    const openedUrls: string[] = [];
    const runtime = new AgentRuntime({
      workspaceRoot: ws,
      userConfigDir: userDir,
      homeDir: userDir,
      env: {},
      cliRunner: async () => ({ installed: false, exitCode: 127, stdout: '', stderr: '' }),
      openBrowser: async (rawUrl) => {
        openedUrls.push(rawUrl);
        const parsed = new URL(rawUrl);
        const redirectUri = parsed.searchParams.get('redirect_uri')!;
        const state = parsed.searchParams.get('state')!;
        await fetch(`${redirectUri}?code=auth-code-1&state=${encodeURIComponent(state)}`);
      },
      fetchFn: async (input) => {
        if (String(input).includes('oauth2.googleapis.com/token')) {
          return new Response(
            JSON.stringify({
              access_token: 'ya29.loopback-token',
              refresh_token: '1//refresh-token',
              expires_in: 3600,
              token_type: 'Bearer',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('not found', { status: 404 });
      },
    });

    await runtime.init();
    expect(await runtime.hasGoogleOAuthClientConfig()).toBe(true);

    const loginRes = await runtime.login('google-oauth');
    expect(loginRes.ok).toBe(true);
    expect(openedUrls.length).toBe(1);
    expect(openedUrls[0]).toContain('accounts.google.com');
    expect(runtime.getState().provider).toBe('google-oauth');

    const stored = await runtime.authStore.load();
    expect(stored.oauthClients?.['google-oauth']?.clientId).toBe(
      'auto-client-123.apps.googleusercontent.com'
    );

    // Even after removing client_secret_test.json from workspace, saved oauthClients keeps 1-click ready
    await rm(clientSecretPath, { force: true });
    expect(await runtime.hasGoogleOAuthClientConfig()).toBe(true);
  });
});
