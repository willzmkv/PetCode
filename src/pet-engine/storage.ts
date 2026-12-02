import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { DEFAULT_CONFIG, PetCodeConfigSchema, type PetCodeConfig } from '../contracts/config';
import { INITIAL_NEEDS, type PersistedNeedsState } from './needs-manager';

/** Zod schema for validating persisted pet vital needs in `state.json`. */
export const PetNeedsSchema = z.object({
  energy: z.number().finite().min(0).max(100),
  hunger: z.number().finite().min(0).max(100),
  hygiene: z.number().finite().min(0).max(100),
  hydration: z.number().finite().min(0).max(100),
  mood: z.number().finite().min(0).max(100),
  health: z.number().finite().min(0).max(100),
});

/** Zod schema for validating persisted `state.json` payloads. */
export const PersistedNeedsStateSchema = z.object({
  needs: PetNeedsSchema,
  tokensUsed: z.number().finite().min(0),
  consecutiveErrors: z.number().int().min(0),
  dismissedTokenAlert: z.boolean(),
  dismissedEnergyAlert: z.boolean(),
});

let writeSeq = 0;
let backupSeq = 0;

function isErrorWithCode(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === code;
}

function cloneDefaultConfig(): PetCodeConfig {
  return { ...DEFAULT_CONFIG };
}

function cloneInitialState(): PersistedNeedsState {
  return {
    needs: { ...INITIAL_NEEDS },
    tokensUsed: 0,
    consecutiveErrors: 0,
    dismissedTokenAlert: false,
    dismissedEnergyAlert: false,
  };
}

/** Atomic JSON storage for PetCode configuration and vital state under `.petcode/`. */
export class PetStorage {
  private readonly fileQueues = new Map<string, Promise<void>>();

  constructor(private readonly baseDir: string = join(process.cwd(), '.petcode')) {}

  /** Directory where `config.json`, `state.json`, and `handoffs/` are stored. */
  get rootDir(): string {
    return this.baseDir;
  }

  private enqueueOp<T>(filePath: string, task: () => Promise<T>): Promise<T> {
    const prev = this.fileQueues.get(filePath) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(task);
    const tracked = next
      .then(
        () => undefined,
        () => undefined
      )
      .finally(() => {
        if (this.fileQueues.get(filePath) === tracked) {
          this.fileQueues.delete(filePath);
        }
      });
    this.fileQueues.set(filePath, tracked);
    return next;
  }

  private async writeSerializedAtomic(filePath: string, serialized: string): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.${++writeSeq}.tmp`;
    try {
      await writeFile(tmp, serialized, 'utf8');
      await rename(tmp, filePath);
    } catch (err) {
      await unlink(tmp).catch(() => undefined);
      throw err;
    }
  }

  private atomicWriteJson(filePath: string, data: unknown): Promise<void> {
    const serialized = JSON.stringify(data, null, 2) + '\n';
    return this.enqueueOp(filePath, () => this.writeSerializedAtomic(filePath, serialized));
  }

  private async tryReadAndValidate<T>(
    filePath: string,
    validate: (v: unknown) => T
  ): Promise<{ status: 'ok'; value: T } | { status: 'missing' } | { status: 'corrupt' }> {
    let content: string;
    try {
      content = await readFile(filePath, 'utf8');
    } catch (err) {
      if (isErrorWithCode(err, 'ENOENT')) {
        return { status: 'missing' };
      }
      throw err;
    }

    try {
      const raw: unknown = JSON.parse(content);
      return { status: 'ok', value: validate(raw) };
    } catch (err) {
      if (err instanceof SyntaxError || err instanceof z.ZodError) {
        return { status: 'corrupt' };
      }
      throw err;
    }
  }

  private async readSafeJson<T>(
    fileName: string,
    validate: (v: unknown) => T,
    createFallback: () => T
  ): Promise<T> {
    const filePath = join(this.baseDir, fileName);
    return this.enqueueOp(filePath, async () => {
      const current = await this.tryReadAndValidate(filePath, validate);
      if (current.status === 'ok') return current.value;
      if (current.status === 'missing') return createFallback();

      const backup = join(this.baseDir, `${fileName}.${Date.now()}.${++backupSeq}.corrupt.bak`);
      await rename(filePath, backup).catch((err) => {
        if (!isErrorWithCode(err, 'ENOENT')) throw err;
      });
      const fallback = createFallback();
      const serialized = JSON.stringify(fallback, null, 2) + '\n';
      await this.writeSerializedAtomic(filePath, serialized);
      return createFallback();
    });
  }

  /** Load and validate `config.json`, backing up and resetting corrupt files safely. */
  async loadConfig(): Promise<PetCodeConfig> {
    return this.readSafeJson(
      'config.json',
      (v) => PetCodeConfigSchema.parse(v),
      cloneDefaultConfig
    );
  }

  /** Validate and atomically persist `config.json`. */
  async saveConfig(config: PetCodeConfig): Promise<void> {
    const validated = PetCodeConfigSchema.parse(config);
    await this.atomicWriteJson(join(this.baseDir, 'config.json'), validated);
  }

  /** Load and validate `state.json`, backing up and resetting corrupt files safely. */
  async loadState(): Promise<PersistedNeedsState> {
    return this.readSafeJson<PersistedNeedsState>(
      'state.json',
      (v) => PersistedNeedsStateSchema.parse(v),
      cloneInitialState
    );
  }

  /** Validate and atomically persist `state.json`. */
  async saveState(state: PersistedNeedsState): Promise<void> {
    const validated = PersistedNeedsStateSchema.parse(state);
    await this.atomicWriteJson(join(this.baseDir, 'state.json'), validated);
  }
}
