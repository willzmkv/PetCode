# PetCode Autocomplete Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Adicionar menu de auto-complete interativo monocromático no `CommandInput` para comandos `/`, argumentos (`/switch-pet`, `/sim`, `/config`) e referências `@arquivo` do workspace.

**Architecture:** `src/tui/command-parser.ts` exporta metadados únicos de comandos/campos. `src/tui/autocomplete.ts` provê filtragem e aplicação puras/stateless; `src/tui/file-index.ts` indexa arquivos do workspace de forma assíncrona com exclusão de pastas pesadas; `CommandInput.tsx` e `App.tsx` integram navegação (`↑`/`↓`/`Tab`/`Enter`/`Esc`) e renderização acima da barra `> `.

**Tech Stack:** Bun `1.3.x`, TypeScript (`strict`), React `18.3.x`, Ink `5.2.x`, `ink-testing-library` `4.0.x`.

**Spec:** `docs/superpowers/specs/2026-12-01-petcode-autocomplete-design.md`

---

### Task 1: Metadados compartilhados & Motor puro de auto-complete (`src/tui/autocomplete.ts`)

**Files:**
- Modify: `src/tui/command-parser.ts`
- Create: `src/tui/autocomplete.ts`
- Test: `tests/autocomplete.test.ts`

- [ ] **Step 1: Escrever `tests/autocomplete.test.ts` primeiro (TDD RED)**

Create `tests/autocomplete.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import {
  applyAutocompleteSuggestion,
  getAutocompleteSuggestions,
} from '../src/tui/autocomplete';
import { COMMAND_SPECS, parseCommandInput } from '../src/tui/command-parser';

const SAMPLE_FILES = [
  'package.json',
  'src/index.ts',
  'src/tui/App.tsx',
  'src/tui/command-parser.ts',
  'docs/ROADMAP.md',
];

describe('autocomplete', () => {
  it('keeps COMMAND_SPECS synchronized with parseCommandInput', () => {
    expect(COMMAND_SPECS.length).toBeGreaterThanOrEqual(15);
    for (const spec of COMMAND_SPECS) {
      const input = spec.takesArgs ? `${spec.name} ${spec.sampleArg ?? 'test'}` : spec.name;
      const parsed = parseCommandInput(input);
      expect(parsed.kind).not.toBe('error');
    }
  });

  it('suggests matching slash commands and closes exact no-arg single match', () => {
    const all = getAutocompleteSuggestions('/', SAMPLE_FILES);
    expect(all.some((s) => s.label === '/sleep')).toBe(true);
    expect(all.some((s) => s.label === '/switch-pet')).toBe(true);

    const sw = getAutocompleteSuggestions('/sw', SAMPLE_FILES);
    expect(sw.map((s) => s.label)).toEqual(['/switch-pet']);
    expect(sw[0].insertText).toBe('/switch-pet ');
    expect(sw[0].autoSubmitOnEnter).toBe(false);

    // Exact no-arg command with no longer sibling hides menu
    expect(getAutocompleteSuggestions('/sleep', SAMPLE_FILES)).toEqual([]);
    // Exact arg-taking command without trailing space still offers adding trailing space
    const switchExact = getAutocompleteSuggestions('/switch-pet', SAMPLE_FILES);
    expect(switchExact).toHaveLength(1);
    expect(switchExact[0].insertText).toBe('/switch-pet ');
  });

  it('suggests pet species for /switch-pet, subcommands for /sim, and remaining keys for /config', () => {
    const pets = getAutocompleteSuggestions('/switch-pet g', SAMPLE_FILES);
    expect(pets.map((s) => s.label)).toEqual(['gato', 'galinha']);
    expect(pets[0].autoSubmitOnEnter).toBe(true);

    const sims = getAutocompleteSuggestions('/sim w', SAMPLE_FILES);
    expect(sims.map((s) => s.label)).toEqual(['write', 'workflow']);
    expect(sims[0].insertText).toBe('write ');
    expect(sims[0].autoSubmitOnEnter).toBe(false);
    expect(sims[1].insertText).toBe('workflow');
    expect(sims[1].autoSubmitOnEnter).toBe(true);

    const simReadFiles = getAutocompleteSuggestions('/sim read src/i', SAMPLE_FILES);
    expect(simReadFiles.map((s) => s.label)).toEqual(['src/index.ts']);
    expect(simReadFiles[0].autoSubmitOnEnter).toBe(true);

    const cfg = getAutocompleteSuggestions('/config workHours=8 ', SAMPLE_FILES);
    const cfgLabels = cfg.map((s) => s.label);
    expect(cfgLabels).not.toContain('workHours=');
    expect(cfgLabels).not.toContain('workMinutes=');
    expect(cfgLabels).toContain('tokenBudget=');
    expect(cfgLabels).toContain('exhaustionPct=');
  });

  it('suggests @workspace files in prompts and /feed, normalizing Windows backslashes', () => {
    const promptFiles = getAutocompleteSuggestions('revisar @src\\t', SAMPLE_FILES);
    expect(promptFiles.map((s) => s.label)).toEqual([
      '@src/tui/App.tsx',
      '@src/tui/command-parser.ts',
    ]);
    expect(promptFiles[0].insertText).toBe('@src/tui/App.tsx ');
    expect(promptFiles[0].autoSubmitOnEnter).toBe(false);

    const feedFiles = getAutocompleteSuggestions('/feed @pack', SAMPLE_FILES);
    expect(feedFiles.map((s) => s.label)).toEqual(['@package.json']);
  });

  it('applies selected suggestion cleanly without clobbering preceding text', () => {
    const sw = getAutocompleteSuggestions('/sw', SAMPLE_FILES)[0];
    expect(applyAutocompleteSuggestion('/sw', sw)).toBe('/switch-pet ');

    const gato = getAutocompleteSuggestions('/switch-pet ga', SAMPLE_FILES)[0];
    expect(applyAutocompleteSuggestion('/switch-pet ga', gato)).toBe('/switch-pet gato');

    const fileSugg = getAutocompleteSuggestions('olhar @src/i e @docs', SAMPLE_FILES);
    expect(fileSugg[0].label).toBe('@docs/ROADMAP.md');
    expect(applyAutocompleteSuggestion('olhar @src/i e @docs', fileSugg[0])).toBe(
      'olhar @src/i e @docs/ROADMAP.md '
    );
  });
});
```

