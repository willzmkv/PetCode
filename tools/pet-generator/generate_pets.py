from __future__ import annotations

import argparse
import json
from pathlib import Path

SPRITE_WIDTH = 32
SPRITE_HEIGHT = 24
VALID_CHARS = {".", "#"}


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


def shift_frame(rows: list[str], dx: int = 0, dy: int = 0) -> list[str]:
    """Shift active pixels by (dx, dy) within the 32x24 canvas."""
    out = [["." for _ in range(SPRITE_WIDTH)] for _ in range(SPRITE_HEIGHT)]
    for r in range(SPRITE_HEIGHT):
        for c in range(SPRITE_WIDTH):
            if rows[r][c] == "#":
                nr, nc = r + dy, c + dx
                if 0 <= nr < SPRITE_HEIGHT and 0 <= nc < SPRITE_WIDTH:
                    out[nr][nc] = "#"

    # Preserve top ear/crown tips when a tall sprite (e.g. rabbit) jumps near y=0.
    if dy < 0 and "#" in rows[0]:
        out[0] = ["." for _ in range(SPRITE_WIDTH)]
        for c, ch in enumerate(rows[0]):
            nc = c + dx
            if ch == "#" and 0 <= nc < SPRITE_WIDTH:
                out[0][nc] = "#"

    return ["".join(row) for row in out]


def mirror_frame(rows: list[str]) -> list[str]:
    """Mirror a 32x24 frame horizontally."""
    return [r[::-1] for r in rows]


def blink_eyes(rows: list[str], eye_rows: list[int]) -> list[str]:
    """Clear isolated interior eye pixels while preserving outer silhouette edges."""
    out = [list(r) for r in rows]
    for r in eye_rows:
        hash_cols = [idx for idx, ch in enumerate(rows[r]) if ch == "#"]
        if len(hash_cols) < 3:
            continue
        left_bound, right_bound = hash_cols[0], hash_cols[-1]
        for c in range(max(1, left_bound + 1), min(SPRITE_WIDTH - 1, right_bound)):
            if out[r][c] == "#" and out[r][c - 1] == "." and out[r][c + 1] == ".":
                out[r][c] = "."
    return ["".join(row) for row in out]


def make_sleep_pose(width: int = 18) -> list[str]:
    """Create a low curled sleeping silhouette anchored at y=23."""
    rows = ["." * SPRITE_WIDTH for _ in range(SPRITE_HEIGHT)]
    left = (SPRITE_WIDTH - width) // 2
    right_pad = SPRITE_WIDTH - left - width
    top_line = "." * (left + 2) + "#" * (width - 4) + "." * (right_pad + 2)
    mid_1 = "." * (left + 1) + "#" + "." * (width - 4) + "#" + "." * (right_pad + 1)
    mid_2 = "." * left + "#" + "." * 4 + "##" + "." * (width - 8) + "#" + "." * right_pad
    bot_line = "." * left + "#" * width + "." * right_pad
    rows[19] = top_line
    rows[20] = mid_1
    rows[21] = mid_2
    rows[22] = mid_1
    rows[23] = bot_line
    return rows


def build_states(pet_id: str, idle: list[str], eye_rows: list[int], sleep_w: int) -> dict:
    """Build all 19 canonical animation states from a validated 32x24 idle pose."""
    validate_frame(idle, f"{pet_id}.idle")
    idle_blink = blink_eyes(idle, eye_rows)
    walk_1 = shift_frame(idle, dx=1, dy=0)
    walk_2 = shift_frame(idle, dx=1, dy=-1)
    jump_1 = shift_frame(idle, dx=0, dy=-2)
    jump_2 = shift_frame(idle, dx=0, dy=-3)
    sleep_1 = make_sleep_pose(sleep_w)
    sleep_2 = shift_frame(sleep_1, dx=0, dy=0)
    sad_1 = shift_frame(idle, dx=0, dy=1)

    states = {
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

    for state_name, anim in states.items():
        for idx, frame in enumerate(anim["frames"]):
            validate_frame(frame, f"{pet_id}.{state_name}[{idx}]")

    return states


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
    parser = argparse.ArgumentParser(description="Generate native PetCode sprite JSON assets.")
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args()
    args.out_dir.mkdir(parents=True, exist_ok=True)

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
            "states": build_states(pet["id"], pet["idle"], pet["eye_rows"], pet["sleep_w"]),
        }
        out_path = args.out_dir / f"{pet['id']}.pet.json"
        with out_path.open("w", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(payload, indent=2) + "\n")
        print(f"Generated {out_path}")


if __name__ == "__main__":
    main()
