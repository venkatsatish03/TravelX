import { z } from 'zod';
import { ClientId } from '../location/location.schemas.js';

export const ALERT_KINDS = ['need_help', 'sos'] as const;

export const CheckInBody = z
  .object({
    clientId: ClientId,
    kind: z.enum(['ok', 'delayed', 'need_help', 'sos']),
    note: z.string().trim().max(500).optional(),
    /** 'delayed' only: how many minutes late. Feeds auto-heal as a running_late signal. */
    minutes: z.number().int().min(0).max(1440).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    capturedAt: z.iso.datetime({ offset: true }),
    via: z.enum(['direct', 'relay', 'sms']).default('direct'),
  })
  .refine((b) => (b.lat === undefined) === (b.lng === undefined), { message: 'Send both lat and lng, or neither', path: ['lat'] });
export type CheckInBody = z.infer<typeof CheckInBody>;

export const CheckInListQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

export const CheckInParams = z.object({ id: z.string().min(1), checkinId: z.string().min(1) });
