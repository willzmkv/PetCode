import { describe, expect, it } from 'bun:test';
import type { AgentEvent } from '../src/contracts/events';
import { AnthropicApiProvider } from '../src/providers/anthropic-api';
import { ClaudeCliBridge } from '../src/providers/cli-bridge/claude-cli';
import { CodexCliBridge } from '../src/providers/cli-bridge/codex-cli';
import { AgyCliBridge } from '../src/providers/cli-bridge/agy-cli';
import type { CliProcessHandle } from '../src/providers/cli-bridge/types';
import { GoogleGeminiProvider } from '../src/providers/google-gemini';
import { OpenAiApiProvider } from '../src/providers/openai-api';
import { parseNdjsonStream, parseSseStream } from '../src/providers/sse';
import { LOCAL_TOOL_SPECS } from '../src/tools/local-tools';

function streamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(enc.encode(chunk));
      }
      controller.close();
    },
  });
}

function makeMockProc(lines: string[], exitCode = 0, stderr = ''): CliProcessHandle {
  return {
    stdout: streamFromChunks(lines.map((l) => `${l}\n`)),
    stderr: streamFromChunks(stderr ? [stderr] : []),
    exited: Promise.resolve(exitCode),
    kill: () => undefined,
  };
}

describe('SSE & NDJSON parsers', () => {
  it('parses chunked SSE events cleanly including multiline data and CRLF', async () => {
    const body = streamFromChunks([
      'event: message_start\r\ndata: {"a":',
      '1}\r\n\r\ndata: hello\ndata: world\n\n',
      'data: [DONE]\n\n',
    ]);
    const events: Array<{ event?: string; data: string }> = [];
    await parseSseStream(body, (ev) => events.push(ev));
    expect(events).toEqual([
      { event: 'message_start', data: '{"a":1}' },
      { event: undefined, data: 'hello\nworld' },
      { event: undefined, data: '[DONE]' },
    ]);
  });

  it('parses chunked NDJSON streams cleanly', async () => {
    const body = streamFromChunks(['{"id":1}\n{"id":', '2}\n']);
    const items: unknown[] = [];
    await parseNdjsonStream(body, (obj) => items.push(obj));
    expect(items).toEqual([{ id: 1 }, { id: 2 }]);
  });
});

