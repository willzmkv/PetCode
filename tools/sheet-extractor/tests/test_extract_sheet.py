import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from extract_sheet import (
    extract_outline_1bit,
    extract_sheet,
    find_frame_spans,
    main,
    standardize_frame,
    to_half_blocks,
)

CANONICAL_STATES = [
    "idle",
    "walk_right",
    "walk_left",
    "happy",
    "thinking",
    "reading",
    "writing",
    "eating",
    "drinking",
    "sleeping",
    "waking",
    "bathing",
    "playing",
    "exercising",
    "sick",
    "sad",
    "startled",
    "surprised",
    "interacting",
]


def _make_synthetic_sheet(tmp_path: Path) -> tuple[Path, Path]:
    # Create an RGBA sheet with near-transparent outer bg and 2 boxes ("idle" and "sleeping")
    im = Image.new("RGBA", (400, 220), (40, 40, 40, 2))
    draw = ImageDraw.Draw(im)

    # Box 1: idle (3 frames of different widths/heights)
    draw.rectangle([10, 10, 390, 100], fill=(255, 255, 255, 255), outline=(180, 180, 180, 255))
    draw.rectangle([14, 12, 120, 28], fill=(30, 30, 30, 255))  # label pill
    for fx, fw, fh in [(30, 34, 42), (140, 38, 44), (250, 32, 38)]:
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


def test_standardize_frame_empty_mask_returns_blank_grid():
    patch = np.zeros((16, 16), dtype=bool)
    frame = standardize_frame(patch, target_w=32, target_h=24)
    assert len(frame) == 24
    assert all(row == "." * 32 for row in frame)


def test_standardize_frame_preserves_thin_diagonal_stroke():
    # A 1px diagonal stroke inside a large bounding box has block.mean() < 0.28 in every block
    patch = np.eye(120, dtype=bool)
    frame = standardize_frame(patch, target_w=32, target_h=24)
    active = sum(row.count("#") for row in frame)
    assert active >= 16, f"thin diagonal collapsed (active={active})"
    assert "#" in frame[-1]


def test_extract_outline_1bit_hollows_thick_blob_and_preserves_thin_lines():
    blob = np.zeros((7, 7), dtype=bool)
    blob[1:6, 1:6] = True
    outlined = extract_outline_1bit(blob)
    assert outlined[3, 3] == False
    assert outlined[1, 1] == True

    line = np.zeros((7, 7), dtype=bool)
    line[3, 1:6] = True
    assert np.array_equal(extract_outline_1bit(line), line)


def test_to_half_blocks_exact_glyphs_and_odd_row_count():
    rows = [
        "#.#.",
        "##..",
        ".#.#",
    ]
    hb = to_half_blocks(rows)
    assert hb == ["█▄▀ ", " ▀ ▀"]


def test_find_frame_spans_bridged_retry_and_min_width():
    mask = np.zeros((20, 80), dtype=bool)
    mask[2:18, 2:6] = True  # width 4 (< min_width=12) noise speck
    mask[2:18, 15:30] = True  # frame 1 (width 15)
    mask[2:18, 32:47] = True  # frame 2 (gap = 2px -> bridged under gap_tolerance=4, split under 1)
    spans = find_frame_spans(mask, expected_frames=2, gap_tolerance=4, min_width=12)
    assert spans == [(15, 29), (32, 46)]


def test_find_frame_spans_does_not_silently_split_without_flag():
    mask = np.zeros((20, 100), dtype=bool)
    mask[2:18, 10:25] = True
    mask[2:18, 50:65] = True
    # Only 2 frames exist, expected_frames=4 -> must NOT fabricate 4 spans by default
    spans = find_frame_spans(mask, expected_frames=4, gap_tolerance=4, min_width=12)
    assert spans == [(10, 24), (50, 64)]

    split_spans = find_frame_spans(
        mask, expected_frames=4, gap_tolerance=4, min_width=12, allow_uniform_split=True
    )
    assert len(split_spans) == 4


