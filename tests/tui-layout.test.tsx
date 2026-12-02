import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, render } from 'ink-testing-library';
import React from 'react';
import type { PetSnapshot } from '../src/contracts/events';
import { PetEngine } from '../src/pet-engine/pet-engine';
import { App } from '../src/tui/App';
import { CommandInput } from '../src/tui/components/CommandInput';
import { EventStream } from '../src/tui/components/EventStream';
import { ExhaustionBanner } from '../src/tui/components/ExhaustionBanner';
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

  it('renders PetSidebar with pet name, state label, and status bars', () => {
    const { lastFrame } = render(<PetSidebar snapshot={mockSnap} />);
    const out = lastFrame() ?? '';
    expect(out).toContain('SNOOPY');
    expect(out).toContain('Pensando...');
    expect(out).toContain('ENERGIA');
    expect(out).toContain('TOKENS');
    expect(out).toContain('/feed');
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

  it('caps EventStream visible entries to the latest 18 lines', () => {
    const logs = Array.from({ length: 25 }, (_, i) => `evento-${i + 1}`);
    const { lastFrame } = render(<EventStream logs={logs} />);
    const out = lastFrame() ?? '';
    expect(out).not.toContain('evento-1\n');
    expect(out).not.toContain('evento-7');
    expect(out).toContain('evento-8');
    expect(out).toContain('evento-25');
  });

  it('handles typing, backspace, enter submission, and ignores ctrl/meta/control chars in CommandInput', async () => {
    const submitted: string[] = [];
    const { stdin, lastFrame } = render(
      <CommandInput placeholder="Digite algo..." onSubmit={(v) => submitted.push(v)} />
    );

    expect(lastFrame()).toContain('Digite algo...');
    await flushEffects();

    stdin.write('abc');
    await waitForFrame(lastFrame, (out) => out.includes('> abc'));

    stdin.write('\x01'); // Ctrl+A
    stdin.write('\x1b'); // Esc / meta
    stdin.write('\x1f'); // Unit separator (< 0x20)
    stdin.write('\t'); // Tab
    stdin.write('\b'); // Backspace
    await waitForFrame(lastFrame, (out) => out.includes('> ab') && !out.includes('> abc'));

    stdin.write('\r');
    await waitForCondition(() => submitted.length === 1);
    expect(submitted).toEqual(['ab']);

    // Also handles single-chunk command + \r submission
    stdin.write('/water\r');
    await waitForCondition(() => submitted.length === 2);
    expect(submitted).toEqual(['ab', '/water']);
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
});