describe('HTTP SSE direct providers', () => {
  it('streams Anthropic Messages SSE including thinking, text, tool_use, and usage', async () => {
    const sseBody = streamFromChunks([
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":120,"output_tokens":0}}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Planejando..."}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Lendo arquivo."}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"tu_1","name":"read_file","input":{}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"src/index.ts\\"}"}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":2}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":45}}\n\n',
      'event: message_stop\ndata: {"type":"message_stop"}\n\n',
    ]);

    let capturedAuth = '';
    const provider = new AnthropicApiProvider({
      getApiKey: async () => 'sk-ant-test',
      fetchFn: async (_url, init) => {
        capturedAuth = String((init?.headers as Record<string, string>)['x-api-key'] ?? '');
        return new Response(sseBody, { status: 200 });
      },
    });

    const deltas: string[] = [];
    const thinkings: string[] = [];
    const res = await provider.completeTurn(
      {
        model: 'claude-sonnet-4-20250514',
        systemPrompt: 'Sys',
        messages: [{ role: 'user', text: 'Oi' }],
        tools: [...LOCAL_TOOL_SPECS],
      },
      {
        onTextDelta: (t) => deltas.push(t),
        onThinkingDelta: (t) => thinkings.push(t),
      }
    );

    expect(capturedAuth).toBe('sk-ant-test');
    expect(thinkings.join('')).toBe('Planejando...');
    expect(deltas.join('')).toBe('Lendo arquivo.');
    expect(res.toolCalls).toEqual([
      { id: 'tu_1', name: 'read_file', arguments: { path: 'src/index.ts' } },
    ]);
    expect(res.usage).toEqual({ inputTokens: 120, outputTokens: 45, totalTokens: 165 });
  });

  it('streams OpenAI Chat Completions SSE with partial tool_calls and usage', async () => {
    const sseBody = streamFromChunks([
      'data: {"choices":[{"delta":{"content":"Vou checar."}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"glob","arguments":"{\\"pattern\\":"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"src/*.ts\\"}"}}]}}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":80,"completion_tokens":20,"total_tokens":100}}\n\n',
      'data: [DONE]\n\n',
    ]);

    const provider = new OpenAiApiProvider({
      getBearerToken: async () => 'sk-openai-test',
      fetchFn: async () => new Response(sseBody, { status: 200 }),
    });

    const text: string[] = [];
    const res = await provider.completeTurn(
      {
        model: 'gpt-4o',
        systemPrompt: 'Sys',
        messages: [{ role: 'user', text: 'Liste arquivos' }],
        tools: [...LOCAL_TOOL_SPECS],
      },
      { onTextDelta: (t) => text.push(t) }
    );

    expect(text.join('')).toBe('Vou checar.');
    expect(res.toolCalls).toEqual([
      { id: 'call_1', name: 'glob', arguments: { pattern: 'src/*.ts' } },
    ]);
    expect(res.usage?.totalTokens).toBe(100);
  });

  it('streams Google Gemini SSE with OAuth Bearer header, functionCall, and usageMetadata', async () => {
    const sseBody = streamFromChunks([
      'data: {"candidates":[{"content":{"parts":[{"text":"Analisando "}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"grep","args":{"query":"PetEngine"}}}]}}],"usageMetadata":{"promptTokenCount":90,"candidatesTokenCount":30,"totalTokenCount":120}}\n\n',
    ]);

    let authHeader = '';
    const provider = new GoogleGeminiProvider({
      getAuthHeader: async () => ({ type: 'bearer', value: 'ya29.oauth-token' }),
      fetchFn: async (_url, init) => {
        authHeader = String((init?.headers as Record<string, string>).authorization ?? '');
        return new Response(sseBody, { status: 200 });
      },
    });

    const deltas: string[] = [];
    const res = await provider.completeTurn(
      {
        model: 'gemini-2.5-flash',
        systemPrompt: 'Sys',
        messages: [{ role: 'user', text: 'Busque PetEngine' }],
        tools: [...LOCAL_TOOL_SPECS],
      },
      { onTextDelta: (t) => deltas.push(t) }
    );

    expect(authHeader).toBe('Bearer ya29.oauth-token');
    expect(deltas.join('')).toBe('Analisando ');
    expect(res.toolCalls[0].name).toBe('grep');
    expect(res.toolCalls[0].arguments).toEqual({ query: 'PetEngine' });
    expect(res.usage?.totalTokens).toBe(120);
  });
});

