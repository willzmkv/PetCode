import { afterEach, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SkillRegistry,
  discoverSkills,
  formatSkillsPromptCatalog,
  installLocalSkill,
  loadSkillContent,
  parseSkillFrontmatter,
  resolveSkillMentions,
  toSkillSlug,
} from '../src/skills/loader';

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

describe('skills loader & registry', () => {
  it('parses YAML frontmatter with quotes, colons, Windows CRLF, and multiline values', () => {
    const raw = [
      '\uFEFF---',
      'name: "Debug Issue"',
      'description: Use when investigating bugs: handles quotes and nested details',
      '---',
      '',
      '# Debug Issue',
      'Body content here.',
    ].join('\r\n');

    const parsed = parseSkillFrontmatter(raw, 'debug-issue');
    expect(parsed.name).toBe('Debug Issue');
    expect(parsed.description).toBe(
      'Use when investigating bugs: handles quotes and nested details'
    );
    expect(parsed.body).toContain('# Debug Issue');
    expect(toSkillSlug(parsed.name)).toBe('debug-issue');
  });

  it('discovers skills across project and global roots with project-first precedence', async () => {
    const root = await makeTempDir('petcode-skills-');
    const cwd = join(root, 'workspace');
    const home = join(root, 'home');
    const extra = join(root, 'custom');

    await mkdir(join(cwd, '.agents', 'skills', 'shared-skill'), { recursive: true });
    await mkdir(join(home, '.agents', 'skills', 'shared-skill'), { recursive: true });
    await mkdir(join(home, '.agents', 'skills', 'global-only', 'scripts'), { recursive: true });
    await mkdir(join(extra), { recursive: true });

    await writeFile(
      join(home, '.agents', 'skills', 'shared-skill', 'SKILL.md'),
      '---\nname: shared-skill\ndescription: Global version\n---\nGlobal body\n',
      'utf8'
    );
    await writeFile(
      join(cwd, '.agents', 'skills', 'shared-skill', 'SKILL.md'),
      '---\nname: shared-skill\ndescription: Project version\n---\nProject body\n',
      'utf8'
    );
    await writeFile(
      join(home, '.agents', 'skills', 'global-only', 'SKILL.md'),
      '---\nname: Global Only\ndescription: Global helper skill\n---\nSteps here.\n',
      'utf8'
    );
    await writeFile(
      join(extra, 'custom-guide.md'),
      '---\nname: custom-guide\ndescription: Standalone markdown skill\n---\nCustom body.\n',
      'utf8'
    );

    const entries = await discoverSkills({
      cwd,
      homeDir: home,
      extraDirs: [extra],
      disabledSkills: ['custom-guide'],
    });

    const shared = entries.find((entry) => entry.slug === 'shared-skill');
    const globalOnly = entries.find((entry) => entry.slug === 'global-only');
    const customGuide = entries.find((entry) => entry.slug === 'custom-guide');

    expect(shared).toBeDefined();
    expect(shared?.origin).toBe('project');
    expect(shared?.description).toBe('Project version');

    expect(globalOnly).toBeDefined();
    expect(globalOnly?.origin).toBe('global');
    expect(globalOnly?.hasScripts).toBe(true);
    expect(globalOnly?.hasReferences).toBe(false);

    expect(customGuide).toBeDefined();
    expect(customGuide?.origin).toBe('custom');
    expect(customGuide?.disabled).toBe(true);
  });

  it('resolves $skill mentions by name or slug while ignoring shell env vars and currency', async () => {
    const root = await makeTempDir('petcode-mentions-');
    const skillDir = join(root, '.agents', 'skills', 'debug-issue');
    const disabledDir = join(root, '.agents', 'skills', 'disabled-one');
    await mkdir(skillDir, { recursive: true });
    await mkdir(disabledDir, { recursive: true });
    await writeFile(
      join(skillDir, 'SKILL.md'),
      '---\nname: Debug Issue\ndescription: Bug hunting\n---\nInspect first.\n',
      'utf8'
    );
    await writeFile(
      join(disabledDir, 'SKILL.md'),
      '---\nname: disabled-one\ndescription: Turned off\n---\nDisabled body.\n',
      'utf8'
    );

    const entries = await discoverSkills({
      cwd: root,
      homeDir: join(root, 'empty-home'),
      disabledSkills: ['disabled-one'],
    });

    const resolution = resolveSkillMentions(
      'Fix bug using $debug-issue cost $100 with $HOME and $disabled-one',
      entries
    );

    expect(resolution.matched.map((item) => item.slug)).toEqual(['debug-issue']);
    expect(resolution.disabled).toEqual(['disabled-one']);
  });

  it('loads skill body lazily, installs local skills, and builds compact prompt index', async () => {
    const root = await makeTempDir('petcode-install-');
    const sourceSkill = join(root, 'incoming', 'my-tdd');
    const targetRoot = join(root, 'workspace', '.petcode', 'skills');
    await mkdir(sourceSkill, { recursive: true });
    await writeFile(
      join(sourceSkill, 'SKILL.md'),
      '---\nname: my-tdd\ndescription: Always test first\n---\nWrite failing test first.\n',
      'utf8'
    );

    const installed = await installLocalSkill(sourceSkill, targetRoot);
    expect(installed.slug).toBe('my-tdd');

    const registry = new SkillRegistry({
      cwd: join(root, 'workspace'),
      homeDir: join(root, 'home'),
    });
    await registry.reload();

    const found = registry.find('my-tdd');
    expect(found).toBeDefined();

    const loaded = await loadSkillContent(found!);
    expect(loaded.body).toBe('Write failing test first.');

    const catalog = formatSkillsPromptCatalog(registry.listEnabled());
    expect(catalog).toContain('my-tdd');
    expect(catalog).toContain('Always test first');
    expect(catalog).not.toContain('Write failing test first.');
  });
});