def test_extract_sheet_produces_valid_pet_json_and_preview_with_lf(tmp_path: Path):
    sheet_path, map_path = _make_synthetic_sheet(tmp_path)
    out_json = tmp_path / "testpet.pet.json"
    out_html = tmp_path / "preview.html"

    report = extract_sheet(sheet_path, map_path, out_json, out_html)

    assert report["errors"] == []
    assert out_json.exists()
    assert out_html.exists()
    assert b"\r\n" not in out_json.read_bytes()
    assert b"\r\n" not in out_html.read_bytes()

    data = json.loads(out_json.read_text(encoding="utf-8"))
    assert data["version"] == 1
    assert data["anchor"] == "bottom-center"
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


def test_extract_sheet_reports_frame_mismatch_without_silent_split(tmp_path: Path):
    sheet_path, map_path = _make_synthetic_sheet(tmp_path)
    sheet_map = json.loads(map_path.read_text(encoding="utf-8"))
    # Synthetic sleeping box only has 2 frames, ask for 4
    sheet_map["strips"][1]["expected_frames"] = 4
    map_path.write_text(json.dumps(sheet_map), encoding="utf-8")

    out_json = tmp_path / "mismatch.pet.json"
    report = extract_sheet(sheet_path, map_path, out_json)
    assert any("sleeping" in err and "expected 4" in err and "extracted 2" in err for err in report["errors"])


def test_extract_sheet_reports_out_of_bounds_empty_box_missing_idle_and_duplicate(tmp_path: Path):
    im = Image.new("RGBA", (120, 80), (255, 255, 255, 255))
    draw = ImageDraw.Draw(im)
    draw.rectangle([10, 10, 40, 60], outline=(10, 10, 10, 255), width=3)
    sheet_path = tmp_path / "edge.png"
    im.save(sheet_path)

    map_path = tmp_path / "edge_map.json"
    map_path.write_text(
        json.dumps(
            {
                "id": "edge",
                "name": "Edge",
                "species": "dog",
                "strips": [
                    {"state": "happy", "box": [5, 5, 50, 70], "expected_frames": 1},
                    {"state": "happy", "box": [5, 5, 50, 70], "expected_frames": 1},
                    {"state": "sad", "box": [200, 200, 250, 250], "expected_frames": 1},
                    {
                        "state": "thinking",
                        "box": [5, 5, 110, 70],
                        "expected_frames": 1,
                        "explicit_frames": [{"box": [60, 10, 105, 60]}],
                    },
                ],
            }
        ),
        encoding="utf-8",
    )

    out_json = tmp_path / "edge.pet.json"
    report = extract_sheet(sheet_path, map_path, out_json)
    errors_joined = "\n".join(report["errors"])
    assert "duplicate" in errors_joined.lower()
    assert "sad" in errors_joined
    assert "thinking" in errors_joined
    assert "idle" in errors_joined.lower()


def test_extract_sheet_supports_legacy_1d_explicit_frames(tmp_path: Path):
    im = Image.new("RGBA", (200, 80), (255, 255, 255, 255))
    draw = ImageDraw.Draw(im)
    draw.rectangle([20, 15, 55, 65], outline=(10, 10, 10, 255), width=3)
    draw.rectangle([90, 15, 130, 65], outline=(10, 10, 10, 255), width=3)
    sheet_path = tmp_path / "legacy.png"
    im.save(sheet_path)

    map_path = tmp_path / "legacy_map.json"
    map_path.write_text(
        json.dumps(
            {
                "id": "leg",
                "name": "Leg",
                "species": "dog",
                "strips": [
                    {
                        "state": "idle",
                        "box": [10, 10, 160, 70],
                        "expected_frames": 2,
                        "explicit_frames": [[18, 57], [88, 132]],
                    }
                ],
            }
        ),
        encoding="utf-8",
    )

    out_json = tmp_path / "leg.pet.json"
    report = extract_sheet(sheet_path, map_path, out_json)
    assert report["errors"] == []
    data = json.loads(out_json.read_text(encoding="utf-8"))
    assert len(data["states"]["idle"]["frames"]) == 2

    # Out-of-range 1D span should report an error
    map_bad = json.loads(map_path.read_text(encoding="utf-8"))
    map_bad["strips"][0]["explicit_frames"] = [[18, 57], [300, 340]]
    map_path.write_text(json.dumps(map_bad), encoding="utf-8")
    bad_report = extract_sheet(sheet_path, map_path, out_json)
    assert len(bad_report["errors"]) >= 1


