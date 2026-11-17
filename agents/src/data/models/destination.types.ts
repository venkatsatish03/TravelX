import { z } from 'zod';

export const DestinationSchema = z.object({
  destinationId: z.string().min(1),
  name: z.string().min(1),
  stateOrProvince: z.string().optional(),
  country: z.string().min(1),
  countryCode: z.string().length(2),
  coordinates: z.tuple([z.number(), z.number()]), // [lng, lat]
  overview: z.string().default(''),
  seasonality: z.object({
    peakMonths: z.array(z.number()),
    moderateMonths: z.array(z.number()),
    offMonths: z.array(z.number())
  }),
  climateNormals: z.array(z.object({
    month: z.number(),
    avgTempC: z.number(),
    minTempC: z.number(),
    maxTempC: z.number(),
    rainfallMm: z.number()
  })),
  costBand: z.object({
    dailyBudgetInr: z.number(),
    dailyMidRangeInr: z.number(),
    dailyLuxuryInr: z.number()
  }),
  accessibilityRating: z.number().min(1).max(5).default(3),
  advisoryLevel: z.enum(['LEVEL_1_NORMAL', 'LEVEL_2_INCREASED_CAUTION', 'LEVEL_3_RECONSIDER', 'LEVEL_4_DO_NOT_TRAVEL']).default('LEVEL_1_NORMAL'),
  advisorySummary: z.string().default(''),
  tags: z.array(z.string()).default([]),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional()
});

export type IDestination = z.infer<typeof DestinationSchema>;

