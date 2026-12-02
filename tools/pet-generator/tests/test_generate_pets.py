from __future__ import annotations

import json
from pathlib import Path
import sys
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from generate_pets import (  # noqa: E402
    PETS,
    SPRITE_HEIGHT,
    SPRITE_WIDTH,
    blink_eyes,
    build_states,
    crouch_frame,
    generate_all_pets,
    make_sleep_pose,
    shift_frame,
)


def _blank_frame() -> list[str]:
    return ["." * SPRITE_WIDTH for _ in range(SPRITE_HEIGHT)]


def test_shift_frame_blank_returns_blank() -> None:
    blank = _blank_frame()
    assert shift_frame(blank, dx=2, dy=-2) == blank


def test_shift_frame_upward_near_top_does_not_clip_or_clobber_crown() -> None:
    # Asymmetric frame starting at row 0: row 0 has crown "##" at cols 10..11,
    # row 1..4 has wider walls at cols 9 & 12, bottom foot at row 23.
    frame = _blank_frame()
    frame[0] = "..........##...................."
    for r in range(1, 23):
        frame[r] = ".........#..#..................."
    frame[23] = ".........####..................."

    shifted = shift_frame(frame, dx=1, dy=-2)
    assert len(shifted) == SPRITE_HEIGHT
    assert all(len(row) == SPRITE_WIDTH for row in shifted)
    # Row 0 must preserve the shifted crown ("##" at cols 11..12), never overwritten by row 2 ("#..#").
    assert shifted[0] == "...........##..................."
    # Bottom foot lifted by 2 rows from y=23 to y=21; rows 22 and 23 must be empty.
    assert shifted[21] == "..........####.................."
    assert "#" not in shifted[22]
    assert "#" not in shifted[23]


def test_crouch_frame_preserves_row_23_and_lowers_upper_body() -> None:
    for pet in PETS:
        idle = pet["idle"]
        crouched = crouch_frame(idle)
        assert len(crouched) == SPRITE_HEIGHT
        assert all(len(row) == SPRITE_WIDTH for row in crouched)
        assert crouched[23] == idle[23]
        assert crouched[22] == idle[22]
        assert "#" not in crouched[0]
        # Top active row lowers by 1px
        orig_top = next(i for i, row in enumerate(idle) if "#" in row)
        new_top = next(i for i, row in enumerate(crouched) if "#" in row)
        assert new_top == orig_top + 1


def test_blink_eyes_clears_interior_pixels_and_validates_row_bounds() -> None:
    row = ".......#...#....#...#..........."
    frame = _blank_frame()
    frame[7] = row
    blinked = blink_eyes(frame, [7])
    assert blinked[7] == ".......#............#..........."

    with pytest.raises(ValueError, match="out of range"):
        blink_eyes(frame, [SPRITE_HEIGHT])
    with pytest.raises(ValueError, match="out of range"):
        blink_eyes(frame, [-1])


def test_make_sleep_pose_validates_width_and_supports_breathing() -> None:
    with pytest.raises(ValueError, match="width"):
        make_sleep_pose(7)
    with pytest.raises(ValueError, match="width"):
        make_sleep_pose(SPRITE_WIDTH + 1)

    exhale = make_sleep_pose(16, breath=False)
    inhale = make_sleep_pose(16, breath=True)
    assert exhale != inhale
    assert "#" in exhale[23]
    assert exhale[23] == inhale[23]
    assert "#" in inhale[18]
    assert "#" not in exhale[18]


def test_generate_all_pets_writes_valid_lf_json_with_grounded_poses_and_breathing(
    tmp_path: Path,
) -> None:
    generated = generate_all_pets(tmp_path)
    assert len(generated) == 4

    expected_ids = {"coelho", "cachorro", "gato", "galinha"}
    assert {p.stem.split(".")[0] for p in generated} == expected_ids

    for pet_spec in PETS:
        states = build_states(
            pet_spec["id"],
            pet_spec["idle"],
            pet_spec["eye_rows"],
            pet_spec["sleep_w"],
            pet_spec["facing"],
        )
        assert len(states) == 19
        sleep_frames = states["sleeping"]["frames"]
        assert len(sleep_frames) == 2
        assert sleep_frames[0] != sleep_frames[1]

        # Ensure walk_right faces right (head/front leads right, tail behind on left)
        # and walk_left faces left (exact horizontal mirror of walk_right)
        walk_r0 = states["walk_right"]["frames"][0]
        walk_l0 = states["walk_left"]["frames"][0]
        assert walk_l0 == [row[::-1] for row in walk_r0]

        def top_vs_all_mean_x(frame: list[str]) -> tuple[float, float]:
            all_xs = [c for r in range(SPRITE_HEIGHT) for c in range(SPRITE_WIDTH) if frame[r][c] == "#"]
            top_xs = [c for r in range(12) for c in range(SPRITE_WIDTH) if frame[r][c] == "#"]
            return sum(top_xs) / len(top_xs), sum(all_xs) / len(all_xs)

        top_r, all_r = top_vs_all_mean_x(walk_r0)
        top_l, all_l = top_vs_all_mean_x(walk_l0)
        if pet_spec["id"] == "galinha":
            # Beak on rows 9..11 must be on right side in walk_right and left side in walk_left
            beak_r = [c for r in (9, 10, 11) for c in range(SPRITE_WIDTH) if walk_r0[r][c] == "#"]
            assert max(beak_r) > 22
            assert top_r > all_r
            assert top_l < all_l
        else:
            # Head mass leads forward relative to tail mass
            assert top_r > all_r
            assert top_l < all_l

        for grounded_state in ("idle", "eating", "drinking", "sad", "sick", "waking", "sleeping"):
            for frame in states[grounded_state]["frames"]:
                assert "#" in frame[-1], f"{pet_spec['id']}.{grounded_state} lost row 23 anchor"

        out_path = tmp_path / f"{pet_spec['id']}.pet.json"
        raw_bytes = out_path.read_bytes()
        assert b"\r\n" not in raw_bytes
        payload = json.loads(raw_bytes.decode("utf-8"))
        assert payload["id"] == pet_spec["id"]
        assert payload["frameWidth"] == SPRITE_WIDTH
        assert payload["frameHeight"] == SPRITE_HEIGHT
        assert len(payload["states"]) == 19