def test_main_exits_nonzero_on_extraction_errors(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    sheet_path, map_path = _make_synthetic_sheet(tmp_path)
    sheet_map = json.loads(map_path.read_text(encoding="utf-8"))
    sheet_map["strips"] = [s for s in sheet_map["strips"] if s["state"] != "idle"]
    map_path.write_text(json.dumps(sheet_map), encoding="utf-8")

    out_json = tmp_path / "bad.pet.json"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "extract_sheet.py",
            "--image",
            str(sheet_path),
            "--map",
            str(map_path),
            "--out",
            str(out_json),
        ],
    )
    with pytest.raises(SystemExit) as exc:
        main()
    assert exc.value.code == 1


def test_extract_snoopy_reference_sheet_produces_19_valid_states(tmp_path: Path):
    repo_root = Path(__file__).resolve().parents[3]
    sheet_path = repo_root / "docs" / "references" / "snoopy-sheet-ref.png"
    map_path = repo_root / "tools" / "sheet-extractor" / "snoopy.sheet-map.json"
    out_json = tmp_path / "snoopy.pet.json"
    out_html = tmp_path / "snoopy-preview.html"

    assert sheet_path.exists()
    assert map_path.exists()

    report = extract_sheet(sheet_path, map_path, out_json, out_html)

    assert report["states"] == 19
    assert report["errors"] == []
    assert out_json.exists()
    assert out_html.exists()
    assert b"\r\n" not in out_json.read_bytes()

    data = json.loads(out_json.read_text(encoding="utf-8"))
    assert data["id"] == "snoopy"
    assert data["version"] == 1
    assert data["frameWidth"] == 32
    assert data["frameHeight"] == 24
    assert data["anchor"] == "bottom-center"
    assert list(data["states"].keys()) == CANONICAL_STATES

    for state, state_data in data["states"].items():
        assert len(state_data["frames"]) >= 3, f"{state} should have >= 3 frames"
        for idx, frame in enumerate(state_data["frames"]):
            assert len(frame) == 24, f"{state}#{idx} row count"
            assert all(len(row) == 32 for row in frame), f"{state}#{idx} row width"
            assert set("".join(frame)).issubset({".", "#"})
            assert "#" in frame[-1], f"{state}#{idx} missing bottom-center anchor pixel"
            active_pixels = sum(row.count("#") for row in frame)
            assert active_pixels >= 20, f"{state}#{idx} unexpectedly sparse ({active_pixels})"

    # Snoopy's idle pose faces LEFT; walk_left must match idle orientation and walk_right must match mirrored idle
    idle_ref = data["states"]["idle"]["frames"][0]
    mirrored_idle_ref = [row[::-1] for row in idle_ref]

    def overlap(a: list[str], b: list[str]) -> int:
        return sum(a[r][c] == "#" and b[r][c] == "#" for r in range(24) for c in range(32))

    for idx, frame in enumerate(data["states"]["walk_right"]["frames"]):
        assert overlap(frame, mirrored_idle_ref) > overlap(frame, idle_ref), (
            f"walk_right[{idx}] faces left (moonwalking backwards)"
        )
    for idx, frame in enumerate(data["states"]["walk_left"]["frames"]):
        assert overlap(frame, idle_ref) > overlap(frame, mirrored_idle_ref), (
            f"walk_left[{idx}] faces right (moonwalking backwards)"
        )


