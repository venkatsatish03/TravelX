import { z } from 'zod';

export const ApprovalParams = z.object({ id: z.string().min(1) });

export const CreateApprovalBody = z.object({
  tripId: z.string().min(1),
  planId: z.string().min(1),
  legIds: z.array(z.string().min(1)).min(1).optional(),
});
export type CreateApprovalBody = z.infer<typeof CreateApprovalBody>;

export const IdempotencyKey = z.string().trim().min(8).max(128).regex(/^[A-Za-z0-9._:-]+$/);
