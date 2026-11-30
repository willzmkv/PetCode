# PetCode Subproject 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entregar o Subprojeto 1 do PetCode em `D:\PetCode`: extrator Python de pranchas PNG (`32×24` contorno 1-bit alinhado pela base), 5 pets iniciais (`snoopy`, `coelho`, `cachorro`, `gato`, `galinha`), motor autônomo com necessidades reais/Work Timer/exaustão e relatório `.md`, framebuffer `48×36` renderizado em Half-Blocks (`▀ ▄ █`) na cor nativa do terminal e TUI Layout A em Ink com simulador `/sim`.

**Architecture:** Separação rígida em camadas desacopladas por contratos em `src/contracts/`. `tools/sheet-extractor/` normaliza pranchas PNG offline para `assets/pets/*.pet.json`. `src/pet-engine/` é TypeScript puro sem dependência de UI, expondo `PetEngine` que consome `AgentEvent` e `CareAction` e emite `PetSnapshot` (`18` linhas de `48` chars Half-Block). `src/tui/` renderiza o Layout A responsivo em Ink/React e integra o `AgentSimulator` (`/sim`) para testar todo o ciclo antes da chegada dos Subprojetos 2 e 3.

**Tech Stack:** Bun `1.3.x`, TypeScript (`strict`), React `18.3.x`, Ink `5.2.x`, `ink-testing-library` `4.0.x`, `zod` `3.24.x`, Python `3.11+`, `Pillow`, `NumPy`, `pytest`.

**Referências:**
- Spec: `docs/superpowers/specs/2026-11-30-petcode-subproject1-sprites-pet-engine-design.md`
- Roadmap: `docs/ROADMAP.md`
- Handoff: `docs/HANDOFF.md`
- Imagens: `docs/references/snoopy-sprite-ref.png`, `docs/references/snoopy-sheet-ref.png`

---

## Mapa de Arquivos do Subprojeto 1

- **Configuração**: `package.json`, `tsconfig.json`
- **Contratos**: `src/contracts/pet.ts`, `src/contracts/config.ts`, `src/contracts/events.ts`
- **Extrator & Gerador de Pets**: `tools/sheet-extractor/requirements.txt`, `tools/sheet-extractor/snoopy.sheet-map.json`, `tools/sheet-extractor/extract_sheet.py`, `tools/sheet-extractor/tests/test_extract_sheet.py`, `tools/pet-generator/generate_pets.py`
- **Assets**: `assets/pets/{snoopy,coelho,cachorro,gato,galinha}.pet.json`
- **Motor do Pet**: `src/pet-engine/sprite-loader.ts`, `src/pet-engine/overlays.ts`, `src/pet-engine/framebuffer.ts`, `src/pet-engine/halfblock-renderer.ts`, `src/pet-engine/needs-manager.ts`, `src/pet-engine/handoff-writer.ts`, `src/pet-engine/storage.ts`, `src/pet-engine/state-machine.ts`, `src/pet-engine/pet-engine.ts`
- **Simulador & TUI**: `src/simulator/agent-simulator.ts`, `src/tui/command-parser.ts`, `src/tui/layout.ts`, `src/tui/components/{StatusBars,PetSidebar,TopDock,ExhaustionBanner,EventStream,CommandInput}.tsx`, `src/tui/App.tsx`, `src/index.ts`
- **Testes TS**: `tests/{contracts,sprite-loader,framebuffer,halfblock-renderer,needs-manager,storage,state-machine,pet-engine,command-parser,simulator,tui-layout}.test.ts(x)`

---

### Task 1: Scaffolding TypeScript/Bun & Contratos de Fronteira

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `src/contracts/pet.ts`
- Create: `src/contracts/config.ts`
- Create: `src/contracts/events.ts`
- Test: `tests/contracts.test.ts`

- [ ] **Step 1: Escrever `package.json` e `tsconfig.json` e instalar dependências**

Create `package.json`:
```json
{
  "name": "petcode",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "bun run src/index.ts",
    "test": "bun test",
    "typecheck": "tsc --noEmit",
    "extract:snoopy": "python tools/sheet-extractor/extract_sheet.py --image docs/references/snoopy-sheet-ref.png --map tools/sheet-extractor/snoopy.sheet-map.json --out assets/pets/snoopy.pet.json --preview tools/sheet-extractor/out/snoopy-preview.html",
    "gen:pets": "python tools/pet-generator/generate_pets.py --out-dir assets/pets"
  },
  "dependencies": {
    "ink": "^5.2.1",
    "react": "^18.3.1",
    "zod": "^3.24.2"
  },
  "devDependencies": {
    "@types/bun": "^1.2.10",
    "@types/react": "^18.3.18",
    "ink-testing-library": "^4.0.0",
    "typescript": "^5.8.2"
  }
}
```

Create `tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "strict": true,
    "skipLibCheck": true,
    "noEmit": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "types": ["bun-types", "react"]
  },
  "include": ["src", "tests"]
}
```

Run: `bun install`
Expected: installs `ink`, `react`, `zod`, `ink-testing-library`, `@types/react`, `@types/bun`, `typescript` with exit code 0.

- [ ] **Step 2: Escrever o teste de contratos (`tests/contracts.test.ts`)**

```ts
import { describe, expect, it } from 'bun:test';
import { DEFAULT_CONFIG, PetCodeConfigSchema } from '../src/contracts/config';
import { PET_STATES, PetAssetSchema } from '../src/contracts/pet';

describe('contracts', () => {
  it('defines all 19 canonical pet states', () => {
    expect(PET_STATES).toHaveLength(19);
    expect(PET_STATES).toContain('idle');
    expect(PET_STATES).toContain('thinking');
    expect(PET_STATES).toContain('writing');
    expect(PET_STATES).toContain('interacting');
  });

  it('validates default config values', () => {
    const parsed = PetCodeConfigSchema.parse(DEFAULT_CONFIG);
    expect(parsed.activePet).toBe('snoopy');
    expect(parsed.workDurationMinutes).toBe(480);
    expect(parsed.tokenBudget).toBe(200_000);
    expect(parsed.exhaustionThresholdPct).toBe(85);
    expect(parsed.autonomyIdleSeconds).toBe(10);
  });

  it('rejects sprite frames with invalid dimensions', () => {
    const badAsset = {
      id: 'snoopy',
      name: 'Snoopy',
      species: 'beagle',
      version: 1,
      frameWidth: 32,
      frameHeight: 24,
      anchor: 'bottom-center',
      bubbleOffset: { dx: 18, dy: -9 },
      states: {
        idle: {
          fps: 3,
          loop: true,
          frames: [['.'.repeat(10)]],
        },
      },
    };
    const res = PetAssetSchema.safeParse(badAsset);
    expect(res.success).toBe(false);
  });
});
```

- [ ] **Step 3: Rodar teste para confirmar falha inicial**

Run: `bun test tests/contracts.test.ts`
Expected: FAIL because `src/contracts/config.ts` and `src/contracts/pet.ts` do not exist yet.

- [ ] **Step 4: Implementar `src/contracts/pet.ts`, `src/contracts/config.ts` e `src/contracts/events.ts`**

Create `src/contracts/pet.ts`:
```ts
import { z } from 'zod';

export const PET_SPECIES = ['snoopy', 'coelho', 'cachorro', 'gato', 'galinha'] as const;
export type PetSpeciesId = (typeof PET_SPECIES)[number];

export const PET_STATES = [
  'idle',
  'walk_right',
  'walk_left',
  'happy',
  'thinking',
  'reading',
  'writing',
  'eating',
  'drinking',
  'sleeping',
  'waking',
  'bathing',
  'playing',
  'exercising',
  'sick',
  'sad',
  'startled',
  'surprised',
  'interacting',
] as const;
export type PetStateName = (typeof PET_STATES)[number];

export const SPRITE_WIDTH = 32;
export const SPRITE_HEIGHT = 24;

export const SpriteFrameRowSchema = z
  .string()
  .length(SPRITE_WIDTH)
  .regex(/^[.#]+$/, 'Frame rows must contain only "." and "#"');

export const SpriteFrameSchema = z.array(SpriteFrameRowSchema).length(SPRITE_HEIGHT);

export const PetStateAnimationSchema = z.object({
  fps: z.number().min(1).max(24),
  loop: z.boolean(),
  frames: z.array(SpriteFrameSchema).min(1),
});

export const PetAssetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  species: z.string().min(1),
  version: z.literal(1),
  frameWidth: z.literal(SPRITE_WIDTH),
  frameHeight: z.literal(SPRITE_HEIGHT),
  anchor: z.literal('bottom-center'),
  bubbleOffset: z.object({
    dx: z.number().int(),
    dy: z.number().int(),
  }),
  states: z
    .record(z.enum(PET_STATES), PetStateAnimationSchema)
    .refine((states) => Boolean(states.idle), {
      message: 'Pet asset must define at least the "idle" state',
    }),
});

export type SpriteFrame = string[];
export type PetStateAnimation = z.infer<typeof PetStateAnimationSchema>;
export type PetAsset = z.infer<typeof PetAssetSchema>;

export interface PetNeeds {
  energy: number;
  hunger: number;
  hygiene: number;
  hydration: number;
  mood: number;
  health: number;
}
```

Create `src/contracts/config.ts`:
```ts
import { z } from 'zod';
import { PET_SPECIES, type PetSpeciesId } from './pet';

export const PetCodeConfigSchema = z.object({
  activePet: z.enum(PET_SPECIES),
  workDurationMinutes: z.number().int().min(1).max(1440),
  tokenBudget: z.number().int().min(1000),
  exhaustionThresholdPct: z.number().int().min(10).max(99),
  autonomyIdleSeconds: z.number().int().min(3).max(300),
});

export type PetCodeConfig = z.infer<typeof PetCodeConfigSchema>;

export const DEFAULT_CONFIG: PetCodeConfig = {
  activePet: 'snoopy' as PetSpeciesId,
  workDurationMinutes: 480,
  tokenBudget: 200_000,
  exhaustionThresholdPct: 85,
  autonomyIdleSeconds: 10,
};
```

Create `src/contracts/events.ts`:
```ts
import type { PetCodeConfig } from './config';
import type { PetNeeds, PetSpeciesId, PetStateName } from './pet';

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
  frameAsciiLines: string[];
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

- [ ] **Step 5: Rodar testes e typecheck para validar Task 1**

Run: `bun test tests/contracts.test.ts && bun run typecheck`
Expected: PASS (3 tests passing, 0 type errors).

- [ ] **Step 6: Commit**

```bash
git add package.json tsconfig.json bun.lock src/contracts/ tests/contracts.test.ts
git commit -m "feat: scaffold Bun TypeScript project and core PetCode contracts"
```

---

### Task 2: Extrator & Padronizador da Prancha de Referência (`tools/sheet-extractor/`)

**Files:**
- Create: `tools/sheet-extractor/requirements.txt`
- Create: `tools/sheet-extractor/snoopy.sheet-map.json`
- Create: `tools/sheet-extractor/extract_sheet.py`
- Test: `tools/sheet-extractor/tests/test_extract_sheet.py`
- Output generated: `assets/pets/snoopy.pet.json`, `tools/sheet-extractor/out/snoopy-preview.html`

- [ ] **Step 1: Escrever o teste Python do extrator (`tools/sheet-extractor/tests/test_extract_sheet.py`)**

Create `tools/sheet-extractor/requirements.txt`:
```text
pillow>=10.0.0
numpy>=1.26.0
pytest>=8.0.0
```

Create `tools/sheet-extractor/tests/test_extract_sheet.py`:
```python
import json
from pathlib import Path
import sys
import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from extract_sheet import extract_sheet, standardize_frame, to_half_blocks


def _make_synthetic_sheet(tmp_path: Path):
    # Create an RGBA sheet with near-transparent outer bg and 2 boxes ("idle" and "sleeping")
    im = Image.new("RGBA", (400, 220), (40, 40, 40, 2))
    draw = ImageDraw.Draw(im)

    # Box 1: idle (3 frames of different widths/heights)
    draw.rectangle([10, 10, 390, 100], fill=(255, 255, 255, 255), outline=(180, 180, 180, 255))
    draw.rectangle([14, 12, 120, 28], fill=(30, 30, 30, 255))  # label pill
    for idx, (fx, fw, fh) in enumerate([(30, 34, 42), (140, 38, 44), (250, 32, 38)]):
        # hollow rectangle outline representing sprite
        draw.rectangle([fx, 86 - fh, fx + fw, 86], outline=(20, 20, 20, 255), width=3)

    # Box 2: sleeping (2 wide low frames)
    draw.rectangle([10, 115, 390, 205], fill=(255, 255, 255, 255), outline=(180, 180, 180, 255))
    draw.rectangle([14, 117, 130, 133], fill=(30, 30, 30, 255))
    for fx in [40, 200]:
        draw.rectangle([fx, 165, fx + 70, 192], outline=(20, 20, 20, 255), width=3)

    sheet_path = tmp_path / "synthetic.png"
    im.save(sheet_path)

    sheet_map = {
        "id": "testpet",
        "name": "TestPet",
        "species": "dog",
        "bubbleOffset": {"dx": 18, "dy": -9},
        "strips": [
            {
                "state": "idle",
                "box": [16, 32, 384, 96],
                "expected_frames": 3,
                "fps": 3,
                "loop": True,
            },
            {
                "state": "sleeping",
                "box": [16, 138, 384, 200],
                "expected_frames": 2,
                "fps": 2,
                "loop": True,
            },
        ],
    }
    map_path = tmp_path / "map.json"
    map_path.write_text(json.dumps(sheet_map), encoding="utf-8")
    return sheet_path, map_path


def test_standardize_frame_anchors_bottom_center():
    patch = np.zeros((40, 30), dtype=bool)
    patch[5:30, 5:20] = True
    frame = standardize_frame(patch, target_w=32, target_h=24)
    assert len(frame) == 24
    assert all(len(row) == 32 for row in frame)
    # Bottom row (y=23) must contain active pixels (bottom-center anchor)
    assert "#" in frame[-1]
    assert set("".join(frame)).issubset({".", "#"})


def test_extract_sheet_produces_valid_pet_json_and_preview(tmp_path: Path):
    sheet_path, map_path = _make_synthetic_sheet(tmp_path)
    out_json = tmp_path / "testpet.pet.json"
    out_html = tmp_path / "preview.html"

    report = extract_sheet(sheet_path, map_path, out_json, out_html)

    assert report["errors"] == []
    assert out_json.exists()
    assert out_html.exists()
    data = json.loads(out_json.read_text(encoding="utf-8"))
    assert data["frameWidth"] == 32
    assert data["frameHeight"] == 24
    assert len(data["states"]["idle"]["frames"]) == 3
    assert len(data["states"]["sleeping"]["frames"]) == 2
    for state_data in data["states"].values():
        for frame in state_data["frames"]:
            assert len(frame) == 24
            assert all(len(r) == 32 for r in frame)
            assert "#" in frame[-1]

    hb = to_half_blocks(data["states"]["idle"]["frames"][0])
    assert len(hb) == 12
    assert all(len(line) == 32 for line in hb)
