import { describe, expect, it } from 'bun:test';
import { applyAutocompleteSuggestion, getAutocompleteSuggestions } from '../src/tui/autocomplete';
import type { SkillEntry } from '../src/skills/types';
import { COMMAND_SPECS, CONFIG_FIELD_SPECS, parseCommandInput } from '../src/tui/command-parser';

const SAMPLE_FILES = [
  'package.json',
  'src/index.ts',
  'src/tui/App.tsx',
  'src/tui/command-parser.ts',
  'docs/ROADMAP.md',
  'README.md',
];

describe('autocomplete', () => {
  it('keeps COMMAND_SPECS and CONFIG_FIELD_SPECS synchronized with parseCommandInput', () => {
    expect(COMMAND_SPECS.length).toBeGreaterThanOrEqual(15);
    for (const spec of COMMAND_SPECS) {
      const input = spec.takesArgs ? `${spec.name} ${spec.sampleArg ?? 'test'}` : spec.name;
      const parsed = parseCommandInput(input);
      expect(parsed.kind).not.toBe('error');
    }
    expect(CONFIG_FIELD_SPECS.map((f) => f.key)).toEqual([
      'workHours',
      'workMinutes',
      'tokenBudget',
      'exhaustionPct',
      'autonomySeconds',
    ]);
  });

  it('suggests matching slash commands with prefix-first ranking and closes exact no-arg match', () => {
    const all = getAutocompleteSuggestions('/', SAMPLE_FILES);
    expect(all).toHaveLength(COMMAND_SPECS.length);
    expect(all.some((s) => s.label === '/sleep')).toBe(true);
    expect(all.some((s) => s.label === '/switch-pet')).toBe(true);

    const sw = getAutocompleteSuggestions('/SW', SAMPLE_FILES);
    expect(sw.map((s) => s.label)).toEqual(['/switch-pet']);
    expect(sw[0].insertText).toBe('/switch-pet ');
    expect(sw[0].autoSubmitOnEnter).toBe(false);

    const feedPrefix = getAutocompleteSuggestions('/fe', SAMPLE_FILES);
    expect(feedPrefix.map((s) => s.label)).toEqual(['/feed']);
    expect(feedPrefix[0].insertText).toBe('/feed ');
    expect(feedPrefix[0].autoSubmitOnEnter).toBe(false);

    // Prefix matches appear before substring matches when typing '/s' or '/it'
    const sMatches = getAutocompleteSuggestions('/s', SAMPLE_FILES);
    expect(sMatches.slice(0, 4).every((m) => m.label.startsWith('/s'))).toBe(true);

    // Exact no-arg command hides menu when unique
    expect(getAutocompleteSuggestions('/sleep', SAMPLE_FILES)).toEqual([]);
    expect(getAutocompleteSuggestions('/sleep ', SAMPLE_FILES)).toEqual([]);

    // Exact arg-taking command without trailing space offers trailing space
    const switchExact = getAutocompleteSuggestions('/switch-pet', SAMPLE_FILES);
    expect(switchExact).toHaveLength(1);
    expect(switchExact[0].insertText).toBe('/switch-pet ');
    expect(switchExact[0].autoSubmitOnEnter).toBe(false);
  });

  it('suggests pet species for /switch-pet, subcommands/files for /sim, and remaining keys for /config', () => {
    const allPets = getAutocompleteSuggestions('/switch-pet ', SAMPLE_FILES);
    expect(allPets.map((s) => s.label)).toEqual([
      'snoopy',
      'coelho',
      'cachorro',
      'gato',
      'galinha',
    ]);
    expect(allPets[0].autoSubmitOnEnter).toBe(true);

    const pets = getAutocompleteSuggestions('/switch-pet g', SAMPLE_FILES);
    expect(pets.map((s) => s.label)).toEqual(['gato', 'galinha']);
    expect(pets[0].autoSubmitOnEnter).toBe(true);

    // Trailing space after species stops suggesting extra arguments
    expect(getAutocompleteSuggestions('/switch-pet gato ', SAMPLE_FILES)).toEqual([]);

    const sims = getAutocompleteSuggestions('/sim w', SAMPLE_FILES);
    expect(sims.map((s) => s.label)).toEqual(['write', 'workflow']);
    expect(sims[0].insertText).toBe('write ');
    expect(sims[0].autoSubmitOnEnter).toBe(false);
    expect(sims[1].insertText).toBe('workflow');
    expect(sims[1].autoSubmitOnEnter).toBe(true);

    const simReadFiles = getAutocompleteSuggestions('/sim read src/i', SAMPLE_FILES);
    expect(simReadFiles.map((s) => s.label)).toEqual(['src/index.ts']);
    expect(simReadFiles[0].insertText).toBe('src/index.ts');
    expect(simReadFiles[0].autoSubmitOnEnter).toBe(true);

    const simWriteAtFiles = getAutocompleteSuggestions('/sim write @src/i', SAMPLE_FILES);
    expect(simWriteAtFiles.map((s) => s.label)).toEqual(['@src/index.ts']);
    expect(simWriteAtFiles[0].insertText).toBe('@src/index.ts ');
    expect(simWriteAtFiles[0].autoSubmitOnEnter).toBe(false);

    // /config filters out already-used field & its conflicting alias (workHours <-> workMinutes)
    const cfg = getAutocompleteSuggestions('/config workHours=8 ', SAMPLE_FILES);
    const cfgLabels = cfg.map((s) => s.label);
    expect(cfgLabels).not.toContain('workHours=');
    expect(cfgLabels).not.toContain('workMinutes=');
    expect(cfgLabels).toEqual(['tokenBudget=', 'exhaustionPct=', 'autonomySeconds=']);
    expect(cfg[0].autoSubmitOnEnter).toBe(false);

    // Typing a value after '=' hides config key suggestions
    expect(getAutocompleteSuggestions('/config workHours=8', SAMPLE_FILES)).toEqual([]);
  });

  it('suggests @workspace files in prompts and /feed while ignoring mid-word emails and trailing spaces', () => {
    const promptFiles = getAutocompleteSuggestions('revisar @src\\t', SAMPLE_FILES);
    expect(promptFiles.map((s) => s.label)).toEqual([
      '@src/tui/App.tsx',
      '@src/tui/command-parser.ts',
    ]);
    expect(promptFiles[0].insertText).toBe('@src/tui/App.tsx ');
    expect(promptFiles[0].autoSubmitOnEnter).toBe(false);

    const feedFiles = getAutocompleteSuggestions('/feed @pack', SAMPLE_FILES);
    expect(feedFiles.map((s) => s.label)).toEqual(['@package.json']);

    // Basename/prefix matches rank before deep substring matches
    const ranked = getAutocompleteSuggestions('@index', SAMPLE_FILES);
    expect(ranked[0].label).toBe('@src/index.ts');

    // Exact path match ranks ahead of longer extension siblings
    const exactFile = getAutocompleteSuggestions('/sim read src/demo.ts', [
      'src/demo.tsx',
      'src/demo.ts',
    ]);
    expect(exactFile.map((s) => s.label)).toEqual(['src/demo.ts', 'src/demo.tsx']);

    // Completed token with trailing space closes file suggestions
    expect(getAutocompleteSuggestions('olhar @src/index.ts ', SAMPLE_FILES)).toEqual([]);

    // Email addresses must not trigger @file suggestions
    expect(getAutocompleteSuggestions('contato dev@example.com', SAMPLE_FILES)).toEqual([]);

    // Bare '@' lists top workspace files shallowest-first
    const bareAt = getAutocompleteSuggestions('ver @', SAMPLE_FILES);
    expect(bareAt.length).toBe(SAMPLE_FILES.length);
    expect(bareAt[0].label).toBe('@package.json');
  });

  it('applies selected suggestion cleanly without clobbering preceding text', () => {
    const sw = getAutocompleteSuggestions('/sw', SAMPLE_FILES)[0];
    expect(applyAutocompleteSuggestion('/sw', sw)).toBe('/switch-pet ');
    expect(applyAutocompleteSuggestion('   /sw', sw)).toBe('   /switch-pet ');

    const gato = getAutocompleteSuggestions('/switch-pet ga', SAMPLE_FILES)[0];
    expect(applyAutocompleteSuggestion('/switch-pet ga', gato)).toBe('/switch-pet gato');

    const cfg = getAutocompleteSuggestions('/config workHours=8 tok', SAMPLE_FILES)[0];
    expect(applyAutocompleteSuggestion('/config workHours=8 tok', cfg)).toBe(
      '/config workHours=8 tokenBudget='
    );

    const fileSugg = getAutocompleteSuggestions('olhar @src/i e @docs', SAMPLE_FILES);
    expect(fileSugg[0].label).toBe('@docs/ROADMAP.md');
    expect(applyAutocompleteSuggestion('olhar @src/i e @docs', fileSugg[0])).toBe(
      'olhar @src/i e @docs/ROADMAP.md '
    );
  });

  it('suggests $skills, /skill <name>, /skills subcommands, /auth providers, /model presets, and /resume files', () => {
    const sampleSkills: SkillEntry[] = [
      {
        name: 'Brainstorming Ideas',
        slug: 'brainstorming',
        description: 'Explore design first',
        filePath: 'C:/skills/brainstorming/SKILL.md',
        baseDir: 'C:/skills/brainstorming',
        origin: 'global',
        sourceLabel: '~/.agents/skills',
        disabled: false,
        hasScripts: false,
        hasReferences: false,
      },
      {
        name: 'Disabled Tool',
        slug: 'disabled-tool',
        description: 'Off',
        filePath: 'C:/skills/disabled/SKILL.md',
        baseDir: 'C:/skills/disabled',
        origin: 'global',
        sourceLabel: '~/.agents/skills',
        disabled: true,
        hasScripts: false,
        hasReferences: false,
      },
    ];

    const dollarSkills = getAutocompleteSuggestions('use $brain', SAMPLE_FILES, sampleSkills);
    expect(dollarSkills.map((s) => s.label)).toEqual(['$brainstorming']);
    expect(dollarSkills[0].insertText).toBe('$brainstorming ');
    expect(dollarSkills[0].autoSubmitOnEnter).toBe(false);

    const slashSkill = getAutocompleteSuggestions('/skill b', SAMPLE_FILES, sampleSkills);
    expect(slashSkill.map((s) => s.label)).toEqual(['brainstorming']);

    const skillsEnable = getAutocompleteSuggestions('/skills enable dis', SAMPLE_FILES, sampleSkills);
    expect(skillsEnable.map((s) => s.label)).toEqual(['disabled-tool']);

    const authSubs = getAutocompleteSuggestions('/auth lo', SAMPLE_FILES, sampleSkills);
    expect(authSubs.map((s) => s.label)).toEqual(['login', 'logout']);

    const authProviders = getAutocompleteSuggestions('/auth login clau', SAMPLE_FILES, sampleSkills);
    expect(authProviders.map((s) => s.label)).toEqual(['claude-cli']);

    const models = getAutocompleteSuggestions('/model goo', SAMPLE_FILES, sampleSkills);
    expect(models[0].label).toContain('google-oauth');

    const resumeFiles = getAutocompleteSuggestions(
      '/resume ',
      ['.petcode/handoffs/latest.md', 'README.md'],
      sampleSkills
    );
    expect(resumeFiles[0].label).toBe('.petcode/handoffs/latest.md');

    const modelConnected = getAutocompleteSuggestions('/model claude', SAMPLE_FILES, sampleSkills, {
      'claude-cli': true,
      'codex-cli': false,
    });
    expect(modelConnected[0].description).toContain('[Conectado]');

    const agyAuth = getAutocompleteSuggestions('/auth login agy', SAMPLE_FILES, sampleSkills);
    expect(agyAuth.map((s) => s.label)).toEqual(['agy-cli']);
    expect(agyAuth[0].autoSubmitOnEnter).toBe(true);

    const agyModels = getAutocompleteSuggestions('/model agy', SAMPLE_FILES, sampleSkills);
    expect(agyModels.map((s) => s.label)).toContain('agy-cli');
  });
});
