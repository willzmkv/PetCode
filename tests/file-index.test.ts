import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanWorkspaceFiles } from '../src/tui/file-index';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('file-index', () => {
  it('scans workspace files recursively with forward slashes and skips ignored directories', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-file-index-'));
    tempDirs.push(dir);

    writeFileSync(join(dir, 'package.json'), '{}', 'utf8');
    mkdirSync(join(dir, 'src', 'tui'), { recursive: true });
    writeFileSync(join(dir, 'src', 'index.ts'), '', 'utf8');
    writeFileSync(join(dir, 'src', 'tui', 'App.tsx'), '', 'utf8');

    for (const ignored of [
      '.git',
      'node_modules',
      '.petcode',
      'dist',
      '__pycache__',
      '.pytest_cache',
      '.worktrees',
    ]) {
      mkdirSync(join(dir, ignored, 'nested'), { recursive: true });
      writeFileSync(join(dir, ignored, 'nested', 'skip.txt'), '', 'utf8');
    }

    const files = await scanWorkspaceFiles(dir);
    expect(files).toEqual(['package.json', 'src/index.ts', 'src/tui/App.tsx']);
  });

  it('respects maxFiles, maxDepth, missing rootDir, and AbortSignal', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-file-limits-'));
    tempDirs.push(dir);

    writeFileSync(join(dir, 'a.ts'), '', 'utf8');
    writeFileSync(join(dir, 'b.ts'), '', 'utf8');
    mkdirSync(join(dir, 'l1', 'l2', 'l3'), { recursive: true });
    writeFileSync(join(dir, 'l1', 'c.ts'), '', 'utf8');
    writeFileSync(join(dir, 'l1', 'l2', 'd.ts'), '', 'utf8');
    writeFileSync(join(dir, 'l1', 'l2', 'l3', 'deep.ts'), '', 'utf8');

    const depthLimited = await scanWorkspaceFiles(dir, { maxDepth: 2 });
    expect(depthLimited).toContain('a.ts');
    expect(depthLimited).toContain('l1/c.ts');
    expect(depthLimited).not.toContain('l1/l2/d.ts');
    expect(depthLimited).not.toContain('l1/l2/l3/deep.ts');

    const countLimited = await scanWorkspaceFiles(dir, { maxFiles: 2 });
    expect(countLimited).toHaveLength(2);

    const missing = await scanWorkspaceFiles(join(dir, 'does-not-exist'));
    expect(missing).toEqual([]);

    const controller = new AbortController();
    controller.abort();
    const aborted = await scanWorkspaceFiles(dir, { signal: controller.signal });
    expect(aborted).toEqual([]);
  });
});
