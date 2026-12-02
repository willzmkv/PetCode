from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Literal, TypedDict

SPRITE_WIDTH = 32
SPRITE_HEIGHT = 24
VALID_CHARS = {".", "#"}


class BubbleOffset(TypedDict):
    dx: int
    dy: int


class PetSpec(TypedDict):
    id: str
    name: str
    species: str
    facing: Literal["left", "right"]
    bubbleOffset: BubbleOffset
    eye_rows: list[int]
    sleep_w: int
    idle: list[str]


def validate_frame(frame: list[str], label: str) -> None:
    """Validate that a sprite frame is 24x32 and contains only '.' and '#'."""
    if len(frame) != SPRITE_HEIGHT:
        raise ValueError(f"{label}: expected {SPRITE_HEIGHT} rows, got {len(frame)}")
    for row_idx, row in enumerate(frame):
        if len(row) != SPRITE_WIDTH:
            raise ValueError(
                f"{label} row {row_idx}: expected width {SPRITE_WIDTH}, got {len(row)}"
            )
        bad_chars = set(row) - VALID_CHARS
        if bad_chars:
            raise ValueError(f"{label} row {row_idx}: invalid characters {sorted(bad_chars)}")


def _shift_row_x(row: str, dx: int) -> str:
    """Shift a single 32-char row horizontally by dx, dropping out-of-bounds pixels."""
    if dx == 0:
        return row
    out_row = ["."] * SPRITE_WIDTH
    for c, ch in enumerate(row):
        if ch == "#":
            nc = c + dx
            if 0 <= nc < SPRITE_WIDTH:
                out_row[nc] = "#"
    return "".join(out_row)


def shift_frame(rows: list[str], dx: int = 0, dy: int = 0) -> list[str]:
    """Shift active pixels by (dx, dy) within 32x24, compressing interior rows if dy < 0 hits y=0."""
    active_rows = [r for r in range(SPRITE_HEIGHT) if "#" in rows[r]]
    if not active_rows:
        return ["." * SPRITE_WIDTH for _ in range(SPRITE_HEIGHT)]

    top_r, bot_r = active_rows[0], active_rows[-1]

    if dy < 0 and top_r + dy < 0:
        overflow = -(top_r + dy)
        old_h = bot_r - top_r + 1
        target_h = max(1, old_h - overflow)
        if target_h == 1:
            kept = [top_r]
        else:
            # Drop duplicate adjacent interior rows first (e.g. tall ear stems),
            # then evenly drop remaining interior rows, preserving top_r and bot_r.
            drops_needed = old_h - target_h
            dup_candidates = [r for r in range(top_r + 1, bot_r) if rows[r] == rows[r - 1]]
            dropped: set[int] = set(dup_candidates[:drops_needed])
            remaining_needed = drops_needed - len(dropped)
            if remaining_needed > 0:
                interior = [r for r in range(top_r + 1, bot_r) if r not in dropped]
                for i in range(remaining_needed):
                    idx = (i * len(interior)) // remaining_needed
                    dropped.add(interior[idx])
            kept = [r for r in range(top_r, bot_r + 1) if r not in dropped]

        out = ["." * SPRITE_WIDTH for _ in range(SPRITE_HEIGHT)]
        for dst_r, src_r in enumerate(kept):
            out[dst_r] = _shift_row_x(rows[src_r], dx)
        return out

    out = ["." * SPRITE_WIDTH for _ in range(SPRITE_HEIGHT)]
    for r in range(SPRITE_HEIGHT):
        nr = r + dy
        if 0 <= nr < SPRITE_HEIGHT:
            out[nr] = _shift_row_x(rows[r], dx)
    return out


def crouch_frame(rows: list[str]) -> list[str]:
    """Lower upper body by 1px while keeping grounded ankles/feet anchored at rows 22-23."""
    if len(rows) != SPRITE_HEIGHT:
        raise ValueError(f"Expected {SPRITE_HEIGHT} rows, got {len(rows)}")
    out = ["." * SPRITE_WIDTH]
    out.extend(rows[: SPRITE_HEIGHT - 4])
    merged_hip = "".join(
        "#" if (a == "#" or b == "#") else "."
        for a, b in zip(rows[SPRITE_HEIGHT - 4], rows[SPRITE_HEIGHT - 3])
    )
    out.append(merged_hip)
    out.append(rows[SPRITE_HEIGHT - 2])
    out.append(rows[SPRITE_HEIGHT - 1])
    return out


def mirror_frame(rows: list[str]) -> list[str]:
    """Mirror a 32x24 frame horizontally."""
    return [r[::-1] for r in rows]


def blink_eyes(rows: list[str], eye_rows: list[int]) -> list[str]:
    """Clear isolated interior eye pixels while preserving outer silhouette edges."""
    out = [list(r) for r in rows]
    for r in eye_rows:
        if not (0 <= r < SPRITE_HEIGHT):
            raise ValueError(f"eye_row {r} out of range 0..{SPRITE_HEIGHT - 1}")
        hash_cols = [idx for idx, ch in enumerate(rows[r]) if ch == "#"]
        if len(hash_cols) < 3:
            continue
        left_bound, right_bound = hash_cols[0], hash_cols[-1]
        for c in range(max(1, left_bound + 1), min(SPRITE_WIDTH - 1, right_bound)):
            if out[r][c] == "#" and out[r][c - 1] == "." and out[r][c + 1] == ".":
                out[r][c] = "."
    return ["".join(row) for row in out]


