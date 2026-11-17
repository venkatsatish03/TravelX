import { z } from 'zod';

export const PlaceSchema = z.object({
  placeId: z.string().min(1),
  destinationId: z.string().min(1),
  name: z.string().min(1),
  category: z.enum(['FOOD', 'SCENIC', 'ARTISAN', 'CULTURE', 'ACTIVITY']),
  coordinates: z.tuple([z.number(), z.number()]),
  address: z.string().min(1),
  openingHours: z.object({
    daysOpen: z.array(z.number()),
    openTime: z.string(),
    closeTime: z.string()
  }),
  dietaryCompatibility: z.array(z.string()).default([]),
  accessibilityFeatures: z.array(z.string()).default([]),
  priceBand: z.enum(['FREE', 'LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
  verifiedBy: z.enum(['GOVERNMENT_TOURISM', 'CURATED_PARTNER', 'OSM_GROUNDED', 'COMMUNITY_VERIFIED']).default('OSM_GROUNDED'),
  evidenceRationale: z.string().default(''),
  cuisineTypes: z.array(z.string()).default([]),
  craftTypes: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional()
});

export type IPlace = z.infer<typeof PlaceSchema>;

