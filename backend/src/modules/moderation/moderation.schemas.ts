import { z } from 'zod';

export const ReportBody = z.object({ reason: z.string().trim().min(3).max(500) });
export type ReportBody = z.infer<typeof ReportBody>;