- [ ] **Step 2: Rodar teste para confirmar falha inicial**
Run: `bun test tests/autocomplete.test.ts`
Expected: FAIL (`Cannot find module '../src/tui/autocomplete'`).

- [ ] **Step 3: Exportar `COMMAND_SPECS` e `CONFIG_FIELD_NAMES` em `src/tui/command-parser.ts` e implementar `src/tui/autocomplete.ts`**

Add `COMMAND_SPECS` (covering `/feed`, `/water`, `/bath`, `/play`, `/pet`, `/sleep`, `/wake`, `/heal`, `/switch-pet`, `/config`, `/sim`, `/status`, `/help`, `/quit`, `/exit` with `description`, `takesArgs`, and `sampleArg` for test verification) and `CONFIG_FIELD_DESCRIPTIONS` / `CONFIG_FIELD_SPECS` to `src/tui/command-parser.ts`.
Implement `src/tui/autocomplete.ts` cleanly with typed helpers (`getCommandSuggestions`, `getArgSuggestions`, `getFileSuggestions`, `applyAutocompleteSuggestion`) handling:
- Slash commands (`/`)
- `/switch-pet` species (`PET_SPECIES`)
- `/sim` subcommands (`SIM_SUBCOMMANDS`) and `/sim read|write` file path suggestions
- `/config` unused keys (`workHours=`, `workMinutes=`, `tokenBudget=`, `exhaustionPct=`, `autonomySeconds=`)
- `@` file mentions anywhere in the active token, normalizing `\` to `/` and ranking prefix/basename matches before substring matches (capped reasonably e.g. 20 results).

- [ ] **Step 4: Rodar testes e typecheck**
Run: `bun test tests/autocomplete.test.ts tests/command-parser.test.ts && bun run typecheck`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**
```bash
git add src/tui/command-parser.ts src/tui/autocomplete.ts tests/autocomplete.test.ts
git commit -m "feat: add pure slash command, argument, and @file autocomplete engine"
```

---

### Task 2: Indexador assíncrono de arquivos do workspace (`src/tui/file-index.ts`)

**Files:**
- Create: `src/tui/file-index.ts`
- Test: `tests/file-index.test.ts`

- [ ] **Step 1: Escrever `tests/file-index.test.ts` primeiro (TDD RED)**

Create `tests/file-index.test.ts` testing:
- Recursively finds files normalized with `/` relative to `rootDir`.
- Skips `.git`, `node_modules`, `.petcode`, `dist`, `__pycache__`, `.pytest_cache`, `.worktrees`.
- Respects `maxFiles` and `maxDepth`.
- Handles missing/non-directory roots gracefully (returns `[]`) and respects `AbortSignal`.

- [ ] **Step 2: Rodar teste para confirmar falha inicial**
Run: `bun test tests/file-index.test.ts`
Expected: FAIL (`Cannot find module '../src/tui/file-index'`).

- [ ] **Step 3: Implementar `src/tui/file-index.ts`**

Implement `scanWorkspaceFiles(rootDir = process.cwd(), options?: { maxFiles?: number; maxDepth?: number; signal?: AbortSignal }): Promise<string[]>` using BFS/depth-bounded traversal with `readdir(..., { withFileTypes: true })`, skipping `IGNORED_DIRS`, normalizing path separators to `/`, catching permission/missing errors cleanly, and sorting results shallowest-then-alphabetically.

- [ ] **Step 4: Rodar testes e typecheck**
Run: `bun test tests/file-index.test.ts && bun run typecheck`
Expected: PASS, exit 0.

- [ ] **Step 5: Commit**
```bash
git add src/tui/file-index.ts tests/file-index.test.ts
git commit -m "feat: add async workspace file indexer for @mention autocomplete"
```

---

### Task 3: Integração na UI Ink (`CommandInput.tsx`, `App.tsx`) & Verificação Completa

**Files:**
- Modify: `src/tui/components/CommandInput.tsx`
- Modify: `src/tui/App.tsx`
- Modify: `tests/tui-layout.test.tsx`

- [ ] **Step 1: Escrever testes de auto-complete em `tests/tui-layout.test.tsx` (TDD RED)**

Add tests covering:
- Typing `/` opens the monochrome suggestion list above `> `, arrow down/up cycles selection (`\x1b[B` / `\x1b[A`).
- `Tab` (`\t`) on `/sw` completes to `/switch-pet ` without submitting and immediately displays pet species suggestions (`snoopy`, `coelho`, ...).
- `Enter` (`\r`) on `/switch-pet co` accepts `coelho` (`autoSubmitOnEnter: true`) and switches the pet to `COELHO`!
- `Enter` (`\r`) on `/sw` (partial arg-taking command, `autoSubmitOnEnter: false`) completes `/switch-pet ` without submitting an invalid error.
- `Esc` (`\x1b`) closes the popup so `Enter` sends literal text; continuing to edit reopens matching suggestions.
- `@` file completion via `workspaceFiles` prop (`@src/ind` + `Tab` inserts `@src/index.ts ` without submitting).
- `App` suppresses autocomplete popup when `pendingExhaustionPrompt` (`[S/n]`) is active and loads workspace files via `scanWorkspaceFiles`.
- Narrow `compact` mode (`< 60` cols) caps visible popup items cleanly (max 3) and zero ANSI color escapes appear in popup output.

- [ ] **Step 2: Rodar teste para confirmar falha inicial**
Run: `bun test tests/tui-layout.test.tsx`
Expected: FAIL on new autocomplete test assertions.

- [ ] **Step 3: Atualizar `CommandInput.tsx` e `App.tsx`**

Update `CommandInput.tsx`:
- Accept `workspaceFiles?: readonly string[]`, `suggestionsEnabled?: boolean`, `maxVisibleSuggestions?: number`.
- Handle `key.upArrow`, `key.downArrow`, `key.escape`, `key.tab`, and smart `key.return` inside `useInput`.
- Render monochrome popup list directly above the `> ` input box when `suggestions.length > 0` (sliding window around `selectedIndex`, `▸ ` marker on selected item, scroll indicator when `suggestions.length > maxVisible`, concise description when `!compact`).
- Preserve all existing non-TTY `stdin` pipe handling, split CRLF collapsing, and UTF-8 backspace/delete behavior.

Update `App.tsx`:
- Accept optional `workspaceFiles?: string[]` prop (useful in tests; when omitted, scan `process.cwd()` asynchronously on mount with `AbortController` cleanup).
- Pass `workspaceFiles`, `suggestionsEnabled={!snapshot.pendingExhaustionPrompt}`, and `maxVisibleSuggestions={isCompact ? 3 : 6}` to `<CommandInput />`.

- [ ] **Step 4: Rodar suíte completa e smoke test**
Run:
- `bun test`
- `bun run typecheck`
- `python -m pytest tools/ -v`

- [ ] **Step 5: Commit**
```bash
git add src/tui/components/CommandInput.tsx src/tui/App.tsx tests/tui-layout.test.tsx
git commit -m "feat: integrate interactive command and @file autocomplete into CommandInput and App"
```
