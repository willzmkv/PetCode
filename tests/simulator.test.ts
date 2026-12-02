import { describe, expect, it } from 'bun:test';
import type { AgentEvent } from '../src/contracts/events';
import { runSimCommand } from '../src/simulator/agent-simulator';

describe('agent-simulator', () => {
  it('emits expected AgentEvents for thinking, read, write, error, and tokens', async () => {
    const events: AgentEvent[] = [];
    const logs: string[] = [];

    await runSimCommand('read', ['src/a.ts'], {
      emitEvent: (e) => events.push(e),
      log: (m) => logs.push(m),
      tokenBudget: 200_000,
    });
    await runSimCommand('tokens', ['90'], {
      emitEvent: (e) => events.push(e),
      log: (m) => logs.push(m),
      tokenBudget: 200_000,
    });

    expect(events[0]).toEqual({ type: 'tool_read', target: 'src/a.ts' });
    expect(events[1]).toEqual({ type: 'token_usage', tokensUsed: 180_000 });
    expect(logs.length).toBe(2);
  });

  it('handles thinking, idea, read/write defaults, exec, error, and done (default and fail)', async () => {
    const events: AgentEvent[] = [];
    const logs: string[] = [];
    const ctx = {
      emitEvent: (e: AgentEvent) => events.push(e),
      log: (m: string) => logs.push(m),
      tokenBudget: 200_000,
    };

    await runSimCommand('THINKING', [], ctx);
    await runSimCommand('idea', [], ctx);
    await runSimCommand('read', [], ctx);
    await runSimCommand('write', [], ctx);
    await runSimCommand('write', ['src/custom.ts'], ctx);
    await runSimCommand('exec', ['bun', 'run', 'typecheck'], ctx);
    await runSimCommand('exec', [], ctx);
    await runSimCommand('error', [], ctx);
    await runSimCommand('done', [], ctx);
    await runSimCommand('done', ['fail'], ctx);

    expect(events).toEqual([
      { type: 'thinking_start', detail: 'Analisando codebase...' },
      { type: 'thinking_idea' },
      { type: 'tool_read', target: 'src/index.ts' },
      { type: 'tool_write', target: 'src/app.ts' },
      { type: 'tool_write', target: 'src/custom.ts' },
      { type: 'tool_exec', command: 'bun run typecheck' },
      { type: 'tool_exec', command: 'bun test' },
      { type: 'tool_result', ok: false, summary: 'Falha simulada' },
      { type: 'task_done', success: true, summary: 'Tarefa concluída!' },
      { type: 'task_done', success: false, summary: 'Tarefa falhou!' },
    ]);
    expect(logs).toHaveLength(10);
  });

  it('handles tokens defaults, clamping, safe tokenBudget guard, and rejects invalid numeric args without NaN', async () => {
    const events: AgentEvent[] = [];
    const logs: string[] = [];

    await runSimCommand('tokens', [], {
      emitEvent: (e) => events.push(e),
      log: (m) => logs.push(m),
      tokenBudget: 100_000,
    });
    await runSimCommand('tokens', ['150'], {
      emitEvent: (e) => events.push(e),
      log: (m) => logs.push(m),
      tokenBudget: Number.NaN,
    });
    await runSimCommand('tokens', ['-20'], {
      emitEvent: (e) => events.push(e),
      log: (m) => logs.push(m),
      tokenBudget: 500,
    });

    expect(events).toEqual([
      { type: 'token_usage', tokensUsed: 85_000 },
      { type: 'token_usage', tokensUsed: 200_000 },
      { type: 'token_usage', tokensUsed: 0 },
    ]);

    for (const invalid of ['abc', 'NaN', 'Infinity', '']) {
      const badEvents: AgentEvent[] = [];
      const badLogs: string[] = [];
      await runSimCommand('tokens', [invalid], {
        emitEvent: (e) => badEvents.push(e),
        log: (m) => badLogs.push(m),
        tokenBudget: 200_000,
      });
      expect(badEvents).toEqual([]);
      expect(badLogs).toHaveLength(1);
      expect(badLogs[0].toLowerCase()).toContain('inválid');
    }
  });

  it('handles energy simulation and rejects invalid numeric args without calling setEnergyPct with NaN', async () => {
    const energyValues: number[] = [];
    const logs: string[] = [];

    await runSimCommand('energy', [], {
      emitEvent: () => {},
      log: (m) => logs.push(m),
      tokenBudget: 200_000,
      setEnergyPct: (pct) => energyValues.push(pct),
    });
    await runSimCommand('energy', ['42'], {
      emitEvent: () => {},
      log: (m) => logs.push(m),
      tokenBudget: 200_000,
      setEnergyPct: (pct) => energyValues.push(pct),
    });
    await runSimCommand('energy', ['150'], {
      emitEvent: () => {},
      log: (m) => logs.push(m),
      tokenBudget: 200_000,
      setEnergyPct: (pct) => energyValues.push(pct),
    });

    expect(energyValues).toEqual([0, 42, 100]);

    for (const invalid of ['xyz', 'NaN', 'Infinity', '']) {
      const badValues: number[] = [];
      const badLogs: string[] = [];
      await runSimCommand('energy', [invalid], {
        emitEvent: () => {},
        log: (m) => badLogs.push(m),
        tokenBudget: 200_000,
        setEnergyPct: (pct) => badValues.push(pct),
      });
      expect(badValues).toEqual([]);
      expect(badLogs).toHaveLength(1);
      expect(badLogs[0].toLowerCase()).toContain('inválid');
    }
  });

  it('executes workflow sequence deterministically with injected sleep and logs unknown subcommands', async () => {
    const events: AgentEvent[] = [];
    const logs: string[] = [];
    const delays: number[] = [];

    await runSimCommand('workflow', [], {
      emitEvent: (e) => events.push(e),
      log: (m) => logs.push(m),
      tokenBudget: 200_000,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    expect(events).toEqual([
      { type: 'thinking_start' },
      { type: 'tool_read', target: 'src/contracts/pet.ts' },
      { type: 'tool_write', target: 'src/pet-engine/pet-engine.ts' },
      { type: 'tool_exec', command: 'bun test' },
      { type: 'task_done', success: true },
    ]);
    expect(delays).toEqual([1200, 1200, 1200, 1000]);
    expect(logs).toHaveLength(2);

    const unknownEvents: AgentEvent[] = [];
    const unknownLogs: string[] = [];
    await runSimCommand('nope', [], {
      emitEvent: (e) => unknownEvents.push(e),
      log: (m) => unknownLogs.push(m),
      tokenBudget: 200_000,
    });
    expect(unknownEvents).toEqual([]);
    expect(unknownLogs).toEqual(['[sim] Subcomando desconhecido: nope']);
  });
});
