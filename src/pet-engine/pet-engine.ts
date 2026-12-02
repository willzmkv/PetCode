import { join } from 'node:path';
import { PetCodeConfigSchema, type PetCodeConfig } from '../contracts/config';
import type { AgentEvent, CareAction, PetSnapshot } from '../contracts/events';
import type { PetAsset, PetSpeciesId, PetStateName } from '../contracts/pet';
import { Framebuffer48x36 } from './framebuffer';
import { renderHalfBlocks } from './halfblock-renderer';
import { writeHandoffReport } from './handoff-writer';
import { NeedsManager } from './needs-manager';
import type { OverlaySubMode } from './overlays';
import {
  DEFAULT_PETS_DIR,
  EMERGENCY_PET,
  loadPetAsset,
  resolveStateAnimation,
} from './sprite-loader';
import { PetStateMachine } from './state-machine';
import { PetStorage } from './storage';

const STATE_LABELS: Record<PetStateName, string> = {
  idle: 'Parado',
  walk_right: 'Passeando ->',
  walk_left: '<- Passeando',
  happy: 'Feliz',
  thinking: 'Pensando...',
  reading: 'Lendo arquivo',
  writing: 'Escrevendo',
  eating: 'Comendo',
  drinking: 'Bebendo água',
  sleeping: 'Dormindo (zZ)',
  waking: 'Acordando',
  bathing: 'Tomando banho',
  playing: 'Brincando',
  exercising: 'Exercitando',
  sick: 'Doente',
  sad: 'Triste',
  startled: 'Assustado!',
  surprised: 'Surpreso!!',
  interacting: 'Carinho (♡)',
};

const MAX_TOUCHED_FILES = 200;
const MAX_RECENT_EVENTS = 40;
const AUTOSAVE_INTERVAL_MS = 30_000;

interface EngineState {
  config: PetCodeConfig;
  needs: NeedsManager;
  stateMachine: PetStateMachine;
}

export interface PetEngineOptions {
  petsDir?: string;
  storageDir?: string;
  now?: () => number;
  onWarning?: (message: string) => void;
}

export interface CareActionResult {
  handoffPath?: string;
  message?: string;
  warning?: string;
}

