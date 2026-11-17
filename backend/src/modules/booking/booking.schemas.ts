import { z } from 'zod';

export const BookingParams = z.object({ id: z.string().min(1) });

export const CreateBookingBody = z.object({ approvalId: z.string().min(1), legId: z.string().min(1) });
export type CreateBookingBody = z.infer<typeof CreateBookingBody>;

export const ReferenceBody = z.object({
  reference: z.string().trim().min(4).max(40).regex(/^[A-Za-z0-9][A-Za-z0-9 /-]*$/),
});
