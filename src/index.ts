import { render } from 'ink';
import React from 'react';
import { PetEngine } from './pet-engine/pet-engine';
import { App } from './tui/App';

async function main(): Promise<void> {
  let phase: 'init' | 'running' | 'shutdown' = 'init';
  const startupWarnings: string[] = [];

  const engine = new PetEngine({
    onWarning: (message) => {
      if (phase === 'init') {
        startupWarnings.push(`[aviso] ${message}`);
      } else if (phase === 'shutdown') {
        console.error(`[aviso] ${message}`);
      }
    },
  });

  await engine.init();
  phase = 'running';

  const instance = render(
    React.createElement(App, {
      engine,
      initialLogs: startupWarnings.length > 0 ? startupWarnings : undefined,
    })
  );
  await instance.waitUntilExit();

  phase = 'shutdown';
  await engine.flush();
}

main().catch((err) => {
  console.error('Erro ao iniciar PetCode:', err);
  process.exit(1);
});
