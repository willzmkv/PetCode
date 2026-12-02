import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { z } from 'zod';
import {
  PetAssetSchema,
  SPRITE_HEIGHT,
  SPRITE_WIDTH,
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

const EMERGENCY_IDLE_FRAME: SpriteFrame = Array.from({ length: SPRITE_HEIGHT }, (_, r) => {
  if (r === 8 || r === SPRITE_HEIGHT - 1) return '........' + '#'.repeat(16) + '........';
  if (r > 8 && r < SPRITE_HEIGHT - 1) return '........#' + '.'.repeat(14) + '#........';
  return '.'.repeat(SPRITE_WIDTH);
});

export const EMERGENCY_PET: PetAsset = {
  id: 'emergency',
  name: 'Pet',
  species: 'fallback',
  version: 1,
  frameWidth: SPRITE_WIDTH,
  frameHeight: SPRITE_HEIGHT,
  anchor: 'bottom-center',
  bubbleOffset: { dx: 18, dy: -9 },
  states: {
    idle: { fps: 2, loop: true, frames: [EMERGENCY_IDLE_FRAME] },
  },
};

/** Mirror every row of a 32x24 sprite frame horizontally. */
export function mirrorFrameHorizontal(frame: SpriteFrame): SpriteFrame {
  return frame.map((row) => row.split('').reverse().join(''));
}

function describePetContext(raw: unknown, petHint?: string): string {
  if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    const id = typeof rec.id === 'string' && rec.id.length > 0 ? rec.id : petHint;
    const species = typeof rec.species === 'string' && rec.species.length > 0 ? rec.species : undefined;
    if (id && species && id !== species) return `${id} (${species})`;
    if (id) return id;
    if (species) return species;
  }
  return petHint ?? 'unknown';
}

function formatZodIssue(issue: z.ZodIssue): string {
  const pathStr = issue.path.length > 0 ? issue.path.join('.') : '<root>';
  let annotation = '';
  if (issue.path[0] === 'states' && typeof issue.path[1] === 'string') {
    const state = issue.path[1];
    if (issue.path[2] === 'frames' && typeof issue.path[3] === 'number') {
      const frameIdx = issue.path[3];
      annotation =
        typeof issue.path[4] === 'number'
          ? ` (state "${state}", frame ${frameIdx}, row ${issue.path[4]})`
          : ` (state "${state}", frame ${frameIdx})`;
    } else {
      annotation = ` (state "${state}")`;
    }
  }
  return `${pathStr}${annotation}: ${issue.message}`;
}

/** Validate raw parsed JSON against PetAssetSchema, throwing a contextual error on failure. */
export function validatePetAsset(raw: unknown, petHint?: string): PetAsset {
  const parsed = PetAssetSchema.safeParse(raw);
  if (parsed.success) {
    return parsed.data;
  }

  const context = describePetContext(raw, petHint);
  const maxIssues = 5;
  const issueSummaries = parsed.error.issues.slice(0, maxIssues).map(formatZodIssue);
  const remaining = parsed.error.issues.length - issueSummaries.length;
  const suffix = remaining > 0 ? `; (+${remaining} more)` : '';
  throw new Error(`Invalid pet asset "${context}": ${issueSummaries.join('; ')}${suffix}`, {
    cause: parsed.error,
  });
}

/** Resolve an animation for the requested state using direct lookup, walk mirroring, or FALLBACK_CHAIN. */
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

  return asset.states.idle ?? EMERGENCY_PET.states.idle;
}

/** Load and validate a pet asset JSON file from the given pets directory. */
export async function loadPetAsset(
  petId: PetSpeciesId,
  petsDir: string = join(process.cwd(), 'assets', 'pets')
): Promise<PetAsset> {
  const filePath = join(petsDir, `${petId}.pet.json`);
  const content = await readFile(filePath, 'utf8');
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid JSON in pet asset "${petId}" (${filePath}): ${detail}`, {
      cause: err,
    });
  }
  return validatePetAsset(raw, petId);
}
