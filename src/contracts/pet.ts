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

export type SpriteFrame = z.infer<typeof SpriteFrameSchema>;
export type PetStateAnimation = z.infer<typeof PetStateAnimationSchema>;
export type PetAssetStates = Partial<Record<PetStateName, PetStateAnimation>> & {
  idle: PetStateAnimation;
};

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
    .refine(
      (states): states is PetAssetStates => Boolean(states.idle),
      { message: 'Pet asset must define at least the "idle" state' }
    ),
});

export type PetAsset = z.infer<typeof PetAssetSchema>;

/** Vital needs for a pet, each clamped to the inclusive 0..100 range. */
export interface PetNeeds {
  energy: number;
  hunger: number;
  hygiene: number;
  hydration: number;
  mood: number;
  health: number;
}
