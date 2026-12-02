import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { Box, Text, useApp, useStdout, type Key } from 'ink';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentRuntime } from '../agent/runtime';
import { maskSecret } from '../auth/auth-store';
import { DEFAULT_MODELS, PROVIDER_IDS, type ProviderId } from '../auth/types';
import type { PetSnapshot } from '../contracts/events';
import type { CareActionResult, PetEngine } from '../pet-engine/pet-engine';
import { runSimCommand } from '../simulator/agent-simulator';
import type { SkillEntry } from '../skills/types';
import { parseCommandInput } from './command-parser';
import { CommandInput } from './components/CommandInput';
import { EventStream, type LogEntry } from './components/EventStream';
import { ExhaustionBanner } from './components/ExhaustionBanner';
import {
  InteractivePicker,
  processListPickerKey,
  processTextPickerKey,
  type PickerOption,
} from './components/InteractivePicker';
import { PetSidebar } from './components/PetSidebar';
import { TopDock } from './components/TopDock';
import { scanWorkspaceFiles } from './file-index';
import { clampPercent, getLayoutMode } from './layout';

const WELCOME_LOG_OFFLINE =
  'PetCode iniciado (Subprojeto 1 — Simulador local). Digite /help para comandos.';

const DEFAULT_PROMPT_DONE_DELAY_MS = 1500;
const TICK_INTERVAL_MS = 250;
const FALLBACK_COLUMNS = 80;

export interface AppProps {
  engine: PetEngine;
  runtime?: AgentRuntime;
  initialColumns?: number;
  initialLogs?: string[];
  workspaceFiles?: readonly string[];
  promptDoneDelayMs?: number;
  subscribeWarnings?: (listener: (message: string) => void) => () => void;
  onQuit?: () => void;
}

type ActivePickerState =
  | null
  | { kind: 'model'; selectedIndex: number }
  | { kind: 'auth'; selectedIndex: number }
  | { kind: 'auth-secret'; provider: ProviderId; value: string }
  | { kind: 'skills'; selectedIndex: number };
