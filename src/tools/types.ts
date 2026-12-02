import type { AgentEvent } from '../contracts/events';
import type { SkillRegistry } from '../skills/loader';

export type LocalToolName =
  | 'read_file'
  | 'write_file'
  | 'edit_file'
  | 'glob'
  | 'grep'
  | 'bash'
  | 'load_skill';

export interface ToolApprovalRequest {
  toolName: 'bash';
  command: string;
  reasons: string[];
  severity: 'high' | 'critical';
}

export interface ToolExecutionResult {
  ok: boolean;
  output: string;
  touchedFile?: string;
  exitCode?: number;
}

export interface ToolJsonSchemaSpec {
  name: LocalToolName;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, Record<string, unknown>>;
    required: string[];
  };
}

export interface LocalToolExecutorOptions {
  workspaceRoot: string;
  skills: SkillRegistry;
  onAgentEvent?: (event: AgentEvent) => void;
  onApprovalRequired?: (request: ToolApprovalRequest) => Promise<boolean>;
  shellTimeoutMs?: number;
}
