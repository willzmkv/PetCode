# Especificação de Design — Subprojeto 1: Pipeline de Sprites, Motor do Pet & TUI Layout A

**Data**: 2026-11-30  
**Projeto**: PetCode (`D:\PetCode`)  
**Subprojeto**: 1 de 3 (Fundação Visual, Extrator de Pranchas, Autonomia do Pet e Shell TUI)  
**Referências visuais preservadas**:
- `docs/references/snoopy-sprite-ref.png` (`310×322`, grade nativa `24×24`)
- `docs/references/snoopy-sheet-ref.png` (`1536×1024` RGBA, prancha de referência com 19 faixas rotuladas)

---

## 1. Objetivo e Escopo do Subprojeto 1

Entregar a fundação executável do **PetCode** no terminal, permitindo ao usuário:
1. Extrair, separar, alinhar e padronizar quadros de pranchas de referência PNG (incluindo `docs/references/snoopy-sheet-ref.png`) para o formato único `.pet.json` (`32×24` 1-bit contorno puro).
2. Escolher entre **5 pets iniciais** (`snoopy`, `coelho`, `cachorro`, `gato`, `galinha`), todos desenhados diretamente no terminal em **Half-Blocks (`▀ ▄ █`) monocromáticos na cor padrão do terminal**, com balões e objetos na mesma grade pixelada.
3. Interagir com a **TUI Layout A** (sidebar esquerda fixa + área de stream/comandos à direita), acompanhar a **vida autônoma** do pet e validar todos os estados, necessidades, temporizador de trabalho, aviso de **exaustão** (tokens/energia) e geração de relatório `.md` de continuidade através de comandos reais de cuidado (`/feed`, `/water`, `/bath`, `/play`, `/pet`, `/sleep`, `/wake`, `/heal`, `/config`, `/switch-pet`) e um simulador local de eventos de agente (`/sim`).

**Fora de escopo do Subprojeto 1** (tratados nos Subprojetos 2 e 3):
- Chamadas reais a LLMs, execução autônoma de ferramentas de sistema de arquivos/shell pelo agente e fluxos de autenticação OAuth/API.

---

## 2. Estrutura de Diretórios do Repositório

```text
D:\PetCode\
├── package.json
├── tsconfig.json
├── .gitignore
├── docs/
│   ├── ROADMAP.md
│   ├── HANDOFF.md
│   ├── references/
│   │   ├── snoopy-sprite-ref.png
│   │   └── snoopy-sheet-ref.png
│   └── superpowers/
│       ├── specs/
│       │   └── 2026-11-30-petcode-subproject1-sprites-pet-engine-design.md
│       └── plans/
├── tools/
│   └── sheet-extractor/
│       ├── extract_sheet.py
│       ├── snoopy.sheet-map.json
│       ├── requirements.txt
│       └── tests/
│           └── test_extract_sheet.py
├── assets/
│   └── pets/
│       ├── snoopy.pet.json
│       ├── coelho.pet.json
│       ├── cachorro.pet.json
│       ├── gato.pet.json
│       └── galinha.pet.json
└── src/
    ├── index.ts
    ├── contracts/
    │   ├── events.ts
    │   ├── pet.ts
    │   └── config.ts
    ├── pet-engine/
    │   ├── sprite-loader.ts
    │   ├── framebuffer.ts
    │   ├── halfblock-renderer.ts
    │   ├── overlays.ts
    │   ├── state-machine.ts
    │   ├── needs-manager.ts
    │   ├── handoff-writer.ts
    │   ├── storage.ts
    │   └── pet-engine.ts
    ├── simulator/
    │   └── agent-simulator.ts
    └── tui/
        ├── App.tsx
        ├── components/
        │   ├── PetSidebar.tsx
        │   ├── TopDock.tsx
        │   ├── StatusBars.tsx
        │   ├── EventStream.tsx
        │   ├── ExhaustionBanner.tsx
        │   └── CommandInput.tsx
        └── command-parser.ts
```

---

## 3. Contratos de Fronteira (`src/contracts/`)

Estes contratos permanecem estáveis nos Subprojetos 2 e 3 para que o núcleo agêntico e os provedores pluguem no `PetEngine` sem alterar UI nem sprites.

### 3.1 `AgentEvent` (`src/contracts/events.ts`)