def test_strip_top_px_removes_disconnected_bubbles_without_clipping_head(tmp_path: Path):
    im = Image.new("RGBA", (200, 120), (255, 255, 255, 255))
    draw = ImageDraw.Draw(im)
    # Idle dummy frame on right-bottom or separate strip
    draw.rectangle([150, 50, 185, 110], outline=(20, 20, 20, 255), width=3)
    # Character body from y=20..110, x=40..80, with a narrow peak at y=20..30 (x=55..65)
    draw.rectangle([55, 20, 65, 35], fill=(20, 20, 20, 255))
    draw.rectangle([40, 35, 80, 110], outline=(20, 20, 20, 255), width=4)
    # Floating bubble strictly above y=32, far to the right x=95..140
    draw.ellipse([95, 6, 140, 28], outline=(20, 20, 20, 255), width=3)

    sheet_path = tmp_path / "thinking_synth.png"
    im.save(sheet_path)
    map_path = tmp_path / "thinking_map.json"
    map_path.write_text(
        json.dumps(
            {
                "id": "t",
                "name": "T",
                "species": "dog",
                "strips": [
                    {
                        "state": "idle",
                        "box": [145, 45, 195, 115],
                        "expected_frames": 1,
                    },
                    {
                        "state": "thinking",
                        "box": [10, 4, 145, 115],
                        "strip_top_px": 30,
                        "expected_frames": 1,
                        "fps": 3,
                        "loop": True,
                    },
                ],
            }
        ),
        encoding="utf-8",
    )

    out_json = tmp_path / "t.pet.json"
    report = extract_sheet(sheet_path, map_path, out_json)
    assert report["errors"] == []
    frame = json.loads(out_json.read_text(encoding="utf-8"))["states"]["thinking"]["frames"][0]
    # Bubble (far right) must be gone -> character width stays narrow (~11px in 32x24)
    xs = [x for row in frame for x, ch in enumerate(row) if ch == "#"]
    width = max(xs) - min(xs) + 1
    assert width <= 14, f"bubble leaked into frame (width={width})"
    # Top peak (y=20..35, narrower than torso) must still exist -> top row narrower than torso
    top_width = frame[0].count("#")
    assert top_width <= 6, f"head peak was clipped flat (top row={frame[0]!r})"


def test_explicit_frames_supports_2d_box_and_exclude_rects(tmp_path: Path):
    im = Image.new("RGBA", (220, 120), (255, 255, 255, 255))
    draw = ImageDraw.Draw(im)
    # Frame 1 body on left (x=15..65) with top-right bubble extending to x=115, y=10..35
    draw.rectangle([15, 45, 65, 105], outline=(20, 20, 20, 255), width=4)
    draw.rectangle([75, 10, 115, 35], fill=(20, 20, 20, 255))
    # Frame 2 body on right (x=135..185) with bottom-left note extending into x=95..120, y=65..90
    draw.rectangle([135, 45, 185, 105], outline=(20, 20, 20, 255), width=4)
    draw.rectangle([95, 65, 120, 90], fill=(20, 20, 20, 255))

    sheet_path = tmp_path / "overlap.png"
    im.save(sheet_path)
    map_path = tmp_path / "overlap_map.json"
    map_path.write_text(
        json.dumps(
            {
                "id": "ov",
                "name": "Ov",
                "species": "dog",
                "strips": [
                    {
                        "state": "idle",
                        "box": [130, 40, 195, 110],
                        "expected_frames": 1,
                    },
                    {
                        "state": "interacting",
                        "box": [10, 5, 200, 110],
                        "expected_frames": 2,
                        "fps": 4,
                        "loop": True,
                        "explicit_frames": [
                            {"box": [12, 8, 122, 108], "exclude": [[90, 60, 125, 95]]},
                            {"box": [92, 8, 190, 108], "exclude": [[70, 8, 118, 40]]},
                        ],
                    },
                ],
            }
        ),
        encoding="utf-8",
    )

    out_json = tmp_path / "ov.pet.json"
    report = extract_sheet(sheet_path, map_path, out_json)
    assert report["errors"] == []
    frames = json.loads(out_json.read_text(encoding="utf-8"))["states"]["interacting"]["frames"]
    assert len(frames) == 2
    # Frame 1 has its bubble in upper-right -> upper-right quadrant active
    assert "#" in frames[0][0][16:]
    # Frame 2 has its note in lower-left and NO bubble in upper-left -> upper-left empty
    assert "#" not in "".join(row[:12] for row in frames[1][:6])
