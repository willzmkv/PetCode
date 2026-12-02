import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { render as inkRender } from 'ink';
import { cleanup, render } from 'ink-testing-library';
import React from 'react';
import type { PetSnapshot } from '../src/contracts/events';
import { AgentRuntime } from '../src/agent/runtime';
import { main } from '../src/index';
import { PetEngine } from '../src/pet-engine/pet-engine';
import { App } from '../src/tui/App';
import { CommandInput } from '../src/tui/components/CommandInput';
import { EventStream, type LogEntry } from '../src/tui/components/EventStream';
import { ExhaustionBanner } from '../src/tui/components/ExhaustionBanner';
import { PetLcdPanel } from '../src/tui/components/PetLcdPanel';
import { PetSidebar } from '../src/tui/components/PetSidebar';
import { StatusBars } from '../src/tui/components/StatusBars';
import { TopDock } from '../src/tui/components/TopDock';
import { formatBar, formatMinutes, getLayoutMode } from '../src/tui/layout';

const tempDirs: string[] = [];

afterEach(() => {
  cleanup();
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const mockSnap: PetSnapshot = {
  petId: 'snoopy',
  petName: 'Snoopy',
  state: 'thinking',
  stateLabel: 'Pensando...',
  frameAsciiLines: Array.from({ length: 18 }, () => ' '.repeat(48)),
  needs: { energy: 80, hunger: 75, hygiene: 90, hydration: 85, mood: 88, health: 100 },
  workTimer: { workDurationMinutes: 480, remainingMinutes: 384, percentRemaining: 80 },
  tokens: { used: 40000, budget: 200000, percentUsed: 20, thresholdPct: 85 },
  pendingExhaustionPrompt: null,
};

async function waitForFrame(
  getFrame: () => string | undefined,
  predicate: (output: string) => boolean,
  timeoutMs = 2000
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const out = getFrame() ?? '';
    if (predicate(out)) return out;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const finalOut = getFrame() ?? '';
  if (predicate(finalOut)) return finalOut;
  throw new Error(`Timed out waiting for frame condition. Last frame:\n${finalOut}`);
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  if (predicate()) return;
  throw new Error('Timed out waiting for condition');
}

const flushEffects = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 25));

