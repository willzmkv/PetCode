import { render } from 'ink';
import React from 'react';
import { PetEngine } from './pet-engine/pet-engine';
import { App } from './tui/App';

/** Initialize PetEngine, launch the Ink Layout A TUI, and flush state cleanly on exit. */
export async function main(): Promise<void> {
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
