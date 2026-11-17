import { z } from 'zod';

export const TravelerRoleSchema = z.enum(['TRAVELER', 'TRIP_PARTICIPANT', 'COMMUNITY_MEMBER', 'ADMIN']);
export type TravelerRole = z.infer<typeof TravelerRoleSchema>;

export const TravelerSchema = z.object({
  userId: z.string().min(1),
  name: z.string().min(1),
  email: z.string().email(),
  role: TravelerRoleSchema.default('TRAVELER'),
  profile: z.object({
    phone: z.string().optional(),
    homeLocation: z.object({
      address: z.string(),
      coordinates: z.tuple([z.number(), z.number()]).optional()
    }),
    preferredCurrency: z.string().length(3).default('INR'),
    preferredLanguage: z.string().default('English'),
    dietaryRestrictions: z.array(z.string()).default([]),
    mobilityNeeds: z.array(z.string()).default([]),
    loyaltyPrograms: z.record(z.string(), z.string()).default({})
  }),
  consentedScopes: z.array(z.string()).default([]),
  status: z.enum(['ACTIVE', 'SUSPENDED', 'DELETED']).default('ACTIVE'),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional()
});

export type ITraveler = z.infer<typeof TravelerSchema>;

