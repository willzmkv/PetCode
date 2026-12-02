import type { AgentEvent, CareAction } from '../contracts/events';
import type { PetNeeds, PetStateName } from '../contracts/pet';
import type { OverlaySubMode } from './overlays';

interface TimedOverride {
  state: PetStateName;
  subMode: OverlaySubMode;
  untilMs: number;
}

export interface StateMachineOutput {
  state: PetStateName;
  subMode: OverlaySubMode;
  walkOffsetX: number;
  tickCount: number;
}

const DEFAULT_WALK_X = 8;
const MIN_WALK_X = 1;
const MAX_WALK_X = 15;

function sanitizeIdleSeconds(seconds: number): number {
  return Number.isFinite(seconds) ? Math.max(0, seconds) : 10;
}

function staticOutput(
  state: PetStateName,
  subMode: OverlaySubMode,
  tickCount: number,
  walkOffsetX = DEFAULT_WALK_X
): StateMachineOutput {
  return { state, subMode, walkOffsetX, tickCount };
}

/**
 * Priority-driven finite state machine (P1 critical/blocking > P2 agent activity > P3 care > P4 idle autonomy)
 * driving pet animation state, overlay sub-mode, and horizontal walk position.
 */
export class PetStateMachine {
  private agentState: PetStateName | null = null;
  private agentSubMode: OverlaySubMode = 'dots';
  private agentTimedOverride: TimedOverride | null = null;
  private careTimedOverride: TimedOverride | null = null;
  private startledUntilMs: number | null = null;
  private manualSleep = false;
  private exhaustionSleep = false;
  private lastActivityMs: number;
  private tickCount = 0;
  private walkX = DEFAULT_WALK_X;
  private walkDir: 1 | -1 = 1;
  private autonomyIdleSeconds: number;

  constructor(autonomyIdleSeconds: number, initialNowMs = 0) {
    this.autonomyIdleSeconds = sanitizeIdleSeconds(autonomyIdleSeconds);
    this.lastActivityMs = Number.isFinite(initialNowMs) ? initialNowMs : 0;
  }

  /** Update the idle threshold in seconds before P4 autonomous behavior begins. */
  setAutonomyIdleSeconds(seconds: number): void {
    this.autonomyIdleSeconds = sanitizeIdleSeconds(seconds);
  }

  /** Return true only during intentional rest sleep (/sleep or confirmed exhaustion handoff). */
  isRestSleep(): boolean {
    return this.manualSleep || this.exhaustionSleep;
  }

  /** Clear exhaustion-confirmed sleep (e.g. when simulated energy is restored above 0). */
  clearExhaustionSleep(): void {
    this.exhaustionSleep = false;
  }

  /** Return true when P2 agent work is actively executing (used for work-timer energy drain). */
  isAgentWorking(nowMs: number): boolean {
    const t = Number.isFinite(nowMs) ? nowMs : this.lastActivityMs;
    if (this.isRestSleep()) return false;
    if (this.startledUntilMs !== null && t < this.startledUntilMs) return false;
    if (this.agentTimedOverride !== null && t < this.agentTimedOverride.untilMs) {
      return this.agentTimedOverride.state === 'thinking';
    }
    return this.agentState !== null;
  }