```

- [ ] **Step 2: Rodar `pytest` para verificar falha inicial**

Run: `python -m pytest tools/sheet-extractor/tests/test_extract_sheet.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'extract_sheet'`.

- [ ] **Step 3: Implementar `tools/sheet-extractor/extract_sheet.py` e `snoopy.sheet-map.json`**

Create `tools/sheet-extractor/extract_sheet.py`:
```python
from __future__ import annotations

import argparse
import html
import json
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image


def load_grayscale_over_white(image_path: Path) -> np.ndarray:
    im = Image.open(image_path).convert("RGBA")
    bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
    comp = Image.alpha_composite(bg, im).convert("L")
    return np.array(comp)


def find_frame_spans(
    patch_dark: np.ndarray,
    expected_frames: int,
    gap_tolerance: int = 4,
    min_width: int = 12,
) -> list[tuple[int, int]]:
    col_has = patch_dark.sum(axis=0) > 0
    spans: list[tuple[int, int]] = []
    in_span = False
    start = 0
    gap = 0
    for c, active in enumerate(col_has):
        if active:
            if not in_span:
                in_span = True
                start = c
            gap = 0
        elif in_span:
            gap += 1
            if gap > gap_tolerance:
                spans.append((start, c - gap))
                in_span = False
    if in_span:
        spans.append((start, len(col_has) - 1))

    spans = [(a, b) for (a, b) in spans if (b - a + 1) >= min_width]
    if len(spans) == expected_frames or expected_frames <= 0:
        return spans

    # Retry with tighter gap tolerance if adjacent frames bridged
    if len(spans) < expected_frames and gap_tolerance > 1:
        tighter = find_frame_spans(
            patch_dark, expected_frames, gap_tolerance=1, min_width=min_width
        )
        if len(tighter) == expected_frames:
            return tighter

    # Fallback: split wide spans proportionally when icons/props connect frames
    if len(spans) < expected_frames and spans:
        total_span_w = sum(b - a + 1 for a, b in spans)
        if total_span_w > 0:
            x_min = spans[0][0]
            x_max = spans[-1][1]
            step = (x_max - x_min + 1) / expected_frames
            return [
                (int(round(x_min + i * step)), int(round(x_min + (i + 1) * step)) - 1)
                for i in range(expected_frames)
            ]
    return spans


def extract_outline_1bit(binary: np.ndarray) -> np.ndarray:
    """Preserve thin 1-2px lines and convert thick filled blobs into crisp 1px outlines."""
    h, w = binary.shape
    if h < 3 or w < 3:
        return binary.copy()
    padded = np.pad(binary, 1, mode="constant", constant_values=False)
    interior = (
        padded[:-2, 1:-1]
        & padded[2:, 1:-1]
        & padded[1:-1, :-2]
        & padded[1:-1, 2:]
        & padded[:-2, :-2]
        & padded[:-2, 2:]
        & padded[2:, :-2]
        & padded[2:, 2:]
    )
    outline = binary & ~interior
    # Keep isolated core pixels (eyes/nose) if erosion stripped everything inside a small patch
    if outline.sum() == 0 and binary.sum() > 0:
        return binary.copy()
    return outline


def standardize_frame(
    mask: np.ndarray,
    target_w: int = 32,
    target_h: int = 24,
) -> list[str]:
    ys, xs = np.where(mask)
    if len(ys) == 0:
        return ["." * target_w for _ in range(target_h)]

    crop = mask[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1]
    ch, cw = crop.shape

    scale = min(target_w / cw, target_h / ch)
    new_w = max(1, min(target_w, int(round(cw * scale))))
    new_h = max(1, min(target_h, int(round(ch * scale))))

    # Area/max-pool resampling preserves thin outline strokes better than blind nearest-neighbor
    resized = np.zeros((new_h, new_w), dtype=bool)
    for r in range(new_h):
        y0 = int(r * ch / new_h)
        y1 = max(y0 + 1, int((r + 1) * ch / new_h))
        for c in range(new_w):
            x0 = int(c * cw / new_w)
            x1 = max(x0 + 1, int((c + 1) * cw / new_w))
            block = crop[y0:y1, x0:x1]
            resized[r, c] = block.mean() >= 0.28

    outlined = extract_outline_1bit(resized)

    canvas = np.zeros((target_h, target_w), dtype=bool)
    # Bottom-center alignment: anchor bottommost active pixel at y = target_h - 1
    oys, oxs = np.where(outlined)
    if len(oys) > 0:
        outlined = outlined[oys.min() : oys.max() + 1, oxs.min() : oxs.max() + 1]
    oh, ow = outlined.shape
    y_start = max(0, target_h - oh)
    x_start = max(0, (target_w - ow) // 2)
    canvas[y_start : y_start + oh, x_start : x_start + ow] = outlined[:target_h, :target_w]

    return ["".join("#" if canvas[r, c] else "." for c in range(target_w)) for r in range(target_h)]


def to_half_blocks(frame_rows: list[str]) -> list[str]:
    h = len(frame_rows)
    w = len(frame_rows[0]) if h else 0
    out: list[str] = []
    for r in range(0, h, 2):
        line = []
        for c in range(w):
            top = frame_rows[r][c] == "#"
            bot = (frame_rows[r + 1][c] == "#") if (r + 1 < h) else False
            if top and bot:
                line.append("█")
            elif top:
                line.append("▀")
            elif bot:
                line.append("▄")
            else:
                line.append(" ")
        out.append("".join(line))
    return out


def extract_sheet(
    image_path: Path,
    map_path: Path,
    output_pet_path: Path,
    preview_html_path: Path | None = None,
) -> dict[str, Any]:
    gray = load_grayscale_over_white(image_path)
    sheet_map = json.loads(map_path.read_text(encoding="utf-8"))
    threshold = int(sheet_map.get("dark_threshold", 155))

    states_out: dict[str, Any] = {}
    errors: list[str] = []
    preview_sections: list[str] = []

    for strip in sheet_map["strips"]:
        state = strip["state"]
        x0, y0, x1, y1 = strip["box"]
        strip_top = int(strip.get("strip_top_px", 0))
        expected = int(strip.get("expected_frames", 4))
        explicit = strip.get("explicit_frames")

        sub = gray[y0 + strip_top : y1, x0:x1]
        dark = sub < threshold

        if explicit:
            spans = [(fx0 - x0, fx1 - x0) for fx0, fx1 in explicit]
        else:
            spans = find_frame_spans(
                dark,
                expected_frames=expected,
                gap_tolerance=int(strip.get("gap_tolerance", 4)),
                min_width=int(strip.get("min_width", 12)),
            )

        if len(spans) != expected:
            errors.append(f"{state}: expected {expected} frames, extracted {len(spans)}")

        frames: list[list[str]] = []
        frame_cards_html: list[str] = []
        for idx, (sx0, sx1) in enumerate(spans):
            frame_mask = dark[:, max(0, sx0) : min(dark.shape[1], sx1 + 1)]
            std_frame = standardize_frame(frame_mask, target_w=32, target_h=24)
            frames.append(std_frame)
            hb_text = "\n".join(to_half_blocks(std_frame))
            frame_cards_html.append(
                f'<div class="frame"><div>#{idx + 1}</div><pre>{html.escape(hb_text)}</pre></div>'
            )

        if frames:
            states_out[state] = {
                "fps": strip.get("fps", 4),
                "loop": strip.get("loop", True),
                "frames": frames,
            }
        preview_sections.append(
            f"<section><h3>{html.escape(state)} ({len(frames)}/{expected})</h3>"
            f'<div class="row">{"".join(frame_cards_html)}</div></section>'
        )

    pet_json = {
        "id": sheet_map["id"],
        "name": sheet_map["name"],
        "species": sheet_map["species"],
        "version": 1,
        "frameWidth": 32,
        "frameHeight": 24,
        "anchor": "bottom-center",
        "bubbleOffset": sheet_map.get("bubbleOffset", {"dx": 18, "dy": -9}),
        "states": states_out,
    }

    output_pet_path.parent.mkdir(parents=True, exist_ok=True)
    output_pet_path.write_text(json.dumps(pet_json, indent=2) + "\n", encoding="utf-8")

    if preview_html_path is not None:
        preview_html_path.parent.mkdir(parents=True, exist_ok=True)
        err_html = (
            f"<div class='err'>Errors: {html.escape('; '.join(errors))}</div>"
            if errors
            else "<div class='ok'>All strips matched expected frame counts.</div>"
        )
        doc = f"""<!doctype html>
<html><head><meta charset="utf-8"><title>{html.escape(pet_json["name"])} Preview</title>
<style>
body {{ font-family: system-ui, sans-serif; background:#0f1419; color:#e6edf3; padding:20px; }}
.row {{ display:flex; gap:16px; flex-wrap:wrap; }}
.frame {{ border:1px solid #30363d; padding:10px; border-radius:8px; background:#161b22; }}
pre {{ font-family:'Cascadia Mono','Consolas',monospace; font-size:12px; line-height:1.0; margin:6px 0 0; }}
.ok {{ color:#3fb950; margin-bottom:16px; }} .err {{ color:#f85149; margin-bottom:16px; }}
</style></head><body>
<h1>{html.escape(pet_json["name"])} (32&times;24 &rarr; 32&times;12 Half-Blocks)</h1>
{err_html}
{"".join(preview_sections)}
</body></html>"""
        preview_html_path.write_text(doc, encoding="utf-8")

    return {"states": len(states_out), "errors": errors}


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract and standardize PetCode sprite sheets.")
    parser.add_argument("--image", type=Path, required=True)
    parser.add_argument("--map", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--preview", type=Path, default=None)
    args = parser.parse_args()

    report = extract_sheet(args.image, args.map, args.out, args.preview)
    print(json.dumps(report))


if __name__ == "__main__":
    main()
```

Create `tools/sheet-extractor/snoopy.sheet-map.json`:
```json
{
  "id": "snoopy",
  "name": "Snoopy",
  "species": "beagle",
  "dark_threshold": 160,
  "bubbleOffset": { "dx": 18, "dy": -9 },
  "strips": [
    { "state": "idle",        "box": [15, 48, 496, 166],   "expected_frames": 4, "fps": 3, "loop": true },
    { "state": "walk_right",  "box": [522, 48, 1012, 166], "expected_frames": 4, "fps": 5, "loop": true },
    { "state": "walk_left",   "box": [1036, 48, 1522, 166],"expected_frames": 4, "fps": 5, "loop": true },
    { "state": "happy",       "box": [15, 222, 492, 352],  "expected_frames": 4, "fps": 5, "loop": true },
    { "state": "thinking",    "box": [514, 222, 1018, 352],"expected_frames": 4, "fps": 3, "loop": true, "strip_top_px": 48 },
    { "state": "reading",     "box": [1042, 222, 1522, 352],"expected_frames": 4, "fps": 3, "loop": true },
    { "state": "writing",     "box": [15, 406, 500, 514],  "expected_frames": 4, "fps": 4, "loop": true },
    { "state": "eating",      "box": [522, 406, 1012, 514],"expected_frames": 4, "fps": 4, "loop": true },
    { "state": "drinking",    "box": [1036, 406, 1522, 514],"expected_frames": 4, "fps": 4, "loop": true },
    { "state": "sleeping",    "box": [15, 572, 495, 680],  "expected_frames": 4, "fps": 2, "loop": true },
    { "state": "waking",      "box": [522, 576, 1006, 676],"expected_frames": 4, "fps": 3, "loop": false },
    { "state": "bathing",     "box": [1030, 572, 1522, 680],"expected_frames": 4, "fps": 4, "loop": true },
    { "state": "playing",     "box": [15, 728, 496, 846],  "expected_frames": 4, "fps": 5, "loop": true },
    { "state": "exercising",  "box": [520, 728, 994, 846], "expected_frames": 4, "fps": 5, "loop": true },
    { "state": "sick",        "box": [1018, 728, 1522, 846],"expected_frames": 4, "fps": 3, "loop": true },
    { "state": "sad",         "box": [15, 900, 344, 1008], "expected_frames": 3, "fps": 3, "loop": true },
    { "state": "startled",    "box": [368, 900, 755, 1008],"expected_frames": 4, "fps": 5, "loop": false },
    { "state": "surprised",   "box": [778, 900, 1130, 1008],"expected_frames": 3, "fps": 4, "loop": false },
    {
      "state": "interacting",
      "box": [1156, 902, 1516, 1004],
      "expected_frames": 3,
      "fps": 4,
      "loop": true,
      "explicit_frames": [[1165, 1278], [1288, 1396], [1402, 1514]]
    }
  ]
}
```

- [ ] **Step 4: Rodar `pytest` e extrair a prancha real do Snoopy**

Run: `python -m pytest tools/sheet-extractor/tests/test_extract_sheet.py -v`
Expected: PASS (2 tests passing).

Run: `bun run extract:snoopy`
Expected: `{"states": 19, "errors": []}` and generates `assets/pets/snoopy.pet.json` + `tools/sheet-extractor/out/snoopy-preview.html`. Inspect `tools/sheet-extractor/out/snoopy-preview.html` in a browser to verify frame alignment visually.

- [ ] **Step 5: Commit**

```bash
git add tools/sheet-extractor/ assets/pets/snoopy.pet.json
git commit -m "feat: add PNG reference sheet extractor and standardized snoopy.pet.json"
```

---

### Task 3: Sprite Loader, Tabela de Fallback & Pacotes Nativos (`coelho`, `cachorro`, `gato`, `galinha`)

**Files:**
- Create: `tools/pet-generator/generate_pets.py`
- Create: `assets/pets/coelho.pet.json`, `assets/pets/cachorro.pet.json`, `assets/pets/gato.pet.json`, `assets/pets/galinha.pet.json`
- Create: `src/pet-engine/sprite-loader.ts`
- Test: `tests/sprite-loader.test.ts`

- [ ] **Step 1: Escrever teste do `sprite-loader.ts` (`tests/sprite-loader.test.ts`)**

```ts
import { describe, expect, it } from 'bun:test';
import { PET_SPECIES, PET_STATES } from '../src/contracts/pet';
import {
  loadPetAsset,
  mirrorFrameHorizontal,
  resolveStateAnimation,
  validatePetAsset,
} from '../src/pet-engine/sprite-loader';

describe('sprite-loader', () => {
  it('mirrors a 32x24 frame horizontally for walk_left fallback', () => {
    const frame = Array.from({ length: 24 }, (_, idx) =>
      idx === 0 ? '###' + '.'.repeat(29) : '.'.repeat(32)
    );
    const mirrored = mirrorFrameHorizontal(frame);
    expect(mirrored[0]).toBe('.'.repeat(29) + '###');
    expect(mirrored).toHaveLength(24);
  });

  it('resolves all 19 states via fallback chain even when asset only has idle + walk_right', () => {
    const minimal = validatePetAsset({
      id: 'custom',
      name: 'Custom',
      species: 'custom',
      version: 1,
      frameWidth: 32,
      frameHeight: 24,
      anchor: 'bottom-center',
      bubbleOffset: { dx: 18, dy: -9 },
      states: {
        idle: { fps: 3, loop: true, frames: [Array.from({ length: 24 }, () => '#'.padEnd(32, '.'))] },
        walk_right: {
          fps: 4,
          loop: true,
          frames: [Array.from({ length: 24 }, () => '##'.padEnd(32, '.'))],
        },
      },
    });

    for (const state of PET_STATES) {
      const resolved = resolveStateAnimation(minimal, state);
      expect(resolved.frames.length).toBeGreaterThan(0);
    }

    const walkLeft = resolveStateAnimation(minimal, 'walk_left');
    expect(walkLeft.frames[0][0].endsWith('##')).toBe(true);
  });

  it('loads all 5 initial pet assets cleanly', async () => {
    for (const petId of PET_SPECIES) {
      const asset = await loadPetAsset(petId);
      expect(asset.id).toBe(petId);
      expect(asset.frameWidth).toBe(32);
      expect(asset.frameHeight).toBe(24);
      for (const state of PET_STATES) {
        expect(resolveStateAnimation(asset, state).frames.length).toBeGreaterThan(0);
      }
    }
  });
});
```

- [ ] **Step 2: Rodar teste para confirmar falha inicial**

Run: `bun test tests/sprite-loader.test.ts`
Expected: FAIL because `src/pet-engine/sprite-loader.ts` and native pet JSONs do not exist yet.

- [ ] **Step 3: Criar `tools/pet-generator/generate_pets.py` e gerar `coelho`, `cachorro`, `gato`, `galinha`**

Create `tools/pet-generator/generate_pets.py`:
```python
from __future__ import annotations

import argparse
import json
from pathlib import Path


def shift_frame(rows: list[str], dx: int = 0, dy: int = 0) -> list[str]:
    h, w = 24, 32
    out = [["." for _ in range(w)] for _ in range(h)]
    for r in range(h):
        for c in range(w):
            if rows[r][c] == "#":
                nr, nc = r + dy, c + dx
                if 0 <= nr < h and 0 <= nc < w:
                    out[nr][nc] = "#"
    return ["".join(row) for row in out]


def mirror_frame(rows: list[str]) -> list[str]:
    return [r[::-1] for r in rows]


def blink_eyes(rows: list[str], eye_rows: list[int]) -> list[str]:
    out = [list(r) for r in rows]
    for r in eye_rows:
        for c in range(4, 24):
            if out[r][c] == "#" and out[r][c - 1] == "." and out[r][c + 1] == ".":
                out[r][c] = "."
    return ["".join(row) for row in out]


def make_sleep_pose(width: int = 18) -> list[str]:
    # Low curled sleeping silhouette anchored at y=23
    rows = ["." * 32 for _ in range(24)]
    left = (32 - width) // 2
    top_line = "." * (left + 2) + "#" * (width - 4) + "." * (32 - left - width + 2)
    mid_1 = "." * (left + 1) + "#" + "." * (width - 4) + "#" + "." * (32 - left - width + 1)
    mid_2 = "." * left + "#" + "." * 4 + "##" + "." * (width - 8) + "#" + "." * (32 - left - width)
    bot_line = "." * left + "#" * width + "." * (32 - left - width)
    rows[19] = top_line
    rows[20] = mid_1
    rows[21] = mid_2
    rows[22] = mid_1
    rows[23] = bot_line
    return rows


def build_states(idle: list[str], eye_rows: list[int], sleep_w: int) -> dict:
    idle_blink = blink_eyes(idle, eye_rows)
    walk_1 = shift_frame(idle, dx=1, dy=0)
    walk_2 = shift_frame(idle, dx=1, dy=-1)
    jump_1 = shift_frame(idle, dx=0, dy=-2)
    jump_2 = shift_frame(idle, dx=0, dy=-3)
    sleep_1 = make_sleep_pose(sleep_w)
    sleep_2 = shift_frame(sleep_1, dx=0, dy=0)
    sad_1 = shift_frame(idle, dx=0, dy=1)

    return {
        "idle": {"fps": 2, "loop": True, "frames": [idle, idle, idle_blink, idle]},
        "walk_right": {"fps": 5, "loop": True, "frames": [idle, walk_1, walk_2, walk_1]},
        "walk_left": {
            "fps": 5,
            "loop": True,
            "frames": [mirror_frame(f) for f in [idle, walk_1, walk_2, walk_1]],
        },
        "happy": {"fps": 5, "loop": True, "frames": [idle, jump_1, jump_2, jump_1]},
        "thinking": {"fps": 2, "loop": True, "frames": [idle, idle_blink]},
        "reading": {"fps": 2, "loop": True, "frames": [idle, idle_blink]},
        "writing": {"fps": 4, "loop": True, "frames": [idle, shift_frame(idle, dx=1, dy=0)]},
        "eating": {"fps": 4, "loop": True, "frames": [idle, shift_frame(idle, dx=0, dy=1)]},
        "drinking": {"fps": 4, "loop": True, "frames": [idle, shift_frame(idle, dx=0, dy=1)]},
        "sleeping": {"fps": 2, "loop": True, "frames": [sleep_1, sleep_2]},
        "waking": {"fps": 3, "loop": False, "frames": [sleep_1, sad_1, idle]},
        "bathing": {"fps": 4, "loop": True, "frames": [idle, jump_1]},
        "playing": {"fps": 5, "loop": True, "frames": [idle, walk_1, jump_1, walk_2]},
        "exercising": {"fps": 6, "loop": True, "frames": [idle, jump_1, jump_2, jump_1]},
        "sick": {"fps": 2, "loop": True, "frames": [sad_1, sleep_1]},
        "sad": {"fps": 2, "loop": True, "frames": [sad_1, idle]},
        "startled": {"fps": 6, "loop": False, "frames": [jump_2, jump_1, idle]},
        "surprised": {"fps": 4, "loop": False, "frames": [jump_1, idle]},
        "interacting": {"fps": 4, "loop": True, "frames": [idle, jump_1, idle_blink]},
    }


PETS = [
    {
        "id": "coelho",
        "name": "Coelho",
        "species": "rabbit",
        "bubbleOffset": {"dx": 20, "dy": -10},
        "eye_rows": [7, 8],
        "sleep_w": 16,
        "idle": [
            "..........##....##..............",
            ".........#..#..#..#.............",
            ".........#..#..#..#.............",
            ".........#..#..#..#.............",
            ".........#..#..#..#.............",
            ".........#..####..#.............",
            "........#..........#............",
            ".......#...#....#...#...........",
            ".......#...#....#...#...........",
            ".......#.....##.....#...........",
            "........#..........#............",
            ".........##########.............",
            "........#..........#............",
            ".......#............#...........",
            "......#....#....#....#..........",
            "......#....#....#....#..........",
            "....##.#............#...........",
            "...#..##............#...........",
            "....##.#............#...........",
            ".......#............#...........",
            "........#..........#............",
            "........###......###............",
            ".......#...#....#...#...........",
            ".......#####....#####...........",
        ],
    },
    {
        "id": "cachorro",
        "name": "Cachorro",
        "species": "dog",
        "bubbleOffset": {"dx": 18, "dy": -9},
        "eye_rows": [6, 7],
        "sleep_w": 18,
        "idle": [
            "................................",
            "................................",
            "................................",
            ".......######..######...........",
            "......#......##......#..........",
            ".....#..##........##..#.........",
            ".....#..##..#..#..##..#.........",
            ".....#..##..#..#..##..#.........",
            ".....#..##........##..#.........",
            "......#......##......#..........",
            ".......#....####....#...........",
            "........############............",
            "........#..........#............",
            ".......#............#......#....",
            "......#..............#....#.#...",
            "......#...#......#...#...#..#...",
            "......#...#......#...#..#..#....",
            "......#..............###..#.....",
            ".......#.................#......",
            ".......#.................#......",
            "........#...............#.......",
            "........###....###....###.......",
            ".......#...#..#...#..#...#......",
            ".......#####..#####..#####......",
        ],
    },
    {
        "id": "gato",
        "name": "Gato",
        "species": "cat",
        "bubbleOffset": {"dx": 18, "dy": -9},
        "eye_rows": [7, 8],
        "sleep_w": 17,
        "idle": [
            "................................",
            "................................",
            "................................",
            ".......##..........##...........",
            "......#..#........#..#..........",
            ".....#....########....#.........",
            ".....#................#.........",
            "....#....#........#....#........",
            "....#....#........#....#........",
            "...###.......##.......###.......",
            "....#..................#........",
            "...###....#......#....###.......",
            ".....#.....######.....#.........",
            "......################..........",
            ".......#............#...........",
            "......#..............#......##..",
            "......#..............#.....#..#.",
            "......#...#......#...#........#.",
            "......#...#......#...#.......#..",
            ".......#............#.......#...",
            ".......#............#......#....",
            "........#..........#......#.....",
            "........####....####.....#......",
            ".......#####....#########.......",
        ],
    },
    {
        "id": "galinha",
        "name": "Galinha",
        "species": "chicken",
        "bubbleOffset": {"dx": 17, "dy": -9},
        "eye_rows": [7, 8],
        "sleep_w": 16,
        "idle": [
            "................................",
            "................................",
            "................................",
            ".............###.###............",
            "............#...#...#...........",
            "...........#.........#..........",
            "..........#...........#.........",
            ".........#....#........#........",
            "........##....#.........#.......",
            "......##..#.............#.......",
            ".....#....#.............#.......",
            "......####.............#........",
            "........#.............#....##...",
            ".......#.............#....#..#..",
            "......#......###......#..#...#..",
            "......#.....#...#......##...#...",
            "......#.....#....#.........#....",
            ".......#.....####.........#.....",
            "........#................#......",
            ".........#..............#.......",
            "..........##############........",
            "............#........#..........",
            "...........###......###.........",
            "..........#.#.#....#.#.#........",
        ],
    },
]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)

    for pet in PETS:
        payload = {
            "id": pet["id"],
            "name": pet["name"],
            "species": pet["species"],
            "version": 1,
            "frameWidth": 32,
            "frameHeight": 24,
            "anchor": "bottom-center",
            "bubbleOffset": pet["bubbleOffset"],
            "states": build_states(pet["idle"], pet["eye_rows"], pet["sleep_w"]),
        }
        out_path = args.out_dir / f"{pet['id']}.pet.json"
        out_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
        print(f"Generated {out_path}")


if __name__ == "__main__":
    main()
```

Run: `bun run gen:pets`
Expected: generates `coelho.pet.json`, `cachorro.pet.json`, `gato.pet.json`, `galinha.pet.json` inside `assets/pets/`.

- [ ] **Step 4: Implementar `src/pet-engine/sprite-loader.ts`**

Create `src/pet-engine/sprite-loader.ts`:
```ts
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  PetAssetSchema,
  type PetAsset,
  type PetSpeciesId,
  type PetStateAnimation,
  type PetStateName,
  type SpriteFrame,
} from '../contracts/pet';

