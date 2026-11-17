import { z } from 'zod';

/** PUT /v1/trips/:id/location-sharing */
export const LocationSharingBody = z.object({ enabled: z.boolean() }).strict();
export type LocationSharingBody = z.infer<typeof LocationSharingBody>;

/** POST /v1/trips/:id/location-sharing/point: the traveller's newest position. Only the latest one is kept. */
export const SharedPointInput = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    accuracyM: z.number().nonnegative(),
    capturedAt: z.iso.datetime({ offset: true }),
  })
  .strict();
export type SharedPointInput = z.infer<typeof SharedPointInput>;

export const SharedPoint = z.object({ lat: z.number(), lng: z.number(), accuracyM: z.number(), capturedAt: z.string() });
export type SharedPoint = z.infer<typeof SharedPoint>;

/** GET/PUT /v1/trips/:id/location-sharing and the point POST. `point` is present only while sharing is on and a point was sent. */
export const LocationSharingView = z.union([
  z.object({ enabled: z.literal(false) }),
  z.object({ enabled: z.literal(true), userId: z.string(), point: SharedPoint.nullable(), updatedAt: z.string().nullable() }),
]);
export type LocationSharingView = z.infer<typeof LocationSharingView>;

/** `location.updated` on the trip room for sharing changes. */
export type SharingEvent =
  | { tripId: string; userId: string; source: 'sharing'; enabled: false }
  | ({ tripId: string; userId: string; source: 'sharing'; enabled: true } & SharedPoint);
