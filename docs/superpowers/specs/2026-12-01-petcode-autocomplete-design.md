# Especificação de Design — Auto-Complete Interativo no `CommandInput`

**Data**: 2026-12-01  
**Branch**: `feat/autocomplete`  
**Escopo**: Sugestões em tempo real para comandos `/`, subcomandos/argumentos (`/switch-pet`, `/sim`, `/config`) e arquivos `@arquivo` do workspace na TUI Ink do PetCode.

---

## 1. Objetivo

Ao digitar no campo de entrada do PetCode (`CommandInput`), exibir um menu suspenso monocromático logo acima da barra `> ` com sugestões contextuais e navegação por teclado (`↑`, `↓`, `Tab`, `Enter`, `Esc`), no mesmo padrão de CLIs modernas (Claude Code / OpenCode / Codex).

---

## 2. Arquitetura e Fronteiras

1. **Fonte única de comandos (`src/tui/command-parser.ts`)**
   - Exportar `COMMAND_SPECS` (nome, `takesArgs`, descrição curta) e `CONFIG_FIELD_NAMES` / descrições para que parser e auto-complete compartilhem exatamente a mesma lista de comandos e campos de `/config`.
2. **Motor puro de sugestões (`src/tui/autocomplete.ts`)**
   - Funções puras `getAutocompleteSuggestions(input, workspaceFiles)` e `applyAutocompleteSuggestion(input, suggestion)`, sem dependências de Ink ou sistema de arquivos.
3. **Indexador assíncrono do workspace (`src/tui/file-index.ts`)**
   - `scanWorkspaceFiles(rootDir, options)` percorre `process.cwd()` de forma assíncrona com limite (`maxFiles = 1500`, `maxDepth = 8`), ignorando `.git`, `node_modules`, `.petcode`, `dist`, `__pycache__`, `.pytest_cache` e `.worktrees`.
4. **UI e navegação (`src/tui/components/CommandInput.tsx` + `src/tui/App.tsx`)**
   - `App.tsx` indexa arquivos ao montar (com `AbortController`) e desativa o auto-complete enquanto `pendingExhaustionPrompt` (`[S/n]`) estiver ativo.
   - `CommandInput.tsx` controla `selectedIndex`, janela visível (até `6` linhas, ou `3` em modo `compact`), fechamento manual via `Esc`, preenchimento via `Tab` e aceitação/envio inteligente via `Enter`.

---

## 3. Regras de Sugestão e Teclado

### 3.1 Contextos Suportados
- **Comando `/` (primeiro token antes de espaço)**: lista comandos compatíveis (prefixo antes de substring). Comandos sem argumentos (`/water`, `/bath`, `/play`, `/pet`, `/sleep`, `/wake`, `/heal`, `/status`, `/help`, `/quit`, `/exit`) possuem `autoSubmitOnEnter: true`; comandos com argumentos (`/feed`, `/switch-pet`, `/config`, `/sim`) inserem espaço final (`"/switch-pet "`) e possuem `autoSubmitOnEnter: false`. Quando um comando sem argumentos já foi digitado exatamente e é a única correspondência, o popup fecha automaticamente.
- **`/switch-pet <espécie>`**: sugere `snoopy`, `coelho`, `cachorro`, `gato`, `galinha` (`autoSubmitOnEnter: true`).
- **`/sim <subcomando>`**: sugere os 10 subcomandos de `SIM_SUBCOMMANDS`; subcomandos que aceitam argumento (`read`, `write`, `exec`, `tokens`, `energy`) inserem espaço final (`autoSubmitOnEnter: false`), enquanto os demais (`thinking`, `idea`, `error`, `done`, `workflow`) possuem `autoSubmitOnEnter: true`.
- **`/sim read <caminho>` / `/sim write <caminho>`**: sugere caminhos do workspace (ou `@caminho` se o token começar com `@`).
- **`/config <chaves...>`**: sugere apenas campos ainda não presentes na linha (`workHours=`, `workMinutes=`, `tokenBudget=`, `exhaustionPct=`, `autonomySeconds=`) com `autoSubmitOnEnter: false`.
- **Menções `@arquivo`** (em prompts livres, `/feed` ou argumentos): qualquer token ativo iniciado com `@` filtra os arquivos indexados do diretório atual (normalizando `\` para `/`) e insere `@caminho ` (`autoSubmitOnEnter: false`).

### 3.2 Comportamento de Teclas (TTY interativo)
- `↑` / `↓`: navegam na lista com rolagem circular.
- `Esc`: fecha o menu para o texto atual (reabre automaticamente ao continuar editando).
- `Tab`: aplica a sugestão selecionada no campo sem enviar, mantendo o menu aberto se houver próximo nível (ex.: `/switch-pet ` já exibe as espécies).
- `Enter`:
  - Com menu aberto: se `autoSubmitOnEnter === true`, completa o texto e submete imediatamente; se `autoSubmitOnEnter === false`, apenas aplica no campo para o usuário informar o argumento.
  - Com menu fechado (ou fechado via `Esc`): submete o texto atual normalmente.
- Entrada non-TTY (pipe): o menu não é exibido e a leitura por linhas permanece inalterada.

---

## 4. Critérios de Teste
- Cobertura unitária de `autocomplete.ts` (todos os contextos, ordenação, `applyAutocompleteSuggestion`, `autoSubmitOnEnter`, Windows backslash em `@`).
- Cobertura de `file-index.ts` (diretórios ignorados, normalização `/`, limite de profundidade/quantidade, abort).
- Testes Ink em `CommandInput` e `App` (`↑`/`↓`, `Tab`, `Enter` parcial vs final, `Esc`, `@arquivo`, supressão durante `[S/n]`, modo `compact` e non-TTY).
