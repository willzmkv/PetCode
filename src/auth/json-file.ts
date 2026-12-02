import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

let atomicSeq = 0;

function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT';
}

/** Read and parse a JSON file safely, returning fallback only when the file does not exist. */
export async function readValidatedJson<T>(
  filePath: string,
  parse: (raw: unknown) => T,
  fallback: () => T
): Promise<T> {
  let rawText: string;
  try {
    rawText = await readFile(filePath, 'utf8');
  } catch (err) {
    if (isEnoent(err)) return fallback();
    throw err;
  }

  try {
    return parse(JSON.parse(rawText));
  } catch {
    return fallback();
  }
}

/** Write JSON atomically (`tmp + rename`) with optional restrictive POSIX permissions (`0o600`). */
export async function writeAtomicJson(
  filePath: string,
  payload: unknown,
  mode?: number
): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${++atomicSeq}.tmp`;
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;

  try {
    await writeFile(tmpPath, serialized, { encoding: 'utf8', ...(mode ? { mode } : {}) });
    if (mode !== undefined && process.platform !== 'win32') {
      await chmod(tmpPath, mode).catch(() => undefined);
    }
    await rename(tmpPath, filePath);
  } catch (err) {
    await unlink(tmpPath).catch(() => undefined);
    throw err;
  }
}
