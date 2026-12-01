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
