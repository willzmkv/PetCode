# PetCode — Documento de Handoff / Continuidade

**Última atualização**: 2026-11-30  
**Pasta do projeto**: `D:\PetCode`  
**Fase atual**: Subprojeto 1 — Especificação de Design pronta para revisão do usuário (antes do Plano de Implementação)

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
- [ ] **PRÓXIMO PASSO EXATO**: Aguardar confirmação do usuário sobre a spec escrita e invocar a skill `writing-plans` para gerar o plano passo a passo em `docs/superpowers/plans/`
- [ ] Implementar `tools/sheet-extractor/` + extrair `snoopy.pet.json` e validar preview HTML
- [ ] Implementar pacotes nativos `coelho`, `cachorro`, `gato` e `galinha` em `assets/pets/`
- [ ] Implementar `src/contracts/` e `src/pet-engine/` (com testes `bun test`)
- [ ] Implementar `src/simulator/` e `src/tui/` (Layout A em Ink) + verificação completa

### Subprojeto 2 — Núcleo Agêntico & Ferramentas
- [ ] Brainstorming & Spec do Subprojeto 2 (`src/agent/` + tools + acoplamento real ao `AgentEventBus` + `/compact` + geração real via LLM do `.md` de exaustão)

### Subprojeto 3 — Adaptadores Multi-API & OAuth
- [ ] Brainstorming & Spec do Subprojeto 3 (`src/providers/`: OpenCode, Claude/Anthropic, OpenAI/ChatGPT, Google/OAuth oficial)
