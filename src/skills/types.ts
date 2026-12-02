export type SkillOrigin = 'project' | 'global' | 'custom';

/** Compact skill metadata indexed at startup without retaining full instruction bodies. */
export interface SkillEntry {
  name: string;
  slug: string;
  description: string;
  filePath: string;
  baseDir: string;
  origin: SkillOrigin;
  sourceLabel: string;
  disabled: boolean;
  hasScripts: boolean;
  hasReferences: boolean;
}

export interface DiscoverSkillsOptions {
  cwd?: string;
  homeDir?: string;
  extraDirs?: readonly string[];
  disabledSkills?: readonly string[];
}

export interface ParsedSkillDocument {
  name: string;
  description: string;
  body: string;
}

export interface LoadedSkill {
  entry: SkillEntry;
  content: string;
  body: string;
}

export interface SkillMentionResolution {
  matched: SkillEntry[];
  disabled: string[];
}
