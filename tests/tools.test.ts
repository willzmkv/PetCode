import { afterEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent } from '../src/contracts/events';
import { SkillRegistry } from '../src/skills/loader';
import { LocalToolExecutor } from '../src/tools/local-tools';
import { analyzeShellSafety, resolveWorkspacePath } from '../src/tools/safety';

const tempRoots: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('tools safety & workspace confinement', () => {
  it('flags destructive shell commands while allowing safe commands and quoted searches', () => {
    const destructiveCases = [
      'rm -rf ./dist',
      'Remove-Item -Recurse -Force build',
      'git reset --hard HEAD~1',
      'git push origin main --force',
      'git clean -fdx',
      'taskkill /F /PID 1234',
    ];
    for (const cmd of destructiveCases) {
      const check = analyzeShellSafety(cmd);
      expect(check.destructive).toBe(true);
      expect(check.reasons.length).toBeGreaterThan(0);
    }

    const safeCases = [
      'git status',
      'bun test',
      'rg "rm -rf" src/',
      'echo "git push --force"',
      'ls -la',
    ];
    for (const cmd of safeCases) {
      expect(analyzeShellSafety(cmd).destructive).toBe(false);
    }
  });

  it('rejects workspace path traversal attempts', async () => {
    const ws = await makeTempDir('petcode-ws-');
    const ok = resolveWorkspacePath(ws, 'src/app.ts');
    expect(ok.ok).toBe(true);

    const escaped = resolveWorkspacePath(ws, '../outside.txt');
    expect(escaped.ok).toBe(false);
  });
});

describe('LocalToolExecutor', () => {
  it('executes read_file, write_file, edit_file, glob, grep, and load_skill with AgentEvents', async () => {
    const ws = await makeTempDir('petcode-tools-');
    const skillDir = join(ws, '.agents', 'skills', 'sample-skill');
    await mkdir(join(ws, 'src'), { recursive: true });
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), '---\nname: sample-skill\ndescription: Demo\n---\nFollow rule X.\n', 'utf8');

    const skills = new SkillRegistry({ cwd: ws, homeDir: join(ws, 'no-home') });
    await skills.reload();

    const events: AgentEvent[] = [];
    const executor = new LocalToolExecutor({
      workspaceRoot: ws,
      skills,
      onAgentEvent: (ev) => events.push(ev),
    });

    const wRes = await executor.execute('write_file', {
      path: 'src/hello.ts',
      content: 'export const msg = "old";\nexport const two = 2;\n',
    });
    expect(wRes.ok).toBe(true);

    const rRes = await executor.execute('read_file', { path: 'src/hello.ts', startLine: 1, endLine: 2 });
    expect(rRes.ok).toBe(true);
    expect(rRes.output).toContain('1: export const msg = "old";');

    const eRes = await executor.execute('edit_file', {
      path: 'src/hello.ts',
      target: '"old"',
      replacement: '"new"',
    });
    expect(eRes.ok).toBe(true);
    expect(await readFile(join(ws, 'src/hello.ts'), 'utf8')).toContain('"new"');

    const gRes = await executor.execute('glob', { pattern: 'src/**/*.ts' });
    expect(gRes.ok).toBe(true);
    expect(gRes.output).toContain('src/hello.ts');

    const grepRes = await executor.execute('grep', { query: '"new"' });
    expect(grepRes.ok).toBe(true);
    expect(grepRes.output).toContain('src/hello.ts:1:');

    const skillRes = await executor.execute('load_skill', { name: 'sample-skill' });
    expect(skillRes.ok).toBe(true);
    expect(skillRes.output).toContain('Follow rule X.');

    expect(events.some((e) => e.type === 'tool_write')).toBe(true);
    expect(events.some((e) => e.type === 'tool_read')).toBe(true);
    expect(events.some((e) => e.type === 'tool_result' && e.ok)).toBe(true);
  });

  it('requires user confirmation for destructive shell commands and skips execution when denied', async () => {
    const ws = await makeTempDir('petcode-bash-');
    const skills = new SkillRegistry({ cwd: ws, homeDir: join(ws, 'no-home') });
    await skills.reload();

    const approvals: string[] = [];
    const executor = new LocalToolExecutor({
      workspaceRoot: ws,
      skills,
      onApprovalRequired: async (req) => {
        approvals.push(req.command);
        return false;
      },
    });

    const denied = await executor.execute('bash', { command: 'rm -rf ./something' });
    expect(denied.ok).toBe(false);
    expect(denied.output).toContain('negada');
    expect(approvals).toEqual(['rm -rf ./something']);

    const safe = await executor.execute('bash', { command: 'echo petcode-ok' });
    expect(safe.ok).toBe(true);
    expect(safe.output).toContain('petcode-ok');
  });
});
