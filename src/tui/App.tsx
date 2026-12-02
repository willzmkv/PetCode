import { Box, Text, useApp, useStdout } from 'ink';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PetSnapshot } from '../contracts/events';
import type { CareActionResult, PetEngine } from '../pet-engine/pet-engine';
import { runSimCommand } from '../simulator/agent-simulator';
import { parseCommandInput } from './command-parser';
import { CommandInput } from './components/CommandInput';
import { EventStream, type LogEntry } from './components/EventStream';
import { ExhaustionBanner } from './components/ExhaustionBanner';
import { PetSidebar } from './components/PetSidebar';
import { TopDock } from './components/TopDock';
import { scanWorkspaceFiles } from './file-index';
import { clampPercent, getLayoutMode } from './layout';

const WELCOME_LOG =
  'PetCode iniciado (Subprojeto 1 — Simulador local). Digite /help para comandos.';

const DEFAULT_PROMPT_DONE_DELAY_MS = 1500;
const TICK_INTERVAL_MS = 250;
const FALLBACK_COLUMNS = 80;

export interface AppProps {
  engine: PetEngine;
  initialColumns?: number;
  initialLogs?: string[];
  workspaceFiles?: readonly string[];
  promptDoneDelayMs?: number;
  subscribeWarnings?: (listener: (message: string) => void) => () => void;
  onQuit?: () => void;
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Root Ink TUI application implementing responsive Layout A and engine lifecycle wiring. */
export const App: React.FC<AppProps> = ({
  engine,
  initialColumns,
  initialLogs,
  workspaceFiles,
  promptDoneDelayMs = DEFAULT_PROMPT_DONE_DELAY_MS,
  subscribeWarnings,
  onQuit,
}) => {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const [cols, setCols] = useState<number>(
    () => initialColumns ?? (stdout?.columns || FALLBACK_COLUMNS)
  );
  const [snapshot, setSnapshot] = useState<PetSnapshot>(() => engine.getSnapshot());
  const [scannedFiles, setScannedFiles] = useState<string[]>([]);
  const nextLogIdRef = useRef((initialLogs?.length ?? 0) + 2);
  const [logs, setLogs] = useState<LogEntry[]>(() =>
    [WELCOME_LOG, ...(initialLogs ?? [])].map((text, idx) => ({ id: idx + 1, text }))
  );

  const isMountedRef = useRef(true);
  const isQuittingRef = useRef(false);
  const simAbortRef = useRef<AbortController | null>(null);
  const promptTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const submitQueueRef = useRef<Promise<void>>(Promise.resolve());

  const appendLog = useCallback((text: string) => {
    if (!isMountedRef.current) return;
    const entry: LogEntry = { id: nextLogIdRef.current++, text };
    setLogs((prev) => [...prev.slice(-100), entry]);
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

  const logCareResult = useCallback(
    (res: CareActionResult, fallbackMessage: string) => {
      if (!subscribeWarnings && res.warning) {
        appendLog(`[aviso] ${res.warning}`);
      }
      appendLog(res.message ?? fallbackMessage);
    },
    [appendLog, subscribeWarnings]
  );

  useEffect(() => {
    if (initialColumns !== undefined) {
      setCols(initialColumns);
    }
  }, [initialColumns]);

  useEffect(() => {
    isMountedRef.current = true;
    const onResize = () => setCols(stdout?.columns || FALLBACK_COLUMNS);
    stdout?.on('resize', onResize);

    const unsubEngine = engine.subscribe((next) => {
      if (isMountedRef.current) {
        setSnapshot(next);
      }
    });
    setSnapshot(engine.getSnapshot());

    const unsubWarnings = subscribeWarnings?.((message) => {
      appendLog(`[aviso] ${message}`);
    });

    const timer = setInterval(() => {
      engine.tick();
    }, TICK_INTERVAL_MS);

    return () => {
      isMountedRef.current = false;
      stdout?.off('resize', onResize);
      clearInterval(timer);
      unsubEngine();
      unsubWarnings?.();
      abortActiveSim();
      clearPromptTimers();
    };
  }, [abortActiveSim, appendLog, clearPromptTimers, engine, stdout, subscribeWarnings]);

  useEffect(() => {
    if (workspaceFiles !== undefined) return;
    const controller = new AbortController();
    void scanWorkspaceFiles(process.cwd(), { signal: controller.signal }).then((files) => {
      if (!controller.signal.aborted && isMountedRef.current) {
        setScannedFiles(files);
      }
    });
    return () => {
      controller.abort();
    };
  }, [workspaceFiles]);

  const quitApp = useCallback(async () => {
    if (isQuittingRef.current) return;
    isQuittingRef.current = true;
    abortActiveSim();
    clearPromptTimers();

    await submitQueueRef.current.catch(() => undefined);

    try {
      await engine.flush();
    } finally {
      onQuit?.();
      if (isMountedRef.current) {
        exit();
      }
    }
  }, [abortActiveSim, clearPromptTimers, engine, exit, onQuit]);

  const processCommand = useCallback(
    async (raw: string) => {
      if (!isMountedRef.current) return;

      const currentSnap = engine.getSnapshot();
      if (currentSnap.pendingExhaustionPrompt) {
        const ans = raw.trim().toLowerCase();
        if (ans === '' || ans === 's' || ans === 'sim' || ans === 'y') {
          abortActiveSim();
          clearPromptTimers();
          try {
            const res = await engine.dispatchCareAction({
              type: 'confirm_handoff',
              accepted: true,
            });
            if (!isMountedRef.current) return;
            logCareResult(res, 'Relatório .md gerado!');
          } catch (err) {
            if (!isMountedRef.current) return;
            appendLog(`[erro] ${formatError(err)}`);
          }
          return;
        }
        if (ans === 'n' || ans === 'nao' || ans === 'não') {
          try {
            const res = await engine.dispatchCareAction({
              type: 'confirm_handoff',
              accepted: false,
            });
            if (!isMountedRef.current) return;
            logCareResult(res, 'Alerta de exaustão dispensado.');
          } catch (err) {
            if (!isMountedRef.current) return;
            appendLog(`[erro] ${formatError(err)}`);
          }
          return;
        }
      }

      if (raw.trim() === '') {
        return;
      }

      const parsed = parseCommandInput(raw);
      switch (parsed.kind) {
        case 'error':
          appendLog(`[erro] ${parsed.message}`);
          return;

        case 'meta':
          if (parsed.command === 'quit') {
            await quitApp();
            return;
          }
          if (parsed.command === 'help') {
            appendLog('Cuidado: /feed [ctx|@arq] /water /bath /play /pet /sleep /wake /heal');
            appendLog(
              'Config: /switch-pet <snoopy|coelho|cachorro|gato|galinha> | /config workHours=8 workMinutes=480 tokenBudget=200000 exhaustionPct=85 autonomySeconds=10'
            );
            appendLog(
              'Sistema: /status /help /quit /exit | Simulador: /sim <thinking|idea|read|write|exec|error|done|tokens 85|energy 0|workflow>'
            );
            return;
          }
          if (parsed.command === 'status') {
            const freshSnap = engine.getSnapshot();
            appendLog(
              `${freshSnap.petName}: ${freshSnap.stateLabel} | Energia ${clampPercent(freshSnap.needs.energy)}% | Tokens ${clampPercent(freshSnap.tokens.percentUsed)}%`
            );
            return;
          }
          return;

        case 'care':
          if (parsed.action.type === 'sleep' || parsed.action.type === 'wake') {
            abortActiveSim();
          }
          if (parsed.action.type !== 'switch_pet' && parsed.action.type !== 'update_config') {
            clearPromptTimers();
          }
          try {
            const res = await engine.dispatchCareAction(parsed.action);
            if (!isMountedRef.current) return;
            logCareResult(res, `Ação aplicada: ${parsed.action.type}`);
          } catch (err) {
            if (!isMountedRef.current) return;
            appendLog(`[erro] ${formatError(err)}`);
          }
          return;

        case 'prompt': {
          abortActiveSim();
          clearPromptTimers();
          engine.dispatchAgentEvent({
            type: 'prompt_submitted',
            charCount: parsed.charCount,
            attachedFiles: parsed.attachedFiles,
          });
          appendLog(`> ${parsed.text}`);
          engine.dispatchAgentEvent({ type: 'thinking_start', detail: parsed.text });
          if (!isQuittingRef.current) {
            const timerId = setTimeout(() => {
              promptTimersRef.current.delete(timerId);
              if (!isMountedRef.current || isQuittingRef.current) return;
              engine.dispatchAgentEvent({ type: 'task_done', success: true });
            }, promptDoneDelayMs);
            promptTimersRef.current.add(timerId);
          }
          return;
        }

        case 'sim': {
          if (isQuittingRef.current && parsed.subcommand === 'workflow') return;
          abortActiveSim();
          clearPromptTimers();
          const controller = new AbortController();
          simAbortRef.current = controller;
          const latestSnap = engine.getSnapshot();

          const simPromise = runSimCommand(parsed.subcommand, parsed.args, {
            emitEvent: (ev) => {
              if (!controller.signal.aborted && isMountedRef.current) {
                engine.dispatchAgentEvent(ev);
              }
            },
            log: (msg) => {
              if (!controller.signal.aborted && isMountedRef.current) {
                appendLog(msg);
              }
            },
            tokenBudget: latestSnap.tokens.budget,
            setEnergyPct: (pct) => {
              if (controller.signal.aborted || !isMountedRef.current) {
                return;
              }
              engine.setSimulatedEnergyPct(pct);
            },
            signal: controller.signal,
          })
            .catch((err) => {
              if (!controller.signal.aborted && isMountedRef.current) {
                appendLog(`[erro] ${formatError(err)}`);
              }
            })
            .finally(() => {
              if (simAbortRef.current === controller) {
                simAbortRef.current = null;
              }
            });

          // Only non-workflow /sim commands block the queue; workflow runs abortably in background.
          if (parsed.subcommand !== 'workflow') {
            await simPromise;
          }
          return;
        }

        default: {
          const _exhaustive: never = parsed;
          void _exhaustive;
        }
      }
    },
    [
      abortActiveSim,
      appendLog,
      clearPromptTimers,
      engine,
      logCareResult,
      promptDoneDelayMs,
      quitApp,
    ]
  );

  const handleSubmit = useCallback(
    (raw: string) => {
      if (isQuittingRef.current || !isMountedRef.current) return;

      const quickParsed = parseCommandInput(raw);
      if (quickParsed.kind === 'meta' && quickParsed.command === 'quit') {
        void quitApp();
        return;
      }

      if (quickParsed.kind === 'sim') {
        abortActiveSim();
      }

      const run = () => processCommand(raw);
      submitQueueRef.current = submitQueueRef.current.then(run, run);
    },
    [abortActiveSim, processCommand, quitApp]
  );

  const handleInputEnd = useCallback(() => {
    void quitApp();
  }, [quitApp]);

  const mode = getLayoutMode(cols);
  const isCompact = mode === 'compact';
  const isSidebar = mode === 'sidebar';
  const isTopdock = mode === 'topdock';

  return (
    <Box flexDirection={isSidebar ? 'row' : 'column'} padding={isCompact ? 1 : 0}>
      {isSidebar && <PetSidebar snapshot={snapshot} />}
      {isTopdock && <TopDock snapshot={snapshot} />}
      {isCompact && (
        <Box flexDirection="column">
          <Text bold>
            {snapshot.petName.toUpperCase()} [{snapshot.stateLabel}] E:
            {clampPercent(snapshot.needs.energy)}% T:{clampPercent(snapshot.tokens.percentUsed)}%
          </Text>
          <Text dimColor>Amplie o terminal (&ge;60 cols) para exibir o visor LCD.</Text>
        </Box>
      )}
      <Box flexDirection="column" flexGrow={isSidebar ? 1 : 0} marginLeft={isSidebar ? 1 : 0}>
        {isSidebar && (
          <Box borderStyle="single" paddingX={1}>
            <Text bold>PETCODE AGENT (SUBPROJETO 1 — SANDBOX)</Text>
          </Box>
        )}
        {!isCompact && <EventStream logs={logs} />}
        {snapshot.pendingExhaustionPrompt && (
          <ExhaustionBanner message={snapshot.pendingExhaustionPrompt.message} />
        )}
        <CommandInput
          onSubmit={handleSubmit}
          onInputEnd={handleInputEnd}
          workspaceFiles={workspaceFiles ?? scannedFiles}
          suggestionsEnabled={!snapshot.pendingExhaustionPrompt}
          maxVisibleSuggestions={isCompact ? 3 : 6}
          showDescriptions={!isCompact}
        />
      </Box>
    </Box>
  );
};
