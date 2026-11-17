import { z } from 'zod';

export const SendMessageBody = z.object({ tripId: z.string().min(1).optional(), message: z.string().trim().min(1).max(2000) });
export type SendMessageBody = z.infer<typeof SendMessageBody>;

export const ExecutionParams = z.object({ id: z.string().min(1) });
