import { DEFAULT_CONFIG, type PetCodeConfig } from '../contracts/config';
import type { AgentEvent, CareAction } from '../contracts/events';
import type { PetNeeds } from '../contracts/pet';

/** Serialized snapshot of vital needs, token usage, and exhaustion alert flags. */
export interface PersistedNeedsState {
  needs: PetNeeds;
  tokensUsed: number;
  consecutiveErrors: number;
  dismissedTokenAlert: boolean;
  dismissedEnergyAlert: boolean;
}

/** Default starting vital needs for a newly initialized pet. */
export const INITIAL_NEEDS: Readonly<PetNeeds> = Object.freeze({
  energy: 100,
  hunger: 85,
  hygiene: 90,
  hydration: 90,
  mood: 80,
  health: 100,
});

const ZERO_EPSILON = 1e-9;

function clampNeed(n: number, fallback = 0): number {
  const finite = Number.isFinite(n) ? n : fallback;
  const clamped = Math.max(0, Math.min(100, finite));
  return clamped < ZERO_EPSILON ? 0 : clamped;
}

function roundNeedDisplay(n: number): number {
  const rounded = Math.round(n * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function sanitizeConfig(config: PetCodeConfig): PetCodeConfig {
  const workDurationMinutes = Number.isFinite(config.workDurationMinutes)
    ? Math.max(1, Math.min(1440, Math.round(config.workDurationMinutes)))
    : DEFAULT_CONFIG.workDurationMinutes;
  const tokenBudget = Number.isFinite(config.tokenBudget)
    ? Math.max(1000, Math.round(config.tokenBudget))
    : DEFAULT_CONFIG.tokenBudget;
  const exhaustionThresholdPct = Number.isFinite(config.exhaustionThresholdPct)
    ? Math.max(10, Math.min(99, Math.round(config.exhaustionThresholdPct)))
    : DEFAULT_CONFIG.exhaustionThresholdPct;

  return {
    ...config,
    workDurationMinutes,
    tokenBudget,
    exhaustionThresholdPct,
  };
}

function sanitizeNeeds(raw?: Partial<PetNeeds>): PetNeeds {
  return {
    energy: clampNeed(raw?.energy ?? INITIAL_NEEDS.energy, INITIAL_NEEDS.energy),
    hunger: clampNeed(raw?.hunger ?? INITIAL_NEEDS.hunger, INITIAL_NEEDS.hunger),
    hygiene: clampNeed(raw?.hygiene ?? INITIAL_NEEDS.hygiene, INITIAL_NEEDS.hygiene),
    hydration: clampNeed(raw?.hydration ?? INITIAL_NEEDS.hydration, INITIAL_NEEDS.hydration),
    mood: clampNeed(raw?.mood ?? INITIAL_NEEDS.mood, INITIAL_NEEDS.mood),
    health: clampNeed(raw?.health ?? INITIAL_NEEDS.health, INITIAL_NEEDS.health),
  };
}

/** Manages pet vital needs, work timer energy decay, contextual feeding, and exhaustion prompts. */
export class NeedsManager {
  private config: PetCodeConfig;
  private needs: PetNeeds;
  private tokensUsed: number;
  private consecutiveErrors: number;
  private dismissedTokenAlert: boolean;
  private dismissedEnergyAlert: boolean;

  constructor(config: PetCodeConfig, initial?: Partial<PersistedNeedsState>) {
    this.config = sanitizeConfig(config);
    this.needs = sanitizeNeeds(initial?.needs);
    this.tokensUsed =
      typeof initial?.tokensUsed === 'number' && Number.isFinite(initial.tokensUsed)
        ? Math.max(0, initial.tokensUsed)
        : 0;
    this.consecutiveErrors =
      typeof initial?.consecutiveErrors === 'number' && Number.isFinite(initial.consecutiveErrors)
        ? Math.max(0, Math.floor(initial.consecutiveErrors))
        : 0;
    this.dismissedTokenAlert = Boolean(initial?.dismissedTokenAlert);
    this.dismissedEnergyAlert = Boolean(initial?.dismissedEnergyAlert);
    this.syncTokenAlertState();
  }

  /** Replace active configuration with cloned and safe-clamped values. */
  updateConfig(config: PetCodeConfig): void {
    this.config = sanitizeConfig(config);
    this.syncTokenAlertState();
  }

  /** Advance simulated time in minutes, applying sleep recovery or active/idle decay. */
  advanceTime(minutes: number, isActive: boolean, isSleeping: boolean): void {
    if (!Number.isFinite(minutes) || minutes <= 0) return;

    if (isSleeping) {
      this.needs.energy = clampNeed(this.needs.energy + 25 * minutes);
      if (this.needs.energy > 10) this.dismissedEnergyAlert = false;
    } else if (isActive) {
      const rate = 100 / this.config.workDurationMinutes;
      this.needs.energy = clampNeed(this.needs.energy - rate * minutes);
      this.needs.hunger = clampNeed(this.needs.hunger - 1.5 * minutes);
      this.needs.hydration = clampNeed(this.needs.hydration - 1.0 * minutes);
    } else {
      this.needs.hunger = clampNeed(this.needs.hunger - 0.5 * minutes);
      this.needs.mood = clampNeed(this.needs.mood - 0.5 * minutes);
    }
  }

  private feedByContext(charCount = 120, attachedFiles = 0): void {
    const safeChars = Number.isFinite(charCount) ? Math.max(0, charCount) : 0;
    const safeFiles = Number.isFinite(attachedFiles) ? Math.max(0, Math.floor(attachedFiles)) : 0;
    let delta = 5;
    if (safeChars > 300 || safeFiles > 0) delta = 30;
    else if (safeChars >= 80) delta = 15;
    if (safeFiles > 1) delta = Math.min(45, delta + (safeFiles - 1) * 8);
    this.needs.hunger = clampNeed(this.needs.hunger + delta);
  }

  private syncTokenAlertState(): void {
    if (this.getTokens().percentUsed < this.config.exhaustionThresholdPct) {
      this.dismissedTokenAlert = false;
    }
  }

  /** Apply a user care command to the pet's needs. */
  applyCareAction(action: CareAction): void {
    switch (action.type) {
      case 'feed':
        this.feedByContext(action.charCount ?? 150, action.attachedFiles ?? 0);
        break;
      case 'water':
        this.needs.hydration = clampNeed(this.needs.hydration + 35);
        break;
      case 'bath':
        this.needs.hygiene = 100;
        break;
      case 'play':
        this.needs.mood = clampNeed(this.needs.mood + 15);
        break;
      case 'pet':
        this.needs.mood = clampNeed(this.needs.mood + 10);
        break;
      case 'heal':
        this.needs.health = clampNeed(this.needs.health + 25);
        this.consecutiveErrors = 0;
        break;
      case 'wake':
        if (this.needs.energy <= 0) {
          this.needs.energy = 100;
          this.dismissedEnergyAlert = false;
        }
        break;
      default:
        break;
    }
  }

  /** Apply an agent lifecycle or tool event to needs, tokens, and error counters. */
  applyAgentEvent(event: AgentEvent): void {
    switch (event.type) {
      case 'prompt_submitted':
        this.feedByContext(event.charCount, event.attachedFiles);
        this.needs.hygiene = clampNeed(this.needs.hygiene - 1.5);
        break;
      case 'token_usage':
        if (Number.isFinite(event.tokensUsed)) {
          this.tokensUsed = Math.max(0, event.tokensUsed);
        }
        if (
          event.tokenBudget !== undefined &&
          Number.isFinite(event.tokenBudget) &&
          event.tokenBudget >= 1000
        ) {
          this.config.tokenBudget = Math.round(event.tokenBudget);
        }
        this.syncTokenAlertState();
        break;
      case 'tool_result':
        if (event.ok) {
          this.consecutiveErrors = 0;
        } else {
          this.consecutiveErrors += 1;
          this.needs.hygiene = clampNeed(this.needs.hygiene - 3);
          this.needs.mood = clampNeed(this.needs.mood - 2);
          if (this.consecutiveErrors === 3) {
            this.needs.health = clampNeed(this.needs.health - 20);
          } else if (this.consecutiveErrors > 3) {
            this.needs.health = clampNeed(this.needs.health - 10);
          }
        }
        break;
      case 'task_done':
        if (event.success) {
          this.consecutiveErrors = 0;
          this.needs.mood = clampNeed(this.needs.mood + 12);
          this.needs.health = clampNeed(this.needs.health + 10);
        } else {
          this.needs.mood = clampNeed(this.needs.mood - 10);
        }
        break;
      case 'critical_error':
        this.needs.mood = clampNeed(this.needs.mood - 12);
        this.needs.health = clampNeed(this.needs.health - 15);
        break;
      default:
        break;
    }
  }

  /** Return the pending single-fire exhaustion confirmation prompt, if any. */
  getPendingExhaustionPrompt(
    petName: string
  ): null | { reason: 'tokens' | 'energy'; message: string } {
    const tokenPct = this.getTokens().percentUsed;
    if (tokenPct >= this.config.exhaustionThresholdPct && !this.dismissedTokenAlert) {
      return {
        reason: 'tokens',
        message: `${petName} está ficando exausto (${tokenPct}% dos tokens usados). Quer que o ${petName} escreva um relatório detalhado para continuar quando se recuperar?`,
      };
    }
    if (this.needs.energy <= 0 && !this.dismissedEnergyAlert) {
      return {
        reason: 'energy',
        message: `${petName} ficou sem energia (fim do expediente). Quer que o ${petName} escreva um relatório detalhado para continuar quando se recuperar?`,
      };
    }
    return null;
  }

  /** Suppress the specified exhaustion alert until the underlying condition clears. */
  dismissExhaustion(reason: 'tokens' | 'energy'): void {
    if (reason === 'tokens') this.dismissedTokenAlert = true;
    if (reason === 'energy') this.dismissedEnergyAlert = true;
  }

  /** Set energy directly for simulator testing, resetting energy alert if > 0. */
  setSimulatedEnergyPct(pct: number): void {
    if (!Number.isFinite(pct)) return;
    this.needs.energy = clampNeed(pct);
    if (this.needs.energy > 0) this.dismissedEnergyAlert = false;
  }

  /** Return a defensive copy of unrounded vital needs for exact threshold checks. */
  getRawNeeds(): PetNeeds {
    return { ...this.needs };
  }

  /** Return a defensive copy of current vital needs rounded to 2 decimals for display. */
  getNeeds(): PetNeeds {
    return {
      energy: roundNeedDisplay(this.needs.energy),
      hunger: roundNeedDisplay(this.needs.hunger),
      hygiene: roundNeedDisplay(this.needs.hygiene),
      hydration: roundNeedDisplay(this.needs.hydration),
      mood: roundNeedDisplay(this.needs.mood),
      health: roundNeedDisplay(this.needs.health),
    };
  }

  /** Return the current streak of consecutive failed tool results. */
  getConsecutiveErrors(): number {
    return this.consecutiveErrors;
  }

  /** Return configured work timer duration and remaining minutes derived from energy. */
  getWorkTimer(): {
    workDurationMinutes: number;
    remainingMinutes: number;
    percentRemaining: number;
  } {
    const remainingMinutes = Math.round(
      (this.needs.energy / 100) * this.config.workDurationMinutes
    );
    return {
      workDurationMinutes: this.config.workDurationMinutes,
      remainingMinutes,
      percentRemaining: Math.round(this.needs.energy),
    };
  }

  /** Return current token usage, budget, utilization percentage, and threshold percentage. */
  getTokens(): {
    used: number;
    budget: number;
    percentUsed: number;
    thresholdPct: number;
  } {
    const percentUsed = Math.min(
      100,
      Math.round((this.tokensUsed / this.config.tokenBudget) * 100)
    );
    return {
      used: this.tokensUsed,
      budget: this.config.tokenBudget,
      percentUsed,
      thresholdPct: this.config.exhaustionThresholdPct,
    };
  }

  /** Serialize needs state for atomic disk persistence. */
  serialize(): PersistedNeedsState {
    return {
      needs: { ...this.needs },
      tokensUsed: this.tokensUsed,
      consecutiveErrors: this.consecutiveErrors,
      dismissedTokenAlert: this.dismissedTokenAlert,
      dismissedEnergyAlert: this.dismissedEnergyAlert,
    };
  }
}
