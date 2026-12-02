import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

export interface ScanWorkspaceOptions {
  maxFiles?: number;
  maxDepth?: number;
  signal?: AbortSignal;
}

const DEFAULT_MAX_FILES = 1500;
const DEFAULT_MAX_DEPTH = 8;

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.petcode',
  'dist',
  '__pycache__',
  '.pytest_cache',
  '.worktrees',
]);

/**
 * Asynchronously index workspace files for `@file` autocomplete using bounded BFS traversal.
 * Returns normalized forward-slash relative paths, shallowest-first then alphabetical.
 */
export async function scanWorkspaceFiles(
  rootDir: string = process.cwd(),
  options: ScanWorkspaceOptions = {}
): Promise<string[]> {
  const maxFiles = Math.max(0, options.maxFiles ?? DEFAULT_MAX_FILES);
  const maxDepth = Math.max(1, options.maxDepth ?? DEFAULT_MAX_DEPTH);
  const { signal } = options;

  if (maxFiles === 0 || signal?.aborted) {
    return [];
  }

  const results: string[] = [];
  const queue: Array<{ absDir: string; relPrefix: string; depth: number }> = [
    { absDir: rootDir, relPrefix: '', depth: 1 },
  ];

  while (queue.length > 0 && results.length < maxFiles) {
    if (signal?.aborted) {
      return [];
    }

    const current = queue.shift()!;
    let entries;
    try {
      entries = await readdir(current.absDir, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (signal?.aborted) {
        return [];
      }
      if (entry.isSymbolicLink()) {
        continue;
      }

      const relPath = current.relPrefix ? `${current.relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name) && current.depth < maxDepth) {
          queue.push({
            absDir: join(current.absDir, entry.name),
            relPrefix: relPath,
            depth: current.depth + 1,
          });
        }
        continue;
      }

      if (entry.isFile()) {
        results.push(relPath);
        if (results.length >= maxFiles) {
          break;
        }
      }
    }
  }

  results.sort((a, b) => {
    const depthDiff = a.split('/').length - b.split('/').length;
    return depthDiff !== 0 ? depthDiff : a.localeCompare(b);
  });

  return results;
}