export const FALLBACK_CHAIN: Record<PetStateName, PetStateName[]> = {
  idle: [],
  walk_right: ['idle'],
  walk_left: ['walk_right', 'idle'],
  happy: ['interacting', 'idle'],
  thinking: ['idle'],
  reading: ['idle'],
  writing: ['reading', 'idle'],
  eating: ['idle'],
  drinking: ['eating', 'idle'],
  sleeping: ['idle'],
  waking: ['idle'],
  bathing: ['happy', 'idle'],
  playing: ['happy', 'idle'],
  exercising: ['playing', 'happy', 'idle'],
  sick: ['sad', 'idle'],
  sad: ['idle'],
  startled: ['surprised', 'idle'],
  surprised: ['startled', 'idle'],
  interacting: ['happy', 'idle'],
};

const EMERGENCY_IDLE_FRAME: SpriteFrame = Array.from({ length: 24 }, (_, r) => {
  if (r === 8 || r === 23) return '........' + '#'.repeat(16) + '........';
  if (r > 8 && r < 23) return '........#' + '.'.repeat(14) + '#........';
  return '.'.repeat(32);
});

export const EMERGENCY_PET: PetAsset = {
  id: 'emergency',
  name: 'Pet',
  species: 'fallback',
  version: 1,
  frameWidth: 32,
  frameHeight: 24,
  anchor: 'bottom-center',
  bubbleOffset: { dx: 18, dy: -9 },
  states: {
    idle: { fps: 2, loop: true, frames: [EMERGENCY_IDLE_FRAME] },
  },
};

export function mirrorFrameHorizontal(frame: SpriteFrame): SpriteFrame {
  return frame.map((row) => row.split('').reverse().join(''));
}

export function validatePetAsset(raw: unknown): PetAsset {
  return PetAssetSchema.parse(raw);
}

export function resolveStateAnimation(asset: PetAsset, state: PetStateName): PetStateAnimation {
  const direct = asset.states[state];
  if (direct) return direct;

  if (state === 'walk_left' && asset.states.walk_right) {
    return {
      ...asset.states.walk_right,
      frames: asset.states.walk_right.frames.map(mirrorFrameHorizontal),
    };
  }

  for (const candidate of FALLBACK_CHAIN[state]) {
    const found = asset.states[candidate];
    if (found) return found;
  }

  return asset.states.idle ?? EMERGENCY_PET.states.idle!;
}

