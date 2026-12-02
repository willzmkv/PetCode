# PetCode — Documento de Handoff / Continuidade

**Última atualização**: 2026-12-02  
**Pasta do projeto**: `D:\Nova pasta` *(originalmente `D:\PetCode`)*  
**Branch / Worktree**: `master` *(Subprojetos 1 e 2 integrados)*  
**Fase atual**: Subprojeto 2 concluído e validado (Núcleo Agêntico, Skills, OAuth/Bridges Oficiais, Tools e `/compact` / `/resume`)

---

## Como retomar este projeto (para qualquer agente ou nova sessão)

1. Leia primeiro [`docs/ROADMAP.md`](ROADMAP.md) para entender os **3 subprojetos** e as decisões globais imutáveis.
2. Leia a spec do subprojeto ativo:
   - [`docs/superpowers/specs/2026-11-30-petcode-subproject1-sprites-pet-engine-design.md`](superpowers/specs/2026-11-30-petcode-subproject1-sprites-pet-engine-design.md)
3. As imagens de referência originais enviadas pelo usuário estão salvas no repositório em:
   - `docs/references/snoopy-sprite-ref.png` (`24×24`)
   - `docs/references/snoopy-sheet-ref.png` (`1536×1024` RGBA, 19 faixas)
4. Verifique abaixo o estado exato da última etapa executada antes de agir.

---

## Estado Atual das Etapas

### Subprojeto 1 — Pipeline de Sprites, Motor Visual/Autônomo & TUI Layout A
- [x] Brainstorming e validação visual (Half-Blocks `▀ ▄ █`, contorno puro 1-bit monocromático na cor padrão do terminal, framebuffer LCD `48×36` → `48×18`, Layout A, Work Timer no `/config`, `/feed` proporcional ao contexto, alerta de exaustão + relatório `.md`, 5 pets iniciais)
- [x] Cópia das imagens de referência para `docs/references/`
- [x] Spec escrita e commitada em `docs/superpowers/specs/2026-11-30-petcode-subproject1-sprites-pet-engine-design.md`
- [x] Plano detalhado de implementação escrito e commitado em `docs/superpowers/plans/2026-11-30-petcode-subproject1-implementation.md`
- [x] Task 1: Scaffolding Bun/TS + Contratos (`src/contracts/`)
- [x] Task 2: Extrator `tools/sheet-extractor/` + extrair `snoopy.pet.json` e validar preview HTML
- [x] Task 3: `sprite-loader.ts` + pacotes nativos `coelho`, `cachorro`, `gato` e `galinha` em `assets/pets/`
- [x] Task 4: `Framebuffer48x36`, overlays pixelados e renderizador Half-Block monocromático
- [x] Task 5: `NeedsManager`, `HandoffWriter` (`.md`) e `PetStorage` atômico
- [x] Task 6: `PetStateMachine` (P1–P4 + autonomia) e `PetEngine`
- [x] Task 7: Parser de comandos + simulador `/sim`
- [x] Task 8: Ink TUI Layout A (`src/tui/`) + `src/index.ts` + verificação completa (`126` testes Bun + `21` testes Python + `tsc --noEmit` + smoke CLI)

### Subprojeto 2 — Núcleo Agêntico, Skills, Ferramentas & OAuth Oficial
- [x] Spec e plano commitados (`2026-12-02-petcode-subproject2-agent-core-design.md`)
- [x] Task 1: Contratos de `HandoffAgentSummary`, parser `/resume` e `findLatestHandoffReport`
- [x] Task 2: Sistema de Skills (`src/skills/`) descobrindo `~/.agents/skills` (90+ skills) + `.agents/skills` + `$skill`
- [x] Task 3: Tools locais (`read_file`, `write_file`, `edit_file`, `glob`, `grep`, `bash`, `load_skill`) + guarda de shell destrutivo
- [x] Task 4: Cofre `~/.petcode/auth.json` + `~/.petcode/settings.json` + OAuth 2.0 PKCE loopback + status CLI oficial
- [x] Task 5: Provedores SSE (`anthropic-api`, `openai-api`, `google-oauth`) + bridges oficiais (`claude-cli`, `codex-cli`)
- [x] Task 6: `AgentRuntime`, compactação `/bath`/`/compact`, handoff LLM + fallback offline e `/resume`
- [x] Task 7: TUI integrada (`App.tsx`, `CommandInput.tsx`, `autocomplete.ts`, `command-parser.ts`, `src/index.ts`)

### Subprojeto 3 — Ecossistema Adicional *(Próxima Etapa Opcional)*
- [ ] Adaptador OpenCode Server/ACP e Gemini CLI oficial + refinamentos extras de UX