```ts
export type AgentEvent =
  | { type: 'session_start' }
  | { type: 'thinking_start'; detail?: string }
  | { type: 'thinking_idea' }
  | { type: 'tool_read'; target: string }
  | { type: 'tool_write'; target: string }
  | { type: 'tool_exec'; command: string }
  | { type: 'tool_result'; ok: boolean; summary?: string }
  | { type: 'task_done'; success: boolean; summary?: string }
  | { type: 'token_usage'; tokensUsed: number; tokenBudget?: number }
  | { type: 'prompt_submitted'; charCount: number; attachedFiles: number }
  | { type: 'critical_error'; message: string };
```

### 3.2 `CareAction`, `PetCodeConfig`, `PetNeeds` e `PetSnapshot` (`src/contracts/pet.ts` & `src/contracts/config.ts`)

```ts
export type PetSpeciesId = 'snoopy' | 'coelho' | 'cachorro' | 'gato' | 'galinha';

export type PetStateName =
  | 'idle'
  | 'walk_right'
  | 'walk_left'
  | 'happy'
  | 'thinking'
  | 'reading'
  | 'writing'
  | 'eating'
  | 'drinking'
  | 'sleeping'
  | 'waking'
  | 'bathing'
  | 'playing'
  | 'exercising'
  | 'sick'
  | 'sad'
  | 'startled'
  | 'surprised'
  | 'interacting';

export interface PetCodeConfig {
  activePet: PetSpeciesId;
  workDurationMinutes: number;    // padrão: 480 (8h)
  tokenBudget: number;            // padrão: 200_000
  exhaustionThresholdPct: number; // padrão: 85
  autonomyIdleSeconds: number;    // padrão: 10
}

export interface PetNeeds {
  energy: number;    // 0..100
  hunger: number;    // 0..100
  hygiene: number;   // 0..100
  hydration: number; // 0..100
  mood: number;      // 0..100
  health: number;    // 0..100
}

export type CareAction =
  | { type: 'feed'; charCount?: number; attachedFiles?: number; label?: string }
  | { type: 'water' }
  | { type: 'bath' }
  | { type: 'play' }
  | { type: 'pet' }
  | { type: 'sleep' }
  | { type: 'wake' }
  | { type: 'heal' }
  | { type: 'switch_pet'; petId: PetSpeciesId }
  | { type: 'update_config'; patch: Partial<PetCodeConfig> }
  | { type: 'confirm_handoff'; accepted: boolean };

export interface PetSnapshot {
  petId: PetSpeciesId;
  petName: string;
  state: PetStateName;
  stateLabel: string;
  frameAsciiLines: string[]; // exatamente 18 strings, 48 caracteres cada
  needs: PetNeeds;
  workTimer: {
    workDurationMinutes: number;
    remainingMinutes: number;
    percentRemaining: number;
  };
  tokens: {
    used: number;
    budget: number;
    percentUsed: number;
    thresholdPct: number;
  };
  pendingExhaustionPrompt: null | {
    reason: 'tokens' | 'energy';
    message: string;
  };
}
```

---

## 4. Pipeline de Extração & Padronização de Sprites (`tools/sheet-extractor/`)

### 4.1 Diagnóstico da Prancha de Referência
A prancha `docs/references/snoopy-sheet-ref.png` possui `1536×1024` pixels em `RGBA`:
- Fundo externo quase transparente (`alpha ≈ 1..4`) sobre caixas brancas arredondadas.
- **19 faixas** rotuladas em português (3 ou 4 quadros por faixa), cada uma com tarja escura superior e sombras/antialiasing cinza em poses de dimensões heterogêneas (ex: `DORMIR` mais largo e baixo que `IDLE`).
- Por não ser uma spritesheet uniforme pronta, cada quadro deve ser segmentado, limpo, binarizado em contorno puro e alinhado em um canvas comum.