export async function loadPetAsset(
  petId: PetSpeciesId,
  petsDir: string = join(process.cwd(), 'assets', 'pets')
): Promise<PetAsset> {
  const filePath = join(petsDir, `${petId}.pet.json`);
  const raw = JSON.parse(await readFile(filePath, 'utf8'));
  return validatePetAsset(raw);
}
```

- [ ] **Step 5: Rodar testes para validar Task 3**

Run: `bun test tests/sprite-loader.test.ts`
Expected: PASS (3 tests passing).

- [ ] **Step 6: Commit**

```bash
git add tools/pet-generator/generate_pets.py assets/pets/*.pet.json src/pet-engine/sprite-loader.ts tests/sprite-loader.test.ts
git commit -m "feat: add sprite loader, fallback table, and native coelho/cachorro/gato/galinha pets"
```

---

### Task 4: Framebuffer `48×36`, Overlays Pixelados & Renderizador Half-Block Monocromático

**Files:**
- Create: `src/pet-engine/overlays.ts`
- Create: `src/pet-engine/framebuffer.ts`
- Create: `src/pet-engine/halfblock-renderer.ts`
- Test: `tests/framebuffer.test.ts`
- Test: `tests/halfblock-renderer.test.ts`

- [ ] **Step 1: Escrever os testes de `framebuffer` e `halfblock-renderer`**

Create `tests/framebuffer.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import { EMERGENCY_PET } from '../src/pet-engine/sprite-loader';
import { Framebuffer48x36, LCD_HEIGHT, LCD_WIDTH } from '../src/pet-engine/framebuffer';
import { getOverlayPlacement } from '../src/pet-engine/overlays';

describe('Framebuffer48x36', () => {
  it('draws floor at row y=34 and pet anchored right above it', () => {
    const fb = new Framebuffer48x36();
    fb.composeScene({
      asset: EMERGENCY_PET,
      state: 'idle',
      frameIndex: 0,
      tick: 0,
      walkOffsetX: 8,
    });
    expect(fb.width).toBe(LCD_WIDTH);
    expect(fb.height).toBe(LCD_HEIGHT);
    // Floor at y=34 has alternating active pixels
    expect(fb.getPixel(2, 34)).toBe(true);
    expect(fb.getPixel(3, 34)).toBe(false);
    // Pet bottom row at y = 10 + 23 = 33
    expect(fb.getPixel(16, 33)).toBe(true);
  });

  it('clamps overlays safely inside 48x36 even with extreme bubbleOffset', () => {
    const fb = new Framebuffer48x36();
    const oddAsset = { ...EMERGENCY_PET, bubbleOffset: { dx: 45, dy: -20 } };
    fb.composeScene({
      asset: oddAsset,
      state: 'thinking',
      frameIndex: 0,
      tick: 2,
      walkOffsetX: 16,
    });
    expect(fb.height).toBe(36);
    expect(fb.width).toBe(48);
  });

  it('cycles thinking cloud dots 1 -> 2 -> 3 across ticks', () => {
    const o0 = getOverlayPlacement('thinking', 0, 'dots');
    const o2 = getOverlayPlacement('thinking', 2, 'dots');
    const o4 = getOverlayPlacement('thinking', 4, 'dots');
    expect(o0?.matrix).not.toEqual(o2?.matrix);
    expect(o2?.matrix).not.toEqual(o4?.matrix);
  });
});
```

Create `tests/halfblock-renderer.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import { Framebuffer48x36 } from '../src/pet-engine/framebuffer';
import { renderHalfBlocks } from '../src/pet-engine/halfblock-renderer';

describe('halfblock-renderer', () => {
  it('renders 48x36 into exact 48x18 lines using only Half-Blocks without ANSI color escapes', () => {
    const fb = new Framebuffer48x36();
    fb.setPixel(0, 0, true);
    fb.setPixel(0, 1, true); // -> █
    fb.setPixel(1, 0, true); // -> ▀
    fb.setPixel(2, 1, true); // -> ▄

    const lines = renderHalfBlocks(fb);
    expect(lines).toHaveLength(18);
    for (const line of lines) {
      expect(line).toHaveLength(48);
      expect(line.includes('\x1b')).toBe(false);
    }
    expect(lines[0].startsWith('█▀▄ ')).toBe(true);
  });
});
```

- [ ] **Step 2: Rodar testes para confirmar falha inicial**

Run: `bun test tests/framebuffer.test.ts tests/halfblock-renderer.test.ts`
Expected: FAIL because `overlays.ts`, `framebuffer.ts`, `halfblock-renderer.ts` do not exist yet.

- [ ] **Step 3: Implementar `overlays.ts`, `framebuffer.ts` e `halfblock-renderer.ts`**

Create `src/pet-engine/overlays.ts`:
```ts
import type { PetStateName } from '../contracts/pet';

export type OverlaySubMode = 'dots' | 'idea' | 'none';

export interface OverlayPlacement {
  matrix: string[];
  placement: 'bubble' | 'front_floor';
}

function makeThoughtBubble(dotCount: 1 | 2 | 3): string[] {
  const dots =
    dotCount === 1
      ? '#  ##          #'
      : dotCount === 2
        ? '#  ##  ##      #'
        : '#  ##  ##  ##  #';
  return [
    '   ##########   ',
    ' ##          ## ',
    '#              #',
    dots.padEnd(16, ' ').slice(0, 15) + '#',
    dots.padEnd(16, ' ').slice(0, 15) + '#',
    '#              #',
    ' ##          ## ',
    '   ##########   ',
    '     ##         ',
    '    ##          ',
    '   #            ',
  ];
}

const IDEA_BUBBLE = [
  '   ##########   ',
  ' ##    ##    ## ',
  '#     ####     #',
  '#    ##  ##    #',
  '#     ####     #',
  '#      ##      #',
  ' ##          ## ',
  '   ##########   ',
  '     ##         ',
  '    ##          ',
];

const SLEEP_Z_LOW = [
  '        ',
  '        ',
  ' ####   ',
  '   #    ',
  '  #     ',
  ' ####   ',
];

const SLEEP_Z_HIGH = [
  '   #### ',
  '     #  ',
  '    #   ',
  '   #### ',
  ' ###    ',
  ' ###    ',
];

const HEART_BUBBLE = [
  '  ##  ##  ',
  ' ######## ',
  ' ######## ',
  '  ######  ',
  '   ####   ',
  '    ##    ',
];

const BANG_ONE = [
  '  ##  ',
  '  ##  ',
  '  ##  ',
  '  ##  ',
  '      ',
  '  ##  ',
];

const BANG_TWO = [
  ' ##  ## ',
  ' ##  ## ',
  ' ##  ## ',
  ' ##  ## ',
  '        ',
  ' ##  ## ',
];

const SICK_DIZZY = [
  '  ####  ',
  ' #    # ',
  '   ## # ',
  ' #  #   ',
  '  ##    ',
];

const BOOK_PROP = [
  '########',
  '#  ##  #',
  '#  ##  #',
  '########',
];

const NOTEBOOK_PROP = [
  ' #######',
  ' # ### #',
  ' # ### #',
  '########',
];

const BOWL_PROP = [
  '        ',
  '########',
  ' ###### ',
  '  ####  ',
];

const CUP_PROP = [
  '  ####  ',
  '  #  ## ',
  '  ####  ',
  '  ####  ',
];

const BATH_BUBBLES = [
  ' #   ## ',
  '###  ## ',
  ' #    # ',
  '   ##   ',
];

export function getOverlayPlacement(
  state: PetStateName,
  tick: number,
  subMode: OverlaySubMode = 'dots'
): OverlayPlacement | null {
  if (subMode === 'none') return null;
  if (state === 'thinking') {
    if (subMode === 'idea') return { matrix: IDEA_BUBBLE, placement: 'bubble' };
    const phase = (Math.floor(tick / 2) % 3) + 1;
    return { matrix: makeThoughtBubble(phase as 1 | 2 | 3), placement: 'bubble' };
  }
  if (state === 'sleeping') {
    return { matrix: tick % 4 < 2 ? SLEEP_Z_LOW : SLEEP_Z_HIGH, placement: 'bubble' };
  }
  if (state === 'interacting' || state === 'happy') {
    if (state === 'interacting') return { matrix: HEART_BUBBLE, placement: 'bubble' };
    return null;
  }
  if (state === 'startled') return { matrix: BANG_ONE, placement: 'bubble' };
  if (state === 'surprised') return { matrix: BANG_TWO, placement: 'bubble' };
  if (state === 'sick') return { matrix: SICK_DIZZY, placement: 'bubble' };
  if (state === 'reading') return { matrix: BOOK_PROP, placement: 'front_floor' };
  if (state === 'writing') return { matrix: NOTEBOOK_PROP, placement: 'front_floor' };
  if (state === 'eating') return { matrix: BOWL_PROP, placement: 'front_floor' };
  if (state === 'drinking') return { matrix: CUP_PROP, placement: 'front_floor' };
  if (state === 'bathing') return { matrix: BATH_BUBBLES, placement: 'bubble' };
  return null;
}
```

Create `src/pet-engine/framebuffer.ts`:
```ts
import type { PetAsset, PetStateName, SpriteFrame } from '../contracts/pet';
import { getOverlayPlacement, type OverlaySubMode } from './overlays';
import { resolveStateAnimation } from './sprite-loader';

export const LCD_WIDTH = 48;
export const LCD_HEIGHT = 36;
export const LCD_FLOOR_Y = 34;
export const PET_BASE_Y = 10; // 10 + 24 - 1 = 33 (touches right above floor y=34)

export interface ComposeSceneInput {
  asset: PetAsset;
  state: PetStateName;
  frameIndex: number;
  tick: number;
  walkOffsetX: number;
  subMode?: OverlaySubMode;
}

export class Framebuffer48x36 {
  readonly width = LCD_WIDTH;
  readonly height = LCD_HEIGHT;
  private readonly pixels: Uint8Array = new Uint8Array(LCD_WIDTH * LCD_HEIGHT);

  clear(): void {
    this.pixels.fill(0);
  }

  setPixel(x: number, y: number, on: boolean): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return;
    this.pixels[iy * this.width + ix] = on ? 1 : 0;
  }

  getPixel(x: number, y: number): boolean {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return false;
    return this.pixels[y * this.width + x] === 1;
  }

  drawFloor(): void {
    for (let x = 2; x <= 45; x += 2) {
      this.setPixel(x, LCD_FLOOR_Y, true);
    }
  }

  blitSprite(frame: SpriteFrame, offsetX: number, offsetY: number): void {
    for (let r = 0; r < frame.length; r++) {
      const row = frame[r];
      for (let c = 0; c < row.length; c++) {
        if (row[c] === '#') {
          this.setPixel(offsetX + c, offsetY + r, true);
        }
      }
    }
  }

  blitOverlay(matrix: string[], x: number, y: number): void {
    const h = matrix.length;
    const w = h > 0 ? matrix[0].length : 0;
    const clampedX = Math.max(0, Math.min(this.width - w, Math.round(x)));
    const clampedY = Math.max(0, Math.min(this.height - 2 - h, Math.round(y)));
    for (let r = 0; r < h; r++) {
      const row = matrix[r];
      for (let c = 0; c < row.length; c++) {
        if (row[c] === '#') {
          this.setPixel(clampedX + c, clampedY + r, true);
        }
      }
    }
  }

  composeScene(input: ComposeSceneInput): void {
    this.clear();
    this.drawFloor();

    const anim = resolveStateAnimation(input.asset, input.state);
    const frame = anim.frames[input.frameIndex % anim.frames.length];
    const petX = Math.max(0, Math.min(this.width - 32, Math.round(input.walkOffsetX)));
    this.blitSprite(frame, petX, PET_BASE_Y);

    const hasNativeState = Boolean(input.asset.states[input.state]);
    const overlay = getOverlayPlacement(input.state, input.tick, input.subMode ?? 'dots');
    if (overlay) {
      // Only add front_floor prop overlays when state fell back or for extra visual clarity when idle-based
      if (overlay.placement === 'bubble') {
        const bx = petX + input.asset.bubbleOffset.dx;
        const by = PET_BASE_Y + input.asset.bubbleOffset.dy;
        this.blitOverlay(overlay.matrix, bx, by);
      } else if (!hasNativeState || input.asset.id !== 'snoopy') {
        this.blitOverlay(overlay.matrix, Math.max(0, petX - 2), LCD_FLOOR_Y - overlay.matrix.length);
      }
    }
  }
}
```

Create `src/pet-engine/halfblock-renderer.ts`:
```ts
import type { Framebuffer48x36 } from './framebuffer';

export function renderHalfBlocks(fb: Framebuffer48x36): string[] {
  const lines: string[] = [];
  for (let y = 0; y < fb.height; y += 2) {
    let row = '';
    for (let x = 0; x < fb.width; x++) {
      const top = fb.getPixel(x, y);
      const bot = fb.getPixel(x, y + 1);
      if (top && bot) row += '█';
      else if (top) row += '▀';
      else if (bot) row += '▄';
      else row += ' ';
    }
    lines.push(row);
  }
  return lines;
}
```

- [ ] **Step 4: Rodar testes para validar Task 4**

Run: `bun test tests/framebuffer.test.ts tests/halfblock-renderer.test.ts`
Expected: PASS (4 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/pet-engine/overlays.ts src/pet-engine/framebuffer.ts src/pet-engine/halfblock-renderer.ts tests/framebuffer.test.ts tests/halfblock-renderer.test.ts
git commit -m "feat: add 48x36 LCD framebuffer, pixel overlays, and monochrome half-block renderer"
```

---

### Task 5: `NeedsManager`, `HandoffWriter` & Persistência Atômica (`Storage`)

**Files:**
- Create: `src/pet-engine/needs-manager.ts`
- Create: `src/pet-engine/handoff-writer.ts`
- Create: `src/pet-engine/storage.ts`
- Test: `tests/needs-manager.test.ts`
- Test: `tests/storage.test.ts`

- [ ] **Step 1: Escrever os testes de `needs-manager` e `storage`**

Create `tests/needs-manager.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_CONFIG } from '../src/contracts/config';
import { writeHandoffReport } from '../src/pet-engine/handoff-writer';
import { INITIAL_NEEDS, NeedsManager } from '../src/pet-engine/needs-manager';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('NeedsManager', () => {
  it('decays energy proportionally to workDurationMinutes and triggers energy exhaustion at 0', () => {
    const nm = new NeedsManager({ ...DEFAULT_CONFIG, workDurationMinutes: 100 });
    nm.advanceTime(50, true, false);
    expect(nm.getNeeds().energy).toBeCloseTo(50, 1);
    expect(nm.getPendingExhaustionPrompt('Snoopy')).toBeNull();

    nm.advanceTime(50, true, false);
    expect(nm.getNeeds().energy).toBe(0);
    const prompt = nm.getPendingExhaustionPrompt('Snoopy');
    expect(prompt?.reason).toBe('energy');
  });

  it('feeds hunger proportionally to prompt length and @file attachments', () => {
    const nm = new NeedsManager(DEFAULT_CONFIG, { needs: { ...INITIAL_NEEDS, hunger: 30 } });
    nm.applyCareAction({ type: 'feed', charCount: 20, attachedFiles: 0 });
    expect(nm.getNeeds().hunger).toBe(35); // +5 for short prompt

    nm.applyCareAction({ type: 'feed', charCount: 400, attachedFiles: 1 });
    expect(nm.getNeeds().hunger).toBe(65); // +30 for rich prompt + file
  });

  it('fires token exhaustion prompt once when crossing exhaustionThresholdPct', () => {
    const nm = new NeedsManager({ ...DEFAULT_CONFIG, tokenBudget: 1000, exhaustionThresholdPct: 85 });
    nm.applyAgentEvent({ type: 'token_usage', tokensUsed: 850 });
    const prompt = nm.getPendingExhaustionPrompt('Snoopy');
    expect(prompt?.reason).toBe('tokens');
    expect(prompt?.message).toContain('Snoopy');

    nm.dismissExhaustion('tokens');
    nm.applyAgentEvent({ type: 'token_usage', tokensUsed: 900 });
    expect(nm.getPendingExhaustionPrompt('Snoopy')).toBeNull();
  });

  it('drops health to sick range after 3 consecutive tool_result failures', () => {
    const nm = new NeedsManager(DEFAULT_CONFIG);
    nm.applyAgentEvent({ type: 'tool_result', ok: false });
    nm.applyAgentEvent({ type: 'tool_result', ok: false });
    expect(nm.getConsecutiveErrors()).toBe(2);
    expect(nm.getNeeds().health).toBe(100);

    nm.applyAgentEvent({ type: 'tool_result', ok: false });
    expect(nm.getConsecutiveErrors()).toBe(3);
    expect(nm.getNeeds().health).toBe(80);
    // 3 more drops below 50
    for (let i = 0; i < 3; i++) nm.applyAgentEvent({ type: 'tool_result', ok: false });
    expect(nm.getNeeds().health).toBeLessThan(50);
  });

  it('writes a detailed markdown handoff report in .petcode/handoffs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-handoff-'));
    tempDirs.push(dir);
    const nm = new NeedsManager(DEFAULT_CONFIG);
    const outPath = await writeHandoffReport(dir, {
      petId: 'snoopy',
      petName: 'Snoopy',
      reason: 'tokens',
      needs: nm.getNeeds(),
      workTimer: nm.getWorkTimer(),
      tokens: { used: 170000, budget: 200000, percentUsed: 85, thresholdPct: 85 },
      recentEvents: ['[thinking] Analisando config', '[tool_write] src/config.ts'],
      touchedFiles: ['src/config.ts'],
    });

    const content = readFileSync(outPath, 'utf8');
    expect(content).toContain('# PetCode Handoff');
    expect(content).toContain('Snoopy');
    expect(content).toContain('src/config.ts');
    expect(content).toContain('Próximos Passos para Retomada');
  });
});
```

Create `tests/storage.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_CONFIG } from '../src/contracts/config';
import { PetStorage } from '../src/pet-engine/storage';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('PetStorage', () => {
  it('saves and reloads config and state atomically', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-storage-'));
    tempDirs.push(dir);
    const storage = new PetStorage(dir);

    await storage.saveConfig({ ...DEFAULT_CONFIG, activePet: 'gato', workDurationMinutes: 240 });
    const loaded = await storage.loadConfig();
    expect(loaded.activePet).toBe('gato');
    expect(loaded.workDurationMinutes).toBe(240);
  });

  it('backs up corrupt JSON and falls back cleanly without crashing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-corrupt-'));
    tempDirs.push(dir);
    const storage = new PetStorage(dir);
    await storage.saveConfig(DEFAULT_CONFIG);

    writeFileSync(join(dir, 'config.json'), '{broken json', 'utf8');
    const recovered = await storage.loadConfig();
    expect(recovered).toEqual(DEFAULT_CONFIG);
    const files = readdirSync(dir);
    expect(files.some((f) => f.includes('.corrupt.bak'))).toBe(true);
    expect(existsSync(join(dir, 'config.json'))).toBe(true);
  });
});
```

- [ ] **Step 2: Rodar testes para confirmar falha inicial**

Run: `bun test tests/needs-manager.test.ts tests/storage.test.ts`
Expected: FAIL because `needs-manager.ts`, `handoff-writer.ts`, `storage.ts` do not exist yet.

- [ ] **Step 3: Implementar `needs-manager.ts`, `handoff-writer.ts` e `storage.ts`**

Create `src/pet-engine/needs-manager.ts`:
```ts
import type { PetCodeConfig } from '../contracts/config';
import type { AgentEvent, CareAction } from '../contracts/events';
import type { PetNeeds } from '../contracts/pet';

export interface PersistedNeedsState {
  needs: PetNeeds;
  tokensUsed: number;
  consecutiveErrors: number;
  dismissedTokenAlert: boolean;
  dismissedEnergyAlert: boolean;
}

export const INITIAL_NEEDS: PetNeeds = {
  energy: 100,
  hunger: 85,
  hygiene: 90,
  hydration: 90,
  mood: 80,
  health: 100,
};

function clamp(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n * 100) / 100));
}

export class NeedsManager {
  private config: PetCodeConfig;
  private needs: PetNeeds;
  private tokensUsed = 0;
  private consecutiveErrors = 0;
  private dismissedTokenAlert = false;
  private dismissedEnergyAlert = false;

  constructor(config: PetCodeConfig, initial?: Partial<PersistedNeedsState>) {
    this.config = { ...config };
    this.needs = { ...INITIAL_NEEDS, ...(initial?.needs ?? {}) };
    this.tokensUsed = initial?.tokensUsed ?? 0;
    this.consecutiveErrors = initial?.consecutiveErrors ?? 0;
    this.dismissedTokenAlert = initial?.dismissedTokenAlert ?? false;
    this.dismissedEnergyAlert = initial?.dismissedEnergyAlert ?? false;
  }

  updateConfig(config: PetCodeConfig): void {
    this.config = { ...config };
  }

  advanceTime(minutes: number, isActive: boolean, isSleeping: boolean): void {
    if (minutes <= 0) return;
    if (isSleeping) {
      this.needs.energy = clamp(this.needs.energy + 25 * minutes);
      if (this.needs.energy > 10) this.dismissedEnergyAlert = false;
    } else if (isActive) {
      const rate = 100 / this.config.workDurationMinutes;
      this.needs.energy = clamp(this.needs.energy - rate * minutes);
      this.needs.hunger = clamp(this.needs.hunger - 1.5 * minutes);
      this.needs.hydration = clamp(this.needs.hydration - 1.0 * minutes);
    } else {
      this.needs.hunger = clamp(this.needs.hunger - 0.5 * minutes);
      this.needs.mood = clamp(this.needs.mood - 0.5 * minutes);
    }
  }

  private feedByContext(charCount = 120, attachedFiles = 0): void {
    let delta = 5;
    if (charCount > 300 || attachedFiles > 0) delta = 30;
    else if (charCount >= 80) delta = 15;
    if (attachedFiles > 1) delta = Math.min(45, delta + (attachedFiles - 1) * 8);
    this.needs.hunger = clamp(this.needs.hunger + delta);
  }

  applyCareAction(action: CareAction): void {
    switch (action.type) {
      case 'feed':
        this.feedByContext(action.charCount ?? 150, action.attachedFiles ?? 0);
        break;
      case 'water':
        this.needs.hydration = clamp(this.needs.hydration + 35);
        break;
      case 'bath':
        this.needs.hygiene = 100;
        break;
      case 'play':
        this.needs.mood = clamp(this.needs.mood + 15);
        break;
      case 'pet':
        this.needs.mood = clamp(this.needs.mood + 10);
        break;
      case 'heal':
        this.needs.health = clamp(this.needs.health + 25);
        this.consecutiveErrors = 0;
        break;
      case 'wake':
        if (this.needs.energy <= 0) {
          this.needs.energy = 100;
          this.dismissedEnergyAlert = false;
        }
        break;
      default:
        break;
    }
  }

  applyAgentEvent(event: AgentEvent): void {
    switch (event.type) {
      case 'prompt_submitted':
        this.feedByContext(event.charCount, event.attachedFiles);
        this.needs.hygiene = clamp(this.needs.hygiene - 1.5);
        break;
      case 'token_usage':
        this.tokensUsed = Math.max(0, event.tokensUsed);
        if (event.tokenBudget && event.tokenBudget >= 1000) {
          this.config.tokenBudget = event.tokenBudget;
        }
        break;
      case 'tool_result':
        if (event.ok) {
          this.consecutiveErrors = 0;
        } else {
          this.consecutiveErrors += 1;
          this.needs.hygiene = clamp(this.needs.hygiene - 3);
          this.needs.mood = clamp(this.needs.mood - 2);
          if (this.consecutiveErrors === 3) {
            this.needs.health = clamp(this.needs.health - 20);
          } else if (this.consecutiveErrors > 3) {
            this.needs.health = clamp(this.needs.health - 10);
          }
        }
        break;
      case 'task_done':
        if (event.success) {
          this.consecutiveErrors = 0;
          this.needs.mood = clamp(this.needs.mood + 12);
          this.needs.health = clamp(this.needs.health + 10);
        } else {
          this.needs.mood = clamp(this.needs.mood - 10);
        }
        break;
      case 'critical_error':
        this.needs.mood = clamp(this.needs.mood - 12);
        this.needs.health = clamp(this.needs.health - 15);
        break;
      default:
        break;
    }
  }

  getPendingExhaustionPrompt(petName: string): null | { reason: 'tokens' | 'energy'; message: string } {
    const tokenPct = this.getTokens().percentUsed;
    if (tokenPct >= this.config.exhaustionThresholdPct && !this.dismissedTokenAlert) {
      return {
        reason: 'tokens',
        message: `${petName} está ficando exausto (${tokenPct}% dos tokens usados). Quer que o ${petName} escreva um relatório detalhado para continuar quando se recuperar?`,
      };
    }
    if (this.needs.energy <= 0 && !this.dismissedEnergyAlert) {
      return {
        reason: 'energy',
        message: `${petName} ficou sem energia (fim do expediente). Quer que o ${petName} escreva um relatório detalhado para continuar quando se recuperar?`,
      };
    }
    return null;
  }

  dismissExhaustion(reason: 'tokens' | 'energy'): void {
    if (reason === 'tokens') this.dismissedTokenAlert = true;
    if (reason === 'energy') this.dismissedEnergyAlert = true;
  }

  setSimulatedEnergyPct(pct: number): void {
    this.needs.energy = clamp(pct);
    if (this.needs.energy > 0) this.dismissedEnergyAlert = false;
  }

  getNeeds(): PetNeeds {
    return { ...this.needs };
  }

  getConsecutiveErrors(): number {
    return this.consecutiveErrors;
  }

  getWorkTimer() {
    const remainingMinutes = Math.round((this.needs.energy / 100) * this.config.workDurationMinutes);
    return {
      workDurationMinutes: this.config.workDurationMinutes,
      remainingMinutes,
      percentRemaining: Math.round(this.needs.energy),
    };
  }

  getTokens() {
    const percentUsed = Math.min(100, Math.round((this.tokensUsed / this.config.tokenBudget) * 100));
    return {
      used: this.tokensUsed,
      budget: this.config.tokenBudget,
      percentUsed,
      thresholdPct: this.config.exhaustionThresholdPct,
    };
  }

  serialize(): PersistedNeedsState {
    return {
      needs: { ...this.needs },
      tokensUsed: this.tokensUsed,
      consecutiveErrors: this.consecutiveErrors,
      dismissedTokenAlert: this.dismissedTokenAlert,
      dismissedEnergyAlert: this.dismissedEnergyAlert,
    };
  }
}
```

Create `src/pet-engine/handoff-writer.ts`:
```ts
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PetNeeds, PetSpeciesId } from '../contracts/pet';

export interface HandoffReportInput {
  petId: PetSpeciesId;
  petName: string;
  reason: 'tokens' | 'energy';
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
  recentEvents: string[];
  touchedFiles: string[];
  now?: Date;
}

export async function writeHandoffReport(baseDir: string, input: HandoffReportInput): Promise<string> {
  const handoffDir = join(baseDir, 'handoffs');
  await mkdir(handoffDir, { recursive: true });

  const dt = input.now ?? new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}-${pad(dt.getHours())}${pad(dt.getMinutes())}`;
  const filePath = join(handoffDir, `${stamp}-${input.petId}-handoff.md`);

  const filesSection = input.touchedFiles.length
    ? input.touchedFiles.map((f) => `- \`${f}\``).join('\n')
    : '- Nenhum arquivo modificado nesta sessão.';

  const eventsSection = input.recentEvents.length
    ? input.recentEvents.slice(-15).map((e) => `- ${e}`).join('\n')
    : '- Sessão iniciada sem eventos registrados.';

  const md = `# PetCode Handoff — ${input.petName} (${input.petId})

- **Data/Hora**: ${dt.toISOString()}
- **Motivo da Pausa**: ${input.reason === 'tokens' ? `Exaustão de tokens (${input.tokens.percentUsed}% de ${input.tokens.budget})` : 'Energia do turno encerrada (0%)'}
- **Energia**: ${input.needs.energy}% (${input.workTimer.remainingMinutes} min restantes de ${input.workTimer.workDurationMinutes} min)
- **Fome / Contexto**: ${input.needs.hunger}% | **Higiene**: ${input.needs.hygiene}% | **Hidratação**: ${input.needs.hydration}% | **Humor**: ${input.needs.mood}% | **Saúde**: ${input.needs.health}%

## Arquivos Tocados
${filesSection}

## Últimas Atividades da Sessão
${eventsSection}

## Próximos Passos para Retomada
- [ ] Carregar este arquivo ao retomar com \`/feed\` para nutrir o contexto do ${input.petName}
- [ ] Revisar os últimos arquivos listados acima antes de editar
- [ ] Rodar \`/wake\` (ou iniciar novo turno) após descanso se a energia tiver zerado
`;

  await writeFile(filePath, md, 'utf8');
  return filePath;
}
```

Create `src/pet-engine/storage.ts`:
```ts
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_CONFIG, PetCodeConfigSchema, type PetCodeConfig } from '../contracts/config';
import type { PersistedNeedsState } from './needs-manager';

export class PetStorage {
  constructor(private readonly baseDir: string = join(process.cwd(), '.petcode')) {}

  get rootDir(): string {
    return this.baseDir;
  }

  private async atomicWriteJson(filePath: string, data: unknown): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });
    const tmp = `${filePath}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    await rename(tmp, filePath);
  }

  private async readSafeJson<T>(fileName: string, validate: (v: unknown) => T, fallback: T): Promise<T> {
    const filePath = join(this.baseDir, fileName);
    if (!existsSync(filePath)) return fallback;
    try {
      const raw = JSON.parse(await readFile(filePath, 'utf8'));
      return validate(raw);
    } catch {
      const backup = join(this.baseDir, `${fileName}.${Date.now()}.corrupt.bak`);
      await rename(filePath, backup).catch(() => undefined);
      await this.atomicWriteJson(filePath, fallback).catch(() => undefined);
      return fallback;
    }
  }

  async loadConfig(): Promise<PetCodeConfig> {
    return this.readSafeJson('config.json', (v) => PetCodeConfigSchema.parse(v), { ...DEFAULT_CONFIG });
  }

  async saveConfig(config: PetCodeConfig): Promise<void> {
    await this.atomicWriteJson(join(this.baseDir, 'config.json'), config);
  }

  async loadState(): Promise<Partial<PersistedNeedsState>> {
    return this.readSafeJson<Partial<PersistedNeedsState>>(
      'state.json',
      (v) => (typeof v === 'object' && v !== null ? (v as Partial<PersistedNeedsState>) : {}),
      {}
    );
  }

  async saveState(state: PersistedNeedsState): Promise<void> {
    await this.atomicWriteJson(join(this.baseDir, 'state.json'), state);
  }
}
```

- [ ] **Step 4: Rodar testes para validar Task 5**

Run: `bun test tests/needs-manager.test.ts tests/storage.test.ts`
Expected: PASS (7 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/pet-engine/needs-manager.ts src/pet-engine/handoff-writer.ts src/pet-engine/storage.ts tests/needs-manager.test.ts tests/storage.test.ts
git commit -m "feat: add NeedsManager, WorkTimer, exhaustion handoff writer, and atomic storage"
```

---

### Task 6: `PetStateMachine` (P1–P4 & Autonomia) e Fachada `PetEngine`

**Files:**
- Create: `src/pet-engine/state-machine.ts`
- Create: `src/pet-engine/pet-engine.ts`
- Test: `tests/state-machine.test.ts`
- Test: `tests/pet-engine.test.ts`

- [ ] **Step 1: Escrever testes de `state-machine` e `pet-engine`**

Create `tests/state-machine.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import { INITIAL_NEEDS } from '../src/pet-engine/needs-manager';
import { PetStateMachine } from '../src/pet-engine/state-machine';

describe('PetStateMachine', () => {
  it('enforces priority P1 (sick/sleeping) over P2 (agent) and P3 (care)', () => {
    const sm = new PetStateMachine(10);
    sm.handleAgentEvent({ type: 'thinking_start' }, 1000);
    const thinking = sm.tick(1250, INITIAL_NEEDS, false);
    expect(thinking.state).toBe('thinking');

    const sick = sm.tick(1500, { ...INITIAL_NEEDS, health: 40 }, false);
    expect(sick.state).toBe('sick');

    const exhausted = sm.tick(1750, { ...INITIAL_NEEDS, energy: 0 }, true);
    expect(exhausted.state).toBe('sleeping');
  });

  it('transitions through autonomous idle/walk states after autonomyIdleSeconds', () => {
    const sm = new PetStateMachine(10);
    const seen = new Set<string>();
    for (let t = 0; t <= 40_000; t += 1000) {
      const snap = sm.tick(t, INITIAL_NEEDS, false);
      seen.add(snap.state);
    }
    expect(seen.has('idle')).toBe(true);
    expect(seen.has('walk_right') || seen.has('walk_left')).toBe(true);
  });

  it('returns timed startled state back to idle after 3 seconds', () => {
    const sm = new PetStateMachine(10);
    sm.handleAgentEvent({ type: 'critical_error', message: 'boom' }, 1000);
    expect(sm.tick(2000, INITIAL_NEEDS, false).state).toBe('startled');
    expect(sm.tick(4500, INITIAL_NEEDS, false).state).toBe('idle');
  });
});
```

Create `tests/pet-engine.test.ts`:
```ts
import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PetEngine } from '../src/pet-engine/pet-engine';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('PetEngine', () => {
  it('switches species, reacts to agent thinking/writing, and writes handoff on confirmation', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'petcode-engine-'));
    tempDirs.push(dir);
    let now = 1000;
    const engine = new PetEngine({ storageDir: dir, now: () => now });
    await engine.init();

    await engine.dispatchCareAction({ type: 'switch_pet', petId: 'coelho' });
    expect(engine.getSnapshot().petId).toBe('coelho');

    engine.dispatchAgentEvent({ type: 'thinking_start' });
    expect(engine.getSnapshot().state).toBe('thinking');
    expect(engine.getSnapshot().frameAsciiLines).toHaveLength(18);
    expect(engine.getSnapshot().frameAsciiLines[0]).toHaveLength(48);

    engine.dispatchAgentEvent({ type: 'tool_write', target: 'src/app.ts' });
    expect(engine.getSnapshot().state).toBe('writing');

    engine.dispatchAgentEvent({ type: 'token_usage', tokensUsed: 180_000 });
    const snap = engine.getSnapshot();
    expect(snap.pendingExhaustionPrompt?.reason).toBe('tokens');

    const result = await engine.dispatchCareAction({ type: 'confirm_handoff', accepted: true });
    expect(result.handoffPath).toBeDefined();
    expect(existsSync(result.handoffPath!)).toBe(true);
    expect(engine.getSnapshot().state).toBe('sleeping');

    engine.setSimulatedEnergyPct(0);
    expect(engine.getSnapshot().pendingExhaustionPrompt?.reason).toBe('energy');
  });
});
```

- [ ] **Step 2: Rodar testes para confirmar falha inicial**

Run: `bun test tests/state-machine.test.ts tests/pet-engine.test.ts`
Expected: FAIL because `state-machine.ts` and `pet-engine.ts` do not exist yet.

- [ ] **Step 3: Implementar `state-machine.ts` e `pet-engine.ts`**

Create `src/pet-engine/state-machine.ts`:
```ts
import type { AgentEvent, CareAction } from '../contracts/events';
import type { PetNeeds, PetStateName } from '../contracts/pet';
import type { OverlaySubMode } from './overlays';

interface TimedOverride {
  state: PetStateName;
  subMode: OverlaySubMode;
  untilMs: number;
}

export interface StateMachineOutput {
  state: PetStateName;
  subMode: OverlaySubMode;
  walkOffsetX: number;
  tickCount: number;
}

export class PetStateMachine {
  private agentState: PetStateName | null = null;
  private agentSubMode: OverlaySubMode = 'dots';
  private timedOverride: TimedOverride | null = null;
  private manualSleep = false;
  private lastActivityMs = 0;
  private tickCount = 0;
  private walkX = 8;
  private walkDir: 1 | -1 = 1;

  constructor(private autonomyIdleSeconds: number) {}

  setAutonomyIdleSeconds(seconds: number): void {
    this.autonomyIdleSeconds = seconds;
  }

  handleAgentEvent(event: AgentEvent, nowMs: number): void {
    this.lastActivityMs = nowMs;
    this.manualSleep = false;
    switch (event.type) {
      case 'session_start':
        this.timedOverride = { state: 'waking', subMode: 'none', untilMs: nowMs + 2000 };
        this.agentState = null;
        break;
      case 'thinking_start':
        this.agentState = 'thinking';
        this.agentSubMode = 'dots';
        break;
      case 'thinking_idea':
        this.timedOverride = { state: 'thinking', subMode: 'idea', untilMs: nowMs + 1500 };
        break;
      case 'tool_read':
        this.agentState = 'reading';
        this.agentSubMode = 'dots';
        break;
      case 'tool_write':
        this.agentState = 'writing';
        this.agentSubMode = 'dots';
        break;
      case 'tool_exec':
        this.agentState = 'exercising';
        this.agentSubMode = 'dots';
        break;
      case 'task_done':
        this.agentState = null;
        this.timedOverride = {
          state: event.success ? 'happy' : 'sad',
          subMode: 'dots',
          untilMs: nowMs + 3000,
        };
        break;
      case 'critical_error':
        this.agentState = null;
        this.timedOverride = { state: 'startled', subMode: 'dots', untilMs: nowMs + 3000 };
        break;
      default:
        break;
    }
  }

  handleCareAction(action: CareAction, nowMs: number): void {
    this.lastActivityMs = nowMs;
    switch (action.type) {
      case 'feed':
        this.manualSleep = false;
        this.timedOverride = { state: 'eating', subMode: 'dots', untilMs: nowMs + 3000 };
        break;
      case 'water':
        this.manualSleep = false;
        this.timedOverride = { state: 'drinking', subMode: 'dots', untilMs: nowMs + 3000 };
        break;
      case 'bath':
        this.manualSleep = false;
        this.timedOverride = { state: 'bathing', subMode: 'dots', untilMs: nowMs + 3000 };
        break;
      case 'play':
        this.manualSleep = false;
        this.timedOverride = { state: 'playing', subMode: 'dots', untilMs: nowMs + 4000 };
        break;
      case 'pet':
        this.manualSleep = false;
        this.timedOverride = { state: 'interacting', subMode: 'dots', untilMs: nowMs + 3000 };
        break;
      case 'sleep':
        this.agentState = null;
        this.timedOverride = null;
        this.manualSleep = true;
        break;
      case 'wake':
        this.manualSleep = false;
        this.timedOverride = { state: 'waking', subMode: 'none', untilMs: nowMs + 2000 };
        break;
      case 'heal':
        this.manualSleep = false;
        this.timedOverride = { state: 'happy', subMode: 'dots', untilMs: nowMs + 2000 };
        break;
      case 'confirm_handoff':
        if (action.accepted) {
          this.agentState = null;
          this.manualSleep = true;
        }
        break;
      default:
        break;
    }
  }

  tick(nowMs: number, needs: PetNeeds, confirmedSleepByExhaustion: boolean): StateMachineOutput {
    this.tickCount += 1;

    if (this.timedOverride && nowMs >= this.timedOverride.untilMs) {
      this.timedOverride = null;
    }

    // P1: Critical / Blocking
    if (confirmedSleepByExhaustion || this.manualSleep || needs.energy <= 0) {
      return { state: 'sleeping', subMode: 'dots', walkOffsetX: 8, tickCount: this.tickCount };
    }
    if (this.timedOverride?.state === 'startled') {
      return { state: 'startled', subMode: 'dots', walkOffsetX: 8, tickCount: this.tickCount };
    }
    if (needs.health < 50) {
      return { state: 'sick', subMode: 'dots', walkOffsetX: 8, tickCount: this.tickCount };
    }

    // P2 & P3: Active timed override or active agent state
    if (this.timedOverride) {
      return {
        state: this.timedOverride.state,
        subMode: this.timedOverride.subMode,
        walkOffsetX: 8,
        tickCount: this.tickCount,
      };
    }
    if (this.agentState) {
      return {
        state: this.agentState,
        subMode: this.agentSubMode,
        walkOffsetX: 8,
        tickCount: this.tickCount,
      };
    }

    // P4: Autonomous idle scheduler
    const idleElapsedSec = (nowMs - this.lastActivityMs) / 1000;
    if (idleElapsedSec >= this.autonomyIdleSeconds) {
      const cycle = Math.floor((idleElapsedSec - this.autonomyIdleSeconds) / 4) % 4;
      if (cycle === 1 || cycle === 2) {
        this.walkX += this.walkDir;
        if (this.walkX >= 15) {
          this.walkX = 15;
          this.walkDir = -1;
        } else if (this.walkX <= 1) {
          this.walkX = 1;
          this.walkDir = 1;
        }
        return {
          state: this.walkDir === 1 ? 'walk_right' : 'walk_left',
          subMode: 'none',
          walkOffsetX: this.walkX,
          tickCount: this.tickCount,
        };
      }
      if (cycle === 3 && (needs.hunger < 25 || needs.hydration < 25 || needs.mood < 25)) {
        return { state: 'sad', subMode: 'none', walkOffsetX: 8, tickCount: this.tickCount };
      }
      if (cycle === 3 && needs.mood >= 75) {
        return { state: 'exercising', subMode: 'none', walkOffsetX: 8, tickCount: this.tickCount };
      }
    }

    this.walkX = 8;
    return { state: 'idle', subMode: 'none', walkOffsetX: 8, tickCount: this.tickCount };
  }
}
```

Create `src/pet-engine/pet-engine.ts`:
```ts
import { join } from 'node:path';
import type { PetCodeConfig } from '../contracts/config';
import type { AgentEvent, CareAction, PetSnapshot } from '../contracts/events';
import type { PetAsset, PetSpeciesId, PetStateName } from '../contracts/pet';
import { Framebuffer48x36 } from './framebuffer';
import { renderHalfBlocks } from './halfblock-renderer';
import { writeHandoffReport } from './handoff-writer';
import { NeedsManager } from './needs-manager';
import { EMERGENCY_PET, loadPetAsset, resolveStateAnimation } from './sprite-loader';
import { PetStateMachine } from './state-machine';
import { PetStorage } from './storage';

const STATE_LABELS: Record<PetStateName, string> = {
  idle: 'Parado',
  walk_right: 'Passeando ->',
  walk_left: '<- Passeando',
  happy: 'Feliz',
  thinking: 'Pensando...',
  reading: 'Lendo arquivo',
  writing: 'Escrevendo',
  eating: 'Comendo',
  drinking: 'Bebendo água',
  sleeping: 'Dormindo (zZ)',
  waking: 'Acordando',
  bathing: 'Tomando banho',
  playing: 'Brincando',
  exercising: 'Exercitando',
  sick: 'Doente',
  sad: 'Triste',
  startled: 'Assustado!',
  surprised: 'Surpreso!!',
  interacting: 'Carinho (♡)',
};

export interface PetEngineOptions {
  petsDir?: string;
  storageDir?: string;
  now?: () => number;
}

export class PetEngine {
  private readonly petsDir: string;
  private readonly storage: PetStorage;
  private readonly now: () => number;
  private readonly fb = new Framebuffer48x36();
  private readonly assets = new Map<PetSpeciesId, PetAsset>();

  private config!: PetCodeConfig;
  private needs!: NeedsManager;
  private stateMachine!: PetStateMachine;
  private activeAsset: PetAsset = EMERGENCY_PET;
  private currentFrameIndex = 0;
  private lastTickMs = 0;
  private confirmedSleepByExhaustion = false;
  private recentEvents: string[] = [];
  private touchedFiles = new Set<string>();
  private listeners = new Set<(snap: PetSnapshot) => void>();

  constructor(options: PetEngineOptions = {}) {
    this.petsDir = options.petsDir ?? join(process.cwd(), 'assets', 'pets');
    this.storage = new PetStorage(options.storageDir);
    this.now = options.now ?? (() => Date.now());
  }

  async init(): Promise<void> {
    this.config = await this.storage.loadConfig();
    const savedState = await this.storage.loadState();
    this.needs = new NeedsManager(this.config, savedState);
    this.stateMachine = new PetStateMachine(this.config.autonomyIdleSeconds);
    this.lastTickMs = this.now();
    await this.switchPetAsset(this.config.activePet);
  }

  private async switchPetAsset(petId: PetSpeciesId): Promise<void> {
    if (!this.assets.has(petId)) {
      try {
        this.assets.set(petId, await loadPetAsset(petId, this.petsDir));
      } catch {
        if (petId !== 'snoopy') {
          try {
            this.assets.set('snoopy', await loadPetAsset('snoopy', this.petsDir));
            this.activeAsset = this.assets.get('snoopy') ?? EMERGENCY_PET;
            return;
          } catch {
            this.activeAsset = EMERGENCY_PET;
            return;
          }
        }
        this.activeAsset = EMERGENCY_PET;
        return;
      }
    }
    this.activeAsset = this.assets.get(petId) ?? EMERGENCY_PET;
  }

  subscribe(listener: (snap: PetSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const l of this.listeners) l(snap);
  }

  dispatchAgentEvent(event: AgentEvent): void {
    const t = this.now();
    this.needs.applyAgentEvent(event);
    this.stateMachine.handleAgentEvent(event, t);
    this.confirmedSleepByExhaustion = false;
    if (event.type === 'tool_read' || event.type === 'tool_write') {
      this.touchedFiles.add(event.target);
    }
    this.recentEvents.push(`[${event.type}] ${JSON.stringify(event)}`);
    if (this.recentEvents.length > 40) this.recentEvents.shift();
    this.emit();
  }

  async dispatchCareAction(action: CareAction): Promise<{ handoffPath?: string; message?: string }> {
    const t = this.now();
    if (action.type === 'switch_pet') {
      this.config.activePet = action.petId;
      this.currentFrameIndex = 0;
      await this.switchPetAsset(action.petId);
      await this.storage.saveConfig(this.config);
      this.emit();
      return { message: `Pet alterado para ${this.activeAsset.name}.` };
    }

    if (action.type === 'update_config') {
      this.config = { ...this.config, ...action.patch };
      this.needs.updateConfig(this.config);
      this.stateMachine.setAutonomyIdleSeconds(this.config.autonomyIdleSeconds);
      await this.storage.saveConfig(this.config);
      this.emit();
      return { message: 'Configuração atualizada.' };
    }

    if (action.type === 'confirm_handoff') {
      const pending = this.needs.getPendingExhaustionPrompt(this.activeAsset.name);
      const reason = pending?.reason ?? 'tokens';
      if (action.accepted) {
        const handoffPath = await writeHandoffReport(this.storage.rootDir, {
          petId: this.config.activePet,
          petName: this.activeAsset.name,
          reason,
          needs: this.needs.getNeeds(),
          workTimer: this.needs.getWorkTimer(),
          tokens: this.needs.getTokens(),
          recentEvents: this.recentEvents,
          touchedFiles: [...this.touchedFiles],
          now: new Date(t),
        });
        this.needs.dismissExhaustion(reason);
        this.confirmedSleepByExhaustion = true;
        this.stateMachine.handleCareAction(action, t);
        await this.flush();
        this.emit();
        return { handoffPath, message: `Relatório salvo em ${handoffPath}` };
      }
      this.needs.dismissExhaustion(reason);
      this.emit();
      return { message: 'Alerta dispensado.' };
    }

    if (action.type === 'wake') {
      this.confirmedSleepByExhaustion = false;
    }

    this.needs.applyCareAction(action);
    this.stateMachine.handleCareAction(action, t);
    this.emit();
    return {};
  }

  tick(): PetSnapshot {
    const t = this.now();
    const dtMinutes = Math.max(0, (t - this.lastTickMs) / 60_000);
    this.lastTickMs = t;

    const preliminary = this.stateMachine.tick(t, this.needs.getNeeds(), this.confirmedSleepByExhaustion);
    const isSleeping = preliminary.state === 'sleeping';
    const isActive = !['idle', 'walk_left', 'walk_right', 'sleeping'].includes(preliminary.state);
    this.needs.advanceTime(dtMinutes, isActive, isSleeping);

    const anim = resolveStateAnimation(this.activeAsset, preliminary.state);
    const frameDiv = Math.max(1, Math.round(4 / anim.fps));
    if (preliminary.tickCount % frameDiv === 0) {
      this.currentFrameIndex = anim.loop
        ? (this.currentFrameIndex + 1) % anim.frames.length
        : Math.min(this.currentFrameIndex + 1, anim.frames.length - 1);
    }

    const snap = this.buildSnapshot(preliminary.state, preliminary.walkOffsetX, preliminary.tickCount, preliminary.subMode);
    for (const l of this.listeners) l(snap);
    return snap;
  }

  setSimulatedEnergyPct(pct: number): void {
    this.needs.setSimulatedEnergyPct(pct);
    if (pct > 0) this.confirmedSleepByExhaustion = false;
    this.emit();
  }

  getSnapshot(): PetSnapshot {
    const out = this.stateMachine.tick(this.now(), this.needs.getNeeds(), this.confirmedSleepByExhaustion);
    return this.buildSnapshot(out.state, out.walkOffsetX, out.tickCount, out.subMode);
  }

  private buildSnapshot(
    state: PetStateName,
    walkOffsetX: number,
    tickCount: number,
    subMode: 'dots' | 'idea' | 'none'
  ): PetSnapshot {
    this.fb.composeScene({
      asset: this.activeAsset,
      state,
      frameIndex: this.currentFrameIndex,
      tick: tickCount,
      walkOffsetX,
      subMode,
    });
    return {
      petId: this.config.activePet,
      petName: this.activeAsset.name,
      state,
      stateLabel: STATE_LABELS[state],
      frameAsciiLines: renderHalfBlocks(this.fb),
      needs: this.needs.getNeeds(),
      workTimer: this.needs.getWorkTimer(),
      tokens: this.needs.getTokens(),
      pendingExhaustionPrompt: this.needs.getPendingExhaustionPrompt(this.activeAsset.name),
    };
  }

  async flush(): Promise<void> {
    await this.storage.saveConfig(this.config);
    await this.storage.saveState(this.needs.serialize());
  }
}
```

- [ ] **Step 4: Rodar testes para validar Task 6**

Run: `bun test tests/state-machine.test.ts tests/pet-engine.test.ts`
Expected: PASS (4 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/pet-engine/state-machine.ts src/pet-engine/pet-engine.ts tests/state-machine.test.ts tests/pet-engine.test.ts
git commit -m "feat: add PetStateMachine with P1-P4 priorities and PetEngine facade"
```

---

### Task 7: Parser de Comandos & Simulador de Eventos Agênticos

**Files:**
- Create: `src/tui/command-parser.ts`
- Create: `src/simulator/agent-simulator.ts`
- Test: `tests/command-parser.test.ts`
- Test: `tests/simulator.test.ts`

- [ ] **Step 1: Escrever os testes de `command-parser` e `agent-simulator`**

Create `tests/command-parser.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import { parseCommandInput } from '../src/tui/command-parser';

describe('command-parser', () => {
  it('parses /feed with text and @file references', () => {
    const cmd = parseCommandInput('/feed revisar @src/app.ts e @package.json');
    expect(cmd.kind).toBe('care');
    if (cmd.kind === 'care' && cmd.action.type === 'feed') {
      expect(cmd.action.attachedFiles).toBe(2);
      expect(cmd.action.charCount).toBeGreaterThan(20);
    }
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
});
```

Create `tests/simulator.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import type { AgentEvent } from '../src/contracts/events';
import { runSimCommand } from '../src/simulator/agent-simulator';

describe('agent-simulator', () => {
  it('emits expected AgentEvents for thinking, read, write, error, and tokens', async () => {
    const events: AgentEvent[] = [];
    const logs: string[] = [];

    await runSimCommand('read', ['src/a.ts'], {
      emitEvent: (e) => events.push(e),
      log: (m) => logs.push(m),
      tokenBudget: 200_000,
    });
    await runSimCommand('tokens', ['90'], {
      emitEvent: (e) => events.push(e),
      log: (m) => logs.push(m),
      tokenBudget: 200_000,
    });

    expect(events[0]).toEqual({ type: 'tool_read', target: 'src/a.ts' });
    expect(events[1]).toEqual({ type: 'token_usage', tokensUsed: 180_000 });
    expect(logs.length).toBe(2);
  });
});
```

- [ ] **Step 2: Rodar testes para confirmar falha inicial**

Run: `bun test tests/command-parser.test.ts tests/simulator.test.ts`
Expected: FAIL because `command-parser.ts` and `agent-simulator.ts` do not exist yet.

- [ ] **Step 3: Implementar `command-parser.ts` e `agent-simulator.ts`**

Create `src/tui/command-parser.ts`:
```ts
import type { PetCodeConfig } from '../contracts/config';
import type { CareAction } from '../contracts/events';
import { PET_SPECIES, type PetSpeciesId } from '../contracts/pet';

export type ParsedCommand =
  | { kind: 'care'; action: CareAction }
  | { kind: 'sim'; subcommand: string; args: string[] }
  | { kind: 'meta'; command: 'help' | 'quit' | 'status' }
  | { kind: 'error'; message: string }
  | { kind: 'prompt'; text: string; charCount: number; attachedFiles: number };

function countAttachedFiles(text: string): number {
  return (text.match(/@\S+/g) ?? []).length;
}

export function parseCommandInput(raw: string): ParsedCommand {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: 'error', message: 'Digite um comando ou prompt.' };

  if (!trimmed.startsWith('/')) {
    return {
      kind: 'prompt',
      text: trimmed,
      charCount: trimmed.length,
      attachedFiles: countAttachedFiles(trimmed),
    };
  }

  const [head, ...rest] = trimmed.split(/\s+/);
  const body = rest.join(' ');

  switch (head) {
    case '/feed':
      return {
        kind: 'care',
        action: { type: 'feed', charCount: body.length, attachedFiles: countAttachedFiles(body), label: body },
      };
    case '/water':
      return { kind: 'care', action: { type: 'water' } };
    case '/bath':
      return { kind: 'care', action: { type: 'bath' } };
    case '/play':
      return { kind: 'care', action: { type: 'play' } };
    case '/pet':
      return { kind: 'care', action: { type: 'pet' } };
    case '/sleep':
      return { kind: 'care', action: { type: 'sleep' } };
    case '/wake':
      return { kind: 'care', action: { type: 'wake' } };
    case '/heal':
      return { kind: 'care', action: { type: 'heal' } };
    case '/help':
      return { kind: 'meta', command: 'help' };
    case '/quit':
    case '/exit':
      return { kind: 'meta', command: 'quit' };
    case '/status':
      return { kind: 'meta', command: 'status' };
    case '/switch-pet': {
      const target = rest[0] as PetSpeciesId | undefined;
      if (!target || !PET_SPECIES.includes(target)) {
        return { kind: 'error', message: `Use: /switch-pet <${PET_SPECIES.join('|')}>` };
      }
      return { kind: 'care', action: { type: 'switch_pet', petId: target } };
    }
    case '/config': {
      const patch: Partial<PetCodeConfig> = {};
      for (const token of rest) {
        const [k, v] = token.split('=');
        const num = Number(v);
        if (!Number.isFinite(num)) continue;
        if (k === 'workHours' && num > 0) patch.workDurationMinutes = Math.round(num * 60);
        if (k === 'workMinutes' && num > 0) patch.workDurationMinutes = Math.round(num);
        if (k === 'tokenBudget' && num >= 1000) patch.tokenBudget = Math.round(num);
        if (k === 'exhaustionPct' && num >= 10 && num <= 99) patch.exhaustionThresholdPct = Math.round(num);
      }
      if (Object.keys(patch).length === 0) {
        return { kind: 'error', message: 'Use: /config workHours=8 tokenBudget=200000 exhaustionPct=85' };
      }
      return { kind: 'care', action: { type: 'update_config', patch } };
    }
    case '/sim': {
      const sub = rest[0];
      if (!sub) return { kind: 'error', message: 'Use: /sim <thinking|read|write|exec|error|tokens|energy|workflow>' };
      return { kind: 'sim', subcommand: sub, args: rest.slice(1) };
    }
    default:
      return { kind: 'error', message: `Comando desconhecido: ${head}. Digite /help.` };
  }
}
```

Create `src/simulator/agent-simulator.ts`:
```ts
import type { AgentEvent } from '../contracts/events';

export interface SimContext {
  emitEvent: (event: AgentEvent) => void;
  log: (message: string) => void;
  tokenBudget: number;
  setEnergyPct?: (pct: number) => void;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runSimCommand(subcommand: string, args: string[], ctx: SimContext): Promise<void> {
  switch (subcommand) {
    case 'thinking':
      ctx.emitEvent({ type: 'thinking_start', detail: 'Analisando codebase...' });
      ctx.log('[sim] Agente entrou em thinking (nuvem ...)');
      break;
    case 'idea':
      ctx.emitEvent({ type: 'thinking_idea' });
      ctx.log('[sim] Ideia encontrada!');
      break;
    case 'read': {
      const target = args[0] ?? 'src/index.ts';
      ctx.emitEvent({ type: 'tool_read', target });
      ctx.log(`[sim] Lendo ${target}`);
      break;
    }
    case 'write': {
      const target = args[0] ?? 'src/app.ts';
      ctx.emitEvent({ type: 'tool_write', target });
      ctx.log(`[sim] Escrevendo em ${target}`);
      break;
    }
    case 'exec': {
      const command = args.join(' ') || 'bun test';
      ctx.emitEvent({ type: 'tool_exec', command });
      ctx.log(`[sim] Executando: ${command}`);
      break;
    }
    case 'error':
      ctx.emitEvent({ type: 'tool_result', ok: false, summary: 'Falha simulada' });
      ctx.log('[sim] Erro de ferramenta simulado (3 seguidos -> doente)');
      break;
    case 'done':
      ctx.emitEvent({ type: 'task_done', success: true, summary: 'Tarefa concluída!' });
      ctx.log('[sim] Tarefa finalizada com sucesso.');
      break;
    case 'tokens': {
      const pct = Math.max(0, Math.min(100, Number(args[0] ?? 85)));
      const used = Math.round((pct / 100) * ctx.tokenBudget);
      ctx.emitEvent({ type: 'token_usage', tokensUsed: used });
      ctx.log(`[sim] Tokens ajustados para ${pct}% (${used}/${ctx.tokenBudget})`);
      break;
    }
    case 'energy': {
      const pct = Math.max(0, Math.min(100, Number(args[0] ?? 0)));
      ctx.setEnergyPct?.(pct);
      ctx.log(`[sim] Energia ajustada para ${pct}%`);
      break;
    }
    case 'workflow':
      ctx.log('[sim] Iniciando fluxo completo simulado...');
      ctx.emitEvent({ type: 'thinking_start' });
      await wait(1200);
      ctx.emitEvent({ type: 'tool_read', target: 'src/contracts/pet.ts' });
      await wait(1200);
      ctx.emitEvent({ type: 'tool_write', target: 'src/pet-engine/pet-engine.ts' });
      await wait(1200);
      ctx.emitEvent({ type: 'tool_exec', command: 'bun test' });
      await wait(1000);
      ctx.emitEvent({ type: 'task_done', success: true });
      ctx.log('[sim] Fluxo completo finalizado!');
      break;
    default:
      ctx.log(`[sim] Subcomando desconhecido: ${subcommand}`);
  }
}
```

- [ ] **Step 4: Rodar testes para validar Task 7**

Run: `bun test tests/command-parser.test.ts tests/simulator.test.ts`
Expected: PASS (4 tests passing).

- [ ] **Step 5: Commit**

```bash
git add src/tui/command-parser.ts src/simulator/agent-simulator.ts tests/command-parser.test.ts tests/simulator.test.ts
git commit -m "feat: add slash command parser and Subproject 1 agent event simulator"
```

---

### Task 8: Ink TUI Layout A (`src/tui/`), CLI Entry & Verificação Completa

**Files:**
- Create: `src/tui/layout.ts`
- Create: `src/tui/components/StatusBars.tsx`
- Create: `src/tui/components/PetSidebar.tsx`
- Create: `src/tui/components/TopDock.tsx`
- Create: `src/tui/components/ExhaustionBanner.tsx`
- Create: `src/tui/components/EventStream.tsx`
- Create: `src/tui/components/CommandInput.tsx`
- Create: `src/tui/App.tsx`
- Create: `src/index.ts`
- Test: `tests/tui-layout.test.tsx`

- [ ] **Step 1: Escrever teste de responsividade e renderização Ink (`tests/tui-layout.test.tsx`)**

```tsx
import { describe, expect, it } from 'bun:test';
import { render } from 'ink-testing-library';
import React from 'react';
import { PetSidebar } from '../src/tui/components/PetSidebar';
import { ExhaustionBanner } from '../src/tui/components/ExhaustionBanner';
import { getLayoutMode } from '../src/tui/layout';
import type { PetSnapshot } from '../src/contracts/events';

const mockSnap: PetSnapshot = {
  petId: 'snoopy',
  petName: 'Snoopy',
  state: 'thinking',
  stateLabel: 'Pensando...',
  frameAsciiLines: Array.from({ length: 18 }, () => ' '.repeat(48)),
  needs: { energy: 80, hunger: 75, hygiene: 90, hydration: 85, mood: 88, health: 100 },
  workTimer: { workDurationMinutes: 480, remainingMinutes: 384, percentRemaining: 80 },
  tokens: { used: 40000, budget: 200000, percentUsed: 20, thresholdPct: 85 },
  pendingExhaustionPrompt: null,
};

describe('TUI Layout A', () => {
  it('switches breakpoints cleanly at 105 and 60 columns', () => {
    expect(getLayoutMode(120)).toBe('sidebar');
    expect(getLayoutMode(105)).toBe('sidebar');
    expect(getLayoutMode(104)).toBe('topdock');
    expect(getLayoutMode(60)).toBe('topdock');
    expect(getLayoutMode(59)).toBe('compact');
  });

  it('renders PetSidebar with pet name, state label, and status bars', () => {
    const { lastFrame } = render(<PetSidebar snapshot={mockSnap} />);
    const out = lastFrame() ?? '';
    expect(out).toContain('SNOOPY');
    expect(out).toContain('Pensando...');
    expect(out).toContain('ENERGIA');
    expect(out).toContain('TOKENS');
  });

  it('renders ExhaustionBanner prompt when pending', () => {
    const { lastFrame } = render(
      <ExhaustionBanner message="Snoopy está ficando exausto. Gerar relatório?" />
    );
    const out = lastFrame() ?? '';
    expect(out).toContain('Snoopy está ficando exausto');
    expect(out).toContain('[S/n]');
  });
});
```

- [ ] **Step 2: Rodar teste para confirmar falha inicial**

Run: `bun test tests/tui-layout.test.tsx`
Expected: FAIL because `layout.ts` and Ink components do not exist yet.

- [ ] **Step 3: Implementar `layout.ts`, componentes Ink, `App.tsx` e `src/index.ts`**

Create `src/tui/layout.ts`:
```ts
export type LayoutMode = 'sidebar' | 'topdock' | 'compact';

export function getLayoutMode(columns: number): LayoutMode {
  if (columns >= 105) return 'sidebar';
  if (columns >= 60) return 'topdock';
  return 'compact';
}

export function formatBar(pct: number, width = 10): string {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const filled = Math.round((clamped / 100) * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

export function formatMinutes(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}h${String(m).padStart(2, '0')}`;
}
```

Create `src/tui/components/StatusBars.tsx`:
```tsx
import { Box, Text } from 'ink';
import React from 'react';
import type { PetSnapshot } from '../../contracts/events';
import { formatBar, formatMinutes } from '../layout';

export const StatusBars: React.FC<{ snapshot: PetSnapshot }> = React.memo(({ snapshot }) => {
  const { needs, workTimer, tokens } = snapshot;
  return (
    <Box flexDirection="column">
      <Text>
        ENERGIA [{formatBar(needs.energy)}] {String(Math.round(needs.energy)).padStart(3)}% ({formatMinutes(workTimer.remainingMinutes)})
      </Text>
      <Text>
        FOME    [{formatBar(needs.hunger)}] {String(Math.round(needs.hunger)).padStart(3)}%   HUMOR  [{formatBar(needs.mood, 6)}] {String(Math.round(needs.mood)).padStart(3)}%
      </Text>
      <Text>
        HIGIENE [{formatBar(needs.hygiene)}] {String(Math.round(needs.hygiene)).padStart(3)}%   SAUDE  [{formatBar(needs.health, 6)}] {String(Math.round(needs.health)).padStart(3)}%
      </Text>
      <Text>
        HIDRAT  [{formatBar(needs.hydration)}] {String(Math.round(needs.hydration)).padStart(3)}%   TOKENS [{formatBar(tokens.percentUsed, 6)}] {String(tokens.percentUsed).padStart(3)}%
      </Text>
    </Box>
  );
});
```

Create `src/tui/components/PetSidebar.tsx`:
```tsx
import { Box, Text } from 'ink';
import React from 'react';
import type { PetSnapshot } from '../../contracts/events';
import { StatusBars } from './StatusBars';

export const PetSidebar: React.FC<{ snapshot: PetSnapshot }> = React.memo(({ snapshot }) => {
  return (
    <Box flexDirection="column" width={52} borderStyle="single" paddingX={1}>
      <Text bold>
        PET: {snapshot.petName.toUpperCase()} [{snapshot.stateLabel}]
      </Text>
      <Box flexDirection="column" marginY={1}>
        {snapshot.frameAsciiLines.map((line, i) => (
          <Text key={i}>{line}</Text>
        ))}
      </Box>
      <StatusBars snapshot={snapshot} />
      <Box marginTop={1}>
        <Text dimColor>/feed /water /bath /play /pet /sleep /config /sim</Text>
      </Box>
    </Box>
  );
});
```

Create `src/tui/components/TopDock.tsx`:
```tsx
import { Box, Text } from 'ink';
import React from 'react';
import type { PetSnapshot } from '../../contracts/events';
import { StatusBars } from './StatusBars';

export const TopDock: React.FC<{ snapshot: PetSnapshot }> = React.memo(({ snapshot }) => {
  return (
    <Box flexDirection="column" borderStyle="single" paddingX={1}>
      <Text bold>
        PET: {snapshot.petName.toUpperCase()} [{snapshot.stateLabel}]
      </Text>
      <Box flexDirection="column">
        {snapshot.frameAsciiLines.map((line, i) => (
          <Text key={i}>{line}</Text>
        ))}
      </Box>
      <StatusBars snapshot={snapshot} />
    </Box>
  );
});
```

Create `src/tui/components/ExhaustionBanner.tsx`:
```tsx
import { Box, Text } from 'ink';
import React from 'react';

export const ExhaustionBanner: React.FC<{ message: string }> = ({ message }) => (
  <Box borderStyle="single" paddingX={1} marginBottom={1}>
    <Text bold>{message} [S/n]</Text>
  </Box>
);
```

Create `src/tui/components/EventStream.tsx`:
```tsx
import { Box, Text } from 'ink';
import React from 'react';

export const EventStream: React.FC<{ logs: string[] }> = ({ logs }) => {
  const visible = logs.slice(-18);
  return (
    <Box flexDirection="column" flexGrow={1} paddingX={1}>
      {visible.map((entry, idx) => (
        <Text key={idx} wrap="wrap">
          {entry}
        </Text>
      ))}
    </Box>
  );
};
```

Create `src/tui/components/CommandInput.tsx`:
```tsx
import { Box, Text, useInput } from 'ink';
import React, { useState } from 'react';

export interface CommandInputProps {
  placeholder?: string;
  onSubmit: (value: string) => void;
}

export const CommandInput: React.FC<CommandInputProps> = ({ placeholder = 'Digite /help ou prompt...', onSubmit }) => {
  const [value, setValue] = useState('');

  useInput((input, key) => {
    if (key.return) {
      const current = value;
      setValue('');
      onSubmit(current);
      return;
    }
    if (key.backspace || key.delete) {
      setValue((prev) => prev.slice(0, -1));
      return;
    }
    if (!key.ctrl && !key.meta && input) {
      setValue((prev) => prev + input);
    }
  });

  return (
    <Box borderStyle="single" paddingX={1}>
      <Text>&gt; {value || placeholder}</Text>
    </Box>
  );
};
```

Create `src/tui/App.tsx`:
```tsx
import { Box, Text, useApp, useStdout } from 'ink';
import React, { useEffect, useState } from 'react';
import type { PetSnapshot } from '../contracts/events';
import type { PetEngine } from '../pet-engine/pet-engine';
import { runSimCommand } from '../simulator/agent-simulator';
import { parseCommandInput } from './command-parser';
import { CommandInput } from './components/CommandInput';
import { EventStream } from './components/EventStream';
import { ExhaustionBanner } from './components/ExhaustionBanner';
import { PetSidebar } from './components/PetSidebar';
import { TopDock } from './components/TopDock';
import { getLayoutMode } from './layout';

export const App: React.FC<{ engine: PetEngine }> = ({ engine }) => {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const [cols, setCols] = useState(stdout.columns || 120);
  const [snapshot, setSnapshot] = useState<PetSnapshot>(() => engine.getSnapshot());
  const [logs, setLogs] = useState<string[]>([
    'PetCode iniciado (Subprojeto 1 — Simulador local). Digite /help para comandos.',
  ]);

  const appendLog = (msg: string) => setLogs((prev) => [...prev.slice(-100), msg]);

  useEffect(() => {
    const onResize = () => setCols(stdout.columns || 120);
    stdout.on('resize', onResize);
    const timer = setInterval(() => {
      setSnapshot(engine.tick());
    }, 250);
    const unsub = engine.subscribe((next) => setSnapshot(next));
    return () => {
      stdout.off('resize', onResize);
      clearInterval(timer);
      unsub();
    };
  }, [engine, stdout]);

  const handleSubmit = async (raw: string) => {
    if (snapshot.pendingExhaustionPrompt) {
      const ans = raw.trim().toLowerCase();
      if (ans === '' || ans === 's' || ans === 'sim' || ans === 'y') {
        const res = await engine.dispatchCareAction({ type: 'confirm_handoff', accepted: true });
        appendLog(res.message ?? 'Relatório .md gerado!');
        return;
      }
      if (ans === 'n' || ans === 'nao' || ans === 'não') {
        await engine.dispatchCareAction({ type: 'confirm_handoff', accepted: false });
        appendLog('Alerta de exaustão dispensado.');
        return;
      }
    }

    const parsed = parseCommandInput(raw);
    if (parsed.kind === 'error') {
      appendLog(`[erro] ${parsed.message}`);
      return;
    }
    if (parsed.kind === 'meta') {
      if (parsed.command === 'quit') {
        await engine.flush();
        exit();
        return;
      }
      if (parsed.command === 'help') {
        appendLog('Cuidado: /feed [ctx|@arq] /water /bath /play /pet /sleep /wake /heal');
        appendLog('Config: /switch-pet <snoopy|coelho|cachorro|gato|galinha> | /config workHours=8');
        appendLog('Simulador: /sim <thinking|read|write|exec|error|done|tokens 85|energy 0|workflow>');
        return;
      }
      if (parsed.command === 'status') {
        appendLog(`${snapshot.petName}: ${snapshot.stateLabel} | Energia ${snapshot.needs.energy}% | Tokens ${snapshot.tokens.percentUsed}%`);
        return;
      }
    }
    if (parsed.kind === 'care') {
      const res = await engine.dispatchCareAction(parsed.action);
      appendLog(res.message ?? `Ação aplicada: ${parsed.action.type}`);
      return;
    }
    if (parsed.kind === 'prompt') {
      engine.dispatchAgentEvent({
        type: 'prompt_submitted',
        charCount: parsed.charCount,
        attachedFiles: parsed.attachedFiles,
      });
      appendLog(`> ${parsed.text}`);
      engine.dispatchAgentEvent({ type: 'thinking_start', detail: parsed.text });
      setTimeout(() => engine.dispatchAgentEvent({ type: 'task_done', success: true }), 1500);
      return;
    }
    if (parsed.kind === 'sim') {
      await runSimCommand(parsed.subcommand, parsed.args, {
        emitEvent: (ev) => engine.dispatchAgentEvent(ev),
        log: appendLog,
        tokenBudget: snapshot.tokens.budget,
        setEnergyPct: (pct) => {
          engine.setSimulatedEnergyPct(pct);
          const remainingMins = Math.round((pct / 100) * snapshot.workTimer.workDurationMinutes);
          appendLog(`Energia simulada em ${pct}% (${remainingMins} min).`);
        },
      });
    }
  };

  const mode = getLayoutMode(cols);

  if (mode === 'compact') {
    return (
      <Box flexDirection="column" padding={1}>
        <Text bold>
          {snapshot.petName.toUpperCase()} [{snapshot.stateLabel}] E:{Math.round(snapshot.needs.energy)}% T:{snapshot.tokens.percentUsed}%
        </Text>
        <Text dimColor>Amplie o terminal (&ge;60 cols) para exibir o visor LCD.</Text>
        <CommandInput onSubmit={handleSubmit} />
      </Box>
    );
  }

  if (mode === 'topdock') {
    return (
      <Box flexDirection="column">
        <TopDock snapshot={snapshot} />
        <EventStream logs={logs} />
        {snapshot.pendingExhaustionPrompt && <ExhaustionBanner message={snapshot.pendingExhaustionPrompt.message} />}
        <CommandInput onSubmit={handleSubmit} />
      </Box>
    );
  }

  return (
    <Box flexDirection="row">
      <PetSidebar snapshot={snapshot} />
      <Box flexDirection="column" flexGrow={1} marginLeft={1}>
        <Box borderStyle="single" paddingX={1}>
          <Text bold>PETCODE AGENT (SUBPROJETO 1 — SANDBOX)</Text>
        </Box>
        <EventStream logs={logs} />
        {snapshot.pendingExhaustionPrompt && <ExhaustionBanner message={snapshot.pendingExhaustionPrompt.message} />}
        <CommandInput onSubmit={handleSubmit} />
      </Box>
    </Box>
  );
};
```

Create `src/index.ts`:
```ts
import { render } from 'ink';
import React from 'react';
import { PetEngine } from './pet-engine/pet-engine';
import { App } from './tui/App';

async function main(): Promise<void> {
  const engine = new PetEngine();
  await engine.init();
  const instance = render(React.createElement(App, { engine }));
  await instance.waitUntilExit();
  await engine.flush();
}

main().catch((err) => {
  console.error('Erro ao iniciar PetCode:', err);
  process.exit(1);
});
```

- [ ] **Step 4: Rodar testes completos, typecheck e smoke test**

Run: `python -m pytest tools/sheet-extractor/tests/test_extract_sheet.py -v && bun test && bun run typecheck`
Expected: ALL Python (`pytest`) and TypeScript (`bun test`) tests pass with 0 failures and 0 TypeScript errors.

Run: `bun run start` (manual interactive verification: testar `/switch-pet coelho`, `/sim workflow`, `/sim tokens 85` + confirmar `S` para gerar `.md`, `/quit`).

- [ ] **Step 5: Atualizar `docs/HANDOFF.md` e `docs/ROADMAP.md` e Commit final do Subprojeto 1**

Atualizar o status em `docs/ROADMAP.md` e `docs/HANDOFF.md` marcando o Subprojeto 1 como concluído e definindo o início do **Subprojeto 2 (Núcleo Agêntico)** como próximo passo exato.

```bash
git add src/ tests/ docs/ROADMAP.md docs/HANDOFF.md
git commit -m "feat: complete PetCode Subproject 1 Ink TUI Layout A and end-to-end verification"
```
