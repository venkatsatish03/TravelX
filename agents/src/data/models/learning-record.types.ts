import { z } from 'zod';

export const LearningRecordScopeSchema = z.enum(['USER_SPECIFIC', 'COLLECTIVE_ANONYMIZED']);
export type LearningRecordScope = z.infer<typeof LearningRecordScopeSchema>;

export const LearningRecordStatusSchema = z.enum(['STAGED', 'ACTIVE', 'REJECTED', 'ROLLED_BACK']);
export type LearningRecordStatus = z.infer<typeof LearningRecordStatusSchema>;

export const LearningRecordSchema = z.object({
  recordId: z.string().min(1),
  scope: LearningRecordScopeSchema,
  userId: z.string().optional(),
  agent: z.string().min(1),
  patternKey: z.string().min(1),
  patternValue: z.unknown(),
  version: z.number().int().positive().default(1),
  status: LearningRecordStatusSchema.default('STAGED'),
  provenance: z.object({
    source: z.enum(['USER_FEEDBACK', 'VERIFIED_OUTCOME', 'AGGREGATED_PATTERNS']),
    feedbackId: z.string().optional(),
    tripId: z.string().optional(),
    sampleSize: z.number().int().nonnegative().optional(),
    notes: z.string().optional()
  }),
  evaluation: z.object({
    accuracyScore: z.number().min(0).max(1).optional(),
    evaluatedAt: z.string().datetime().optional(),
    benchmarkDetails: z.string().optional()
  }).optional(),
  rollbackInfo: z.object({
    rolledBackAt: z.string().datetime().optional(),
    reason: z.string().optional(),
    priorRecordId: z.string().optional()
  }).optional(),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional()
});

export type ILearningRecord = z.infer<typeof LearningRecordSchema>;

