import { z } from 'zod';
import { AgentIdentifierSchema } from '../../shared/contracts/agent-request.schema.js';

export const FeedbackCategorySchema = z.enum([
  'EXPLICIT_CORRECTION',
  'RATING',
  'VERIFIED_OUTCOME',
  'DISRUPTION_REPORT',
  'COMPLAINT'
]);
export type FeedbackCategory = z.infer<typeof FeedbackCategorySchema>;

export const FeedbackSchema = z.object({
  feedbackId: z.string().min(1),
  userId: z.string().min(1),
  tripId: z.string().optional(),
  agent: AgentIdentifierSchema,
  category: FeedbackCategorySchema,
  score: z.number().min(1).max(5).optional(), // 1 to 5 stars if rating
  comment: z.string().min(1),
  correctionDetails: z.record(z.string(), z.unknown()).optional(),
  processedForRsl: z.boolean().default(false),
  createdAt: z.string().datetime().optional()
});

export type IFeedback = z.infer<typeof FeedbackSchema>;

