import { describe, expect, it } from 'bun:test';
import { PET_SPECIES } from '../src/contracts/pet';
import { parseCommandInput } from '../src/tui/command-parser';

describe('command-parser', () => {
  it('parses /feed with text and @file references', () => {
    const cmd = parseCommandInput('/feed revisar @src/app.ts e @package.json');
    expect(cmd.kind).toBe('care');
    if (cmd.kind === 'care' && cmd.action.type === 'feed') {
      expect(cmd.action.attachedFiles).toBe(2);
      expect(cmd.action.charCount).toBeGreaterThan(20);
      expect(cmd.action.label).toBe('revisar @src/app.ts e @package.json');
    }
  });

  it('preserves multiline and internal spacing in /feed and allows raw text quotes in /feed and prompts', () => {
    const feedCmd = parseCommandInput('/feed   linha1\n  linha2   @src/a.ts');
    expect(feedCmd).toEqual({
      kind: 'care',
      action: {
        type: 'feed',
        charCount: 27,
        attachedFiles: 1,
        label: 'linha1\n  linha2   @src/a.ts',
      },
    });

    const unclosedQuoteFeed = parseCommandInput('/feed revisar "aspas abertas @src/a.ts');
    expect(unclosedQuoteFeed).toEqual({
      kind: 'care',
      action: {
        type: 'feed',
        charCount: 32,
        attachedFiles: 1,
        label: 'revisar "aspas abertas @src/a.ts',
      },
    });

    const unclosedQuotePrompt = parseCommandInput('Corrigir "aspas abertas em @src/index.ts');
    expect(unclosedQuotePrompt).toEqual({
      kind: 'prompt',
      text: 'Corrigir "aspas abertas em @src/index.ts',
      charCount: 40,
      attachedFiles: 1,
    });
  });

  it('parses /config key=value overrides', () => {
    const cmd = parseCommandInput('/config workHours=6 tokenBudget=100000 exhaustionPct=80');
    expect(cmd.kind).toBe('care');
    if (cmd.kind === 'care' && cmd.action.type === 'update_config') {
      expect(cmd.action.patch.workDurationMinutes).toBe(360);
      expect(cmd.action.patch.tokenBudget).toBe(100000);
      expect(cmd.action.patch.exhaustionThresholdPct).toBe(80);
    }
  });

  it('parses /switch-pet and /sim commands and treats plain text as prompt', () => {
    expect(parseCommandInput('/switch-pet gato')).toEqual({
      kind: 'care',
      action: { type: 'switch_pet', petId: 'gato' },
    });
    expect(parseCommandInput('/sim write src/main.ts')).toEqual({
      kind: 'sim',
      subcommand: 'write',
      args: ['src/main.ts'],
    });
    expect(parseCommandInput('Corrija bug em @src/index.ts')).toEqual({
      kind: 'prompt',
      text: 'Corrija bug em @src/index.ts',
      charCount: 28,
      attachedFiles: 1,
    });
  });

  it('parses all care commands and normalizes command head casing', () => {
    expect(parseCommandInput('/feed')).toEqual({
      kind: 'care',
      action: { type: 'feed', charCount: 0, attachedFiles: 0, label: '' },
    });
    expect(parseCommandInput('/water')).toEqual({ kind: 'care', action: { type: 'water' } });
    expect(parseCommandInput('/bath')).toEqual({ kind: 'care', action: { type: 'bath' } });
    expect(parseCommandInput('/play')).toEqual({ kind: 'care', action: { type: 'play' } });
    expect(parseCommandInput('/pet')).toEqual({ kind: 'care', action: { type: 'pet' } });
    expect(parseCommandInput('/sleep')).toEqual({ kind: 'care', action: { type: 'sleep' } });
    expect(parseCommandInput('/wake')).toEqual({ kind: 'care', action: { type: 'wake' } });
    expect(parseCommandInput('/heal')).toEqual({ kind: 'care', action: { type: 'heal' } });
    expect(parseCommandInput('  /WATER  ')).toEqual({ kind: 'care', action: { type: 'water' } });
    expect(parseCommandInput('/FEED   @src/a.ts')).toEqual({
      kind: 'care',
      action: { type: 'feed', charCount: 9, attachedFiles: 1, label: '@src/a.ts' },
    });
    expect(parseCommandInput('/feed src/index.ts')).toEqual({
      kind: 'care',
      action: { type: 'feed', charCount: 12, attachedFiles: 1, label: 'src/index.ts' },
    });
    expect(parseCommandInput('/feed ola')).toEqual({
      kind: 'care',
      action: { type: 'feed', charCount: 3, attachedFiles: 0, label: 'ola' },
    });
  });

  it('parses all meta commands (/help, /quit, /exit, /status)', () => {
    expect(parseCommandInput('/help')).toEqual({ kind: 'meta', command: 'help' });
    expect(parseCommandInput('/quit')).toEqual({ kind: 'meta', command: 'quit' });
    expect(parseCommandInput('/exit')).toEqual({ kind: 'meta', command: 'quit' });
    expect(parseCommandInput('/status')).toEqual({ kind: 'meta', command: 'status' });
    expect(parseCommandInput('/HELP')).toEqual({ kind: 'meta', command: 'help' });
    expect(parseCommandInput('/EXIT')).toEqual({ kind: 'meta', command: 'quit' });
  });

  it('rejects extra arguments on zero-arg care and meta commands', () => {
    const withTrailingArgs = [
      '/water foo',
      '/bath 1',
      '/play extra',
      '/pet now',
      '/sleep later',
      '/wake up',
      '/heal please',
      '/help me',
      '/quit now',
      '/exit 1',
      '/status all',
    ];

    for (const input of withTrailingArgs) {
      expect(parseCommandInput(input).kind).toBe('error');
    }
  });

  it('returns error for blank, whitespace-only, bare slash, or unknown slash commands', () => {
    expect(parseCommandInput('').kind).toBe('error');
    expect(parseCommandInput('   \t\n  ').kind).toBe('error');
    expect(parseCommandInput('/').kind).toBe('error');

    const unknown = parseCommandInput('/desconhecido foo');
    expect(unknown.kind).toBe('error');
    if (unknown.kind === 'error') {
      expect(unknown.message).toContain('/desconhecido');
    }
  });

  it('does not count email addresses as @file attachments while counting @files at start or after spaces', () => {
    expect(parseCommandInput('Contato dev@example.com e admin@test.org')).toEqual({
      kind: 'prompt',
      text: 'Contato dev@example.com e admin@test.org',
      charCount: 40,
      attachedFiles: 0,
    });

    expect(parseCommandInput('@src/index.ts verificar e-mail dev@example.com e @README.md')).toEqual({
      kind: 'prompt',
      text: '@src/index.ts verificar e-mail dev@example.com e @README.md',
      charCount: 59,
      attachedFiles: 2,
    });

    expect(parseCommandInput('comparar @a.ts @b.ts')).toEqual({
      kind: 'prompt',
      text: 'comparar @a.ts @b.ts',
      charCount: 20,
      attachedFiles: 2,
    });
  });

  it('validates /switch-pet species and normalizes casing', () => {
    for (const species of PET_SPECIES) {
      expect(parseCommandInput(`/switch-pet ${species.toUpperCase()}`)).toEqual({
        kind: 'care',
        action: { type: 'switch_pet', petId: species },
      });
    }

    expect(parseCommandInput('/switch-pet').kind).toBe('error');
    expect(parseCommandInput('/switch-pet hamster').kind).toBe('error');
    expect(parseCommandInput('/switch-pet gato snoopy').kind).toBe('error');
    expect(parseCommandInput('/switch-pet "gato').kind).toBe('error');
  });

  it('supports /config workMinutes, autonomySeconds, and fractional workHours within bounds', () => {
    expect(parseCommandInput('/config workMinutes=45 autonomySeconds=15')).toEqual({
      kind: 'care',
      action: {
        type: 'update_config',
        patch: { workDurationMinutes: 45, autonomyIdleSeconds: 15 },
      },
    });

    expect(
      parseCommandInput('/config workHours=0.5 tokenBudget=1000 exhaustionPct=10 autonomySeconds=3')
    ).toEqual({
      kind: 'care',
      action: {
        type: 'update_config',
        patch: {
          workDurationMinutes: 30,
          tokenBudget: 1000,
          exhaustionThresholdPct: 10,
          autonomyIdleSeconds: 3,
        },
      },
    });

    expect(
      parseCommandInput('/config workHours=24 exhaustionPct=99 autonomySeconds=300')
    ).toEqual({
      kind: 'care',
      action: {
        type: 'update_config',
        patch: {
          workDurationMinutes: 1440,
          exhaustionThresholdPct: 99,
          autonomyIdleSeconds: 300,
        },
      },
    });
  });

  it('rejects /config validation errors, wrong key casing, and duplicate/conflicting keys', () => {
    const invalidInputs = [
      '/config',
      '/config workHours',
      '/config =8',
      '/config workHours=',
      '/config workHours=8=2',
      '/config workHours="8',
      '/config invalidKey=10',
      '/config workhours=8',
      '/config TOKENBUDGET=10000',
      '/config workHours=8 invalidKey=10',
      '/config workHours=8 workMinutes=30',
      '/config workMinutes=30 workHours=8',
      '/config tokenBudget=10000 tokenBudget=20000',
      '/config workHours=abc',
      '/config tokenBudget=NaN',
      '/config autonomySeconds=Infinity',
      '/config workHours=0',
      '/config workHours=-2',
      '/config workHours=0.001',
      '/config workHours=0.01',
      '/config workHours=24.001',
      '/config workHours=24.5',
      '/config workHours=25',
      '/config workMinutes=0',
      '/config workMinutes=1441',
      '/config workMinutes=30.5',
      '/config tokenBudget=999',
      '/config tokenBudget=1000.5',
      '/config exhaustionPct=9',
      '/config exhaustionPct=100',
      '/config exhaustionPct=85.5',
      '/config autonomySeconds=2',
      '/config autonomySeconds=301',
      '/config autonomySeconds=10.5',
    ];

    for (const input of invalidInputs) {
      const parsed = parseCommandInput(input);
      expect(parsed.kind).toBe('error');
    }
  });

  it('validates /sim subcommand presence, supports quoted/escaped paths, and rejects unclosed quotes', () => {
    expect(parseCommandInput('/sim').kind).toBe('error');
    expect(parseCommandInput('/SIM WRITE src/MyFile.ts')).toEqual({
      kind: 'sim',
      subcommand: 'write',
      args: ['src/MyFile.ts'],
    });
    expect(parseCommandInput('/sim read "src/my file.ts"')).toEqual({
      kind: 'sim',
      subcommand: 'read',
      args: ['src/my file.ts'],
    });
    expect(parseCommandInput("/sim write 'docs/My Notes.md'")).toEqual({
      kind: 'sim',
      subcommand: 'write',
      args: ['docs/My Notes.md'],
    });
    expect(parseCommandInput('/sim exec "echo \\"hello world\\""')).toEqual({
      kind: 'sim',
      subcommand: 'exec',
      args: ['echo "hello world"'],
    });
    expect(parseCommandInput('/sim read src/my\\ file.ts')).toEqual({
      kind: 'sim',
      subcommand: 'read',
      args: ['src/my file.ts'],
    });

    expect(parseCommandInput('/sim read "src/my file.ts').kind).toBe('error');
    expect(parseCommandInput("/sim write 'docs/My Notes.md").kind).toBe('error');
  });

  it('parses /auth, /model, /skills, /skill, /compact, /resume, and /abort commands', () => {
    expect(parseCommandInput('/auth')).toEqual({ kind: 'auth', subcommand: 'status' });
    expect(parseCommandInput('/auth login google-oauth client.json')).toEqual({
      kind: 'auth',
      subcommand: 'login',
      provider: 'google-oauth',
      credential: 'client.json',
    });
    expect(parseCommandInput('/auth logout claude-cli')).toEqual({
      kind: 'auth',
      subcommand: 'logout',
      provider: 'claude-cli',
    });
    expect(parseCommandInput('/auth invalid').kind).toBe('error');

    expect(parseCommandInput('/model')).toEqual({ kind: 'model' });
    expect(parseCommandInput('/model anthropic-api/claude-sonnet-4-20250514')).toEqual({
      kind: 'model',
      spec: 'anthropic-api/claude-sonnet-4-20250514',
    });

    expect(parseCommandInput('/skills')).toEqual({ kind: 'skills', subcommand: 'list' });
    expect(parseCommandInput('/skills enable brainstorming')).toEqual({
      kind: 'skills',
      subcommand: 'enable',
      arg: 'brainstorming',
    });
    expect(parseCommandInput('/skill').kind).toBe('error');
    expect(parseCommandInput('/skill brainstorming gere ideias').kind).toBe('skill');
    expect(parseCommandInput('/compact')).toEqual({ kind: 'compact' });
    expect(parseCommandInput('/abort')).toEqual({ kind: 'abort' });
    expect(parseCommandInput('/resume')).toEqual({ kind: 'resume' });
    expect(parseCommandInput('/resume .petcode/handoffs/last.md')).toEqual({
      kind: 'resume',
      filePath: '.petcode/handoffs/last.md',
    });
  });
});