describe('Official CLI Bridges', () => {
  it('parses Claude Code stream-json events into AgentEvents and preserves sessionId', async () => {
    const lines = [
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'claude-sess-42' }),
      JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            { type: 'thinking', thinking: 'Verificando arquivo...' },
            { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/index.ts' } },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        message: {
          content: [{ type: 'tool_result', tool_use_id: 't1', is_error: false }],
        },
      }),
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Tudo certo em src/index.ts!' }] },
      }),
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        session_id: 'claude-sess-42',
        result: 'Tudo certo em src/index.ts!',
        usage: { input_tokens: 200, output_tokens: 55 },
      }),
    ];

    let capturedArgs: string[] = [];
    const bridge = new ClaudeCliBridge(async (_cmd, args) => {
      capturedArgs = args;
      return makeMockProc(lines);
    });

    const events: AgentEvent[] = [];
    const deltas: string[] = [];
    const out = await bridge.runTurn({
      prompt: 'Leia src/index.ts',
      cwd: '/repo',
      handlers: {
        onAgentEvent: (ev) => events.push(ev),
        onStreamDelta: (c) => deltas.push(c.text),
        onLog: () => undefined,
        onApprovalRequired: async () => false,
      },
    });

    expect(capturedArgs).toContain('--output-format');
    expect(capturedArgs).toContain('stream-json');
    expect(out.sessionId).toBe('claude-sess-42');
    expect(out.text).toBe('Tudo certo em src/index.ts!');
    expect(out.usage?.totalTokens).toBe(255);
    expect(events.some((e) => e.type === 'tool_read' && e.target === 'src/index.ts')).toBe(true);
    expect(events.some((e) => e.type === 'task_done' && e.success)).toBe(true);
    expect(deltas).toContain('Verificando arquivo...');
  });

  it('parses Codex CLI JSONL events into AgentEvents and preserves thread sessionId', async () => {
    const lines = [
      JSON.stringify({ type: 'thread.started', thread_id: 'codex-thread-9' }),
      JSON.stringify({ type: 'turn.started' }),
      JSON.stringify({
        type: 'item.started',
        item: { id: 'i1', type: 'command_execution', command: 'bun test' },
      }),
      JSON.stringify({
        type: 'item.completed',
        item: { id: 'i1', type: 'command_execution', command: 'bun test', exit_code: 0 },
      }),
      JSON.stringify({
        type: 'item.completed',
        item: { id: 'i2', type: 'file_change', changes: [{ path: 'src/app.ts', kind: 'update' }] },
      }),
      JSON.stringify({
        type: 'item.completed',
        item: { id: 'i3', type: 'agent_message', text: 'Testes passando.' },
      }),
      JSON.stringify({
        type: 'turn.completed',
        usage: { input_tokens: 300, output_tokens: 70 },
      }),
    ];

    let capturedArgs: string[] = [];
    const bridge = new CodexCliBridge(async (_cmd, args) => {
      capturedArgs = args;
      return makeMockProc(lines);
    });
    const events: AgentEvent[] = [];
    const out = await bridge.runTurn({
      prompt: 'Rode bun test',
      cwd: '/repo',
      handlers: {
        onAgentEvent: (ev) => events.push(ev),
        onStreamDelta: () => undefined,
        onLog: () => undefined,
        onApprovalRequired: async () => false,
      },
    });

    expect(capturedArgs).toContain('-s');
    expect(capturedArgs).toContain('workspace-write');
    expect(out.sessionId).toBe('codex-thread-9');
    expect(out.text).toBe('Testes passando.');
    expect(out.usage?.totalTokens).toBe(370);
    expect(events.some((e) => e.type === 'tool_exec' && e.command === 'bun test')).toBe(true);
    expect(events.some((e) => e.type === 'tool_write' && e.target === 'src/app.ts')).toBe(true);
    expect(events.some((e) => e.type === 'task_done' && e.success)).toBe(true);
  });

  it('parses Antigravity agy CLI stream-json events into AgentEvents and preserves conversation_id', async () => {
    const lines = [
      JSON.stringify({ event: 'init', conversation_id: 'agy-conv-55' }),
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'agy-conv-55',
          step_index: 2,
          state: 'ACTIVE',
          step_type: 'tool',
          tool_name: 'read_file',
          tool_info: { name: 'read_file', parameters: { Path: 'package.json' } },
        },
      }),
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'agy-conv-55',
          step_index: 2,
          state: 'DONE',
          step_type: 'tool',
          tool_name: 'read_file',
        },
      }),
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'agy-conv-55',
          step_index: 3,
          state: 'ACTIVE',
          step_type: 'agent_response',
          text_delta: 'AGY ',
        },
      }),
      JSON.stringify({
        event: 'step_update',
        step_update: {
          conversation_id: 'agy-conv-55',
          step_index: 3,
          state: 'ACTIVE',
          step_type: 'agent_response',
          text_delta: 'PRONTO',
        },
      }),
      JSON.stringify({
        event: 'result',
        result: {
          conversation_id: 'agy-conv-55',
          status: 'SUCCESS',
          response: 'AGY PRONTO',
          usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
        },
      }),
    ];

    let capturedArgs: string[] = [];
    const bridge = new AgyCliBridge(async (_cmd, args) => {
      capturedArgs = args;
      return makeMockProc(lines);
    });

    const events: AgentEvent[] = [];
    const deltas: string[] = [];
    const out = await bridge.runTurn({
      prompt: 'Leia package.json',
      cwd: '/repo',
      model: 'gemini-4-neon-high',
      handlers: {
        onAgentEvent: (ev) => events.push(ev),
        onStreamDelta: (c) => deltas.push(c.text),
        onLog: () => undefined,
        onApprovalRequired: async () => false,
      },
    });

    expect(capturedArgs).toContain('--output-format');
    expect(capturedArgs).toContain('stream-json');
    expect(capturedArgs).toContain('--model');
    expect(capturedArgs).toContain('gemini-4-neon-high');
    expect(out.sessionId).toBe('agy-conv-55');
    expect(out.text).toBe('AGY PRONTO');
    expect(out.usage?.totalTokens).toBe(120);
    expect(deltas.join('')).toBe('AGY PRONTO');
    expect(events.some((e) => e.type === 'tool_read' && e.target === 'package.json')).toBe(true);
    expect(events.some((e) => e.type === 'task_done' && e.success)).toBe(true);
  });
});