function formatErrorDetail(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function combineWarnings(...warnings: Array<string | undefined>): string | undefined {
  const present = warnings.filter((w): w is string => Boolean(w));
  return present.length > 0 ? present.join(' | ') : undefined;
}

/**
 * Main PetCode engine facade coordinating sprite loading, framebuffer composition,
 * state machine transitions, vital needs decay/recovery, handoff generation, and atomic persistence.
 */
export class PetEngine {
  private readonly petsDir: string;
  private readonly storage: PetStorage;
  private readonly now: () => number;
  private readonly onWarning?: (message: string) => void;
  private readonly fb = new Framebuffer48x36();
  private readonly assets = new Map<PetSpeciesId, PetAsset>();
  private readonly touchedFiles = new Set<string>();
  private readonly recentEvents: string[] = [];
  private readonly listeners = new Set<(snap: PetSnapshot) => void>();

  private engine: EngineState | null = null;
  private careQueue: Promise<unknown> = Promise.resolve();
  private persistQueue: Promise<void> = Promise.resolve();
  private activeAsset: PetAsset = EMERGENCY_PET;
  private currentFrameIndex = 0;
  private stateFrameTicks = 0;
  private lastAnimatedState: PetStateName | null = null;
  private lastTickMs = 0;
  private lastPersistMs = 0;

  constructor(options: PetEngineOptions = {}) {
    this.petsDir = options.petsDir ?? DEFAULT_PETS_DIR;
    this.storage = new PetStorage(options.storageDir);
    this.now = options.now ?? (() => Date.now());
    this.onWarning = options.onWarning;
  }

  private requireEngine(): EngineState {
    if (!this.engine) {
      throw new Error('PetEngine must be initialized with init() before use.');
    }
    return this.engine;
  }

  private warn(message: string): void {
    this.onWarning?.(message);
  }

  private notifyListeners(snap: PetSnapshot): void {
    for (const listener of [...this.listeners]) {
      listener(snap);
    }
  }

  private emit(): void {
    this.notifyListeners(this.getSnapshot());
  }

  private resetFrameProgress(): void {
    this.currentFrameIndex = 0;
    this.stateFrameTicks = 0;
  }

  private syncImmediateAnimationState(eng: EngineState, nowMs: number): void {
    const nextState = eng.stateMachine.evaluate(nowMs, eng.needs.getRawNeeds()).state;
    if (nextState !== this.lastAnimatedState) {
      this.resetFrameProgress();
      this.lastAnimatedState = nextState;
    }
  }

  private enqueueCareAction<T>(task: () => Promise<T>): Promise<T> {
    const next = this.careQueue.catch(() => undefined).then(task);
    this.careQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private recordTouchedFile(rawTarget: string): void {
    const target = rawTarget.trim();
    if (!target) return;
    // Refresh insertion order so capped eviction drops the oldest untouched entry.
    this.touchedFiles.delete(target);
    this.touchedFiles.add(target);
    if (this.touchedFiles.size > MAX_TOUCHED_FILES) {
      const oldest = this.touchedFiles.values().next().value;
      if (oldest !== undefined) this.touchedFiles.delete(oldest);
    }
  }

  private recordRecentEvent(event: AgentEvent): void {
    const entry = `[${event.type}] ${JSON.stringify(event)}`;
    if (
      event.type === 'token_usage' &&
      this.recentEvents.length > 0 &&
      this.recentEvents[this.recentEvents.length - 1].startsWith('[token_usage] ')
    ) {
      this.recentEvents[this.recentEvents.length - 1] = entry;
      return;
    }
    this.recentEvents.push(entry);
    if (this.recentEvents.length > MAX_RECENT_EVENTS) {
      this.recentEvents.shift();
    }
  }

  private async switchPetAsset(eng: EngineState, petId: PetSpeciesId): Promise<string | undefined> {
    const cached = this.assets.get(petId);
    if (cached) {
      this.activeAsset = cached;
      return undefined;
    }

    try {
      const asset = await loadPetAsset(petId, this.petsDir);
      this.assets.set(petId, asset);
      this.activeAsset = asset;
      return undefined;
    } catch (err) {
      const detail = formatErrorDetail(err);
      if (petId !== 'snoopy') {
        try {
          const snoopy = this.assets.get('snoopy') ?? (await loadPetAsset('snoopy', this.petsDir));
          this.assets.set('snoopy', snoopy);
          this.activeAsset = snoopy;
          eng.config = { ...eng.config, activePet: 'snoopy' };
          const warning = `Falha ao carregar pet "${petId}" (${detail}); usando fallback "snoopy".`;
          this.warn(warning);
          return warning;
        } catch {
          // Fall through to EMERGENCY_PET if snoopy is also unavailable.
        }
      }
      this.activeAsset = EMERGENCY_PET;
      const warning = `Falha ao carregar pet "${petId}" (${detail}); usando sprite de emergência.`;
      this.warn(warning);
      return warning;
    }
  }

  private async tryPersistConfig(config: PetCodeConfig): Promise<string | undefined> {
    try {
      await this.storage.saveConfig(config);
      return undefined;
    } catch (err) {
      const warning = `Falha ao salvar config.json: ${formatErrorDetail(err)}`;
      this.warn(warning);
      return warning;
    }
  }

  private async tryPersistState(needs: NeedsManager): Promise<string | undefined> {
    try {
      await this.storage.saveState(needs.serialize());
      return undefined;
    } catch (err) {
      const warning = `Falha ao salvar state.json: ${formatErrorDetail(err)}`;
      this.warn(warning);
      return warning;
    }
  }

  private async tryFlush(eng: EngineState): Promise<string | undefined> {
    const configWarning = await this.tryPersistConfig(eng.config);
    const stateWarning = await this.tryPersistState(eng.needs);
    const t = this.now();
    if (Number.isFinite(t)) {
      this.lastPersistMs = t;
    }
    return combineWarnings(configWarning, stateWarning);
  }

  private enqueuePersist(task: () => Promise<string | undefined>): Promise<string | undefined> {
    const next = this.persistQueue.then(task, task);
    this.persistQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  /** Load persisted config/state and sprite assets; must be awaited before dispatching or ticking. */
  async init(): Promise<void> {
    const loadedConfig = await this.storage.loadConfig();
    const savedState = await this.storage.loadState();
    const needs = new NeedsManager(loadedConfig, savedState);
    const lastTickMs = this.now();
    const stateMachine = new PetStateMachine(loadedConfig.autonomyIdleSeconds, lastTickMs);

    this.touchedFiles.clear();
    this.recentEvents.length = 0;
    this.resetFrameProgress();
    this.lastAnimatedState = null;
    this.activeAsset = EMERGENCY_PET;
    this.lastTickMs = lastTickMs;
    this.lastPersistMs = Number.isFinite(lastTickMs) ? lastTickMs : 0;

    const eng: EngineState = { config: loadedConfig, needs, stateMachine };
    await this.switchPetAsset(eng, loadedConfig.activePet);
    this.engine = eng;
    this.syncImmediateAnimationState(eng, lastTickMs);
  }

  /** Subscribe to snapshot emissions triggered by ticks, events, and care actions. */
  subscribe(listener: (snap: PetSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Feed an agent lifecycle or tool event into the pet needs and state machine. */
  dispatchAgentEvent(event: AgentEvent): void {
    const eng = this.requireEngine();
    const t = this.now();
    eng.needs.applyAgentEvent(event);

    const tokenBudgetOverridden =
      event.type === 'token_usage' &&
      event.tokenBudget !== undefined &&
      Number.isFinite(event.tokenBudget) &&
      event.tokenBudget >= 1000;

    if (tokenBudgetOverridden) {
      eng.config = { ...eng.config, tokenBudget: eng.needs.getTokens().budget };
    }

    eng.stateMachine.handleAgentEvent(event, t);
    if (event.type === 'tool_read' || event.type === 'tool_write') {
      this.recordTouchedFile(event.target);
    }
    this.recordRecentEvent(event);

    if (tokenBudgetOverridden) {
      void this.enqueuePersist(() => this.tryFlush(eng));
    } else if (
      event.type === 'prompt_submitted' ||
      event.type === 'tool_result' ||
      event.type === 'task_done' ||
      event.type === 'critical_error' ||
      event.type === 'token_usage'
    ) {
      if (Number.isFinite(t)) this.lastPersistMs = t;
      void this.enqueuePersist(() => this.tryPersistState(eng.needs));
    }

    this.syncImmediateAnimationState(eng, t);
    this.emit();
  }

  /** Execute a user care, configuration, pet-switch, or exhaustion-handoff action sequentially. */
  async dispatchCareAction(action: CareAction): Promise<CareActionResult> {
    this.requireEngine();
    return this.enqueueCareAction(async () => {
      const eng = this.requireEngine();
      const t = this.now();

      if (action.type === 'switch_pet') {
        const validPetId = PetCodeConfigSchema.shape.activePet.parse(action.petId);
        eng.config = { ...eng.config, activePet: validPetId };
        this.resetFrameProgress();
        const assetWarning = await this.switchPetAsset(eng, validPetId);
        const storageWarning = await this.tryPersistConfig(eng.config);
        const warning = combineWarnings(assetWarning, storageWarning);
        this.emit();
        return {
          message: `Pet alterado para ${this.activeAsset.name}.`,
          ...(warning ? { warning } : {}),
        };
      }

      if (action.type === 'update_config') {
        const nextConfig = PetCodeConfigSchema.parse({ ...eng.config, ...action.patch });
        const petChanged = nextConfig.activePet !== eng.config.activePet;
        eng.config = nextConfig;

        let assetWarning: string | undefined;
        if (petChanged) {
          this.resetFrameProgress();
          assetWarning = await this.switchPetAsset(eng, eng.config.activePet);
        }

        eng.needs.updateConfig(eng.config);
        eng.stateMachine.setAutonomyIdleSeconds(eng.config.autonomyIdleSeconds);
        const storageWarning = await this.tryPersistConfig(eng.config);
        const warning = combineWarnings(assetWarning, storageWarning);
        this.emit();
        return {
          message: 'Configuração atualizada.',
          ...(warning ? { warning } : {}),
        };
      }

      if (action.type === 'confirm_handoff') {
        const pending = eng.needs.getPendingExhaustionPrompt(this.activeAsset.name);
        if (!pending) {
          return { message: 'Nenhum alerta de exaustão pendente.' };
        }

        if (action.accepted) {
          let handoffPath: string;
          try {
            handoffPath = await writeHandoffReport(this.storage.rootDir, {
              petId: eng.config.activePet,
              petName: this.activeAsset.name,
              reason: pending.reason,
              needs: eng.needs.getNeeds(),
              workTimer: eng.needs.getWorkTimer(),
              tokens: eng.needs.getTokens(),
              recentEvents: this.recentEvents,
              touchedFiles: [...this.touchedFiles],
              ...(action.agentSummary ? { agentSummary: action.agentSummary } : {}),
              now: new Date(t),
            });
          } catch (err) {
            const warning = `Falha ao gravar relatório de handoff: ${formatErrorDetail(err)}`;
            this.warn(warning);
            this.emit();
            return {
              warning,
              message: 'Não foi possível gravar o relatório em disco.',
            };
          }

          const tokens = eng.needs.getTokens();
          const rawNeeds = eng.needs.getRawNeeds();
          if (tokens.percentUsed >= tokens.thresholdPct) {
            eng.needs.dismissExhaustion('tokens');
          }
          if (rawNeeds.energy <= 0) {
            eng.needs.dismissExhaustion('energy');
          }

          eng.stateMachine.handleCareAction(action, t);
          this.syncImmediateAnimationState(eng, t);
          const storageWarning = await this.enqueuePersist(() => this.tryFlush(eng));
          this.emit();
          return {
            handoffPath,
            message: `Relatório salvo em ${handoffPath}`,
            ...(storageWarning ? { warning: storageWarning } : {}),
          };
        }

        eng.needs.dismissExhaustion(pending.reason);
        eng.stateMachine.handleCareAction(action, t);
        if (Number.isFinite(t)) this.lastPersistMs = t;
        const storageWarning = await this.enqueuePersist(() => this.tryPersistState(eng.needs));
        this.emit();
        return {
          message: 'Alerta dispensado.',
          ...(storageWarning ? { warning: storageWarning } : {}),
        };
      }

      eng.needs.applyCareAction(action);
      eng.stateMachine.handleCareAction(action, t);
      this.syncImmediateAnimationState(eng, t);
      if (Number.isFinite(t)) this.lastPersistMs = t;
      const storageWarning = await this.enqueuePersist(() => this.tryPersistState(eng.needs));
      this.emit();
      return storageWarning ? { warning: storageWarning } : {};
    });
  }

  /** Return storage directory path (contains `config.json`, `state.json`, and `handoffs/`). */
  getStorageRootDir(): string {
    return this.storage.rootDir;
  }

  /** Read-only snapshot of recent engine events and touched files for compaction/handoff fallback. */
  getSessionTelemetry(): { recentEvents: string[]; touchedFiles: string[] } {
    return {
      recentEvents: [...this.recentEvents],
      touchedFiles: [...this.touchedFiles],
    };
  }

  /** Advance one 4-FPS tick (needs time progression, state machine step, and animation frame). */
  tick(): PetSnapshot {
    const eng = this.requireEngine();
    const t = this.now();
    const dtMinutes = Math.max(0, (t - this.lastTickMs) / 60_000);
    if (Number.isFinite(t)) {
      this.lastTickMs = t;
    }

    const rawBeforeTick = eng.needs.getRawNeeds();
    eng.stateMachine.tick(t, rawBeforeTick);
    const isSleeping = eng.stateMachine.isRestSleep();
    const isActive = !isSleeping && rawBeforeTick.energy > 0 && eng.stateMachine.isAgentWorking(t);
    eng.needs.advanceTime(dtMinutes, isActive, isSleeping);

    const finalOut = eng.stateMachine.evaluate(t, eng.needs.getRawNeeds());

    if (finalOut.state !== this.lastAnimatedState) {
      this.resetFrameProgress();
      this.lastAnimatedState = finalOut.state;
    } else {
      this.stateFrameTicks += 1;
      const anim = resolveStateAnimation(this.activeAsset, finalOut.state);
      const frameDiv = Math.max(1, Math.round(4 / anim.fps));
      if (this.stateFrameTicks % frameDiv === 0) {
        this.currentFrameIndex = anim.loop
          ? (this.currentFrameIndex + 1) % anim.frames.length
          : Math.min(this.currentFrameIndex + 1, anim.frames.length - 1);
      }
    }

    const snap = this.buildSnapshot(
      eng,
      finalOut.state,
      finalOut.walkOffsetX,
      finalOut.tickCount,
      finalOut.subMode
    );
    if (Number.isFinite(t) && t - this.lastPersistMs >= AUTOSAVE_INTERVAL_MS) {
      this.lastPersistMs = t;
      void this.enqueuePersist(() => this.tryFlush(eng));
    }
    this.notifyListeners(snap);
    return snap;
  }

  /** Set energy percentage directly for simulation testing and emit updated snapshot. */
  setSimulatedEnergyPct(pct: number): void {
    const eng = this.requireEngine();
    eng.needs.setSimulatedEnergyPct(pct);
    if (Number.isFinite(pct) && pct > 0) {
      eng.stateMachine.clearExhaustionSleep();
    }
    this.syncImmediateAnimationState(eng, this.now());
    this.emit();
  }

  /** Read the current rendered pet snapshot purely without advancing simulation state or animation frames. */
  getSnapshot(): PetSnapshot {
    const eng = this.requireEngine();
    const out = eng.stateMachine.evaluate(this.now(), eng.needs.getRawNeeds());
    return this.buildSnapshot(eng, out.state, out.walkOffsetX, out.tickCount, out.subMode);
  }

  private buildSnapshot(
    eng: EngineState,
    state: PetStateName,
    walkOffsetX: number,
    tickCount: number,
    subMode: OverlaySubMode
  ): PetSnapshot {
    const frameIndex = state === this.lastAnimatedState ? this.currentFrameIndex : 0;
    this.fb.composeScene({
      asset: this.activeAsset,
      state,
      frameIndex,
      tick: tickCount,
      walkOffsetX,
      subMode,
    });
    return {
      petId: eng.config.activePet,
      petName: this.activeAsset.name,
      state,
      stateLabel: STATE_LABELS[state],
      frameAsciiLines: renderHalfBlocks(this.fb),
      needs: eng.needs.getNeeds(),
      workTimer: eng.needs.getWorkTimer(),
      tokens: eng.needs.getTokens(),
      pendingExhaustionPrompt: eng.needs.getPendingExhaustionPrompt(this.activeAsset.name),
    };
  }

  /** Persist current config and vital state atomically, emitting non-fatal warnings on I/O errors. */
  async flush(): Promise<void> {
    const eng = this.requireEngine();
    await this.enqueuePersist(() => this.tryFlush(eng));
  }
}