### 4.2 Fluxo de Processamento (`extract_sheet.py`)
1. **Composição Alpha**: compõe a imagem sobre fundo branco sólido `(255, 255, 255)` para eliminar artefatos de transparência escura.
2. **Mapeamento de Faixas**: usa um manifesto explícito (`snoopy.sheet-map.json`, com detecção automática assistida como fallback) contendo os 19 rótulos canônicos, coordenadas de cada caixa, altura da tarja de título e contagem esperada de quadros (`3` ou `4`). Isso torna o pipeline determinístico e reutilizável para futuras pranchas enviadas pelo usuário.
3. **Segmentação de Quadros**:
   - Recorta a região útil abaixo da tarja de título e dentro da borda da caixa.
   - Binariza pixels escuros (`luminance < 135`) e calcula projeção horizontal de densidade + componentes conectados com tolerância de gap horizontal de até `4 px` (para não separar orelhas, gotas de suor, nuvem de pensamento ou patinhas desconectadas em dois quadros).
   - Valida se o número de quadros extraídos bate com `expected_frames` no manifesto; caso falte ou sobre, registra erro detalhado no relatório sem abortar as outras faixas.
4. **Limpeza de Balões Opcionais (`strip_top_bubbles`)**:
   - Para faixas cuja composição de balão será animada dinamicamente pelo motor (como `thinking`), o extrator aceita `strip_top_region` no manifesto para preservar apenas o corpo do personagem em `32×24`, deixando o compositor `Framebuffer48x36` desenhar os balões em tempo real.
5. **Padronização `32×24` & Contorno Puro 1-bit**:
   - Calcula o *bounding box* do quadro, detecta se há pixels preenchidos pesados e aplica extração de borda/afinamento controlado (preservando linhas simples de 1 px de espessura sem engordar nem perder olhos/focinho).
   - Redimensiona preservando **proporção original** (`aspect-fit`) dentro de `30×22` (deixando margem interna de segurança de 1 px quando necessário) ou até `32×24`, com filtro *nearest-neighbor* após detecção de grade quando aplicável.
   - **Ancoragem `bottom-center`**: fixa a última linha ativa do sprite na linha `y = 23` (base do canvas `24 px`) e centraliza o *bounding box* horizontalmente em `x = 16`. Nenhum personagem flutua ou dá saltos entre `idle`, `reading`, `writing` e `sleeping`.
6. **Saída e Inspeção Visual**:
   - Grava `assets/pets/<pet>.pet.json` validado contra o schema.
   - Gera `tools/sheet-extractor/out/<pet>-preview.html` mostrando lado a lado: recorte original da prancha, matriz `32×24` e prévia real em Half-Blocks (`▀ ▄ █`) sobre fundo escuro e claro para inspeção humana.

### 4.3 Formato `.pet.json`

```json
{
  "id": "snoopy",
  "name": "Snoopy",
  "species": "beagle",
  "version": 1,
  "frameWidth": 32,
  "frameHeight": 24,
  "anchor": "bottom-center",
  "bubbleOffset": { "dx": 18, "dy": -9 },
  "states": {
    "idle": {
      "fps": 3,
      "loop": true,
      "frames": [
        [ "...32 chars...", "...24 rows..." ]
      ]
    }
  }
}
```
- Cada linha de frame tem comprimento fixo `32` usando exclusivamente `.` (transparente) e `#` (pixel ligado).
- Cada frame tem exatamente `24` linhas.

---

## 5. Os 5 Pets Iniciais & Tabela de Fallback

### 5.1 Catálogo Inicial (`assets/pets/`)
Todos os 5 pets seguem o mesmo schema `32×24` 1-bit contorno puro e possuem `bubbleOffset` ajustado à silhueta:
- `snoopy`: extraído da prancha `snoopy-sheet-ref.png` + revisão de nitidez (`bubbleOffset: { dx: 18, dy: -9 }`).
- `coelho`: orelhas altas e saltitos (`bubbleOffset: { dx: 20, dy: -10 }` deslocado lateralmente para não sobrepor as orelhas).
- `cachorro`: cachorro clássico orelhudo com abanar de cauda (`bubbleOffset: { dx: 18, dy: -9 }`).
- `gato`: orelhas pontudas, cauda curva e pose encolhida no sono (`bubbleOffset: { dx: 18, dy: -9 }`).
- `galinha`: crista, bico, asas batendo no salto/exercício (`bubbleOffset: { dx: 17, dy: -9 }`).

### 5.2 Tabela Determinística de Fallback de Estados
Se um `.pet.json` não definir algum dos 19 estados canônicos:

| Estado solicitado | Cadeia de fallback |
|---|---|
| `idle` | Obrigatório (erro se ausente; cai no sprite de emergência embutido) |
| `walk_right` | `idle` |
| `walk_left` | Espelho horizontal automático de `walk_right` → `idle` |
| `happy` | `interacting` → `idle` |
| `thinking` | `idle` (+ overlay nuvem `...`) |
| `reading` | `idle` (+ overlay livro aberto) |
| `writing` | `reading` → `idle` (+ overlay caderno/caneta) |
| `eating` | `idle` (+ overlay tigela) |
| `drinking` | `eating` → `idle` (+ overlay caneca) |
| `sleeping` | `idle` (+ overlay `zZ`) |
| `waking` | `idle` |
| `bathing` | `happy` → `idle` (+ overlay bolhas) |
| `playing` | `happy` → `idle` |
| `exercising` | `playing` → `happy` → `idle` |
| `sick` | `sad` → `idle` (+ overlay tontura/termômetro) |
| `sad` | `idle` |
| `startled` | `surprised` → `idle` (+ overlay `!`) |
| `surprised` | `startled` → `idle` (+ overlay `!!`) |
| `interacting` | `happy` → `idle` (+ overlay `♡`) |

---

## 6. Compositor `Framebuffer48x36` & Renderizador Half-Blocks

### 6.1 Composição em Camadas (100% mesma grade pixelada)
O `Framebuffer48x36` mantém uma matriz booleana `48` colunas × `36` linhas:
1. **Camada 1 — Chão LCD**: na linha `y = 34`, desenha marcação pixelada sutil (`x = 2..45`, passo `2`).
2. **Camada 2 — Sprite `32×24` do Pet**: desenhado em `(petX, 10)` para que `y = 10 + 23 = 33` toque exatamente acima do chão `y = 34`.
   - Em poses estáticas: `petX = 8` (centralizado no visor `48 px`).
   - Em `walk_right` / `walk_left`: `petX` oscila suavemente entre `0` e `16` px a cada ciclo de caminhada.
3. **Camada 3 — Overlays Pixelados (`src/pet-engine/overlays.ts`)**: matrizes binárias desenhadas no mesmo framebuffer (com `clamp` automático dentro de `[0..47, 0..35]` para nunca cortar ou estourar borda):
   - **`thinking`**: nuvem pixelada `15×11` com animação cíclica de pontos internos (`.` → `..` → `...`) a cada 2 ticks, alternando brevemente para lâmpada pixelada em `thinking_idea`.
   - **`writing`**: se o sprite não trouxer mesa embutida, compõe caderninho pixelado na frente do pet + lápis oscilante.
   - **`reading`**: livrinho aberto pixelado quando o fallback for `idle`.
   - **`sleeping`**: `z` → `zZ` subindo em passos verticais de 2 px.
   - **`startled` / `surprised`**: `!` / `!!` pixelados acima do `bubbleOffset`.
   - **`interacting`**: coração pixelado `♡` alternando posição `y`.
   - **`sick`**: espiral/gotinha de suor pixelada.

### 6.2 Conversão para Terminal (`halfblock-renderer.ts`)
Para cada par de linhas `(2r, 2r+1)` onde `r ∈ [0..17]`:
- `(1, 1)` → `█`
- `(1, 0)` → `▀`
- `(0, 1)` → `▄`
- `(0, 0)` → ` ` (espaço)

**Regra estrita de cor**: o renderizador **não emite códigos ANSI de cor** nos caracteres do visor LCD; todo o bloco herda automaticamente o foreground e background configurados no terminal do usuário.

---

## 7. Máquina de Estados, Necessidades, Autonomia & Exaustão

### 7.1 Prioridade da Máquina de Estados (`PetStateMachine`)
Avaliada a cada tick (`250 ms` = `4 FPS`) na seguinte ordem de precedência:
1. **P1 — Crítico / Bloqueante**:
   - `energy <= 0` ou `pendingExhaustionPrompt !== null` confirmado → `sleeping`.
   - `health < 50` (disparado após `>= 3` eventos `tool_result(ok=false)` seguidos) → `sick`.
   - `critical_error` → `startled` temporizado por `3s`.
2. **P2 — Atividade do Agente (tempo real)**:
   - `thinking_start` → `thinking` (com nuvem `...`).
   - `thinking_idea` → `thinking` (com lâmpada por `1.5s`).
   - `tool_read` → `reading`.
   - `tool_write` → `writing`.
   - `tool_exec` → `exercising`.
   - `task_done(success=true)` → `happy` por `3s`.
   - `task_done(success=false)` → `sad` por `3s`.
