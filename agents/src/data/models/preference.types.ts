import { z } from 'zod';

export const PreferenceSourceSchema = z.enum(['EXPLICIT_USER_SETTING', 'LEARNED_INFERENCE', 'ONBOARDING_CHOICE']);
export type PreferenceSource = z.infer<typeof PreferenceSourceSchema>;

export const PreferenceSchema = z.object({
  preferenceId: z.string().min(1),
  userId: z.string().min(1),
  category: z.enum(['DIETARY', 'MOBILITY', 'TRANSIT', 'ACCOMMODATION', 'COMMUNICATION', 'BUFFER']),
  key: z.string().min(1),
  value: z.unknown(),
  source: PreferenceSourceSchema.default('EXPLICIT_USER_SETTING'),
  confidence: z.number().min(0).max(1).default(1.0),
  overriddenByExplicit: z.boolean().default(false),
  lastUpdated: z.string().datetime().optional()
});

export type IPreference = z.infer<typeof PreferenceSchema>;