  /** Apply an incoming agent lifecycle or tool event to state machine inputs. */
  handleAgentEvent(event: AgentEvent, nowMs: number): void {
    const t = Number.isFinite(nowMs) ? nowMs : this.lastActivityMs;
    if (event.type === 'token_usage') {
      // Telemetry updates must not wake a sleeping pet or reset the idle autonomy timer.
      return;
    }

    if (event.type === 'tool_result') {
      if (!this.isRestSleep()) {
        this.lastActivityMs = t;
      }
      if (
        this.agentState === 'reading' ||
        this.agentState === 'writing' ||
        this.agentState === 'exercising'
      ) {
        this.agentState = null;
      }
      return;
    }

    this.lastActivityMs = t;
    this.manualSleep = false;
    this.exhaustionSleep = false;

    switch (event.type) {
      case 'session_start':
        this.agentState = null;
        this.agentTimedOverride = { state: 'waking', subMode: 'none', untilMs: t + 2000 };
        break;
      case 'thinking_start':
        this.agentTimedOverride = null;
        this.agentState = 'thinking';
        this.agentSubMode = 'dots';
        break;
      case 'thinking_idea':
        this.agentTimedOverride = { state: 'thinking', subMode: 'idea', untilMs: t + 1500 };
        break;
      case 'tool_read':
        this.agentTimedOverride = null;
        this.agentState = 'reading';
        this.agentSubMode = 'dots';
        break;
      case 'tool_write':
        this.agentTimedOverride = null;
        this.agentState = 'writing';
        this.agentSubMode = 'dots';
        break;
      case 'tool_exec':
        this.agentTimedOverride = null;
        this.agentState = 'exercising';
        this.agentSubMode = 'dots';
        break;
      case 'task_done':
        this.agentState = null;
        this.agentTimedOverride = {
          state: event.success ? 'happy' : 'sad',
          subMode: 'dots',
          untilMs: t + 3000,
        };
        break;
      case 'prompt_submitted':
        this.agentState = null;
        this.agentTimedOverride = null;
        this.careTimedOverride = { state: 'eating', subMode: 'dots', untilMs: t + 1500 };
        break;
      case 'critical_error':
        this.agentState = null;
        this.agentTimedOverride = null;
        this.careTimedOverride = null;
        this.startledUntilMs = t + 3000;
        break;
      default: {
        const _exhaustive: never = event;
        void _exhaustive;
        break;
      }
    }
  }

  /** Apply a user care command to state machine inputs. */
  handleCareAction(action: CareAction, nowMs: number): void {
    const t = Number.isFinite(nowMs) ? nowMs : this.lastActivityMs;
    this.lastActivityMs = t;

    switch (action.type) {
      case 'feed':
        this.manualSleep = false;
        this.careTimedOverride = { state: 'eating', subMode: 'dots', untilMs: t + 3000 };
        break;
      case 'water':
        this.manualSleep = false;
        this.careTimedOverride = { state: 'drinking', subMode: 'dots', untilMs: t + 3000 };
        break;
      case 'bath':
        this.manualSleep = false;
        this.careTimedOverride = { state: 'bathing', subMode: 'dots', untilMs: t + 3000 };
        break;
      case 'play':
        this.manualSleep = false;
        this.careTimedOverride = { state: 'playing', subMode: 'dots', untilMs: t + 4000 };
        break;
      case 'pet':
        this.manualSleep = false;
        this.careTimedOverride = { state: 'interacting', subMode: 'dots', untilMs: t + 3000 };
        break;
      case 'sleep':
        this.agentState = null;
        this.agentTimedOverride = null;
        this.careTimedOverride = null;
        this.startledUntilMs = null;
        this.manualSleep = true;
        break;
      case 'wake':
        this.manualSleep = false;
        this.exhaustionSleep = false;
        this.careTimedOverride = { state: 'waking', subMode: 'none', untilMs: t + 2000 };
        break;
      case 'heal':
        this.manualSleep = false;
        this.careTimedOverride = { state: 'happy', subMode: 'dots', untilMs: t + 2000 };
        break;
      case 'confirm_handoff':
        if (action.accepted) {
          this.agentState = null;
          this.agentTimedOverride = null;
          this.careTimedOverride = null;
          this.startledUntilMs = null;
          this.exhaustionSleep = true;
        }
        break;
      case 'switch_pet':
      case 'update_config':
        break;
      default: {
        const _exhaustive: never = action;
        void _exhaustive;
        break;
      }
    }
  }

