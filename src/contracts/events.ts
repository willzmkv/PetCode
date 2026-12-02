import type { PetCodeConfig } from './config';
import type { PetNeeds, PetSpeciesId, PetStateName } from './pet';

export type AgentEvent =
  | { type: 'session_start' }
  | { type: 'thinking_start'; detail?: string }
  | { type: 'thinking_idea' }
  | { type: 'tool_read'; target: string }
  | { type: 'tool_write'; target: string }
  | { type: 'tool_exec'; command: string }
  | { type: 'tool_result'; ok: boolean; summary?: string }
  | { type: 'task_done'; success: boolean; summary?: string }
  | { type: 'token_usage'; tokensUsed: number; tokenBudget?: number }
  | { type: 'prompt_submitted'; charCount: number; attachedFiles: number }
  | { type: 'critical_error'; message: string };

export interface HandoffAgentSummary {
  goal: string;
  completed: string[];
  decisions: string[];
  nextSteps: string[];
  provider?: string;
  model?: string;
  sessionId?: string;
  generatedBy: 'llm' | 'fallback';
}

export type CareAction =
  | { type: 'feed'; charCount?: number; attachedFiles?: number; label?: string }
  | { type: 'water' }
  | { type: 'bath' }
  | { type: 'play' }
  | { type: 'pet' }
  | { type: 'sleep' }
  | { type: 'wake' }
  | { type: 'heal' }
  | { type: 'switch_pet'; petId: PetSpeciesId }
  | { type: 'update_config'; patch: Partial<PetCodeConfig> }
  | { type: 'confirm_handoff'; accepted: boolean; agentSummary?: HandoffAgentSummary };

export interface PetSnapshot {
  petId: PetSpeciesId;
  petName: string;
  state: PetStateName;
  stateLabel: string;
  frameAsciiLines: string[];
  needs: PetNeeds;
  workTimer: {
    workDurationMinutes: number;
    remainingMinutes: number;
    percentRemaining: number;
  };
  tokens: {
    used: number;
    budget: number;
    percentUsed: number;
    thresholdPct: number;
  };
  pendingExhaustionPrompt: null | {
    reason: 'tokens' | 'energy';
    message: string;
  };
}