describe('TUI Layout A', () => {
  it('switches breakpoints cleanly at 105 and 60 columns', () => {
    expect(getLayoutMode(120)).toBe('sidebar');
    expect(getLayoutMode(105)).toBe('sidebar');
    expect(getLayoutMode(104)).toBe('topdock');
    expect(getLayoutMode(60)).toBe('topdock');
    expect(getLayoutMode(59)).toBe('compact');
    expect(getLayoutMode(0)).toBe('compact');
    expect(getLayoutMode(-10)).toBe('compact');
    expect(getLayoutMode(Number.NaN)).toBe('sidebar');
    expect(getLayoutMode(Number.POSITIVE_INFINITY)).toBe('sidebar');
  });

  it('clamps formatBar and formatMinutes safely for boundary and non-finite inputs', () => {
    expect(formatBar(0)).toBe('░░░░░░░░░░');
    expect(formatBar(100)).toBe('██████████');
    expect(formatBar(50)).toBe('█████░░░░░');
    expect(formatBar(-25)).toBe('░░░░░░░░░░');
    expect(formatBar(250)).toBe('██████████');
    expect(formatBar(Number.NaN)).toBe('░░░░░░░░░░');
    expect(formatBar(Number.POSITIVE_INFINITY)).toBe('░░░░░░░░░░');
    expect(formatBar(50, 6)).toBe('███░░░');
    expect(formatBar(100, 0)).toBe('');

    expect(formatMinutes(0)).toBe('00h00');
    expect(formatMinutes(60)).toBe('01h00');
    expect(formatMinutes(384)).toBe('06h24');
    expect(formatMinutes(1440)).toBe('24h00');
    expect(formatMinutes(-15)).toBe('00h00');
    expect(formatMinutes(Number.NaN)).toBe('00h00');
    expect(formatMinutes(Number.POSITIVE_INFINITY)).toBe('00h00');
  });

  it('renders StatusBars within 48 columns even with out-of-range/NaN values', () => {
    const weirdSnap: PetSnapshot = {
      ...mockSnap,
      needs: {
        energy: 150,
        hunger: -20,
        hygiene: Number.NaN,
        hydration: 99.6,
        mood: Number.POSITIVE_INFINITY,
        health: 0,
      },
      workTimer: { workDurationMinutes: 480, remainingMinutes: Number.NaN, percentRemaining: 0 },
      tokens: { used: 0, budget: 200000, percentUsed: 140, thresholdPct: 85 },
    };
    const { lastFrame } = render(<StatusBars snapshot={weirdSnap} />);
    const out = lastFrame() ?? '';
    const lines = out.split('\n');
    expect(lines).toHaveLength(4);
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(48);
    }
    expect(out).toContain('ENERGIA [██████████] 100% (00h00)');
    expect(out).toContain('FOME    [░░░░░░░░░░]   0%');
    expect(out).toContain('TOKENS [██████] 100%');
  });

  it('renders PetSidebar with pet name, state label, status bars, and 48-col aligned hints', () => {
    const { lastFrame } = render(<PetSidebar snapshot={mockSnap} />);
    const out = lastFrame() ?? '';
    expect(out).toContain('SNOOPY');
    expect(out).toContain('Pensando...');
    expect(out).toContain('ENERGIA');
    expect(out).toContain('TOKENS');
    expect(out).toContain('/feed /water /bath /play /pet /sleep /wake /heal');
    expect(out).toContain('/switch-pet /config /sim /status /help /quit');
  });

  it('renders shared PetLcdPanel with optional footerLines', () => {
    const { lastFrame } = render(
      <PetLcdPanel snapshot={mockSnap} footerLines={['linha-rodape']} />
    );
    const out = lastFrame() ?? '';
    expect(out).toContain('SNOOPY');
    expect(out).toContain('linha-rodape');
  });

  it('renders TopDock with pet name, state label, and status bars', () => {
    const { lastFrame } = render(<TopDock snapshot={mockSnap} />);
    const out = lastFrame() ?? '';
    expect(out).toContain('SNOOPY');
    expect(out).toContain('Pensando...');
    expect(out).toContain('ENERGIA');
    expect(out).toContain('TOKENS');
  });

  it('renders ExhaustionBanner prompt when pending', () => {
    const { lastFrame } = render(
      <ExhaustionBanner message="Snoopy está ficando exausto. Gerar relatório?" />
    );
    const out = lastFrame() ?? '';
    expect(out).toContain('Snoopy está ficando exausto');
    expect(out).toContain('[S/n]');
  });

  it('caps EventStream visible entries to the latest 18 lines for both strings and LogEntry objects', () => {
    const logs = Array.from({ length: 25 }, (_, i) => `evento-${i + 1}`);
    const { lastFrame, rerender } = render(<EventStream logs={logs} />);
    const out = lastFrame() ?? '';
    expect(out).not.toContain('evento-1\n');
    expect(out).not.toContain('evento-7');
    expect(out).toContain('evento-8');
    expect(out).toContain('evento-25');

    const entries: LogEntry[] = Array.from({ length: 20 }, (_, i) => ({
      id: i + 100,
      text: `entry-${i + 1}`,
    }));
    rerender(<EventStream logs={entries} />);
    const out2 = lastFrame() ?? '';
    expect(out2).not.toContain('entry-2\n');
    expect(out2).toContain('entry-3');
    expect(out2).toContain('entry-20');
  });

  it('handles typing, UTF-8, backspace/delete, split CRLF, and ignores ctrl/meta/control chars in CommandInput', async () => {
    const submitted: string[] = [];
    const { stdin, lastFrame } = render(
      <CommandInput placeholder="Digite algo..." onSubmit={(v) => submitted.push(v)} />
    );

    expect(lastFrame()).toContain('Digite algo...');
    await flushEffects();

    stdin.write('ação');
    await waitForFrame(lastFrame, (out) => out.includes('> ação'));

    stdin.write('\x01'); // Ctrl+A
    stdin.write('\x1b'); // Esc / meta
    stdin.write('\x1f'); // Unit separator (< 0x20)
    stdin.write('\t'); // Tab
    stdin.write('\b'); // Backspace removes 'o' -> 'açã'
    await waitForFrame(lastFrame, (out) => out.includes('> açã') && !out.includes('> ação'));

    stdin.write('\x7f'); // Delete removes 'ã' -> 'aç'
    await waitForFrame(lastFrame, (out) => out.includes('> aç') && !out.includes('> açã'));

    stdin.write('\r');
    // Split \r\n across chunks must NOT submit a second empty line
    stdin.write('\n');
    await waitForCondition(() => submitted.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(submitted).toEqual(['aç']);

    // Also handles single-chunk command + \r and split \r / \n paste
    stdin.write('/water\r');
    stdin.write('\n/pet\r');
    stdin.write('\n');
    await waitForCondition(() => submitted.length === 3);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(submitted).toEqual(['aç', '/water', '/pet']);
  });

  it('renders responsive App layout modes (sidebar, topdock, compact) and switches on resize', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-tui-modes-'));
    tempDirs.push(dir);
    const engine = new PetEngine({ storageDir: dir });
    await engine.init();

    const sidebarView = render(<App engine={engine} initialColumns={120} />);
    const sidebarOut = await waitForFrame(
      sidebarView.lastFrame,
      (out) => out.includes('SNOOPY') && out.includes('PETCODE AGENT')
    );
    expect(sidebarOut).toContain('SNOOPY');
    expect(sidebarOut).toContain('PETCODE AGENT');
    // Half-block LCD and UI have zero ANSI color sequences (3x/4x/9x/10x SGR codes)
    expect(sidebarOut).not.toMatch(/\x1b\[(?:3[0-9]|4[0-9]|9[0-9]|10[0-9])(?:;[0-9]+)*m/);
    sidebarView.unmount();

    const topdockView = render(<App engine={engine} initialColumns={80} />);
    const topdockOut = await waitForFrame(
      topdockView.lastFrame,
      (out) => out.includes('SNOOPY') && !out.includes('PETCODE AGENT')
    );
    expect(topdockOut).toContain('SNOOPY');
    expect(topdockOut).not.toContain('PETCODE AGENT');
    topdockView.unmount();

    const compactView = render(<App engine={engine} initialColumns={50} />);
    const compactOut = await waitForFrame(compactView.lastFrame, (out) =>
      out.includes('Amplie o terminal')
    );
    expect(compactOut).toContain('SNOOPY');
    expect(compactOut).toContain('Amplie o terminal');

    await flushEffects();
    // Simulate terminal resize from 50 -> 120 columns
    Object.defineProperty(compactView.stdout, 'columns', { value: 120, configurable: true });
    compactView.stdout.emit('resize');
    const resizedOut = await waitForFrame(compactView.lastFrame, (out) =>
      out.includes('PETCODE AGENT')
    );
    expect(resizedOut).toContain('PETCODE AGENT');
    compactView.unmount();
  });

  it('runs full interactive TUI flow (/switch-pet, /sim write, /sim tokens 85 + S handoff, /quit)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-tui-flow-'));
    tempDirs.push(dir);
    const engine = new PetEngine({ storageDir: dir });
    await engine.init();

    let quitCalled = 0;
    const { stdin, lastFrame } = render(
      <App engine={engine} initialColumns={120} onQuit={() => (quitCalled += 1)} />
    );

    await waitForFrame(lastFrame, (out) => out.includes('SNOOPY'));
    await flushEffects();

    // 1. Switch pet to coelho
    stdin.write('/switch-pet coelho\r');
    await waitForFrame(lastFrame, (out) => out.includes('COELHO'));
    expect(engine.getSnapshot().petId).toBe('coelho');

    // 2. Simulate tool write
    stdin.write('/sim write src/demo.ts\r');
    const writeOut = await waitForFrame(
      lastFrame,
      (out) => out.includes('Escrevendo') && out.includes('[sim] Escrevendo em src/demo.ts')
    );
    expect(writeOut).toContain('Escrevendo');
    expect(writeOut).toContain('[sim] Escrevendo em src/demo.ts');

    // 3. Trigger token exhaustion banner and confirm with 'S'
    stdin.write('/sim tokens 85\r');
    await waitForFrame(lastFrame, (out) => out.includes('[S/n]'));

    stdin.write('S\r');
    await waitForFrame(lastFrame, (out) => out.includes('Dormindo (zZ)'));

    const handoffDir = join(dir, 'handoffs');
    expect(existsSync(handoffDir)).toBe(true);
    const files = readdirSync(handoffDir);
    expect(files.some((f) => f.endsWith('-coelho-handoff.md'))).toBe(true);

    // 4. Quit cleanly
    stdin.write('/quit\r');
    await waitForCondition(() => quitCalled === 1);
    expect(quitCalled).toBe(1);
    expect(existsSync(join(dir, 'config.json'))).toBe(true);
    expect(existsSync(join(dir, 'state.json'))).toBe(true);
  });

  it('aborts in-flight /sim workflow and clears prompt timers cleanly on /sleep and /quit', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-tui-abort-'));
    tempDirs.push(dir);
    const engine = new PetEngine({ storageDir: dir });
    await engine.init();

    let quitCalled = 0;
    const { stdin, lastFrame } = render(
      <App engine={engine} initialColumns={120} onQuit={() => (quitCalled += 1)} />
    );

    await waitForFrame(lastFrame, (out) => out.includes('SNOOPY'));
    await flushEffects();

    // Prompt schedules 1500ms task_done, but /sleep clears pending prompt timer
    stdin.write('Analise esse bug\r');
    await waitForFrame(lastFrame, (out) => out.includes('> Analise esse bug'));

    stdin.write('/sleep\r');
    await waitForFrame(lastFrame, (out) => out.includes('Dormindo (zZ)'));

    // Start async /sim workflow (takes ~4.6s) and immediately /quit -> aborts without hanging
    stdin.write('/sim workflow\r');
    await waitForFrame(lastFrame, (out) => out.includes('[sim] Iniciando fluxo completo simulado...'));

    const quitStart = Date.now();
    stdin.write('/quit\r');
    await waitForCondition(() => quitCalled === 1);
    expect(Date.now() - quitStart).toBeLessThan(1000);
  });

  it('handles /help, /status, unknown commands, empty input, and declining exhaustion prompt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-tui-meta-'));
    tempDirs.push(dir);
    const engine = new PetEngine({ storageDir: dir });
    await engine.init();

    const { stdin, lastFrame } = render(<App engine={engine} initialColumns={120} />);
    await waitForFrame(lastFrame, (out) => out.includes('SNOOPY'));
    await flushEffects();

    // Empty input without pending prompt is ignored silently without [erro]
    stdin.write('   \r');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(lastFrame() ?? '').not.toContain('[erro]');

    stdin.write('/help\r');
    await waitForFrame(lastFrame, (out) => out.includes('Simulador:'));

    stdin.write('/status\r');
    await waitForFrame(lastFrame, (out) => out.includes('Snoopy: Parado | Energia'));

    stdin.write('/desconhecido\r');
    await waitForFrame(lastFrame, (out) => out.includes('[erro] Comando desconhecido'));

    // Trigger exhaustion and decline with 'n'
    stdin.write('/sim energy 0\r');
    await waitForFrame(lastFrame, (out) => out.includes('[S/n]'));

    stdin.write('n\r');
    await waitForFrame(lastFrame, (out) => out.includes('Alerta dispensado.'));
    expect(engine.getSnapshot().pendingExhaustionPrompt).toBeNull();
  });

  it('defaults missing stdout.columns to 80 (topdock) and preserves typed CommandInput buffer across resizes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-tui-resize-preserve-'));
    tempDirs.push(dir);
    const engine = new PetEngine({ storageDir: dir });
    await engine.init();

    // Default ink-testing-library stdout has columns = 100; verify fallback 80 when columns is 0
    const view = render(<App engine={engine} initialColumns={50} />);
    await waitForFrame(view.lastFrame, (out) => out.includes('Amplie o terminal'));
    await flushEffects();

    // Type partial input while in compact mode
    view.stdin.write('/feed abc');
    await waitForFrame(view.lastFrame, (out) => out.includes('> /feed abc'));

    // Resize 50 -> 120 (compact -> sidebar) and verify buffer survives
    Object.defineProperty(view.stdout, 'columns', { value: 120, configurable: true });
    view.stdout.emit('resize');
    const sidebarOut = await waitForFrame(
      view.lastFrame,
      (out) => out.includes('PETCODE AGENT') && out.includes('> /feed abc')
    );
    expect(sidebarOut).toContain('> /feed abc');

    // Submit preserved command and confirm it ran
    view.stdin.write('\r');
    await waitForFrame(view.lastFrame, (out) => out.includes('Comendo'));

    // Resize to columns=0 -> falls back to 80 cols (topdock)
    Object.defineProperty(view.stdout, 'columns', { value: 0, configurable: true });
    view.stdout.emit('resize');
    await waitForFrame(view.lastFrame, (out) => !out.includes('PETCODE AGENT') && out.includes('SNOOPY'));
    view.unmount();
  });

  it('cancels pending prompt timers on /sleep, confirmed handoff, and /sim workflow', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-tui-timer-cancel-'));
    tempDirs.push(dir);
    const engine = new PetEngine({ storageDir: dir });
    await engine.init();

    const { stdin, lastFrame } = render(
      <App engine={engine} initialColumns={120} promptDoneDelayMs={80} />
    );
    await waitForFrame(lastFrame, (out) => out.includes('SNOOPY'));
    await flushEffects();

    // 1. Prompt followed by /sleep -> timer must NOT wake pet after 80ms
    stdin.write('Analise 1\r');
    await waitForFrame(lastFrame, (out) => out.includes('> Analise 1'));
    stdin.write('/sleep\r');
    await waitForFrame(lastFrame, (out) => out.includes('Dormindo (zZ)'));
    await new Promise((resolve) => setTimeout(resolve, 140));
    expect(engine.getSnapshot().state).toBe('sleeping');

    // 2. Wake, trigger prompt + exhaustion + empty Enter confirmation -> timer must NOT wake sleep
    stdin.write('/wake\r');
    await waitForFrame(lastFrame, (out) => out.includes('Acordando'));
    stdin.write('Analise 2\r');
    await waitForFrame(lastFrame, (out) => out.includes('> Analise 2'));
    stdin.write('/sim tokens 85\r');
    await waitForFrame(lastFrame, (out) => out.includes('[S/n]'));
    stdin.write('\r'); // Empty Enter confirms [S/n]
    await waitForFrame(lastFrame, (out) => out.includes('Dormindo (zZ)'));
    await new Promise((resolve) => setTimeout(resolve, 140));
    expect(engine.getSnapshot().state).toBe('sleeping');

    // 3. Prompt followed by /sim workflow -> timer must NOT fire task_done, and /status runs immediately
    stdin.write('Analise 3\r');
    await waitForFrame(lastFrame, (out) => out.includes('> Analise 3'));
    stdin.write('/sim workflow\r');
    await waitForFrame(lastFrame, (out) => out.includes('[sim] Iniciando fluxo completo simulado...'));
    stdin.write('/status\r');
    await waitForFrame(lastFrame, (out) => out.includes('Snoopy: Pensando... | Energia'));
    await new Promise((resolve) => setTimeout(resolve, 140));
    expect(engine.getSnapshot().state).toBe('thinking');

    // 4. Subsequent /sim write aborts in-flight workflow immediately and transitions to writing
    stdin.write('/sim write src/keep.ts\r');
    await waitForFrame(lastFrame, (out) => out.includes('Escrevendo'));
    expect(engine.getSnapshot().state).toBe('writing');
  });

  it('serializes multi-line rapid commands strictly in order without duplicate handoffs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-tui-serialize-'));
    tempDirs.push(dir);
    const engine = new PetEngine({ storageDir: dir });
    await engine.init();

    const { stdin, lastFrame } = render(<App engine={engine} initialColumns={120} />);
    await waitForFrame(lastFrame, (out) => out.includes('SNOOPY'));
    await flushEffects();

    // /switch-pet coelho followed immediately in same chunk by /status must report Coelho
    stdin.write('/switch-pet coelho\n/status\n');
    await waitForFrame(lastFrame, (out) => out.includes('Coelho: Parado | Energia'));

    // /sim tokens 85 followed by S then S: only first S writes a handoff; second S is treated as prompt
    stdin.write('/sim tokens 85\nS\nS\n');
    await waitForFrame(lastFrame, (out) => out.includes('> S'));

    const handoffDir = join(dir, 'handoffs');
    const files = readdirSync(handoffDir);
    expect(files).toHaveLength(1);
    expect(files[0]).toContain('-coelho-handoff.md');

    // Also verify a batched chunk ending in /quit does not skip preceding non-workflow /sim commands
    const dir2 = mkdtempSync(join(tmpdir(), 'petcode-tui-batch-quit-'));
    tempDirs.push(dir2);
    const engine2 = new PetEngine({ storageDir: dir2 });
    await engine2.init();
    let quitCalled = 0;
    const batchView = render(
      <App engine={engine2} initialColumns={120} onQuit={() => (quitCalled += 1)} />
    );
    await waitForFrame(batchView.lastFrame, (out) => out.includes('SNOOPY'));
    await flushEffects();

    batchView.stdin.write('/switch-pet coelho\n/sim tokens 85\nS\n/quit\n');
    await waitForCondition(() => quitCalled === 1);
    const batchHandoffs = readdirSync(join(dir2, 'handoffs'));
    expect(batchHandoffs).toHaveLength(1);
    expect(batchHandoffs[0]).toContain('-coelho-handoff.md');
  });

  it('advances 250ms ticks, surfaces runtime warnings via subscribeWarnings, and exports main cleanly', async () => {
    expect(typeof main).toBe('function');

    const dir = mkdtempSync(join(tmpdir(), 'petcode-tui-tick-warn-'));
    tempDirs.push(dir);
    let tickCount = 0;
    let warnListener: ((msg: string) => void) | undefined;
    const engine = new PetEngine({ storageDir: dir });
    await engine.init();

    const origTick = engine.tick.bind(engine);
    engine.tick = () => {
      tickCount += 1;
      return origTick();
    };

    const { lastFrame } = render(
      <App
        engine={engine}
        initialColumns={120}
        subscribeWarnings={(listener) => {
          warnListener = listener;
          return () => {
            warnListener = undefined;
          };
        }}
      />
    );

    await waitForCondition(() => tickCount >= 2);
    expect(tickCount).toBeGreaterThanOrEqual(2);

    warnListener?.('Falha simulada de disco');
    await waitForFrame(lastFrame, (out) => out.includes('[aviso] Falha simulada de disco'));
  });

  it('handles non-TTY PassThrough stdin chunks, split CRLF, EOF leftover, onInputEnd, and stdin.pause() cleanup', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-tui-nontty-'));
    tempDirs.push(dir);
    const engine = new PetEngine({ storageDir: dir });
    await engine.init();

    const stdin = new PassThrough() as unknown as NodeJS.ReadStream & PassThrough;
    stdin.isTTY = false;
    let pauseCalls = 0;
    const origPause = stdin.pause.bind(stdin);
    stdin.pause = () => {
      pauseCalls += 1;
      return origPause();
    };

    const stdout = new PassThrough() as unknown as NodeJS.WriteStream & PassThrough;
    stdout.columns = 120;
    let output = '';
    stdout.on('data', (chunk: Buffer | string) => {
      output += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    });
    const stderr = new PassThrough() as unknown as NodeJS.WriteStream & PassThrough;

    let quitCount = 0;
    const instance = inkRender(
      <App engine={engine} initialColumns={120} onQuit={() => (quitCount += 1)} />,
      { stdin, stdout, stderr, debug: true, exitOnCtrlC: false, patchConsole: false }
    );

    await waitForCondition(() => output.includes('SNOOPY'));
    await flushEffects();

    // Send /sim tokens 85 with trailing \r, then \n in next chunk (split CRLF),
    // then 'n' with NO trailing newline before stdin.end()
    stdin.write('/sim tokens 85\r');
    await waitForCondition(() => output.includes('[S/n]'));

    stdin.write('\n');
    await new Promise((resolve) => setTimeout(resolve, 30));
    // Split \n must NOT have confirmed the handoff!
    expect(engine.getSnapshot().pendingExhaustionPrompt).not.toBeNull();

    // Leftover 'n' flushed by end() declines exhaustion prompt and triggers clean exit
    stdin.end('n');
    await instance.waitUntilExit();
    await flushEffects();
    expect(quitCount).toBe(1);
    expect(engine.getSnapshot().pendingExhaustionPrompt).toBeNull();
    expect(output).toContain('Alerta dispensado.');
    expect(pauseCalls).toBeGreaterThanOrEqual(1);
    instance.cleanup();
  });

  it('aborts in-flight /sim workflow when user runs /sleep, confirms handoff, or submits a prompt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-tui-abort-sim-'));
    tempDirs.push(dir);
    const engine = new PetEngine({ storageDir: dir });
    await engine.init();

    const { stdin, lastFrame } = render(
      <App engine={engine} initialColumns={120} promptDoneDelayMs={150} />
    );
    await flushEffects();

    // 1. /sleep aborts an active /sim workflow so its delayed tool_read (1200ms) never wakes the pet
    stdin.write('/sim workflow\r');
    await waitForFrame(lastFrame, (out) => out.includes('[sim] Iniciando fluxo completo'));
    stdin.write('/sleep\r');
    await waitForFrame(lastFrame, (out) => out.includes('Dormindo (zZ)'));

    await new Promise((resolve) => setTimeout(resolve, 1350));
    expect(engine.getSnapshot().state).toBe('sleeping');
    expect(lastFrame() ?? '').not.toContain('[sim] Lendo');

    // 2. Confirmed exhaustion handoff aborts an active /sim workflow
    await engine.dispatchCareAction({ type: 'wake' });
    stdin.write('/sim workflow\r');
    await waitForFrame(lastFrame, (out) => out.includes('Pensando...'));
    stdin.write('/sim tokens 85\r');
    await waitForFrame(lastFrame, (out) => out.includes('[S/n]'));
    stdin.write('S\r');
    await waitForFrame(lastFrame, (out) => out.includes('Dormindo (zZ)'));

    await new Promise((resolve) => setTimeout(resolve, 1350));
    expect(engine.getSnapshot().state).toBe('sleeping');

    // 3. Plain prompt aborts an active /sim workflow so stale workflow steps don't overwrite the prompt
    await engine.dispatchCareAction({ type: 'wake' });
    stdin.write('/sim workflow\r');
    await waitForFrame(lastFrame, (out) => out.includes('Pensando...'));
    stdin.write('Focar neste prompt\r');
    await waitForFrame(lastFrame, (out) => out.includes('> Focar neste prompt'));
    // Wait past promptDoneDelayMs (150ms) and first workflow step (1200ms)
    await new Promise((resolve) => setTimeout(resolve, 1350));
    expect(lastFrame() ?? '').not.toContain('[sim] Lendo src/contracts/pet.ts');

    stdin.write('/quit\r');
    await flushEffects();
  });

  it('prints version and help when main is invoked with --version or --help', async () => {
    const { main } = await import('../src/index');
    const origLog = console.log;
    const printed: string[] = [];
    console.log = (...args: unknown[]) => {
      printed.push(args.map((a) => String(a)).join(' '));
    };
    try {
      await main(['--version']);
      await main(['--help']);
    } finally {
      console.log = origLog;
    }

    expect(printed[0]).toContain('petcode 0.1.0');
    expect(printed[1]).toContain('Uso:');
    expect(printed[1]).toContain('pet            Inicia a TUI interativa');
  });

  it('navigates CommandInput autocomplete with arrows, Tab, smart Enter, Esc, and @file mentions', async () => {
    const submitted: string[] = [];
    const files = ['package.json', 'src/index.ts', 'src/tui/App.tsx'];
    const { stdin, lastFrame } = render(
      <CommandInput
        workspaceFiles={files}
        onSubmit={(v) => submitted.push(v)}
      />
    );
    await flushEffects();

    // 1. Typing '/sw' opens monochrome suggestion box above '>' showing '/switch-pet'
    stdin.write('/sw');
    const swOut = await waitForFrame(lastFrame, (out) => out.includes('/switch-pet'));
    expect(swOut).toContain('▸ /switch-pet');
    expect(swOut).not.toMatch(/\x1b\[(?:3[0-9]|4[0-9]|9[0-9]|10[0-9])(?:;[0-9]+)*m/);

    // 2. Enter on arg-taking command (/switch-pet ) completes without submitting and shows species
    stdin.write('\r');
    const speciesOut = await waitForFrame(
      lastFrame,
      (out) => out.includes('> /switch-pet ') && out.includes('snoopy') && out.includes('galinha')
    );
    expect(speciesOut).toContain('▸ snoopy');
    expect(submitted).toEqual([]);

    // 3. Arrow Down navigates down to 'coelho', then Enter submits complete command
    stdin.write('\x1b[B');
    await waitForFrame(lastFrame, (out) => out.includes('▸ coelho'));
    stdin.write('\r');
    await waitForCondition(() => submitted.length === 1);
    expect(submitted[0]).toBe('/switch-pet coelho');

    // 4. Tab on '@src/i' completes '@src/index.ts ' without submitting
    stdin.write('ver @src/i');
    await waitForFrame(lastFrame, (out) => out.includes('@src/index.ts'));
    stdin.write('\t');
    await waitForFrame(lastFrame, (out) => out.includes('> ver @src/index.ts '));
    expect(submitted).toEqual(['/switch-pet coelho']);

    // Submit completed prompt manually
    stdin.write('\r');
    await waitForCondition(() => submitted.length === 2);
    expect(submitted[1]).toBe('ver @src/index.ts ');

    // 5. Esc dismisses popup so Enter sends literal '/s' instead of auto-accepting '/sleep'
    stdin.write('/s');
    await waitForFrame(lastFrame, (out) => out.includes('/sleep'));
    stdin.write('\x1b');
    await waitForFrame(lastFrame, (out) => !out.includes('/sleep'));
    stdin.write('\r');
    await waitForCondition(() => submitted.length === 3);
    expect(submitted[2]).toBe('/s');
  });

  it('integrates autocomplete into App, caps compact popup, and suppresses menu during [S/n]', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-tui-ac-app-'));
    tempDirs.push(dir);
    const engine = new PetEngine({ storageDir: dir });
    await engine.init();

    const { stdin, lastFrame, stdout } = render(
      <App
        engine={engine}
        initialColumns={120}
        workspaceFiles={['package.json', 'src/index.ts', 'src/demo.ts']}
      />
    );
    await waitForFrame(lastFrame, (out) => out.includes('SNOOPY'));
    await flushEffects();

    // Tab completes '/sw' -> '/switch-pet ', then typing 'ga' + Down + Enter switches to Galinha
    stdin.write('/sw');
    await waitForFrame(lastFrame, (out) => out.includes('▸ /switch-pet'));
    stdin.write('\t');
    await waitForFrame(lastFrame, (out) => out.includes('▸ snoopy'));
    stdin.write('ga');
    await waitForFrame(lastFrame, (out) => out.includes('▸ gato') && out.includes('galinha'));
    stdin.write('\x1b[B');
    await waitForFrame(lastFrame, (out) => out.includes('▸ galinha'));
    stdin.write('\r');
    await waitForFrame(lastFrame, (out) => out.includes('GALINHA'));
    expect(engine.getSnapshot().petId).toBe('galinha');

    // Compact mode (< 60 cols) limits visible suggestions cleanly to 3
    Object.defineProperty(stdout, 'columns', { value: 50, configurable: true });
    stdout.emit('resize');
    await waitForFrame(lastFrame, (out) => out.includes('Amplie o terminal'));
    stdin.write('/');
    const compactMenu = await waitForFrame(lastFrame, (out) => out.includes('▸ /feed'));
    expect(compactMenu).toContain('(+');
    stdin.write('\x1b\b'); // Esc + Backspace clears '/'

    // Trigger exhaustion prompt [S/n]: autocomplete stays suppressed even if '/' is typed
    Object.defineProperty(stdout, 'columns', { value: 120, configurable: true });
    stdout.emit('resize');
    await waitForFrame(lastFrame, (out) => out.includes('PETCODE AGENT'));
    stdin.write('/sim tokens 85\r');
    await waitForFrame(lastFrame, (out) => out.includes('[S/n]'));

    stdin.write('/');
    await flushEffects();
    expect(lastFrame() ?? '').not.toContain('▸ /feed');
    stdin.write('\b');
    stdin.write('n\r');
    await waitForFrame(lastFrame, (out) => out.includes('Alerta dispensado.'));
  });

  it('wires AgentRuntime streaming, secret masking, destructive shell [S/n] guard, /bath compact, LLM handoff, and /resume', async () => {
    const root = mkdtempSync(join(tmpdir(), 'petcode-tui-agent-'));
    tempDirs.push(root);
    const ws = join(root, 'ws');
    const storageDir = join(ws, '.petcode');
    const userDir = join(root, 'user');

    const engine = new PetEngine({ storageDir });
    await engine.init();

    const makeSse = (frames: string[]) =>
      new Response(
        new ReadableStream({
          start(ctrl) {
            const enc = new TextEncoder();
            for (const f of frames) ctrl.enqueue(enc.encode(f));
            ctrl.close();
          },
        }),
        { status: 200 }
      );

    let turnCall = 0;
    const runtime = new AgentRuntime({
      workspaceRoot: ws,
      userConfigDir: userDir,
      homeDir: userDir,
      retainRecentMessages: 2,
      env: {},
      cliRunner: async () => ({ installed: false, exitCode: 127, stdout: '', stderr: '' }),
      fetchFn: async (_url, init) => {
        turnCall += 1;
        const reqBody = String(init?.body ?? '');
        if (reqBody.includes('petcode-handoff-summary')) {
          return makeSse([
            'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
            'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"{\\"goal\\":\\"Sessao TUI\\",\\"completed\\":[\\"Guard testado\\"],\\"decisions\\":[],\\"nextSteps\\":[\\"Retomar\\"]}"}}\n\n',
            'data: {"type":"message_stop"}\n\n',
          ]);
        }
        if (turnCall === 1) {
          return makeSse([
            'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"c1","name":"bash","input":{"command":"rm -rf ./danger"}}}\n\n',
            'data: {"type":"content_block_stop","index":0}\n\n',
            'data: {"type":"message_stop"}\n\n',
          ]);
        }
        return makeSse([
          'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
          'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Comando bloqueado com segurança."}}\n\n',
          'data: {"type":"message_stop"}\n\n',
        ]);
      },
    });
    await runtime.init();

    const { stdin, lastFrame } = render(
      <App engine={engine} runtime={runtime} initialColumns={120} workspaceFiles={[]} />
    );
    await waitForFrame(lastFrame, (out) => out.includes('PETCODE AGENT'));
    await flushEffects();

    // 1. Secret masking on /auth login
    stdin.write('/auth login anthropic-api sk-ant-api03-supersecret9999\r');
    const authFrame = await waitForFrame(lastFrame, (out) => out.includes('Chave salva'));
    expect(authFrame).not.toContain('supersecret9999');
    expect(authFrame).toContain('sk-ant...9999');

    // 2. Prompt triggers destructive bash command -> inline [S/n] guard -> user denies with 'n'
    stdin.write('Delete tmp folder\r');
    await waitForFrame(lastFrame, (out) => out.includes('Comando destrutivo: rm -rf ./danger [S/n]'));

    stdin.write('n\r');
    await waitForFrame(lastFrame, (out) => out.includes('Comando bloqueado com segurança.'));

    // 3. Second turn fills history beyond retainRecentMessages=2, then /bath compacts via LLM
    stdin.write('Segundo turno\r');
    await waitForFrame(lastFrame, (out) => out.includes('Segundo turno'));
    await waitForCondition(() => runtime.getState().historyLength >= 4);

    stdin.write('/bath\r');
    await waitForFrame(
      lastFrame,
      (out) => out.includes('Ação aplicada: bath') && out.includes('[compact] Histórico compactado')
    );

    // 4. Exhaustion banner + 'S' generates LLM handoff & /resume restores it
    stdin.write('/sim tokens 85\r');
    await waitForFrame(lastFrame, (out) => out.includes('[S/n]'));
    stdin.write('S\r');
    await waitForFrame(lastFrame, (out) => out.includes('Relatório salvo em'));

    stdin.write('/resume\r');
    await waitForFrame(lastFrame, (out) => out.includes('Sessão retomada: Sessao TUI'));
  });

  it('renders visible | caret, mid-word left/right cursor editing, keyboard hints, and TopDock connection info', async () => {
    const submitted: string[] = [];
    const { stdin, lastFrame } = render(
      <CommandInput
        placeholder="Digite..."
        workspaceFiles={['src/index.ts']}
        statusHint="● Conectado: claude-cli · Enter enviar"
        onSubmit={(v) => submitted.push(v)}
      />
    );
    await waitForFrame(lastFrame, (out) => out.includes('> |Digite...') && out.includes('Conectado: claude-cli'));
    await flushEffects();

    // Type 'ac', move left 1 char with LeftArrow, insert 'b' -> 'abc' with visible caret
    stdin.write('ac');
    await waitForFrame(lastFrame, (out) => out.includes('> ac|'));
    stdin.write('\x1b[D');
    await waitForFrame(lastFrame, (out) => out.includes('> a|c'));
    stdin.write('b');
    await waitForFrame(lastFrame, (out) => out.includes('> ab|c'));
    stdin.write('\r');
    await waitForCondition(() => submitted.length === 1);
    expect(submitted[0]).toBe('abc');

    // Popup displays keyboard navigation footer even for small list
    stdin.write('/sw');
    await waitForFrame(
      lastFrame,
      (out) =>
        out.includes('▸ /switch-pet') &&
        out.includes('[Tab] completar') &&
        out.includes('[Esc] fechar')
    );

    // TopDock renders side-by-side connection & shortcut card cleanly at 95 cols
    const { lastFrame: dockFrame } = render(
      <TopDock
        snapshot={mockSnap}
        columns={95}
        connection={{
          provider: 'claude-cli',
          model: 'default',
          connected: true,
          enabledSkillsCount: 93,
          busy: false,
        }}
      />
    );
    const dockOut = dockFrame() ?? '';
    expect(dockOut).toContain('CONEXÃO & ATALHOS');
    expect(dockOut).toContain('claude-cli');
    expect(dockOut).toContain('93 ativas');
    expect(dockOut).toContain('/auth');
  });

  it('opens interactive /model & /auth keyboard pickers, supports arrows/numbers/Ctrl+P, and masks API key entry', async () => {
    const root = mkdtempSync(join(tmpdir(), 'petcode-picker-'));
    tempDirs.push(root);
    const ws = join(root, 'ws');
    const storageDir = join(ws, '.petcode');
    const userDir = join(root, 'user');
    const engine = new PetEngine({ storageDir });
    await engine.init();

    const runtime = new AgentRuntime({
      workspaceRoot: ws,
      userConfigDir: userDir,
      homeDir: userDir,
      env: {},
      cliRunner: async (args) => {
        if (args[0] === 'claude' || args[0] === 'codex') {
          return { installed: true, exitCode: 0, stdout: '{"loggedIn":true}', stderr: '' };
        }
        return { installed: false, exitCode: 127, stdout: '', stderr: '' };
      },
    });
    await runtime.init();

    const { stdin, lastFrame } = render(
      <App engine={engine} runtime={runtime} initialColumns={95} workspaceFiles={[]} />
    );
    await waitForFrame(lastFrame, (out) => out.includes('CONEXÃO & ATALHOS'));
    await flushEffects();

    // 1. Bare /model opens interactive picker -> DownArrow + Enter switches to codex-cli
    stdin.write('/model\r');
    await waitForFrame(lastFrame, (out) => out.includes('SELECIONAR PROVEDOR'));
    stdin.write('\x1b[B'); // Down to codex-cli
    stdin.write('\r');
    await waitForFrame(lastFrame, (out) => out.includes('Provedor/modelo atualizado: codex-cli'));
    expect(runtime.getState().provider).toBe('codex-cli');

    // 2. Ctrl+P opens picker directly -> pressing '1' selects claude-cli immediately
    stdin.write('\x10'); // Ctrl+P
    await waitForFrame(lastFrame, (out) => out.includes('SELECIONAR PROVEDOR'));
    stdin.write('1');
    await waitForFrame(lastFrame, (out) => out.includes('Provedor/modelo atualizado: claude-cli'));
    expect(runtime.getState().provider).toBe('claude-cli');

    // 3. Bare /auth opens auth picker -> selecting anthropic-api (5) prompts inline masked secret input
    stdin.write('/auth\r');
    await waitForFrame(lastFrame, (out) => out.includes('AUTENTICAÇÃO DE PROVEDORES'));
    stdin.write('5'); // 1:claude-cli, 2:codex-cli, 3:agy-cli, 4:google-oauth, 5:anthropic-api, 6:openai-api
    await waitForFrame(lastFrame, (out) => out.includes('Digite a chave'));
    stdin.write('sk-ant-picker-secret-8888');
    const maskedFrame = await waitForFrame(lastFrame, (out) => out.includes('****'));
    expect(maskedFrame).not.toContain('sk-ant-picker-secret-8888');
    stdin.write('\r');
    await waitForFrame(lastFrame, (out) => out.includes('Chave salva para anthropic-api'));
    expect(runtime.getState().provider).toBe('anthropic-api');
  });

  it('opens google-oauth browser flow in one click from /auth picker and shows agy-cli', async () => {
    const root = mkdtempSync(join(tmpdir(), 'petcode-tui-goauth-'));
    tempDirs.push(root);
    const ws = join(root, 'ws');
    const storageDir = join(ws, '.petcode');
    const userDir = join(root, 'user');
    mkdirSync(ws, { recursive: true });
    writeFileSync(
      join(ws, 'client_secret_tui.json'),
      JSON.stringify({
        installed: {
          client_id: 'tui-client-1.apps.googleusercontent.com',
          client_secret: 'tui-sec-1',
          auth_uri: 'https://accounts.google.com/o/oauth2/auth',
          token_uri: 'https://oauth2.googleapis.com/token',
        },
      }),
      'utf8'
    );

    const engine = new PetEngine({ storageDir });
    await engine.init();

    let browserOpened = false;
    const runtime = new AgentRuntime({
      workspaceRoot: ws,
      userConfigDir: userDir,
      homeDir: userDir,
      env: {},
      cliRunner: async () => ({ installed: false, exitCode: 127, stdout: '', stderr: '' }),
      openBrowser: async (rawUrl) => {
        browserOpened = true;
        const parsed = new URL(rawUrl);
        const redirectUri = parsed.searchParams.get('redirect_uri')!;
        const state = parsed.searchParams.get('state')!;
        await fetch(`${redirectUri}?code=tui-code&state=${encodeURIComponent(state)}`);
      },
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            access_token: 'ya29.tui-token',
            expires_in: 3600,
            token_type: 'Bearer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });
    await runtime.init();

    const { stdin, lastFrame } = render(
      <App engine={engine} runtime={runtime} initialColumns={95} workspaceFiles={[]} />
    );
    await waitForFrame(lastFrame, (out) => out.includes('CONEXÃO & ATALHOS'));
    await flushEffects();

    stdin.write('/auth\r');
    const authFrame = await waitForFrame(lastFrame, (out) => out.includes('AUTENTICAÇÃO DE PROVEDORES'));
    expect(authFrame).toContain('agy-cli');
    expect(authFrame).toContain('google-oauth');

    stdin.write('4'); // 4:google-oauth -> triggers 1-click browser login immediately
    await waitForFrame(lastFrame, (out) =>
      out.includes('Google OAuth autenticado via navegador com sucesso')
    );
    expect(browserOpened).toBe(true);
    expect(runtime.getState().provider).toBe('google-oauth');
  });
});
