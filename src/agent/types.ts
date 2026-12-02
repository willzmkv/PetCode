import type { CliAuthStatusResult, ProviderId } from '../auth/types';
import type { FetchLike } from '../auth/oauth-pkce';
import type { CliCommandRunner } from '../auth/cli-status';
import type { AgentEvent, HandoffAgentSummary } from '../contracts/events';
import type { ParsedHandoffReport } from '../pet-engine/handoff-writer';
import type { CliSpawnFn } from '../providers/cli-bridge/types';
import type { TokenUsageStats } from '../providers/types';
import type { SkillEntry } from '../skills/types';
import type { ToolApprovalRequest } from '../tools/types';

export interface AgentRunHandlers {
  onAgentEvent: (event: AgentEvent) => void;
  onStreamDelta: (chunk: { kind: 'text' | 'thinking'; text: string }) => void;
  onLog: (line: string) => void;
  onApprovalRequired: (request: ToolApprovalRequest) => Promise<boolean>;
}

export interface AgentTurnResult {
  text: string;
  thinking?: string;
  aborted: boolean;
  provider: ProviderId;
  model: string;
  sessionId?: string;
  usage?: TokenUsageStats;
  rounds: number;
}

export interface CompactionResult {
  compacted: boolean;
  beforeCount: number;
  afterCount: number;
  usedLlm: boolean;
  summaryText: string;
}

export interface ProviderAuthStatus {
  provider: ProviderId;
  active: boolean;
  configured: boolean;
  method: string;
  detail: string;
  cliStatus?: CliAuthStatusResult;
}

export interface AgentRuntimeState {
  provider: ProviderId;
  model: string;
  cliSessionId?: string;
  historyLength: number;
  skillsCount: number;
  enabledSkillsCount: number;
  connectedProviders: Partial<Record<ProviderId, boolean>>;
  hasAnyAuth: boolean;
}

export interface AgentRuntimeOptions {
  workspaceRoot?: string;
  userConfigDir?: string;
  homeDir?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: FetchLike;
  openBrowser?: (url: string) => Promise<void> | void;
  cliRunner?: CliCommandRunner;
  cliSpawnFn?: CliSpawnFn;
  maxToolRounds?: number;
  retainRecentMessages?: number;
}

export type ResumeResult = ParsedHandoffReport & {
  resumedPath: string;
  activeSkills: SkillEntry[];
};

export type { HandoffAgentSummary };