3. **P3 — Ações de Cuidado do Usuário**:
   - `/feed` → `eating` (`3s`).
   - `/water` → `drinking` (`3s`).
   - `/bath` → `bathing` (`3s`).
   - `/play` → `playing` (`4s`).
   - `/pet` → `interacting` (`3s`).
   - `/sleep` → `sleeping` (até `/wake` ou novo comando explícito de retomada).
   - `/wake` → `waking` (`2s`) → `idle`.
4. **P4 — Autonomia Ociosa (`AutonomousScheduler`)**:
   - Ativa após `>= 10s` sem eventos de agente nem ações manuais.
   - Alterna autonomamente entre `idle`, `walk_left`, `walk_right` (deslocando `petX`), `exercising` (alongamento rápido) e micro-sinais quando alguma barra cai abaixo de `25%` (ex: mostra `sad` breve ou nuvem com gota/tigela sem interromper o input).

### 7.2 Necessidades & Regras Numéricas (`NeedsManager`)

| Atributo | Padrão inicial | Decaimento | Recuperação / Gatilho |
|---|---|---|---|
| **Energia** (`0..100`) | `100` | Controlada pelo **Work Timer** (`/config`, padrão `480 min` = 8h): `-100 / workDurationMinutes` por minuto ativo | `/sleep` recupera `+25/min` em modo descanso; `/wake` encerra o descanso (ou inicia novo turno com `100` se o usuário confirmar recuperação após zerar) |
| **Exaustão (Tokens)** | `0` usados / `200.000` budget | Sobe com `token_usage` | Aos `>= 85%` (configurável em `/config`), dispara alerta único de exaustão |
| **Fome** (`0..100`) | `85` | `-1.5/min` ativo, `-0.5/min` ocioso | Prompt `< 80` chars: `+5`; `80..300` chars: `+15`; `> 300` chars ou `@arquivo` / `/feed <path>`: `+30` (até `+45` com múltiplos arquivos). Anima `eating` |
| **Higiene** (`0..100`) | `90` | `-1.5` por turno acumulado, `-3` por erro de tool | `/bath` restaura `100`, anima `bathing` e emite evento para compactação |
| **Hidratação** (`0..100`) | `90` | `-1.0/min` ativo | `/water` restaura `+35` e anima `drinking` |
| **Humor** (`0..100`) | `80` | `-2` por erro, `-10` por tarefa falha, `-0.5/min` após 5 min ocioso | `task_done(ok)`: `+12`; `/play`: `+15`; `/pet`: `+10` |
| **Saúde** (`0..100`) | `100` | `-20` ao atingir 3 falhas seguidas (e `-10` por falha extra) | `/heal`: `+25`; `task_done(ok)`: `+10` |

### 7.3 Protocolo de Exaustão & Relatório `.md` (`handoff-writer.ts`)
Dispara em duas situações:
1. **Exaustão por Tokens** (`percentUsed >= config.exhaustionThresholdPct`, padrão `85%`).
2. **Energia Zerada** (`energy <= 0`, fim das horas configuradas no Work Timer).

**Comportamento**:
- O pet muda para expressão cansada/alerta e exibe no chat o prompt de confirmação:
  > *"<Pet> está ficando exausto (<motivo>). Quer que o <Pet> escreva um relatório detalhado para continuar quando se recuperar? [S/n]"*
- Se **Sim** (`S` / Enter):
  - Grava `.petcode/handoffs/YYYY-MM-DD-HHmm-<petId>-handoff.md` contendo: data/hora, espécie, resumo das ações recentes da sessão, estado das necessidades/timer/tokens, arquivos tocados (quando houver) e checklist estruturado de **Próximos Passos para Retomada**.
  - No Subprojeto 1, esse relatório usa o histórico de eventos do simulador/sessão; no Subprojeto 2, a mesma interface `HandoffWriter` recebe o resumo gerado pelo LLM.
  - Em seguida o pet entra em `sleeping` (`zZ`).
- Se **Não** (`n`): registra que o usuário dispensou o alerta naquela faixa para não ficar em loop repetitivo.

---

## 8. TUI Layout A, Comandos & Persistência

