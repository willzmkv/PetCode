# Plano de Implementação — PetCode Subprojeto 2 (Núcleo Agêntico, Skills, Ferramentas e Autenticação Oficial)

> **Para implementação**: execute tarefa por tarefa com TDD estrito (teste falhando -> implementação mínima -> todos os testes passando -> commit atômico) na branch `feat/subproject-2` (`.worktrees/subproject2`).

**Arquitetura**: Contrato único `AgentRuntime` acoplado ao `PetEngine` por `AgentEvent`, suportando `DirectAgentBackend` (loop próprio com ferramentas locais, Skills `SKILL.md`, OAuth PKCE + API Keys) e `CliBridgeBackend` (`claude` e `codex` oficiais).

---

### Task 1: Estender Contratos de Handoff & Parser (`/resume`)
**Arquivos**:
- Modificar: `src/contracts/events.ts`
- Modificar: `src/pet-engine/handoff-writer.ts`
- Modificar: `src/pet-engine/pet-engine.ts`
- Criar: `tests/handoff.test.ts`

1. Escrever testes em `tests/handoff.test.ts` cobrindo:
   - `writeHandoffReport` com `agentSummary` gerando seção estruturada `## Resumo de Continuidade` e metadados de sessão/provedor;
   - `parseHandoffReport` fazendo round-trip limpo do Markdown (com fallback seguro para arquivos `.md` antigos sem seção estruturada);
   - `PetEngine.dispatchCareAction({ type: 'confirm_handoff', accepted: true, agentSummary })` gravando no disco.
2. Rodar `bun test tests/handoff.test.ts` e confirmar falha inicial.
3. Implementar `HandoffAgentSummary` em `src/contracts/events.ts`, estender `writeHandoffReport` + adicionar `parseHandoffReport` + `findLatestHandoffReport` em `src/pet-engine/handoff-writer.ts` e conectar em `src/pet-engine/pet-engine.ts`.
4. Rodar `bun test` e `bun run typecheck`; commitar.

---

### Task 2: Sistema de Skills (`src/skills/`)
**Arquivos**:
- Criar: `src/skills/types.ts`
- Criar: `src/skills/loader.ts`
- Criar: `tests/skills.test.ts`

1. Escrever testes em `tests/skills.test.ts` cobrindo:
   - Parser de frontmatter YAML (`name`, `description` com aspas, dois-pontos e hífens) e tolerância a `.md` malformados;
   - Precedência `<cwd>/.{agents,claude,codex,petcode}/skills` > `~/.{agents,claude,codex,petcode}/skills` > `extraSkillDirs`, respeitando `disabledSkills`;
   - `extractSkillMentions` extraindo `$nome-da-skill` e `/skill nome-da-skill`, ignorando falsos positivos como `$HOME`, `$100` e blocos sem match;
   - `loadSkillContent` e `installLocalSkill`.
2. Rodar `bun test tests/skills.test.ts` (ver falha esperada).
3. Implementar `src/skills/types.ts` e `src/skills/loader.ts` + validar descoberta nas raízes reais sem estourar memória.
4. Rodar `bun test tests/skills.test.ts` e commitar.

---

### Task 3: Ferramentas Locais & Detector de Segurança (`src/tools/`)
**Arquivos**:
- Criar: `src/tools/types.ts`
- Criar: `src/tools/safety.ts`
- Criar: `src/tools/local-tools.ts`
- Criar: `tests/tools.test.ts`

1. Escrever testes em `tests/tools.test.ts` cobrindo:
   - `analyzeShellSafety`: casos positivos (`rm -rf`, `Remove-Item -Recurse -Force`, `git reset --hard`, `git push --force`, `del /s`, `format`) e negativos (`git status`, `bun test`, `Remove-Item ./tmp.tmp` sem force/recurse destrutivo se seguro, `ls`);
   - `resolveWorkspacePath`: normalização e rejeição de path traversal fora do workspace;
   - `read_file`, `write_file`, `edit_file` (match exato / ambiguidade / inexistente), `glob`, `grep`, `bash` (comando normal + comando destrutivo aprovado/negado via mock `onApprovalRequired`), `load_skill`.
2. Rodar `bun test tests/tools.test.ts` (ver falha).
3. Implementar `src/tools/types.ts`, `src/tools/safety.ts` e `src/tools/local-tools.ts`.
4. Rodar `bun test tests/tools.test.ts` e `bun run typecheck`; commitar.

---

### Task 4: Cofre de Autenticação, Settings e OAuth 2.0 PKCE (`src/auth/`)
**Arquivos**:
- Criar: `src/auth/settings-store.ts`
- Criar: `src/auth/auth-store.ts`
- Criar: `src/auth/oauth-pkce.ts`
- Criar: `src/auth/cli-status.ts`
- Criar: `tests/auth-oauth.test.ts`

1. Escrever testes em `tests/auth-oauth.test.ts` cobrindo:
   - `SettingsStore` e `AuthStore` (escrita atômica em dir temporário, precedência de env vars `ANTHROPIC_API_KEY`/`OPENAI_API_KEY`/`GEMINI_API_KEY`, `maskSecret`);
   - `generatePkcePair` (S256 determinístico no tamanho/caracteres Base64URL);
   - Servidor loopback OAuth real em `127.0.0.1:0` validando `state` e trocando `code` por token com fetch mockado + refresh automático quando `expiresAt` expira;
   - Parser de `client_secret.json` Desktop do Google Cloud;
   - Parsing de status oficial para `claude auth status` e `codex login status` via executor injetado.
