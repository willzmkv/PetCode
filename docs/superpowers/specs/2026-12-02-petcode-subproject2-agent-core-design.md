# Especificação de Design — Subprojeto 2: Núcleo Agêntico, Skills, Ferramentas e Autenticação Oficial

**Data**: 2026-12-02  
**Branch**: `feat/subproject-2`  
**Worktree**: `.worktrees/subproject2`  
**Escopo**: Substituir a simulação isolada de prompts por um núcleo agêntico real acoplado ao `PetEngine`, com descoberta/execução de Skills (`~/.agents/skills`), autenticação oficial híbrida (OAuth 2.0 PKCE + API Keys + bridges oficiais `claude` e `codex`), ferramentas locais com trava para comandos destrutivos, compactação LLM em `/bath` (`/compact`), resumo LLM na exaustão e retomada em `/resume`.

---

## 1. Objetivos e Invariantes

1. Preservar integralmente os contratos e garantias do Subprojeto 1:
   - Half-Blocks monocromáticos `▀ ▄ █` sem cores ANSI no painel do pet (`PetLcdPanel`), Layout A (`sidebar` / `topdock` / `compact`) e espécies existentes.
   - Todo comando `/sim` e fluxo manual de cuidados (`/feed`, `/water`, `/bath`, `/play`, `/pet`, `/sleep`, `/wake`, `/heal`) continuam funcionando normalmente inclusive sem modelo conectado.
