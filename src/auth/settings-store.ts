import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { readValidatedJson, writeAtomicJson } from './json-file';
import { PROVIDER_IDS, type PersistedAgentSettings } from './types';

const SettingsSchema = z.object({
  activeProvider: z.enum(PROVIDER_IDS).optional(),
  activeModel: z.string().min(1).optional(),
  disabledSkills: z.array(z.string()).default([]),
  extraSkillDirs: z.array(z.string()).default([]),
});

function defaultSettings(): PersistedAgentSettings {
  return {
    disabledSkills: [],
    extraSkillDirs: [],
  };
}

/** Persistent global PetCode agent preferences (`~/.petcode/settings.json`). */
export class SettingsStore {
  readonly filePath: string;

  constructor(private readonly baseDir: string = join(homedir(), '.petcode')) {
    this.filePath = join(this.baseDir, 'settings.json');
  }

  load(): Promise<PersistedAgentSettings> {
    return readValidatedJson(
      this.filePath,
      (raw) => SettingsSchema.parse(raw),
      defaultSettings
    );
  }

  async save(next: PersistedAgentSettings): Promise<PersistedAgentSettings> {
    const validated = SettingsSchema.parse(next);
    await writeAtomicJson(this.filePath, validated);
    return validated;
  }

  async update(
    patch: Partial<PersistedAgentSettings>
  ): Promise<PersistedAgentSettings> {
    const current = await this.load();
    return this.save({ ...current, ...patch });
  }
}