### 8.1 Layout Responsivo (`src/tui/`)
- **`terminalWidth >= 105`**: **Layout A padrão** — coluna esquerda fixa (`52 cols`: borda `┌─┐` + visor `48×18` + nome/estado + 6 barras + timer restante + uso de tokens) e coluna direita flexível (histórico com scroll + banner de exaustão quando ativo + barra de comando).
- **`60 <= terminalWidth < 105`**: recolhe automaticamente o visor do pet e barras para um dock compacto no topo, preservando largura legível para o stream abaixo.
- **`terminalWidth < 60`**: exibe barra mínima com estado e aviso elegante para ampliar o terminal.
- **Taxa de atualização**: ticker de `250 ms` (`4 FPS`) com memoização do componente `PetSidebar` para evitar flickering no Windows Terminal / PowerShell.

### 8.2 Comandos Disponíveis no Subprojeto 1
- **Cuidado**: `/feed [texto|@arquivo]`, `/water`, `/bath`, `/play`, `/pet`, `/sleep`, `/wake`, `/heal`
- **Configuração & Pet**: `/switch-pet <snoopy|coelho|cachorro|gato|galinha>`, `/config [workHours=8] [tokenBudget=200000] [exhaustionPct=85]`, `/help`, `/quit`
- **Simulador de Agente (Subprojeto 1)**:
  - `/sim thinking` — ativa nuvem `...` por 4s e depois `💡`
  - `/sim read <arquivo>` — ativa `reading` com livro
  - `/sim write <arquivo>` — ativa `writing` com caderno
  - `/sim exec <cmd>` — ativa `exercising`
  - `/sim error` — simula erro (3x dispara `sick`)
  - `/sim tokens <pct>` — avança tokens para testar o aviso de `85%`
  - `/sim energy <pct>` — ajusta energia para testar esgotamento (`0%`) e geração do `.md`
  - `/sim workflow` — roda sequência completa simulada (`thinking → read → write → exec → happy`)

### 8.3 Persistência (`src/pet-engine/storage.ts`)
- Salva `.petcode/config.json` e `.petcode/state.json` com escrita atômica (grava `.tmp` e renomeia) a cada mudança relevante ou a cada `30s`.
- Se um arquivo JSON estiver corrompido ao iniciar, move para `*.corrupt.bak` e inicializa estado padrão sem travar o app.

---

## 9. Tratamento de Erros & Estratégia de Testes

### 9.1 Tratamento de Erros
- **Sprite ou pet inválido**: fallback para `snoopy` ou sprite de contorno mínimo embutido no código, registrando aviso no stream.
- **Dimensão de frame fora de `32×24`**: `sprite-loader.ts` valida estritamente no carregamento e rejeita com erro claro informando espécie/estado/frame.
- **Extrator encontra caixa sem quadros esperados**: emite diagnóstico no relatório HTML e segue processando as demais faixas.
- **Falha de escrita em `.petcode/`**: exibe erro não-fatal no stream e mantém execução em memória.

### 9.2 Cobertura de Testes
1. **Suite TypeScript (`bun test`)**:
   - `framebuffer.test.ts`: ancoragem na base, clamp de overlays dentro de `48×36`, movimento `walk_left`/`walk_right`.
   - `halfblock-renderer.test.ts`: dimensão exata `48×18`, mapeamento correto de `█ ▀ ▄`, garantia de **zero sequências ANSI de cor**.
   - `sprite-loader.test.ts`: validação dos 5 arquivos `.pet.json`, rejeição de dimensões erradas, verificação completa da tabela de fallback e espelhamento de `walk_left`.
   - `state-machine.test.ts`: precedência P1 > P2 > P3 > P4, transições autônomas após 10s ociosos, retorno de estados temporizados.
   - `needs-manager.test.ts`: Work Timer do `/config`, `/feed` proporcional ao contexto, disparo único de exaustão (`85%` tokens e `0%` energia), geração do arquivo `.md` em `.petcode/handoffs/`.
   - `storage.test.ts`: escrita atômica e recuperação de JSON corrompido.
2. **Suite Python (`pytest` em `tools/sheet-extractor/tests/`)**:
   - Teste com prancha sintética gerada em memória (caixas RGBA, tarja de título, sprites desalinhados de tamanhos variados) verificando segmentação exata, normalização para `32×24`, alinhamento na linha `y = 23` e geração válida do `.pet.json`.
   - Teste real contra `docs/references/snoopy-sheet-ref.png` validando extração das 19 faixas e geração de `assets/pets/snoopy.pet.json` + HTML de revisão visual.