interface PendingApprovalState {
  command: string;
  reasons: string[];
  resolve: (approved: boolean) => void;
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function listHandoffRelativeFiles(storageRootDir: string): Promise<string[]> {
  const dir = join(storageRootDir, 'handoffs');
  try {
    const names = await readdir(dir);
    return names
      .filter((n) => n.toLowerCase().endsWith('.md'))
      .sort()
      .reverse()
      .map((n) => relative(process.cwd(), join(dir, n)).replace(/\\/g, '/'));
  } catch {
    return [];
  }
}

/** Root Ink TUI application implementing responsive Layout A and engine lifecycle wiring. */
export const App: React.FC<AppProps> = ({
  engine,
  runtime,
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
  const [handoffFiles, setHandoffFiles] = useState<string[]>([]);
  const [runtimeState, setRuntimeState] = useState(() => runtime?.getState());
  const [skillsList, setSkillsList] = useState<readonly SkillEntry[]>(
    () => runtime?.skills.listAll() ?? []
  );
  const [pendingApproval, setPendingApproval] = useState<{
    command: string;
    reasons: string[];
  } | null>(null);
  const [isAgentBusy, setIsAgentBusy] = useState(false);
  const [spinnerIdx, setSpinnerIdx] = useState(0);
  const [activePicker, setActivePicker] = useState<ActivePickerState>(null);
  const activePickerRef = useRef<ActivePickerState>(null);
  const updateActivePicker = useCallback((next: ActivePickerState) => {
    activePickerRef.current = next;
    setActivePicker(next);
  }, []);

  const initialRuntime = runtime?.getState();
  const initialConnected = Boolean(
    initialRuntime?.connectedProviders[initialRuntime.provider]
  );
  const welcomeMessage = initialRuntime
    ? initialConnected
      ? `● Conectado em ${initialRuntime.provider}/${initialRuntime.model} (${initialRuntime.enabledSkillsCount} skills). Digite um prompt ou /help.`
      : '○ Nenhum provedor conectado ainda. Use /auth ou Ctrl+P (ex: agy-cli, claude-cli, codex-cli, google-oauth).'
    : WELCOME_LOG_OFFLINE;

  const nextLogIdRef = useRef((initialLogs?.length ?? 0) + 2);
  const [logs, setLogs] = useState<LogEntry[]>(() =>
    [welcomeMessage, ...(initialLogs ?? [])].map((text, idx) => ({ id: idx + 1, text }))
  );

  const isMountedRef = useRef(true);
  const isQuittingRef = useRef(false);
  const agentBusyRef = useRef(false);
  const simAbortRef = useRef<AbortController | null>(null);
  const agentAbortRef = useRef<AbortController | null>(null);
  const agentRunPromiseRef = useRef<Promise<void> | null>(null);
  const pendingApprovalRef = useRef<PendingApprovalState | null>(null);
  const promptTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const submitQueueRef = useRef<Promise<void>>(Promise.resolve());

  const appendLog = useCallback((text: string) => {
    if (!isMountedRef.current) return -1;
    const id = nextLogIdRef.current++;
    setLogs((prev) => [...prev.slice(-100), { id, text }]);
    return id;
  }, []);

  const updateLogEntry = useCallback((id: number, text: string) => {
    if (!isMountedRef.current || id < 0) return;
    setLogs((prev) => prev.map((entry) => (entry.id === id ? { ...entry, text } : entry)));
  }, []);

  const syncRuntimeUi = useCallback(() => {
    if (!runtime || !isMountedRef.current) return;
    setRuntimeState(runtime.getState());
    setSkillsList([...runtime.skills.listAll()]);
  }, [runtime]);

  const refreshHandoffFiles = useCallback(async () => {
    const files = await listHandoffRelativeFiles(engine.getStorageRootDir());
    if (isMountedRef.current) {
      setHandoffFiles(files);
    }
  }, [engine]);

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

  const abortActiveAgent = useCallback(() => {
    agentBusyRef.current = false;
    if (isMountedRef.current) setIsAgentBusy(false);
    if (pendingApprovalRef.current) {
      const pending = pendingApprovalRef.current;
      pendingApprovalRef.current = null;
      if (isMountedRef.current) setPendingApproval(null);
      pending.resolve(false);
    }
    if (agentAbortRef.current) {
      agentAbortRef.current.abort();
      agentAbortRef.current = null;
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
    void refreshHandoffFiles();
    syncRuntimeUi();

    const unsubWarnings = subscribeWarnings?.((message) => {
      appendLog(`[aviso] ${message}`);
    });

    const timer = setInterval(() => {
      engine.tick();
      if (agentBusyRef.current && isMountedRef.current) {
        setSpinnerIdx((prev) => (prev + 1) % 8);
      }
    }, TICK_INTERVAL_MS);

    return () => {
      isMountedRef.current = false;
      stdout?.off('resize', onResize);
      clearInterval(timer);
      unsubEngine();
      unsubWarnings?.();
      abortActiveSim();
      abortActiveAgent();
      clearPromptTimers();
    };
  }, [
    abortActiveAgent,
    abortActiveSim,
    appendLog,
    clearPromptTimers,
    engine,
    refreshHandoffFiles,
    stdout,
    subscribeWarnings,
    syncRuntimeUi,
  ]);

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
    abortActiveAgent();
    clearPromptTimers();

    await submitQueueRef.current.catch(() => undefined);
    await agentRunPromiseRef.current?.catch(() => undefined);

    try {
      await engine.flush();
    } finally {
      onQuit?.();
      if (isMountedRef.current) {
        exit();
      }
    }
  }, [abortActiveAgent, abortActiveSim, clearPromptTimers, engine, exit, onQuit]);

  const launchAgentTurn = useCallback(
    (promptText: string, explicitSkill?: string) => {
      if (!runtime) return;
      abortActiveSim();
      abortActiveAgent();
      clearPromptTimers();

      const controller = new AbortController();
      agentAbortRef.current = controller;
      agentBusyRef.current = true;
      setIsAgentBusy(true);

      let activeLineId: number | null = null;
      let activeLineText = '';
      let startedText = false;

      const handleTextDelta = (delta: string) => {
        if (controller.signal.aborted || !isMountedRef.current || !delta) return;
        const normalized = delta.replace(/\r\n/g, '\n');
        const segments = normalized.split('\n');

        for (let i = 0; i < segments.length; i += 1) {
          const piece = segments[i];
          if (i === 0) {
            if (!startedText) {
              startedText = true;
              activeLineText = `PetCode: ${piece}`;
              activeLineId = appendLog(activeLineText);
            } else {
              activeLineText += piece;
              if (activeLineId !== null) {
                updateLogEntry(activeLineId, activeLineText);
              }
            }
          } else {
            activeLineText = piece;
            activeLineId = appendLog(activeLineText);
          }
        }
      };

      const runPromise = runtime
        .runTurn(
          promptText,
          {
            onAgentEvent: (ev) => {
              if (!controller.signal.aborted && isMountedRef.current) {
                engine.dispatchAgentEvent(ev);
              }
            },
            onStreamDelta: (chunk) => {
              if (chunk.kind === 'text') {
                handleTextDelta(chunk.text);
              }
            },
            onLog: (line) => {
              if (!controller.signal.aborted && isMountedRef.current) {
                appendLog(line);
              }
            },
            onApprovalRequired: (req) =>
              new Promise<boolean>((resolve) => {
                if (controller.signal.aborted || !isMountedRef.current) {
                  resolve(false);
                  return;
                }
                const state: PendingApprovalState = {
                  command: req.command,
                  reasons: req.reasons,
                  resolve,
                };
                pendingApprovalRef.current = state;
                setPendingApproval({ command: req.command, reasons: req.reasons });
              }),
          },
          controller.signal,
          explicitSkill
        )
        .then((turnResult) => {
          if (controller.signal.aborted || !isMountedRef.current) return;
          if (turnResult.text && !startedText) {
            for (const line of turnResult.text.split(/\r?\n/)) {
              appendLog(line.startsWith('PetCode:') ? line : `PetCode: ${line}`);
            }
          }
          syncRuntimeUi();
        })
        .catch((err) => {
          if (!controller.signal.aborted && isMountedRef.current) {
            appendLog(`[erro] ${formatError(err)}`);
          }
        })
        .finally(() => {
          if (agentAbortRef.current === controller) {
            agentAbortRef.current = null;
            agentBusyRef.current = false;
            if (isMountedRef.current) {
              setIsAgentBusy(false);
            }
          }
          if (agentRunPromiseRef.current === runPromise) {
            agentRunPromiseRef.current = null;
          }
        });

      agentRunPromiseRef.current = runPromise;
    },
    [
      abortActiveAgent,
      abortActiveSim,
      appendLog,
      clearPromptTimers,
      engine,
      runtime,
      syncRuntimeUi,
      updateLogEntry,
    ]
  );

  const processCommand = useCallback(
    async (raw: string) => {
      if (!isMountedRef.current) return;

      if (pendingApprovalRef.current) {
        const pending = pendingApprovalRef.current;
        const ans = raw.trim().toLowerCase();
        if (ans === '' || ans === 's' || ans === 'sim' || ans === 'y' || ans === 'yes') {
          pendingApprovalRef.current = null;
          setPendingApproval(null);
          appendLog(`[aprovado] ${pending.command}`);
          pending.resolve(true);
          return;
        }
        if (ans === 'n' || ans === 'nao' || ans === 'não' || ans === 'no') {
          pendingApprovalRef.current = null;
          setPendingApproval(null);
          appendLog(`[negado] ${pending.command}`);
          pending.resolve(false);
          return;
        }
        appendLog(`[aviso] Responda [S/n] para confirmar: ${pending.command}`);
        return;
      }

      const currentSnap = engine.getSnapshot();
      if (currentSnap.pendingExhaustionPrompt) {
        const ans = raw.trim().toLowerCase();
        if (ans === '' || ans === 's' || ans === 'sim' || ans === 'y') {
          abortActiveSim();
          abortActiveAgent();
          clearPromptTimers();
          try {
            const agentSummary = runtime
              ? await runtime.prepareHandoffSummary(
                  currentSnap.pendingExhaustionPrompt.reason,
                  engine.getSessionTelemetry()
                )
              : undefined;
            const res = await engine.dispatchCareAction({
              type: 'confirm_handoff',
              accepted: true,
              ...(agentSummary ? { agentSummary } : {}),
            });
            if (!isMountedRef.current) return;
            logCareResult(res, 'Relatório .md gerado!');
            void refreshHandoffFiles();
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
            appendLog('Agente: digite qualquer prompt ou $skill | /auth /model /skills /skill /compact /resume /abort');
            appendLog('Cuidado: /feed [ctx|@arq] /water /bath /play /pet /sleep /wake /heal');
            appendLog(
              'Config: /switch-pet <espécie> | /config workHours=8 tokenBudget=200000 exhaustionPct=85'
            );
            appendLog(
              'Simulador: /sim <thinking|idea|read|write|exec|error|done|tokens 85|energy 0|workflow>'
            );
            return;
          }
          if (parsed.command === 'status') {
            const freshSnap = engine.getSnapshot();
            const rt = runtime?.getState();
            const rtPart = rt ? ` | ${rt.provider}/${rt.model} (${rt.enabledSkillsCount} skills)` : '';
            appendLog(
              `${freshSnap.petName}: ${freshSnap.stateLabel} | Energia ${clampPercent(freshSnap.needs.energy)}% | Tokens ${clampPercent(freshSnap.tokens.percentUsed)}%${rtPart}`
            );
            return;
          }
          return;

        case 'care':
          if (parsed.action.type === 'sleep' || parsed.action.type === 'wake') {
            abortActiveSim();
            abortActiveAgent();
          }
          if (parsed.action.type !== 'switch_pet' && parsed.action.type !== 'update_config') {
            clearPromptTimers();
          }
          try {
            const res = await engine.dispatchCareAction(parsed.action);
            if (!isMountedRef.current) return;
            logCareResult(res, `Ação aplicada: ${parsed.action.type}`);
            if (parsed.action.type === 'bath' && runtime) {
              const comp = await runtime.compactHistory();
              if (isMountedRef.current && comp.compacted) {
                appendLog(
                  `[compact] Histórico compactado (${comp.beforeCount} -> ${comp.afterCount} msgs · ${comp.usedLlm ? 'LLM' : 'local'})`
                );
                syncRuntimeUi();
              }
            }
          } catch (err) {
            if (!isMountedRef.current) return;
            appendLog(`[erro] ${formatError(err)}`);
          }
          return;

        case 'compact': {
          abortActiveSim();
          clearPromptTimers();
          try {
            const res = await engine.dispatchCareAction({ type: 'bath' });
            if (!isMountedRef.current) return;
            logCareResult(res, 'Banho aplicado (+higiene 100%).');
            if (runtime) {
              const comp = await runtime.compactHistory();
              if (!isMountedRef.current) return;
              appendLog(
                comp.compacted
                  ? `[compact] ${comp.beforeCount} -> ${comp.afterCount} msgs (${comp.usedLlm ? 'LLM' : 'local'})`
                  : `[compact] ${comp.summaryText}`
              );
              syncRuntimeUi();
            }
          } catch (err) {
            if (!isMountedRef.current) return;
            appendLog(`[erro] ${formatError(err)}`);
          }
          return;
        }

        case 'abort':
          abortActiveSim();
          abortActiveAgent();
          clearPromptTimers();
          appendLog('[abort] Execução interrompida.');
          return;

        case 'auth': {
          if (!runtime) {
            appendLog('[aviso] Runtime agêntico não inicializado.');
            return;
          }
          if (raw.trim().toLowerCase() === '/auth') {
            const initId = runtime.getState().provider;
            const idx = Math.max(0, PROVIDER_IDS.indexOf(initId));
            updateActivePicker({ kind: 'auth', selectedIndex: idx });
            return;
          }
          if (parsed.subcommand === 'login' && parsed.credential) {
            appendLog(`> /auth login ${parsed.provider} ${maskSecret(parsed.credential)}`);
          }
          try {
            if (parsed.subcommand === 'status') {
              const report = await runtime.getAuthStatusReport();
              for (const item of report) {
                const mark = item.active ? '*' : item.configured ? '+' : '-';
                appendLog(`[${mark}] ${item.provider} (${item.method}): ${item.detail}`);
              }
            } else if (parsed.subcommand === 'login') {
              const res = await runtime.login(parsed.provider ?? '', parsed.credential);
              appendLog(res.ok ? res.message : `[erro] ${res.message}`);
            } else {
              const res = await runtime.logout(parsed.provider ?? '');
              appendLog(res.ok ? res.message : `[erro] ${res.message}`);
            }
            syncRuntimeUi();
          } catch (err) {
            appendLog(`[erro] ${formatError(err)}`);
          }
          return;
        }

        case 'model': {
          if (!runtime) {
            appendLog('[aviso] Runtime agêntico não inicializado.');
            return;
          }
          try {
            if (!parsed.spec) {
              const st = runtime.getState();
              const idx = Math.max(0, PROVIDER_IDS.indexOf(st.provider));
              updateActivePicker({ kind: 'model', selectedIndex: idx });
              return;
            }
            const updated = await runtime.setModel(parsed.spec);
            appendLog(`Provedor/modelo atualizado: ${updated.provider}/${updated.model}`);
            syncRuntimeUi();
          } catch (err) {
            appendLog(`[erro] ${formatError(err)}`);
          }
          return;
        }

        case 'skills': {
          if (!runtime) {
            appendLog('[aviso] Runtime agêntico não inicializado.');
            return;
          }
          if (raw.trim().toLowerCase() === '/skills') {
            updateActivePicker({ kind: 'skills', selectedIndex: 0 });
            return;
          }
          try {
            if (parsed.subcommand === 'reload') {
              const all = await runtime.reloadSkills();
              appendLog(`[skills] Recarregadas: ${all.length} skills encontradas.`);
            } else if (parsed.subcommand === 'add' && parsed.arg) {
              const added = await runtime.addSkill(parsed.arg);
              appendLog(`[skills] Adicionada: ${added.slug} (${added.filePath})`);
            } else if (
              (parsed.subcommand === 'enable' || parsed.subcommand === 'disable') &&
              parsed.arg
            ) {
              const res = await runtime.setSkillEnabled(
                parsed.arg,
                parsed.subcommand === 'enable'
              );
              appendLog(res.ok ? `[skills] ${res.message}` : `[erro] ${res.message}`);
            } else {
              const q = parsed.arg?.toLowerCase() ?? '';
              const filtered = runtime.skills
                .listAll()
                .filter(
                  (s) =>
                    !q ||
                    s.slug.includes(q) ||
                    s.name.toLowerCase().includes(q) ||
                    s.description.toLowerCase().includes(q)
                );
              appendLog(
                `[skills] ${filtered.length} encontrada(s) (${runtime.skills.listEnabled().length} ativas):`
              );
              for (const s of filtered.slice(0, 12)) {
                appendLog(
                  `  ${s.disabled ? '[off]' : '$' + s.slug} (${s.sourceLabel}) — ${s.description.slice(0, 65)}`
                );
              }
              if (filtered.length > 12) {
                appendLog(`  ... (+${filtered.length - 12} skills; use /skills list <filtro>)`);
              }
            }
            syncRuntimeUi();
          } catch (err) {
            appendLog(`[erro] ${formatError(err)}`);
          }
          return;
        }

        case 'skill': {
          if (!runtime) {
            appendLog('[aviso] Runtime agêntico não inicializado.');
            return;
          }
          const promptBody =
            parsed.prompt ?? `Siga rigorosamente as instruções da skill $${parsed.name}.`;
          appendLog(`> /skill ${parsed.name}${parsed.prompt ? ` ${parsed.prompt}` : ''}`);
          launchAgentTurn(promptBody, parsed.name);
          return;
        }

        case 'resume': {
          if (!runtime) {
            appendLog('[aviso] Runtime agêntico não inicializado.');
            return;
          }
          try {
            const resumed = await runtime.resumeFromHandoff(
              parsed.filePath,
              engine.getStorageRootDir()
            );
            await engine.dispatchCareAction({ type: 'wake' });
            appendLog(`Sessão retomada: ${resumed.goal} (${resumed.touchedFiles.length} arquivos)`);
            syncRuntimeUi();
          } catch (err) {
            appendLog(`[erro] ${formatError(err)}`);
          }
          return;
        }

        case 'prompt': {
          abortActiveSim();
          clearPromptTimers();
          engine.dispatchAgentEvent({
            type: 'prompt_submitted',
            charCount: parsed.charCount,
            attachedFiles: parsed.attachedFiles,
          });
          appendLog(`> ${parsed.text}`);

          if (runtime) {
            launchAgentTurn(parsed.text);
            return;
          }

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
      abortActiveAgent,
      abortActiveSim,
      appendLog,
      clearPromptTimers,
      engine,
      launchAgentTurn,
      logCareResult,
      promptDoneDelayMs,
      quitApp,
      refreshHandoffFiles,
      runtime,
      syncRuntimeUi,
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

      if (quickParsed.kind === 'abort') {
        abortActiveAgent();
        abortActiveSim();
        clearPromptTimers();
      } else if (quickParsed.kind === 'sim') {
        abortActiveSim();
      }

      const run = () => processCommand(raw);
      submitQueueRef.current = submitQueueRef.current.then(run, run);
    },
    [abortActiveAgent, abortActiveSim, clearPromptTimers, processCommand, quitApp]
  );

  const handleInputEnd = useCallback(() => {
    void quitApp();
  }, [quitApp]);

  const mode = getLayoutMode(cols);
  const isCompact = mode === 'compact';
  const isSidebar = mode === 'sidebar';
  const isTopdock = mode === 'topdock';

  const activeFiles = [...(workspaceFiles ?? scannedFiles), ...handoffFiles];
  const bannerMessage = pendingApproval
    ? `Comando destrutivo: ${pendingApproval.command}`
    : snapshot.pendingExhaustionPrompt?.message;

  const SPINNER_CHARS = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧'] as const;
  const spinnerChar = SPINNER_CHARS[spinnerIdx % SPINNER_CHARS.length];
  const activeConnected = Boolean(
    runtimeState && runtimeState.connectedProviders[runtimeState.provider]
  );
  const connDot = activeConnected ? '●' : '○';
  const busySuffix = isAgentBusy ? ` · ${spinnerChar} Executando...` : '';
  const headerTitle = runtimeState
    ? `PETCODE AGENT · ${connDot} ${runtimeState.provider} (${runtimeState.model}) · ${runtimeState.enabledSkillsCount} skills${busySuffix}`
    : 'PETCODE AGENT (MODO OFFLINE)';

  const showDisconnectedCallout = Boolean(
    runtimeState && !runtimeState.hasAnyAuth && !bannerMessage && !activePicker
  );

  const statusHint = bannerMessage
    ? 'Ação pendente · [S/Enter] confirmar · [N/Esc] recusar'
    : activePicker
      ? 'Seletor aberto · use ↑↓ / 1-9 / Enter / Esc'
      : isAgentBusy && runtimeState
        ? `${spinnerChar} Trabalhando com ${runtimeState.provider}/${runtimeState.model}... · [Esc] ou /abort cancelar`
        : runtimeState && !runtimeState.hasAnyAuth
          ? '○ Desconectado · [Ctrl+P] provedor · ou /auth login'
          : runtimeState
            ? `● ${runtimeState.provider}/${runtimeState.model} · [Ctrl+P] provedor · [/] cmd · [$] skills · [@] arq`
            : undefined;

  const modelPickerOptions: PickerOption[] = runtimeState
    ? [
        {
          id: 'claude-cli',
          label: 'claude-cli/default',
          description: 'Anthropic via navegador (Claude CLI)',
          badge: `${runtimeState.provider === 'claude-cli' ? '*' : ' '} ${
            runtimeState.connectedProviders['claude-cli'] ? '●' : '○'
          }`,
        },
        {
          id: 'codex-cli',
          label: 'codex-cli/default',
          description: 'OpenAI via navegador (Codex CLI)',
          badge: `${runtimeState.provider === 'codex-cli' ? '*' : ' '} ${
            runtimeState.connectedProviders['codex-cli'] ? '●' : '○'
          }`,
        },
        {
          id: 'agy-cli',
          label: 'agy-cli/default',
          description: 'Google Antigravity CLI (Gemini / Claude via agy)',
          badge: `${runtimeState.provider === 'agy-cli' ? '*' : ' '} ${
            runtimeState.connectedProviders['agy-cli'] ? '●' : '○'
          }`,
        },
        {
          id: `google-oauth/${DEFAULT_MODELS['google-oauth']}`,
          label: `google-oauth/${DEFAULT_MODELS['google-oauth']}`,
          description: 'Google Gemini (OAuth PKCE navegador ou API Key)',
          badge: `${runtimeState.provider === 'google-oauth' ? '*' : ' '} ${
            runtimeState.connectedProviders['google-oauth'] ? '●' : '○'
          }`,
        },
        {
          id: `anthropic-api/${DEFAULT_MODELS['anthropic-api']}`,
          label: `anthropic-api/${DEFAULT_MODELS['anthropic-api']}`,
          description: 'Anthropic Messages API (API Key Console)',
          badge: `${runtimeState.provider === 'anthropic-api' ? '*' : ' '} ${
            runtimeState.connectedProviders['anthropic-api'] ? '●' : '○'
          }`,
        },
        {
          id: `openai-api/${DEFAULT_MODELS['openai-api']}`,
          label: `openai-api/${DEFAULT_MODELS['openai-api']}`,
          description: 'OpenAI API Direct (API Key)',
          badge: `${runtimeState.provider === 'openai-api' ? '*' : ' '} ${
            runtimeState.connectedProviders['openai-api'] ? '●' : '○'
          }`,
        },
      ]
    : [];

  const authPickerOptions: PickerOption[] = runtimeState
    ? PROVIDER_IDS.map((prov) => {
        const isConn = Boolean(runtimeState.connectedProviders[prov]);
        const actionDesc =
          prov === 'claude-cli'
            ? 'Conectar via navegador oficial (claude auth)'
            : prov === 'codex-cli'
              ? 'Conectar via navegador/device oficial (codex)'
              : prov === 'agy-cli'
                ? 'Conectar via Antigravity CLI (sessão agy)'
                : prov === 'google-oauth'
                  ? 'Abrir login Google no navegador (OAuth PKCE) ou AIza...'
                  : prov === 'anthropic-api'
                    ? 'Configurar ANTHROPIC_API_KEY (Console)'
                    : 'Configurar OPENAI_API_KEY';
        return {
          id: prov,
          label: prov,
          description: actionDesc,
          badge: isConn ? '[Conectado]' : '[Desconectado]',
        };
      })
    : [];

  const skillPickerOptions: PickerOption[] = skillsList.map((s) => ({
    id: s.slug,
    label: `$${s.slug}`,
    description: s.description,
    badge: s.disabled ? '[off]' : '[on]',
  }));

  const openModelPicker = useCallback(() => {
    if (!runtime || bannerMessage) return;
    if (activePickerRef.current?.kind === 'model') {
      updateActivePicker(null);
      return;
    }
    const st = runtime.getState();
    updateActivePicker({
      kind: 'model',
      selectedIndex: Math.max(0, PROVIDER_IDS.indexOf(st.provider)),
    });
  }, [bannerMessage, runtime, updateActivePicker]);

  const openGoogleOAuthOrPrompt = useCallback(
    (targetModelSpec?: string) => {
      if (!runtime) return;
      void runtime
        .hasGoogleOAuthClientConfig()
        .then(async (hasClient) => {
          if (!hasClient) {
            updateActivePicker({ kind: 'auth-secret', provider: 'google-oauth', value: '' });
            return;
          }
          updateActivePicker(null);
          appendLog('[auth] Abrindo navegador para login Google OAuth...');
          const res = await runtime.login('google-oauth');
          appendLog(res.ok ? res.message : `[erro] ${res.message}`);
          if (res.ok && targetModelSpec) {
            const updated = await runtime.setModel(targetModelSpec);
            appendLog(`Provedor/modelo atualizado: ${updated.provider}/${updated.model}`);
          }
          syncRuntimeUi();
        })
        .catch((err) => appendLog(`[erro] ${formatError(err)}`));
    },
    [appendLog, runtime, syncRuntimeUi, updateActivePicker]
  );

  const handleModelSelect = useCallback(
    (opt: PickerOption) => {
      if (!runtime) return;
      const targetProv = opt.id.split('/')[0] as ProviderId;
      const isConn = Boolean(runtime.getState().connectedProviders[targetProv]);
      if (!isConn) {
        if (targetProv === 'google-oauth') {
          openGoogleOAuthOrPrompt(opt.id);
          return;
        }
        if (targetProv === 'anthropic-api' || targetProv === 'openai-api') {
          updateActivePicker({ kind: 'auth-secret', provider: targetProv, value: '' });
          return;
        }
      }
      updateActivePicker(null);
      void runtime
        .setModel(opt.id)
        .then((updated) => {
          appendLog(`Provedor/modelo atualizado: ${updated.provider}/${updated.model}`);
          syncRuntimeUi();
        })
        .catch((err) => appendLog(`[erro] ${formatError(err)}`));
    },
    [appendLog, openGoogleOAuthOrPrompt, runtime, syncRuntimeUi, updateActivePicker]
  );

  const handleAuthSelect = useCallback(
    (opt: PickerOption) => {
      if (!runtime) return;
      const targetProv = opt.id as ProviderId;
      if (targetProv === 'claude-cli' || targetProv === 'codex-cli' || targetProv === 'agy-cli') {
        updateActivePicker(null);
        appendLog(`[auth] Conectando ${targetProv} via CLI oficial...`);
        void runtime
          .login(targetProv)
          .then((res) => {
            appendLog(res.ok ? res.message : `[erro] ${res.message}`);
            syncRuntimeUi();
          })
          .catch((err) => appendLog(`[erro] ${formatError(err)}`));
        return;
      }
      if (targetProv === 'google-oauth') {
        openGoogleOAuthOrPrompt();
        return;
      }
      updateActivePicker({ kind: 'auth-secret', provider: targetProv, value: '' });
    },
    [appendLog, openGoogleOAuthOrPrompt, runtime, syncRuntimeUi, updateActivePicker]
  );

  const handleAuthSecretSubmit = useCallback(
    (prov: ProviderId, val: string) => {
      if (!runtime) return;
      updateActivePicker(null);
      void runtime
        .login(prov, val || undefined)
        .then((res) => {
          appendLog(res.ok ? res.message : `[erro] ${res.message}`);
          syncRuntimeUi();
        })
        .catch((err) => appendLog(`[erro] ${formatError(err)}`));
    },
    [appendLog, runtime, syncRuntimeUi, updateActivePicker]
  );

  const handleSkillSelect = useCallback(
    (opt: PickerOption) => {
      if (!runtime) return;
      const target = skillsList.find((s) => s.slug === opt.id);
      if (!target) return;
      void runtime
        .setSkillEnabled(target.slug, target.disabled)
        .then((res) => {
          appendLog(`[skills] ${res.message}`);
          syncRuntimeUi();
        })
        .catch((err) => appendLog(`[erro] ${formatError(err)}`));
    },
    [appendLog, runtime, skillsList, syncRuntimeUi]
  );

  const interceptPickerKey = useCallback(
    (input: string, key: Key): boolean => {
      const picker = activePickerRef.current;
      if (!picker || !runtime) return false;

      if (picker.kind === 'auth-secret') {
        const action = processTextPickerKey({
          currentValue: picker.value,
          allowEmpty: picker.provider === 'google-oauth',
          input,
          key,
        });
        if (action.type === 'cancel') {
          updateActivePicker(null);
        } else if (action.type === 'update') {
          updateActivePicker({ ...picker, value: action.nextValue });
        } else if (action.type === 'submit') {
          handleAuthSecretSubmit(picker.provider, action.value);
        }
        return true;
      }

      const opts =
        picker.kind === 'model'
          ? modelPickerOptions
          : picker.kind === 'auth'
            ? authPickerOptions
            : skillPickerOptions;
      const action = processListPickerKey({
        len: opts.length,
        currentIndex: picker.selectedIndex,
        allowNumberShortcuts: picker.kind !== 'skills',
        input,
        key,
      });

      if (action.type === 'cancel') {
        updateActivePicker(null);
      } else if (action.type === 'move') {
        updateActivePicker({ ...picker, selectedIndex: action.nextIndex });
      } else if (action.type === 'select') {
        const chosen = opts[action.index];
        if (!chosen) return true;
        if (picker.kind === 'model') handleModelSelect(chosen);
        else if (picker.kind === 'auth') handleAuthSelect(chosen);
        else handleSkillSelect(chosen);
      }
      return true;
    },
    [
      authPickerOptions,
      handleAuthSecretSubmit,
      handleAuthSelect,
      handleModelSelect,
      handleSkillSelect,
      modelPickerOptions,
      runtime,
      skillPickerOptions,
      updateActivePicker,
    ]
  );

  return (
    <Box flexDirection={isSidebar ? 'row' : 'column'} padding={isCompact ? 1 : 0}>
      {isSidebar && <PetSidebar snapshot={snapshot} />}
      {isTopdock && (
        <TopDock
          snapshot={snapshot}
          columns={cols}
          connection={
            runtimeState
              ? {
                  provider: runtimeState.provider,
                  model: runtimeState.model,
                  connected: activeConnected,
                  enabledSkillsCount: runtimeState.enabledSkillsCount,
                  busy: isAgentBusy,
                  spinnerChar,
                }
              : undefined
          }
        />
      )}
      {isCompact && (
        <Box flexDirection="column">
          <Text bold>
            {snapshot.petName.toUpperCase()} [{snapshot.stateLabel}] E:
            {clampPercent(snapshot.needs.energy)}% T:{clampPercent(snapshot.tokens.percentUsed)}%
          </Text>
          {runtimeState && (
            <Text dimColor wrap="truncate-end">
              {connDot} {runtimeState.provider}/{runtimeState.model}
              {isAgentBusy ? ` ${spinnerChar}` : ''} · {runtimeState.enabledSkillsCount} skills
            </Text>
          )}
          <Text dimColor>Amplie o terminal (&ge;60 cols) para exibir o visor LCD.</Text>
        </Box>
      )}
      <Box flexDirection="column" flexGrow={isSidebar ? 1 : 0} marginLeft={isSidebar ? 1 : 0}>
        {isSidebar && (
          <Box borderStyle="single" paddingX={1}>
            <Text bold wrap="truncate-end">
              {headerTitle}
            </Text>
          </Box>
        )}
        {!isCompact && <EventStream logs={logs} />}
        {bannerMessage && <ExhaustionBanner message={bannerMessage} />}
        {showDisconnectedCallout && (
          <Box borderStyle="single" paddingX={1} marginBottom={1}>
            <Text bold wrap="truncate-end">
              ○ Nenhum provedor conectado — Ctrl+P ou /auth (ex: agy-cli, claude-cli, google-oauth)
            </Text>
          </Box>
        )}
        {activePicker?.kind === 'model' && runtime && (
          <InteractivePicker
            mode="list"
            title="SELECIONAR PROVEDOR / MODELO"
            subtitle="Escolha com ↑↓ ou teclas 1-6 e pressione Enter (● conectado · ○ sem credencial)"
            options={modelPickerOptions}
            selectedIndex={activePicker.selectedIndex}
            maxVisible={isCompact ? 4 : 6}
          />
        )}
        {activePicker?.kind === 'auth' && runtime && (
          <InteractivePicker
            mode="list"
            title="AUTENTICAÇÃO DE PROVEDORES (/auth)"
            subtitle="Selecione o provedor para conectar ou ativar:"
            options={authPickerOptions}
            selectedIndex={activePicker.selectedIndex}
            maxVisible={isCompact ? 4 : 6}
          />
        )}
        {activePicker?.kind === 'auth-secret' && runtime && (
          <InteractivePicker
            mode="text"
            title={
              activePicker.provider === 'google-oauth'
                ? 'Conectar google-oauth (Browser PKCE ou API Key)'
                : `Digite a chave para ${activePicker.provider}`
            }
            subtitle={
              activePicker.provider === 'google-oauth'
                ? 'Cole caminho de client_secret.json (salva p/ 1-clique), chave AIza..., ou use [3] agy-cli'
                : 'Sua chave será salva apenas em ~/.petcode/auth.json (mascarada na tela)'
            }
            value={activePicker.value}
            placeholder={
              activePicker.provider === 'google-oauth'
                ? 'client_secret.json ou AIza...'
                : 'sk-...'
            }
            secret={activePicker.provider !== 'google-oauth'}
          />
        )}
        {activePicker?.kind === 'skills' && runtime && (
          <InteractivePicker
            mode="list"
            title={`BIBLIOTECA DE SKILLS (${skillsList.length} encontradas)`}
            subtitle="Enter alterna ativar/desativar na sessão · Esc fecha"
            options={skillPickerOptions}
            selectedIndex={activePicker.selectedIndex}
            allowNumberShortcuts={false}
            maxVisible={isCompact ? 4 : 8}
          />
        )}
        <CommandInput
          onSubmit={handleSubmit}
          onInputEnd={handleInputEnd}
          onOpenModelPicker={openModelPicker}
          onInterceptKey={interceptPickerKey}
          onEscapeWhenIdle={() => {
            if (pendingApprovalRef.current) {
              const p = pendingApprovalRef.current;
              pendingApprovalRef.current = null;
              setPendingApproval(null);
              appendLog(`[negado] ${p.command}`);
              p.resolve(false);
              return;
            }
            if (agentAbortRef.current) {
              abortActiveAgent();
              appendLog('[abort] Turno cancelado via Esc.');
            }
          }}
          workspaceFiles={activeFiles}
          skills={skillsList}
          connectedProviders={runtimeState?.connectedProviders}
          statusHint={statusHint}
          suggestionsEnabled={!bannerMessage && !activePicker}
          maxVisibleSuggestions={isCompact ? 3 : 6}
          showDescriptions={!isCompact}
        />
      </Box>
    </Box>
  );
};
