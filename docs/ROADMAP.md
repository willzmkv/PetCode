# PetCode — Roadmap Mestre por Etapas

Este documento registra a decomposição do projeto **PetCode** em **3 subprojetos independentes**, as decisões já validadas com o usuário e os contratos de fronteira que impedem retrabalho entre fases.

> **Objetivo do PetCode**: CLI agêntica no estilo Claude Code / OpenCode / Codex / Antigravity onde o **Pet Virtual é o próprio agente**, desenhado diretamente no terminal em pixel-art monocromática (Half-Blocks `▀ ▄ █`) e acoplado às necessidades reais de uso da ferramenta.

---

## Decisões Globais Fechadas (Imutáveis entre Fases)

| Eixo | Decisão Validada |
|---|---|
| **Diretório do projeto** | `D:\PetCode` |
| **Stack principal** | TypeScript + Bun / Node (`Ink` React TUI) + script offline em Python (`Pillow` / `NumPy`) para extração de pranchas |
| **Estilo visual do pet** | **Half-Blocks Pixel-Art (`▀ ▄ █`)**, contorno puro 1-bit sobre o fundo nativo do terminal, **tudo na mesma cor do foreground padrão** (sem overrides coloridos), inclusive balões (`...`), caderno, livro, coração e alertas |
| **Visor LCD & Padronização** | Quadros padronizados em **`32×24` px** (ancoragem `bottom-center`) compostos em tempo real dentro de um **framebuffer LCD `48×36` px** (`48×18` caracteres no terminal) |
| **Layout principal da TUI** | **Layout A** — Painel lateral esquerdo fixo (`52 cols` com LCD + barras de status + timer) e chat/stream principal à direita (recolhe para o topo se `< 105 cols`) |
| **Pets iniciais** | `snoopy` (extraído da prancha `docs/references/snoopy-sheet-ref.png`), `coelho`, `cachorro`, `gato`, `galinha` |
| **Contrato de fronteira** | `AgentEventBus` + `CareAction` + `PetSnapshot` em `src/contracts/` |

---

## Mapa dos 3 Subprojetos

### Subprojeto 1 — Pipeline de Sprites, Motor Visual/Autônomo & TUI Layout A *(Concluído)*
- **Escopo**:
  1. `tools/sheet-extractor/`: extrator Python que separa os quadros de pranchas de referência (`docs/references/snoopy-sheet-ref.png`), limpa alpha/ruído, extrai contorno 1-bit, alinha pela base em `32×24`, exporta `.pet.json` e gera HTML de conferência visual.
  2. `assets/pets/*.pet.json`: 5 pets iniciais (`snoopy`, `coelho`, `cachorro`, `gato`, `galinha`) nos 19 estados canônicos + fallback inteligente.
  3. `src/pet-engine/`: compositor `Framebuffer48x36`, renderizador `HalfBlock` monocromático, `PetStateMachine` (4 níveis de prioridade + autonomia ociosa), `NeedsManager` (Energia via timer `/config`, Fome via `/feed`/tamanho do prompt, Higiene via `/bath`/`/compact`, Hidratação, Humor, Saúde), `ExhaustionMonitor` (alerta aos `85%` de tokens ou `0%` de energia com geração de relatório `.md` detalhado para retomada) e persistência atômica em `.petcode/`.
  4. `src/tui/`: shell Ink Layout A + comandos slash + `/sim` para simular todos os eventos de agente ao vivo.
- **Spec**: [`docs/superpowers/specs/2026-11-30-petcode-subproject1-sprites-pet-engine-design.md`](superpowers/specs/2026-11-30-petcode-subproject1-sprites-pet-engine-design.md)
- **Plano**: [`docs/superpowers/plans/2026-11-30-petcode-subproject1-implementation.md`](superpowers/specs/2026-11-30-petcode-subproject1-implementation.md)
- **Status**: `[x] Brainstorming concluído` → `[x] Spec aprovada` → `[x] Plano escrito` → `[x] Execução & Testes (Tasks 1–8)`

### Subprojeto 2 — Núcleo Agêntico, Skills, Ferramentas & OAuth Oficial *(Concluído)*
- **Pré-requisito**: Subprojeto 1 concluído e testado.
- **Escopo entregue**:
  1. `src/agent/`: `AgentRuntime`, loop agêntico multi-turno com streaming SSE, tool calling e aprovações inline `[S/n]` para comandos destrutivos.
  2. `src/skills/`: loader *progressive disclosure* para `SKILL.md` (`.agents/skills`, `~/.agents/skills`, `.claude/skills`, `.codex/skills`, `.petcode/skills`) e invocação `$skill` / `/skill` / `/skills`.
  3. `src/tools/`: `read_file`, `write_file`, `edit_file`, `glob`, `grep`, `bash` (PowerShell/POSIX) e `load_skill` + guarda de segurança (`safety.ts`).
  4. `src/auth/` & `src/providers/`: cofre isolado `~/.petcode/auth.json`, Google OAuth 2.0 PKCE via loopback no navegador, API Keys (Anthropic/OpenAI/Gemini) e bridges oficiais para CLI (`claude -p --output-format stream-json` e `codex exec --json`).
  5. Integração real do `/bath` (`/compact`) para compactação LLM, resumo LLM no `.md` de exaustão e retomada com `/resume`.
- **Spec**: [`docs/superpowers/specs/2026-12-02-petcode-subproject2-agent-core-design.md`](superpowers/specs/2026-12-02-petcode-subproject2-agent-core-design.md)
- **Plano**: [`docs/superpowers/plans/2026-12-02-petcode-subproject2-implementation.md`](superpowers/specs/2026-12-02-petcode-subproject2-implementation.md)
- **Status**: `[x] Brainstorming concluído` → `[x] Spec aprovada` → `[x] Plano escrito` → `[x] Execução & Testes (Tasks 1–7)`

### Subprojeto 3 — Ecossistema Adicional *(Próxima Etapa Opcional)*
- **Pré-requisito**: Subprojeto 2 concluído e testado.
- **Escopo planejado**:
  1. Adaptadores adicionais: **OpenCode** (Server HTTP / SDK / ACP) e **Gemini CLI**.
  2. Refinamentos de orçamento/telemetria por provedor e fluxo `/config`.
- **Status**: `[ ] Pronto para planejamento quando desejado`
