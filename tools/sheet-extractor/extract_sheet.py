from __future__ import annotations

import argparse
import base64
import html
import io
import json
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image


def load_grayscale_over_white(image_path: Path) -> np.ndarray:
    """Load an image, composite alpha over pure white, and return 8-bit grayscale."""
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
    """Segment horizontal frame spans inside a strip binary mask."""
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
    """Crop, aspect-fit resize, outline-extract, and bottom-center anchor into 32x24 1-bit rows."""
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
    """Convert 1-bit sprite rows into half-block terminal strings."""
    h = len(frame_rows)
    w = len(frame_rows[0]) if h else 0
    out: list[str] = []
    for r in range(0, h, 2):
        line: list[str] = []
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


def _encode_gray_crop_data_uri(sub_gray: np.ndarray) -> str:
    if sub_gray.size == 0:
        sub_gray = np.full((1, 1), 255, dtype=np.uint8)
    buf = io.BytesIO()
    Image.fromarray(sub_gray, mode="L").save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def _render_preview_html(
    pet_name: str,
    errors: list[str],
    preview_sections: list[str],
) -> str:
    err_html = (
        f"<div class='err'>Errors: {html.escape('; '.join(errors))}</div>"
        if errors
        else "<div class='ok'>All strips matched expected frame counts.</div>"
    )
    return f"""<!doctype html>
<html><head><meta charset="utf-8"><title>{html.escape(pet_name)} Preview</title>
<style>
body {{ font-family: system-ui, sans-serif; background:#0f1419; color:#e6edf3; padding:20px; }}
.row {{ display:flex; gap:16px; flex-wrap:wrap; }}
.frame {{ border:1px solid #30363d; padding:10px; border-radius:8px; background:#161b22; }}
.views {{ display:flex; gap:12px; align-items:flex-start; margin-top:6px; flex-wrap:wrap; }}
.crop-img {{ max-height:96px; image-rendering:pixelated; background:#fff; border:1px solid #30363d; }}
pre.hb {{ font-family:'Cascadia Mono','Consolas',monospace; font-size:12px; line-height:1.0; margin:0; padding:6px; border-radius:4px; }}
pre.hb-dark {{ background:#0d1117; color:#e6edf3; border:1px solid #30363d; }}
pre.hb-light {{ background:#f6f8fa; color:#1f2328; border:1px solid #d0d7de; }}
pre.grid {{ font-family:'Cascadia Mono','Consolas',monospace; font-size:8px; line-height:1.0; margin:0; padding:4px; background:#0d1117; color:#8b949e; border:1px solid #30363d; }}
.ok {{ color:#3fb950; margin-bottom:16px; }} .err {{ color:#f85149; margin-bottom:16px; }}
</style></head><body>
<h1>{html.escape(pet_name)} (32&times;24 &rarr; 32&times;12 Half-Blocks)</h1>
{err_html}
{"".join(preview_sections)}
</body></html>"""


def strip_top_components(mask: np.ndarray, strip_top_px: int) -> np.ndarray:
    """Remove 8-connected components wholly above strip_top_px while preserving taller bodies."""
    if strip_top_px <= 0:
        return mask
    h, w = mask.shape
    visited = np.zeros((h, w), dtype=bool)
    cleaned = mask.copy()
    for r in range(min(strip_top_px, h)):
        for c in range(w):
            if not cleaned[r, c] or visited[r, c]:
                continue
            stack = [(r, c)]
            visited[r, c] = True
            pixels: list[tuple[int, int]] = []
            r_max = r
            while stack:
                cr, cc = stack.pop()
                pixels.append((cr, cc))
                if cr > r_max:
                    r_max = cr
                for dr in (-1, 0, 1):
                    nr = cr + dr
                    if nr < 0 or nr >= h:
                        continue
                    for dc in (-1, 0, 1):
                        nc = cc + dc
                        if 0 <= nc < w and cleaned[nr, nc] and not visited[nr, nc]:
                            visited[nr, nc] = True
                            stack.append((nr, nc))
            if r_max < strip_top_px:
                for pr, pc in pixels:
                    cleaned[pr, pc] = False
    return cleaned


