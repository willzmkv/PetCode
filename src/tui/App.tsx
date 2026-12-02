import { Box, Text, useApp, useStdout } from 'ink';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PetSnapshot } from '../contracts/events';
import type { PetEngine } from '../pet-engine/pet-engine';
import { runSimCommand } from '../simulator/agent-simulator';
import { parseCommandInput } from './command-parser';
import { CommandInput } from './components/CommandInput';
import { EventStream } from './components/EventStream';
import { ExhaustionBanner } from './components/ExhaustionBanner';
import { PetSidebar } from './components/PetSidebar';
import { TopDock } from './components/TopDock';
import { clampPercent, getLayoutMode } from './layout';

const WELCOME_LOG =
  'PetCode iniciado (Subprojeto 1 — Simulador local). Digite /help para comandos.';

const PROMPT_DONE_DELAY_MS = 1500;
const TICK_INTERVAL_MS = 250;

export interface AppProps {
  engine: PetEngine;
  initialColumns?: number;
  initialLogs?: string[];
  onQuit?: () => void;
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Root Ink TUI application implementing responsive Layout A and engine lifecycle wiring. */
export const App: React.FC<AppProps> = ({ engine, initialColumns, initialLogs, onQuit }) => {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const [cols, setCols] = useState<number>(() => initialColumns ?? (stdout?.columns || 120));
  const [snapshot, setSnapshot] = useState<PetSnapshot>(() => engine.getSnapshot());
  const [logs, setLogs] = useState<string[]>(() => [WELCOME_LOG, ...(initialLogs ?? [])]);

  const isMountedRef = useRef(true);
  const isQuittingRef = useRef(false);
  const simAbortRef = useRef<AbortController | null>(null);
  const promptTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const pendingCareRef = useRef<Set<Promise<unknown>>>(new Set());

  const appendLog = useCallback((msg: string) => {
    if (!isMountedRef.current) return;
    setLogs((prev) => [...prev.slice(-100), msg]);
  }, []);

  const clearPromptTimers = useCallback(() => {
    for (const timer of promptTimersRef.current) {
      clearTimeout(timer);
    }
    promptTimersRef.current.clear();
  }, []);

  const abortActiveSim = useCallback(() => {
    if (simAbortRef.current) {
      simAbortRef.current.abort();
      simAbortRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (initialColumns !== undefined) {
      setCols(initialColumns);
    }
  }, [initialColumns]);

  useEffect(() => {
    isMountedRef.current = true;
    const onResize = () => setCols(stdout?.columns || 120);
    stdout?.on('resize', onResize);

    const unsub = engine.subscribe((next) => {
      if (isMountedRef.current) {
        setSnapshot(next);
      }
    });

    const timer = setInterval(() => {
      engine.tick();
    }, TICK_INTERVAL_MS);

    return () => {
      isMountedRef.current = false;
      stdout?.off('resize', onResize);
      clearInterval(timer);
      unsub();
      abortActiveSim();
      clearPromptTimers();
    };
  }, [abortActiveSim, clearPromptTimers, engine, stdout]);

  const trackCareAction = useCallback(<T,>(promise: Promise<T>): Promise<T> => {
    pendingCareRef.current.add(promise);
    return promise.finally(() => {
      pendingCareRef.current.delete(promise);
    });
  }, []);

  const quitApp = useCallback(async () => {
    if (isQuittingRef.current) return;
    isQuittingRef.current = true;
    abortActiveSim();
    clearPromptTimers();

    if (pendingCareRef.current.size > 0) {
      await Promise.allSettled([...pendingCareRef.current]);
    }

    try {
      await engine.flush();
    } catch (err) {
      appendLog(`[aviso] ${formatError(err)}`);
    }

    onQuit?.();
    exit();
  }, [abortActiveSim, appendLog, clearPromptTimers, engine, exit, onQuit]);

  const handleSubmit = useCallback(
    async (raw: string) => {
      if (isQuittingRef.current || !isMountedRef.current) return;

      const currentSnap = engine.getSnapshot();
      if (currentSnap.pendingExhaustionPrompt) {
        const ans = raw.trim().toLowerCase();
        if (ans === '' || ans === 's' || ans === 'sim' || ans === 'y') {
          try {
            const res = await trackCareAction(
              engine.dispatchCareAction({ type: 'confirm_handoff', accepted: true })
            );
            if (res.warning) appendLog(`[aviso] ${res.warning}`);
            appendLog(res.message ?? 'Relatório .md gerado!');
          } catch (err) {
            appendLog(`[erro] ${formatError(err)}`);
          }
          return;
        }
        if (ans === 'n' || ans === 'nao' || ans === 'não') {
          try {
            const res = await trackCareAction(
              engine.dispatchCareAction({ type: 'confirm_handoff', accepted: false })
            );
            if (res.warning) appendLog(`[aviso] ${res.warning}`);
            appendLog(res.message ?? 'Alerta de exaustão dispensado.');
          } catch (err) {
            appendLog(`[erro] ${formatError(err)}`);
          }
          return;
        }
      }

      if (raw.trim() === '') {
        return;
      }

      const parsed = parseCommandInput(raw);
      if (parsed.kind === 'error') {
        appendLog(`[erro] ${parsed.message}`);
        return;
      }

      if (parsed.kind === 'meta') {
        if (parsed.command === 'quit') {
          await quitApp();
          return;
        }
        if (parsed.command === 'help') {
          appendLog('Cuidado: /feed [ctx|@arq] /water /bath /play /pet /sleep /wake /heal');
          appendLog(
            'Config: /switch-pet <snoopy|coelho|cachorro|gato|galinha> | /config workHours=8'
          );
          appendLog(
            'Simulador: /sim <thinking|idea|read|write|exec|error|done|tokens 85|energy 0|workflow>'
          );
          return;
        }
        if (parsed.command === 'status') {
          const freshSnap = engine.getSnapshot();
          appendLog(
            `${freshSnap.petName}: ${freshSnap.stateLabel} | Energia ${Math.round(freshSnap.needs.energy)}% | Tokens ${freshSnap.tokens.percentUsed}%`
          );
          return;
        }
      }

      if (parsed.kind === 'care') {
        if (parsed.action.type === 'sleep') {
          clearPromptTimers();
        }
        try {
          const res = await trackCareAction(engine.dispatchCareAction(parsed.action));
          if (res.warning) appendLog(`[aviso] ${res.warning}`);
          appendLog(res.message ?? `Ação aplicada: ${parsed.action.type}`);
        } catch (err) {
          appendLog(`[erro] ${formatError(err)}`);
        }
        return;
      }

      if (parsed.kind === 'prompt') {
        clearPromptTimers();
        engine.dispatchAgentEvent({
          type: 'prompt_submitted',
          charCount: parsed.charCount,
          attachedFiles: parsed.attachedFiles,
        });
        appendLog(`> ${parsed.text}`);
        engine.dispatchAgentEvent({ type: 'thinking_start', detail: parsed.text });
        const timerId = setTimeout(() => {
          promptTimersRef.current.delete(timerId);
          if (!isMountedRef.current || isQuittingRef.current) return;
          engine.dispatchAgentEvent({ type: 'task_done', success: true });
        }, PROMPT_DONE_DELAY_MS);
        promptTimersRef.current.add(timerId);
        return;
      }

      if (parsed.kind === 'sim') {
        abortActiveSim();
        const controller = new AbortController();
        simAbortRef.current = controller;
        const latestSnap = engine.getSnapshot();

        try {
          await runSimCommand(parsed.subcommand, parsed.args, {
            emitEvent: (ev) => {
              if (!controller.signal.aborted && isMountedRef.current) {
                engine.dispatchAgentEvent(ev);
              }
            },
            log: (msg) => {
              if (!controller.signal.aborted) {
                appendLog(msg);
              }
            },
            tokenBudget: latestSnap.tokens.budget,
            setEnergyPct: (pct) => {
              if (controller.signal.aborted || !isMountedRef.current) return;
              engine.setSimulatedEnergyPct(pct);
              const updatedSnap = engine.getSnapshot();
              const remainingMins = Math.round(
                (pct / 100) * updatedSnap.workTimer.workDurationMinutes
              );
              appendLog(`Energia simulada em ${pct}% (${remainingMins} min).`);
            },
            signal: controller.signal,
          });
        } catch (err) {
          if (!controller.signal.aborted) {
            appendLog(`[erro] ${formatError(err)}`);
          }
        } finally {
          if (simAbortRef.current === controller) {
            simAbortRef.current = null;
          }
        }
      }
    },
    [abortActiveSim, appendLog, clearPromptTimers, engine, quitApp, trackCareAction]
  );

  const handleInputEnd = useCallback(() => {
    void quitApp();
  }, [quitApp]);

  const mode = getLayoutMode(cols);

  if (mode === 'compact') {
    return (
      <Box flexDirection="column" padding={1}>
        <Text bold>
          {snapshot.petName.toUpperCase()} [{snapshot.stateLabel}] E:
          {clampPercent(snapshot.needs.energy)}% T:{clampPercent(snapshot.tokens.percentUsed)}%
        </Text>
        <Text dimColor>Amplie o terminal (&ge;60 cols) para exibir o visor LCD.</Text>
        {snapshot.pendingExhaustionPrompt && (
          <ExhaustionBanner message={snapshot.pendingExhaustionPrompt.message} />
        )}
        <CommandInput onSubmit={handleSubmit} onInputEnd={handleInputEnd} />
      </Box>
    );
  }

  if (mode === 'topdock') {
    return (
      <Box flexDirection="column">
        <TopDock snapshot={snapshot} />
        <EventStream logs={logs} />
        {snapshot.pendingExhaustionPrompt && (
          <ExhaustionBanner message={snapshot.pendingExhaustionPrompt.message} />
        )}
        <CommandInput onSubmit={handleSubmit} onInputEnd={handleInputEnd} />
      </Box>
    );
  }

  return (
    <Box flexDirection="row">
      <PetSidebar snapshot={snapshot} />
      <Box flexDirection="column" flexGrow={1} marginLeft={1}>
        <Box borderStyle="single" paddingX={1}>
          <Text bold>PETCODE AGENT (SUBPROJETO 1 — SANDBOX)</Text>
        </Box>
        <EventStream logs={logs} />
        {snapshot.pendingExhaustionPrompt && (
          <ExhaustionBanner message={snapshot.pendingExhaustionPrompt.message} />
        )}
        <CommandInput onSubmit={handleSubmit} onInputEnd={handleInputEnd} />
      </Box>
    </Box>
  );
};