2. Conformidade rigorosa com fluxos oficiais de autenticação:
   - Tokens OAuth de assinatura de consumidor (`claude.ai` Pro/Max, ChatGPT Plus/Pro) pertencem às CLIs oficiais (`claude`, `codex`); o PetCode **nunca** lê, extrai ou reutiliza credenciais privadas dessas CLIs, acionando apenas seus binários públicos oficiais (`claude -p`, `codex exec`, `claude auth login`, `codex login`).
   - No motor próprio do PetCode (`DirectAgentBackend`), usa apenas API Keys oficiais (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`) e fluxos OAuth 2.0 PKCE/Device documentados (como Google Cloud Desktop OAuth no navegador via loopback `http://127.0.0.1:<porta>/callback`).
3. Credenciais isoladas do repositório:
   - Segredos ficam apenas em `~/.petcode/auth.json`, nunca dentro de `<workspace>/.petcode/`.

---

## 2. Arquitetura Geral (`Abordagem A`)

```
TUI (App.tsx / CommandInput / EventStream)
   │
   ▼  prompts, $skills, /auth, /model, /skills, /bath(/compact), /resume, Esc(/abort)
AgentRuntime (src/agent/runtime.ts)
   ├── SkillRegistry (src/skills/loader.ts)
   ├── AuthManager & OAuth PKCE (src/auth/)
   ├── DirectAgentBackend (src/agent/direct-backend.ts)
   │     ├── Providers SSE (src/providers/anthropic-api.ts, openai-api.ts, google-gemini.ts)
   │     └── ToolExecutor (src/tools/: read, write, edit, glob, grep, bash, load_skill, safety.ts)
   └── CliBridgeBackend (src/providers/cli-bridge/: claude-cli.ts, codex-cli.ts)
   │
   ▼  emite AgentEvent normalizados
PetEngine (src/pet-engine/pet-engine.ts)
```

### 2.1 Contrato Unificado (`src/agent/types.ts`)
- `ProviderId`: `'claude-cli' | 'codex-cli' | 'anthropic-api' | 'openai-api' | 'google-oauth'`
- `AgentRunHandlers`:
  - `onAgentEvent(event: AgentEvent): void` — alimenta `engine.dispatchAgentEvent(event)`
  - `onStreamDelta(chunk: { kind: 'text' | 'thinking'; text: string }): void`
  - `onLog(line: string): void`
  - `onApprovalRequired(req: ToolApprovalRequest): Promise<boolean>` — pausa o turno para confirmação `[S/n]` na TUI quando um comando shell é classificado como destrutivo.
- `AgentBackend`:
  - `id: ProviderId`
  - `runTurn(request, handlers, signal): Promise<AgentTurnResult>`
  - `compact?(messages, handlers, signal): Promise<CompactionResult>`
  - `summarizeForHandoff?(messages, reason, signal): Promise<HandoffAgentSummary | null>`

---

## 3. Sistema de Skills (`src/skills/`)

### 3.1 Descoberta e Precedência
`discoverSkills(options)` escaneia na inicialização (e em `/skills reload`) sem ler corpos completos dos arquivos até serem acionados (*progressive disclosure*):
1. Raízes do projeto (maior precedência):
   - `<cwd>/.agents/skills`
   - `<cwd>/.claude/skills`
   - `<cwd>/.codex/skills`
   - `<cwd>/.petcode/skills`
2. Raízes globais do usuário:
   - `~/.agents/skills` *(expõe automaticamente a biblioteca existente do usuário)*
   - `~/.claude/skills`
   - `~/.codex/skills`
   - `~/.petcode/skills`
3. Diretórios adicionais configurados em `~/.petcode/settings.json` (`extraSkillDirs`).

Cada skill é identificada por `<pasta>/SKILL.md` (ou arquivo `.md` avulso adicionado manualmente), extraindo frontmatter YAML (`name`, `description`), caminho absoluto do `SKILL.md` e flags de recursos adjacentes (`scripts/`, `references/`, `examples/`). Nomes duplicados em camadas inferiores são sobrescritos pela camada de maior precedência.

### 3.2 Uso na TUI e Injeção no Agente
- **Autocomplete (`$skill` e `/skill`)**: digitar `$` em qualquer posição do prompt ou `/skill ` sugere skills habilitadas filtradas por nome/descrição; `/skills ` sugere subcomandos (`list`, `add`, `enable`, `disable`, `reload`).
- **Comandos de gestão**:
  - `/skills` ou `/skills list [filtro]`: exibe skills descobertas (origem `[projeto]` ou `[global]`, status ativo/desabilitado).
  - `/skills add <caminho-ou-pasta>`: valida `SKILL.md` (ou arquivo `.md`), copia/registra sob `.petcode/skills` (ou `~/.petcode/skills` / `extraSkillDirs`) e recarrega o registro.
  - `/skills enable <nome>` / `/skills disable <nome>`: alterna estado na lista de desabilitadas em `~/.petcode/settings.json`.
  - `/skills reload`: reescaneia o disco.
- **Execução nos dois modos**:
  - **Motor próprio**: o *system prompt* inclui apenas o catálogo compacto (`name — description` + `path`) das skills ativas. O modelo pode chamar a ferramenta nativa `load_skill({ name })` sob demanda (emitindo `tool_read` para o `PetEngine`). Quando o usuário escreve `$<nome>` no prompt ou roda `/skill <nome> [prompt]`, o PetCode pré-carrega o corpo completo do `SKILL.md` no contexto do turno antes de enviar ao modelo.
  - **Bridges CLI**: quando o usuário aciona `$<nome>` ou `/skill <nome>`, o PetCode também resolve o `SKILL.md` explicitamente nas instruções do turno enviado à CLI, garantindo comportamento uniforme mesmo se a skill estiver apenas em `~/.agents/skills`.

---

## 4. Autenticação Oficial, OAuth PKCE & Backends (`src/auth/`, `src/providers/`)

### 4.1 Cofre e Preferências (`src/auth/auth-store.ts`, `src/auth/settings-store.ts`)
- **`~/.petcode/auth.json`**: grava credenciais por provedor (`apiKey`, `oauth: { accessToken, refreshToken, expiresAt, clientId, clientSecret, tokenEndpoint }`), escrita atômica `tmp + rename`, modo restrito `0o600` em sistemas POSIX.
- **`~/.petcode/settings.json`**: grava `activeProvider`, `activeModel`, `disabledSkills`, `extraSkillDirs`.
- **Env overrides**: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` sobrepõem chaves salvas se definidas no ambiente.

### 4.2 Fluxo OAuth 2.0 PKCE + Loopback Local (`src/auth/oauth-pkce.ts`)
- Gera `code_verifier` criptográfico (RFC 7636) e `code_challenge` (`S256`) + `state` aleatório.
- Sobe `Bun.serve` temporário em `http://127.0.0.1:0/callback` com timeout de 180s.
- Abre a URL de autorização no navegador do sistema (`cmd /c start` / `xdg-open` / `open`), recebendo o `code` via callback local, validando `state` e realizando a troca no endpoint oficial (`oauth2.googleapis.com/token` ou endpoint configurado).
- Atualiza automaticamente o `access_token` via `refresh_token` sempre que faltar menos de 60s para expiração.
- Google Cloud Desktop OAuth aceita `client_id` + `client_secret` opcionais ou leitura direta de um arquivo `client_secret.json` informado em `/auth login google-oauth <caminho-opcional.json>`.

### 4.3 Backends Suportados
1. **`claude-cli` (`src/providers/cli-bridge/claude-cli.ts`)**:
   - Auth: verifica `claude auth status` e dispara login por navegador via `claude auth login` (e `claude auth logout`).
   - Turno: executa `claude -p --output-format stream-json --verbose --include-partial-messages [--resume <sessionId>] [--model <model>] [--permission-mode acceptEdits]` no workspace atual.
   - Parsing NDJSON: extrai deltas de texto, uso de ferramentas (`Read`, `Write`, `Edit`, `Glob`, `Grep`, `Bash`), resultados, contagem de tokens e `session_id`, convertendo tudo para `AgentEvent`.
2. **`codex-cli` (`src/providers/cli-bridge/codex-cli.ts`)**:
   - Auth: verifica `codex login status` e dispara `codex login` (ou `codex login --device-auth`) e `codex logout`.
   - Turno: executa `codex exec --json -C <cwd> [--model <model>] [resume <sessionId>]`.
   - Parsing JSONL: extrai eventos de raciocínio, comandos, edições, uso de tokens e thread/session ID.
3. **`anthropic-api` (`src/providers/anthropic-api.ts`)**:
   - Messages API (`https://api.anthropic.com/v1/messages`, `stream: true`) com declarações de *tools* JSON Schema, suporte a blocos `thinking` / `text` / `tool_use` e retorno de `input_tokens` + `output_tokens`.
4. **`openai-api` (`src/providers/openai-api.ts`)**:
   - Chat Completions streaming (`https://api.openai.com/v1/chat/completions`, `stream: true`, `stream_options: { include_usage: true }`) com `tool_calls` acumulados por índice e `usage`.
5. **`google-oauth` (`src/providers/google-gemini.ts`)**:
   - Gemini API (`https://generativelanguage.googleapis.com/v1beta/models/<model>:streamGenerateContent?alt=sse`) usando `Authorization: Bearer <oauthAccessToken>` (com refresh automático) ou `x-goog-api-key: <GEMINI_API_KEY>`, *functionDeclarations* e `functionCall`/`functionResponse`.

### 4.4 Comandos `/auth` e `/model`
- `/auth` ou `/auth status`: mostra status de todos os provedores e qual está ativo.
- `/auth login <claude-cli|codex-cli|google-oauth|anthropic-api|openai-api> [credencial-ou-caminho]`: executa login oficial no navegador / loopback ou grava chave validada sem ecoar o segredo no `EventStream`. *(Quando o usuário executa `/auth login anthropic-api <key>`, a linha de comando é mascarada no log exibido.)*
- `/auth logout <provedor>`: remove credencial local ou executa logout da CLI.
- `/model [provedor[/modelo]]`: sem argumento mostra modelo atual e presets; com argumento alterna `activeProvider` e/ou `activeModel` e persiste em `~/.petcode/settings.json`.

---

## 5. Ferramentas Locais & Segurança de Shell (`src/tools/`)

| Ferramenta | Ação | `AgentEvent` emitido |
| --- | --- | --- |
| `read_file` | Lê intervalo de linhas (`startLine`, `endLine`) com numeração e limite seguro | `tool_read` |
| `write_file` | Cria/sobrescreve arquivo (com `mkdir` recursivo) dentro do workspace | `tool_write` |
| `edit_file` | Substitui exatamente 1 ocorrência de `target` por `replacement` no arquivo | `tool_write` |
| `glob` | Lista arquivos no workspace via padrão glob (ignorando `.git`, `node_modules`, `.worktrees`) | `tool_read` |
| `grep` | Busca texto ou regex nos arquivos do workspace com limite de ocorrências | `tool_read` |
| `bash` | Executa comando em `powershell.exe` (Windows) ou `bash`/`sh` (POSIX) com timeout (padrão 60s) e cap de saída | `tool_exec` + `tool_result` |
| `load_skill` | Lê o conteúdo integral de `SKILL.md` pelo nome da skill ativa | `tool_read` |

### 5.1 Política de Segurança (Autônoma + Trava Destrutiva)
- Caminhos fora do workspace são rejeitados com erro estruturado retornado ao modelo (`resolveWorkspacePath`), protegendo contra traversal acidental.
- **`analyzeShellSafety(command)` (`src/tools/safety.ts`)**: inspeciona comandos enviados para `bash` procurando padrões destrutivos, incluindo:
  - Remoção recursiva/forçada (`rm -rf`, `rm -r`, `Remove-Item ... -Recurse/-Force`, `ri -r -fo`, `del /s`, `rmdir /s`, `rd /s`)
  - Comandos Git destrutivos (`git reset --hard`, `git clean -f/-fd/-fx`, `git push --force`, `git push -f`, `git branch -D`)
  - Operações de disco/sistema/processos críticos (`format `, `diskpart`, `shutdown`, `Restart-Computer`, `Stop-Computer`, `taskkill /F`, `kill -9`, `chmod -R 777`)
  - Redirecionamento destrutivo direto sobre discos/dispositivos ou remoção em raiz.
- Quando detectado, o turno **pausa**, exibe na TUI o banner `[S/n]` com o comando exato (`Comando destrutivo: <cmd>`), e:
  - `[S]` / `[y]` / `Enter` aprova **somente aquela chamada**;
  - `[n]` / `Esc` nega e devolve resultado controlado ao modelo para escolher abordagem segura.
- Outras ferramentas (`read_file`, `write_file`, `edit_file`, `glob`, `grep`, `load_skill`) e comandos shell não destrutivos (`bun test`, `git status`, `ls`, etc.) executam autonomamente conforme escolha do usuário.

---

## 6. Compactação (`/bath` / `/compact`), Exaustão e `/resume`

### 6.1 `/bath` e `/compact`
- `/bath` (cuidados de higiene + compactação) e `/compact` (alias direto) executam:
  1. `engine.dispatchCareAction({ type: 'bath' })` (higiene vai a 100%, animação `bathing`).
  2. Se o histórico da sessão do agente tiver mais mensagens do que a janela recente preservada (padrão: últimas 6 mensagens / 3 trocas), `AgentRuntime.compactHistory()`:
     - No motor próprio: envia os turnos antigos ao modelo ativo pedindo síntese objetiva (*Objetivo, Feito, Arquivos, Decisões, Pendências*), substitui os turnos antigos por uma única mensagem `[Resumo Compactado]` e mantém intactos os turnos recentes. Se offline/erro, aplica compactação extrativa determinística sem perder arquivos tocados.
     - Em bridges CLI: gera resumo dos turnos rastreados em sessão (ou injeta resumo consolidado no próximo turno se novo ID de sessão for iniciado) mantendo continuidade limpa.

### 6.2 Exaustão + `.md` via LLM + `/resume`
- Em `src/contracts/events.ts`, `CareAction` para `confirm_handoff` recebe campo opcional `agentSummary?: HandoffAgentSummary`:
  - `goal: string`, `completed: string[]`, `decisions: string[]`, `nextSteps: string[]`, `provider?: string`, `model?: string`, `sessionId?: string`, `generatedBy: 'llm' | 'fallback'`.
- Ao confirmar `[S]` no banner de exaustão na TUI (`App.tsx`), antes de chamar `dispatchCareAction({ type: 'confirm_handoff', accepted: true, agentSummary })`, a TUI pede ao `AgentRuntime` um `HandoffAgentSummary` (com timeout curto e fallback determinístico se estiver offline).
- [handoff-writer.ts](file:///D:/Nova%20pasta/src/pet-engine/handoff-writer.ts) grava uma seção `## Resumo de Continuidade` + bloco JSON/YAML de metadados (`SessionID`, `Provider`, `Model`) no arquivo `.petcode/handoffs/handoff-<timestamp>.md`.
- **`/resume [caminho.md]`**:
  - Sem argumento: seleciona o arquivo `.md` mais recente em `.petcode/handoffs/`.
  - Lê o `.md`, parseia objetivo/arquivos/resumo/sessão, injeta o contexto restaurado no `AgentRuntime` (incluindo restauração de `--resume <sessionId>` se for o mesmo bridge CLI) e acorda o pet (`wake`), permitindo autocomplete para `.petcode/handoffs/*.md` após `/resume `.

---

## 7. Estratégia de Verificação

1. **Testes unitários e integração offline (`bun test`)**:
   - `tests/skills.test.ts`: varredura multi-raiz, precedência projeto > global, parsing YAML, `$skill`, `/skills add|enable|disable|reload`.
   - `tests/tools.test.ts`: `read_file`, `write_file`, `edit_file`, `glob`, `grep`, `bash`, isolamento de workspace e suite de falsos positivos/verdadeiros positivos do `safety.ts`.
   - `tests/auth-oauth.test.ts`: armazenamento em arquivo temporário, permissões, fluxo OAuth PKCE com servidor loopback HTTP real em `127.0.0.1:0`, troca e refresh de token mockados.
   - `tests/providers.test.ts`: streaming SSE + *tool calling* para `anthropic-api`, `openai-api`, `google-oauth` (via `fetch` mockado) e parsers NDJSON/JSONL para `claude-cli` e `codex-cli` com fixtures reais de formato.
   - `tests/agent-runtime.test.ts`: loop multi-turno com `AgentEvent` emitido para `PetEngine`, aprovação/negação de comando destrutivo, abort via `AbortSignal`, `/bath`/`/compact`, handoff LLM + fallback e `/resume`.
   - Atualização de `tests/command-parser.test.ts`, `tests/autocomplete.test.ts` e `tests/tui-layout.test.tsx`: novos comandos (`/auth`, `/model`, `/skills`, `/skill`, `/compact`, `/resume`, `/abort`), sugestões `$skill` e fluxo UI de aprovação `[S/n]`.
2. **`bun run typecheck`** (`tsc --noEmit`) sem erros.
3. **`python -m pytest tools/ -v`** garantindo regressão zero nos geradores Python.