def _extract_strip_frames(
    gray: np.ndarray,
    threshold: int,
    strip: dict[str, Any],
) -> tuple[list[tuple[np.ndarray, np.ndarray]], int]:
    """Return list of (binary_mask, gray_crop) pairs and expected frame count for a strip."""
    x0, y0, x1, y1 = strip["box"]
    strip_top = int(strip.get("strip_top_px", 0))
    expected = int(strip.get("expected_frames", 4))
    explicit = strip.get("explicit_frames")

    sub = gray[y0:y1, x0:x1]
    dark = strip_top_components(sub < threshold, strip_top)

    patches: list[tuple[np.ndarray, np.ndarray]] = []
    if explicit:
        gh, gw = gray.shape
        for entry in explicit:
            if isinstance(entry, dict):
                raw_x0, raw_y0, raw_x1, raw_y1 = entry["box"]
                fx0, fx1 = max(0, raw_x0), min(gw, raw_x1)
                fy0, fy1 = max(0, raw_y0), min(gh, raw_y1)
                crop_gray = gray[fy0:fy1, fx0:fx1].copy()
                crop_mask = crop_gray < threshold
                if strip_top > 0:
                    crop_mask = strip_top_components(crop_mask, max(0, (y0 + strip_top) - fy0))
                for ex0, ey0, ex1, ey1 in entry.get("exclude", []):
                    rx0 = max(0, ex0 - fx0)
                    ry0 = max(0, ey0 - fy0)
                    rx1 = min(crop_mask.shape[1], ex1 - fx0)
                    ry1 = min(crop_mask.shape[0], ey1 - fy0)
                    if rx0 < rx1 and ry0 < ry1:
                        crop_mask[ry0:ry1, rx0:rx1] = False
                        crop_gray[ry0:ry1, rx0:rx1] = 255
                patches.append((crop_mask, crop_gray))
            else:
                fx0, fx1 = entry
                cx0 = max(0, fx0 - x0)
                cx1 = min(dark.shape[1], fx1 - x0 + 1)
                patches.append((dark[:, cx0:cx1], sub[:, cx0:cx1]))
        return patches, expected

    spans = find_frame_spans(
        dark,
        expected_frames=expected,
        gap_tolerance=int(strip.get("gap_tolerance", 4)),
        min_width=int(strip.get("min_width", 12)),
    )
    for sx0, sx1 in spans:
        cx0 = max(0, sx0)
        cx1 = min(dark.shape[1], sx1 + 1)
        patches.append((dark[:, cx0:cx1], sub[:, cx0:cx1]))
    return patches, expected


def extract_sheet(
    image_path: Path,
    map_path: Path,
    output_pet_path: Path,
    preview_html_path: Path | None = None,
) -> dict[str, Any]:
    """Extract, standardize, and export all mapped strips from a sprite reference sheet."""
    gray = load_grayscale_over_white(image_path)
    sheet_map = json.loads(map_path.read_text(encoding="utf-8"))
    threshold = int(sheet_map.get("dark_threshold", 155))

    states_out: dict[str, Any] = {}
    errors: list[str] = []
    preview_sections: list[str] = []

    for strip in sheet_map["strips"]:
        state = strip["state"]
        patches, expected = _extract_strip_frames(gray, threshold, strip)

        if len(patches) != expected:
            errors.append(f"{state}: expected {expected} frames, extracted {len(patches)}")

        frames: list[list[str]] = []
        frame_cards_html: list[str] = []
        for idx, (frame_mask, crop_gray) in enumerate(patches):
            std_frame = standardize_frame(frame_mask, target_w=32, target_h=24)
            frames.append(std_frame)

            if preview_html_path is not None:
                hb_text = html.escape("\n".join(to_half_blocks(std_frame)))
                grid_text = html.escape("\n".join(std_frame))
                crop_uri = _encode_gray_crop_data_uri(crop_gray)
                frame_cards_html.append(
                    f'<div class="frame"><div>#{idx + 1}</div><div class="views">'
                    f'<img class="crop-img" src="{crop_uri}" alt="{html.escape(state)} #{idx + 1}" />'
                    f'<pre class="hb hb-dark">{hb_text}</pre>'
                    f'<pre class="hb hb-light">{hb_text}</pre>'
                    f'<pre class="grid">{grid_text}</pre>'
                    f"</div></div>"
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
        preview_html_path.write_text(
            _render_preview_html(pet_json["name"], errors, preview_sections),
            encoding="utf-8",
        )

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