2. Rodar `bun test tests/auth-oauth.test.ts` (ver falha).
3. Implementar os módulos de `src/auth/`.
4. Rodar `bun test tests/auth-oauth.test.ts` e commitar.

---

### Task 5: Provedores HTTP SSE & Bridges CLI Oficiais (`src/providers/`)
**Arquivos**:
- Criar: `src/providers/types.ts`
- Criar: `src/providers/sse.ts`
- Criar: `src/providers/anthropic-api.ts`
- Criar: `src/providers/openai-api.ts`
- Criar: `src/providers/google-gemini.ts`
- Criar: `src/providers/cli-bridge/claude-cli.ts`
- Criar: `src/providers/cli-bridge/codex-cli.ts`
- Criar: `tests/providers.test.ts`

1. Escrever testes em `tests/providers.test.ts` com `fetch` e `spawn` mockados:
   - `parseSseStream` lidando com chunks quebrados, múltiplos eventos `data:` e `[DONE]`;
   - `anthropic-api`: deltas `thinking` e `text`, `input_json_delta` em `tool_use`, `usage`;
   - `openai-api`: streaming `delta.content`, `tool_calls` parciais, `usage`;
   - `google-gemini`: `functionCall`, `text`, `usageMetadata`, header OAuth Bearer;
   - `claude-cli`: stream-json real simulado (`system`, `assistant`, `tool_use`, `user`/`tool_result`, `result` + `session_id`);
   - `codex-cli`: eventos JSONL (`thread.started`, `item.completed` command/file/reasoning, `turn.completed` tokens).
2. Rodar `bun test tests/providers.test.ts` (ver falha).
3. Implementar `src/providers/`.
4. Rodar `bun test tests/providers.test.ts` e `bun run typecheck`; commitar.

---

### Task 6: Loop Agêntico, Compactação e `/resume` (`src/agent/`)
**Arquivos**:
- Criar: `src/agent/types.ts`
- Criar: `src/agent/prompt.ts`
- Criar: `src/agent/direct-backend.ts`
- Criar: `src/agent/compaction.ts`
- Criar: `src/agent/runtime.ts`
- Criar: `tests/agent-runtime.test.ts`

1. Escrever testes em `tests/agent-runtime.test.ts` cobrindo:
   - Turno multi-etapa (modelo chama `read_file` -> `edit_file` -> responde) verificando eventos no `PetEngine` (`thinking_start` -> `tool_read` -> `tool_write` -> `tool_result` -> `token_usage` -> `task_done`);
   - Injeção de `$skill` resolvendo `SKILL.md` no contexto inicial;
   - Pausa e resposta de aprovação/negação de comando destrutivo;
   - Cancelamento via `AbortController`;
   - `compactHistory()` via LLM + fallback determinístico preservando últimos turnos;
   - `prepareHandoffSummary()` via LLM + fallback e `resumeFromHandoff()` restaurando contexto + sessão CLI.
2. Rodar `bun test tests/agent-runtime.test.ts` (ver falha).
3. Implementar `src/agent/`.
4. Rodar `bun test tests/agent-runtime.test.ts` e commitar.

---

### Task 7: Integração TUI, Comandos (`/auth`, `/model`, `/skills`, `/skill`, `/compact`, `/resume`, `/abort`), Autocomplete & Banner de Aprovação
**Arquivos**:
- Modificar: `src/tui/command-parser.ts`
- Modificar: `src/tui/autocomplete.ts`
- Modificar: `src/tui/components/CommandInput.tsx`
- Modificar: `src/tui/components/ExhaustionBanner.tsx` (ou banner compartilhado `[S/n]`)
- Modificar: `src/tui/App.tsx`
- Modificar: `src/index.ts`
- Atualizar: `tests/command-parser.test.ts`, `tests/autocomplete.test.ts`, `tests/tui-layout.test.tsx`

1. Escrever/estender testes em `command-parser.test.ts`, `autocomplete.test.ts` e `tui-layout.test.tsx` cobrindo:
   - Novos comandos `/auth`, `/model`, `/skills`, `/skill`, `/compact`, `/resume`, `/abort` e rejeição de erro;
   - Mascaramento seguro ao enviar API key via `/auth login ...`;
   - Autocomplete para `$skill`, `/skill `, `/skills `, `/auth `, `/model `, `/resume `;
   - Fluxo TUI completo com `AgentRuntime` mockado: prompt livre -> `EventStream` em streaming -> confirmação inline `[S/n]` de comando destrutivo -> `/bath` compactando histórico -> confirmação de exaustão gravando `.md` com resumo LLM -> `/resume` recarregando sessão.
2. Rodar testes e confirmar falha inicial dos novos casos.
3. Implementar alterações em `src/tui/` e `src/index.ts`.
4. Rodar suíte completa (`bun test`, `bun run typecheck`, `python -m pytest tools/ -v`), revisar diff e fazer merge para `master` removendo o worktree temporário ao concluir.
