import { z } from 'zod';
import { RouteLegSchema, ItineraryActivitySchema } from '../../shared/contracts/domain-payloads.schema.js';

export const ItineraryDaySchema = z.object({
  dayNumber: z.number().int().positive(),
  date: z.string(),
  theme: z.string().optional(),
  activities: z.array(ItineraryActivitySchema),
  routeLegs: z.array(RouteLegSchema),
  totalTravelMinutes: z.number().int().nonnegative(),
  totalRestMinutes: z.number().int().nonnegative(),
  conflictsDetected: z.array(z.string()).default([])
});

export const ItinerarySchema = z.object({
  itineraryId: z.string().min(1),
  tripId: z.string().min(1),
  userId: z.string().min(1),
  version: z.number().int().positive().default(1),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).default('DRAFT'),
  days: z.array(ItineraryDaySchema),
  offlineSnapshotUrl: z.string().optional(),
  geoJsonBundleUrl: z.string().optional(),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional()
});

export type IItinerary = z.infer<typeof ItinerarySchema>;