  private resolveEvaluation(
    nowMs: number,
    needs: PetNeeds,
    confirmedSleepByExhaustion = false
  ): { output: StateMachineOutput; isWalking: boolean } {
    const t = Number.isFinite(nowMs) ? nowMs : this.lastActivityMs;

    // P1: Critical / Blocking
    if (confirmedSleepByExhaustion || this.manualSleep || this.exhaustionSleep || needs.energy <= 0) {
      return { output: staticOutput('sleeping', 'dots', this.tickCount), isWalking: false };
    }
    if (this.startledUntilMs !== null && t < this.startledUntilMs) {
      return { output: staticOutput('startled', 'dots', this.tickCount), isWalking: false };
    }
    if (needs.health < 50) {
      return { output: staticOutput('sick', 'dots', this.tickCount), isWalking: false };
    }

    // P2: Real-time Agent Activity (timed P2 animations > continuous agentState)
    if (this.agentTimedOverride !== null && t < this.agentTimedOverride.untilMs) {
      return {
        output: staticOutput(
          this.agentTimedOverride.state,
          this.agentTimedOverride.subMode,
          this.tickCount
        ),
        isWalking: false,
      };
    }
    if (this.agentState !== null) {
      return {
        output: staticOutput(this.agentState, this.agentSubMode, this.tickCount),
        isWalking: false,
      };
    }

    // P3: User Care Actions
    if (this.careTimedOverride !== null && t < this.careTimedOverride.untilMs) {
      return {
        output: staticOutput(
          this.careTimedOverride.state,
          this.careTimedOverride.subMode,
          this.tickCount
        ),
        isWalking: false,
      };
    }

    // P4: Autonomous idle scheduler
    const idleElapsedSec = (t - this.lastActivityMs) / 1000;
    if (idleElapsedSec >= this.autonomyIdleSeconds) {
      const cycle = Math.floor((idleElapsedSec - this.autonomyIdleSeconds) / 4) % 4;
      if (cycle === 1 || cycle === 2) {
        return {
          output: staticOutput(
            this.walkDir === 1 ? 'walk_right' : 'walk_left',
            'none',
            this.tickCount,
            this.walkX
          ),
          isWalking: true,
        };
      }
      if (cycle === 3 && (needs.hunger < 25 || needs.hydration < 25 || needs.mood < 25)) {
        return { output: staticOutput('sad', 'none', this.tickCount), isWalking: false };
      }
      if (cycle === 3 && needs.mood >= 75) {
        return { output: staticOutput('exercising', 'none', this.tickCount), isWalking: false };
      }
    }

    return { output: staticOutput('idle', 'none', this.tickCount), isWalking: false };
  }

  /** Purely inspect the current state without mutating tickCount or walk position. */
  evaluate(
    nowMs: number,
    needs: PetNeeds,
    confirmedSleepByExhaustion = false
  ): StateMachineOutput {
    return this.resolveEvaluation(nowMs, needs, confirmedSleepByExhaustion).output;
  }

  /** Advance one 4-FPS simulation tick, expiring timed states and stepping autonomous walk bounds. */
  tick(nowMs: number, needs: PetNeeds, confirmedSleepByExhaustion = false): StateMachineOutput {
    const t = Number.isFinite(nowMs) ? nowMs : this.lastActivityMs;
    this.tickCount += 1;

    if (this.startledUntilMs !== null && t >= this.startledUntilMs) {
      this.startledUntilMs = null;
    }
    if (this.agentTimedOverride !== null && t >= this.agentTimedOverride.untilMs) {
      this.agentTimedOverride = null;
    }
    if (this.careTimedOverride !== null && t >= this.careTimedOverride.untilMs) {
      this.careTimedOverride = null;
    }

    const resolved = this.resolveEvaluation(t, needs, confirmedSleepByExhaustion);
    if (resolved.isWalking) {
      this.walkX += this.walkDir;
      if (this.walkX >= MAX_WALK_X) {
        this.walkX = MAX_WALK_X;
        this.walkDir = -1;
      } else if (this.walkX <= MIN_WALK_X) {
        this.walkX = MIN_WALK_X;
        this.walkDir = 1;
      }
      return staticOutput(
        this.walkDir === 1 ? 'walk_right' : 'walk_left',
        'none',
        this.tickCount,
        this.walkX
      );
    }

    this.walkX = DEFAULT_WALK_X;
    return resolved.output;
  }
}