def make_sleep_pose(width: int = 18, breath: bool = False) -> list[str]:
    """Create a low curled sleeping silhouette anchored at y=23, optionally expanded for inhale."""
    if width < 8 or width > SPRITE_WIDTH:
        raise ValueError(f"Sleep pose width must be between 8 and {SPRITE_WIDTH}, got {width}")
    rows = ["." * SPRITE_WIDTH for _ in range(SPRITE_HEIGHT)]
    left = (SPRITE_WIDTH - width) // 2
    right_pad = SPRITE_WIDTH - left - width
    top_line = "." * (left + 2) + "#" * (width - 4) + "." * (right_pad + 2)
    mid_1 = "." * (left + 1) + "#" + "." * (width - 4) + "#" + "." * (right_pad + 1)
    mid_2 = "." * left + "#" + "." * 4 + "##" + "." * (width - 8) + "#" + "." * right_pad
    bot_line = "." * left + "#" * width + "." * right_pad
    if breath:
        rows[18] = top_line
        rows[19] = mid_1
    else:
        rows[19] = top_line
    rows[20] = mid_1
    rows[21] = mid_2
    rows[22] = mid_1
    rows[23] = bot_line
    return rows


def build_states(
    pet_id: str,
    idle: list[str],
    eye_rows: list[int],
    sleep_w: int,
    facing: Literal["left", "right"] = "right",
) -> dict[str, dict[str, Any]]:
    """Build all 19 canonical animation states from a validated 32x24 idle pose."""
    validate_frame(idle, f"{pet_id}.idle")
    idle_blink = blink_eyes(idle, eye_rows)
    right_pose = idle if facing == "right" else mirror_frame(idle)
    walk_right_1 = shift_frame(right_pose, dx=1, dy=0)
    walk_right_2 = shift_frame(right_pose, dx=1, dy=-1)
    walk_right_frames = [right_pose, walk_right_1, walk_right_2, walk_right_1]
    walk_left_frames = [mirror_frame(f) for f in walk_right_frames]
    walk_1 = shift_frame(idle, dx=1, dy=0)
    walk_2 = shift_frame(idle, dx=1, dy=-1)
    jump_1 = shift_frame(idle, dx=0, dy=-2)
    jump_2 = shift_frame(idle, dx=0, dy=-3)
    sleep_1 = make_sleep_pose(sleep_w, breath=False)
    sleep_2 = make_sleep_pose(sleep_w, breath=True)
    crouch_1 = crouch_frame(idle)
    crouch_blink = blink_eyes(crouch_1, [r + 1 for r in eye_rows])

    states: dict[str, dict[str, Any]] = {
        "idle": {"fps": 2, "loop": True, "frames": [idle, idle, idle_blink, idle]},
        "walk_right": {"fps": 5, "loop": True, "frames": walk_right_frames},
        "walk_left": {"fps": 5, "loop": True, "frames": walk_left_frames},
        "happy": {"fps": 5, "loop": True, "frames": [idle, jump_1, jump_2, jump_1]},
        "thinking": {"fps": 2, "loop": True, "frames": [idle, idle_blink]},
        "reading": {"fps": 2, "loop": True, "frames": [idle, idle, idle_blink]},
        "writing": {"fps": 4, "loop": True, "frames": [idle, walk_1]},
        "eating": {"fps": 4, "loop": True, "frames": [idle, crouch_1]},
        "drinking": {"fps": 4, "loop": True, "frames": [idle, crouch_1, crouch_blink, crouch_1]},
        "sleeping": {"fps": 2, "loop": True, "frames": [sleep_1, sleep_2]},
        "waking": {"fps": 3, "loop": False, "frames": [sleep_1, crouch_1, idle]},
        "bathing": {"fps": 4, "loop": True, "frames": [idle, jump_1]},
        "playing": {"fps": 5, "loop": True, "frames": [idle, walk_1, jump_1, walk_2]},
        "exercising": {"fps": 6, "loop": True, "frames": [idle, jump_1, jump_2, jump_1]},
        "sick": {"fps": 2, "loop": True, "frames": [crouch_1, sleep_1]},
        "sad": {"fps": 2, "loop": True, "frames": [crouch_1, idle]},
        "startled": {"fps": 6, "loop": False, "frames": [jump_2, jump_1, idle]},
        "surprised": {"fps": 4, "loop": False, "frames": [jump_1, idle]},
        "interacting": {"fps": 4, "loop": True, "frames": [idle, jump_1, idle_blink]},
    }

    for state_name, anim in states.items():
        for idx, frame in enumerate(anim["frames"]):
            validate_frame(frame, f"{pet_id}.{state_name}[{idx}]")

    return states


PETS: list[PetSpec] = [
    {
        "id": "coelho",
        "name": "Coelho",
        "species": "rabbit",
        "facing": "right",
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
        "facing": "left",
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
        "facing": "left",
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
        "facing": "left",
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


def generate_all_pets(out_dir: Path) -> list[Path]:
    """Generate LF-terminated .pet.json files for all native pets into out_dir."""
    out_dir.mkdir(parents=True, exist_ok=True)
    generated_paths: list[Path] = []
    for pet in PETS:
        payload = {
            "id": pet["id"],
            "name": pet["name"],
            "species": pet["species"],
            "version": 1,
            "frameWidth": SPRITE_WIDTH,
            "frameHeight": SPRITE_HEIGHT,
            "anchor": "bottom-center",
            "bubbleOffset": pet["bubbleOffset"],
            "states": build_states(
                pet["id"],
                pet["idle"],
                pet["eye_rows"],
                pet["sleep_w"],
                pet["facing"],
            ),
        }
        out_path = out_dir / f"{pet['id']}.pet.json"
        with out_path.open("w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(payload, indent=2) + "\n")
        generated_paths.append(out_path)
    return generated_paths


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate native PetCode sprite JSON assets.")
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args()
    for out_path in generate_all_pets(args.out_dir):
        print(f"Generated {out_path}")


if __name__ == "__main__":
    main()
