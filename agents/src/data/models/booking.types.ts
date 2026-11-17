import { z } from 'zod';
import { ProviderOfferSchema, BookingConfirmationSchema } from '../../shared/contracts/domain-payloads.schema.js';

export const BookingSchema = z.object({
  bookingId: z.string().min(1),
  tripId: z.string().min(1),
  userId: z.string().min(1),
  segmentType: z.enum(['FLIGHT', 'TRAIN', 'RTC_BUS', 'METRO', 'CAB', 'AUTO', 'STAY']),
  providerId: z.string(),
  providerName: z.string(),
  bookingCapability: z.enum(['DIRECT_API_BOOKING', 'VERIFIED_EXTERNAL_HANDOFF']),
  status: z.enum(['INITIATED', 'HOLD_RESERVED', 'REQUIRES_APPROVAL', 'CONFIRMED', 'PENDING_CONFIRMATION', 'RECONCILING', 'CANCELLED', 'FAILED']),
  offerSnapshot: ProviderOfferSchema,
  confirmation: BookingConfirmationSchema.optional(),
  approvalId: z.string().optional(),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional()
});

export type IBooking = z.infer<typeof BookingSchema>;

