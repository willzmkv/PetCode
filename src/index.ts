#!/usr/bin/env bun
import { render } from 'ink';
import React from 'react';
import pkg from '../package.json';
import { AgentRuntime } from './agent/runtime';
import { PetEngine } from './pet-engine/pet-engine';
import { App } from './tui/App';

/** Initialize PetEngine, launch the Ink Layout A TUI, and flush state cleanly on exit. */
export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  if (argv.includes('--version') || argv.includes('-v')) {
    console.log(`petcode ${pkg.version}`);
    return;
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(
      [
        `PetCode v${pkg.version} — CLI com pet virtual em Half-Blocks monocromáticos`,
        '',
        'Uso:',
        '  pet            Inicia a TUI interativa no diretório atual',
        '  petcode        Alias para pet',
        '  pet --version  Exibe a versão instalada',
        '  pet --help     Exibe esta ajuda',
        '',
        'Comandos internos: /auth /model /skills /skill /compact /resume /abort /feed /water /bath /play /pet /sleep /wake /heal /switch-pet /config /sim /quit',
      ].join('\n')
    );
    return;
  }

  let phase: 'init' | 'running' | 'shutdown' = 'init';
  const startupWarnings: string[] = [];
  const warningListeners = new Set<(message: string) => void>();
  let flushedOnQuit = false;

  const engine = new PetEngine({
    onWarning: (message) => {
      if (phase === 'init') {
        startupWarnings.push(`[aviso] ${message}`);
      } else if (phase === 'running' && warningListeners.size > 0) {
        for (const listener of warningListeners) {
          listener(message);
        }
      } else {
        console.error(`[aviso] ${message}`);
      }
    },
  });

  await engine.init();
  const runtime = new AgentRuntime();
  await runtime.init();
  phase = 'running';

  const subscribeWarnings = (listener: (message: string) => void): (() => void) => {
    warningListeners.add(listener);
    return () => {
      warningListeners.delete(listener);
    };
  };

  const instance = render(
    React.createElement(App, {
      engine,
      runtime,
      initialLogs: startupWarnings.length > 0 ? startupWarnings : undefined,
      subscribeWarnings,
      onQuit: () => {
        flushedOnQuit = true;
      },
    })
  );
  await instance.waitUntilExit();

  phase = 'shutdown';
  if (!flushedOnQuit) {
    await engine.flush();
  }
}

if (import.meta.main) {
  main().catch((err) => {
    console.error('Erro ao iniciar PetCode:', err);
    process.exit(1);
  });
}
