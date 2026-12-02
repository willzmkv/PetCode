import { join } from 'node:path';
import { PetCodeConfigSchema, type PetCodeConfig } from '../contracts/config';
import type { AgentEvent, CareAction, PetSnapshot } from '../contracts/events';
import type { PetAsset, PetSpeciesId, PetStateName } from '../contracts/pet';
import { Framebuffer48x36 } from './framebuffer';
import { renderHalfBlocks } from './halfblock-renderer';
import { writeHandoffReport } from './handoff-writer';
import { NeedsManager } from './needs-manager';
import type { OverlaySubMode } from './overlays';
import { EMERGENCY_PET, loadPetAsset, resolveStateAnimation } from './sprite-loader';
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

const PASSIVE_STATES = new Set<PetStateName>(['idle', 'walk_left', 'walk_right', 'sleeping']);

const ACTIVE_WAKE_EVENTS = new Set<AgentEvent['type']>([
  'session_start',
  'thinking_start',
  'thinking_idea',
  'tool_read',
  'tool_write',
  'tool_exec',
  'tool_result',
  'task_done',
  'prompt_submitted',
  'critical_error',
]);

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

  private initialized = false;
  private config!: PetCodeConfig;
  private needs!: NeedsManager;
  private stateMachine!: PetStateMachine;
  private activeAsset: PetAsset = EMERGENCY_PET;
  private currentFrameIndex = 0;
  private lastAnimatedState: PetStateName | null = null;
  private lastTickMs = 0;
  private confirmedSleepByExhaustion = false;

  constructor(options: PetEngineOptions = {}) {
    this.petsDir = options.petsDir ?? join(process.cwd(), 'assets', 'pets');
    this.storage = new PetStorage(options.storageDir);
    this.now = options.now ?? (() => Date.now());
    this.onWarning = options.onWarning;
  }

  private assertInitialized(): void {
    if (!this.initialized) {
      throw new Error('PetEngine must be initialized with init() before use.');
    }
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

  private syncImmediateAnimationState(nowMs: number): void {
    const nextState = this.stateMachine.evaluate(
      nowMs,
      this.needs.getNeeds(),
      this.confirmedSleepByExhaustion
    ).state;
    if (nextState !== this.lastAnimatedState) {
      this.currentFrameIndex = 0;
      this.lastAnimatedState = nextState;
    }
  }

  private async switchPetAsset(petId: PetSpeciesId): Promise<string | undefined> {
    if (this.assets.has(petId)) {
      this.activeAsset = this.assets.get(petId)!;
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
          this.config = { ...this.config, activePet: 'snoopy' };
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

  private async tryPersistConfig(): Promise<string | undefined> {
    try {
      await this.storage.saveConfig(this.config);
      return undefined;
    } catch (err) {
      const warning = `Falha ao salvar config.json: ${formatErrorDetail(err)}`;
      this.warn(warning);
      return warning;
    }
  }

  private async tryFlush(): Promise<string | undefined> {
    const warnings: Array<string | undefined> = [];
    warnings.push(await this.tryPersistConfig());
    try {
      await this.storage.saveState(this.needs.serialize());
    } catch (err) {
      const warning = `Falha ao salvar state.json: ${formatErrorDetail(err)}`;
      this.warn(warning);
      warnings.push(warning);
    }
    return combineWarnings(...warnings);
  }

  /** Load persisted config/state and sprite assets; must be awaited before dispatching or ticking. */
  async init(): Promise<void> {
    this.config = await this.storage.loadConfig();
    const savedState = await this.storage.loadState();
    this.needs = new NeedsManager(this.config, savedState);
    this.lastTickMs = this.now();
    this.stateMachine = new PetStateMachine(this.config.autonomyIdleSeconds, this.lastTickMs);
    this.currentFrameIndex = 0;
    this.lastAnimatedState = null;

    await this.switchPetAsset(this.config.activePet);
    this.initialized = true;
    this.syncImmediateAnimationState(this.lastTickMs);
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
    this.assertInitialized();
    const t = this.now();
    this.needs.applyAgentEvent(event);
    this.stateMachine.handleAgentEvent(event, t);
    if (ACTIVE_WAKE_EVENTS.has(event.type)) {
      this.confirmedSleepByExhaustion = false;
    }
    if ((event.type === 'tool_read' || event.type === 'tool_write') && event.target.trim()) {
      this.touchedFiles.add(event.target);
    }
    this.recentEvents.push(`[${event.type}] ${JSON.stringify(event)}`);
    if (this.recentEvents.length > 40) this.recentEvents.shift();

    this.syncImmediateAnimationState(t);
    this.emit();
  }

  /** Execute a user care, configuration, pet-switch, or exhaustion-handoff action. */
  async dispatchCareAction(action: CareAction): Promise<CareActionResult> {
    this.assertInitialized();
    const t = this.now();

    if (action.type === 'switch_pet') {
      const validPetId = PetCodeConfigSchema.shape.activePet.parse(action.petId);
      this.config = { ...this.config, activePet: validPetId };
      this.currentFrameIndex = 0;
      const assetWarning = await this.switchPetAsset(validPetId);
      const storageWarning = await this.tryPersistConfig();
      const warning = combineWarnings(assetWarning, storageWarning);
      this.emit();
      return {
        message: `Pet alterado para ${this.activeAsset.name}.`,
        ...(warning ? { warning } : {}),
      };
    }

    if (action.type === 'update_config') {
      const nextConfig = PetCodeConfigSchema.parse({ ...this.config, ...action.patch });
      const petChanged = nextConfig.activePet !== this.config.activePet;
      this.config = nextConfig;

      let assetWarning: string | undefined;
      if (petChanged) {
        this.currentFrameIndex = 0;
        assetWarning = await this.switchPetAsset(this.config.activePet);
      }

      this.needs.updateConfig(this.config);
      this.stateMachine.setAutonomyIdleSeconds(this.config.autonomyIdleSeconds);
      const storageWarning = await this.tryPersistConfig();
      const warning = combineWarnings(assetWarning, storageWarning);
      this.emit();
      return {
        message: 'Configuração atualizada.',
        ...(warning ? { warning } : {}),
      };
    }

    if (action.type === 'confirm_handoff') {
      const pending = this.needs.getPendingExhaustionPrompt(this.activeAsset.name);
      const reason = pending?.reason ?? 'tokens';

      if (action.accepted) {
        let handoffPath: string;
        try {
          handoffPath = await writeHandoffReport(this.storage.rootDir, {
            petId: this.config.activePet,
            petName: this.activeAsset.name,
            reason,
            needs: this.needs.getNeeds(),
            workTimer: this.needs.getWorkTimer(),
            tokens: this.needs.getTokens(),
            recentEvents: this.recentEvents,
            touchedFiles: [...this.touchedFiles],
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

        this.needs.dismissExhaustion(reason);
        this.confirmedSleepByExhaustion = true;
        this.stateMachine.handleCareAction(action, t);
        this.syncImmediateAnimationState(t);
        const storageWarning = await this.tryFlush();
        this.emit();
        return {
          handoffPath,
          message: `Relatório salvo em ${handoffPath}`,
          ...(storageWarning ? { warning: storageWarning } : {}),
        };
      }

      this.needs.dismissExhaustion(reason);
      this.stateMachine.handleCareAction(action, t);
      this.emit();
      return { message: 'Alerta dispensado.' };
    }

    if (action.type === 'wake') {
      this.confirmedSleepByExhaustion = false;
    }

    this.needs.applyCareAction(action);
    this.stateMachine.handleCareAction(action, t);
    this.syncImmediateAnimationState(t);
    this.emit();
    return {};
  }

  /** Advance one 4-FPS tick (needs time progression, state machine step, and animation frame). */
  tick(): PetSnapshot {
    this.assertInitialized();
    const t = this.now();
    const dtMinutes = Math.max(0, (t - this.lastTickMs) / 60_000);
    if (Number.isFinite(t)) {
      this.lastTickMs = t;
    }

    const stepped = this.stateMachine.tick(
      t,
      this.needs.getNeeds(),
      this.confirmedSleepByExhaustion
    );
    const isSleeping = stepped.state === 'sleeping';
    const isActive = !PASSIVE_STATES.has(stepped.state);
    this.needs.advanceTime(dtMinutes, isActive, isSleeping);

    const finalOut = this.stateMachine.evaluate(
      t,
      this.needs.getNeeds(),
      this.confirmedSleepByExhaustion
    );

    if (finalOut.state !== this.lastAnimatedState) {
      this.currentFrameIndex = 0;
      this.lastAnimatedState = finalOut.state;
    } else {
      const anim = resolveStateAnimation(this.activeAsset, finalOut.state);
      const frameDiv = Math.max(1, Math.round(4 / anim.fps));
      if (finalOut.tickCount % frameDiv === 0) {
        this.currentFrameIndex = anim.loop
          ? (this.currentFrameIndex + 1) % anim.frames.length
          : Math.min(this.currentFrameIndex + 1, anim.frames.length - 1);
      }
    }

    const snap = this.buildSnapshot(
      finalOut.state,
      finalOut.walkOffsetX,
      finalOut.tickCount,
      finalOut.subMode
    );
    this.notifyListeners(snap);
    return snap;
  }

  /** Set energy percentage directly for simulation testing and emit updated snapshot. */
  setSimulatedEnergyPct(pct: number): void {
    this.assertInitialized();
    this.needs.setSimulatedEnergyPct(pct);
    if (Number.isFinite(pct) && pct > 0) {
      this.confirmedSleepByExhaustion = false;
      this.stateMachine.clearExhaustionSleep();
    }
    this.syncImmediateAnimationState(this.now());
    this.emit();
  }

  /** Read the current rendered pet snapshot purely without advancing simulation state or animation frames. */
  getSnapshot(): PetSnapshot {
    this.assertInitialized();
    const out = this.stateMachine.evaluate(
      this.now(),
      this.needs.getNeeds(),
      this.confirmedSleepByExhaustion
    );
    return this.buildSnapshot(out.state, out.walkOffsetX, out.tickCount, out.subMode);
  }

  private buildSnapshot(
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
      petId: this.config.activePet,
      petName: this.activeAsset.name,
      state,
      stateLabel: STATE_LABELS[state],
      frameAsciiLines: renderHalfBlocks(this.fb),
      needs: this.needs.getNeeds(),
      workTimer: this.needs.getWorkTimer(),
      tokens: this.needs.getTokens(),
      pendingExhaustionPrompt: this.needs.getPendingExhaustionPrompt(this.activeAsset.name),
    };
  }

  /** Persist current config and vital state atomically, emitting non-fatal warnings on I/O errors. */
  async flush(): Promise<void> {
    this.assertInitialized();
    await this.tryFlush();
  }
}
