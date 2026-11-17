import { z } from 'zod';

export const MAX_POINTS_PER_BATCH = 500;
export const MAX_TRAIL_POINTS = 2000;

export const ClientId = z.string().trim().min(1).max(128);

export const LocationPointInput = z.object({
  clientPointId: ClientId,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().nonnegative(),
  speed: z.number().nonnegative().nullish(),
  heading: z.number().min(0).max(360).nullish(),
  battery: z.number().min(0).max(100).nullish(),
  capturedAt: z.iso.datetime({ offset: true }),
  via: z.literal('direct').default('direct'),
});
export type LocationPointInput = z.infer<typeof LocationPointInput>;

export const LocationBatchBody = z.object({
  points: z.array(z.unknown()).min(1).max(MAX_POINTS_PER_BATCH),
});

export const TrailQuery = z.object({
  userId: z.string().min(1).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});
