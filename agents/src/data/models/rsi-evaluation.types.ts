import { z } from 'zod';

export const DeficiencySeveritySchema = z.enum(['WARNING', 'BLOCKING']);
export type DeficiencySeverity = z.infer<typeof DeficiencySeveritySchema>;

export const DeficiencyCategorySchema = z.enum(['FACTUAL', 'LOGICAL', 'CONSTRAINT']);
export type DeficiencyCategory = z.infer<typeof DeficiencyCategorySchema>;

export const DeficiencySchema = z.object({
  category: DeficiencyCategorySchema,
  description: z.string(),
  fieldPath: z.string(),
  severity: DeficiencySeveritySchema
});
export type IDeficiency = z.infer<typeof DeficiencySchema>;

export const RsiEvaluationSchema = z.object({
  evaluationId: z.string().min(1),
  requestId: z.string().min(1),
  agent: z.string().min(1),
  iteration: z.number().int().positive(),
  qualityScore: z.number().min(0).max(1),
  deficiencies: z.array(DeficiencySchema).default([]),
  refinementDirectives: z.array(z.string()).default([]),
  candidateSnapshot: z.record(z.string(), z.unknown()),
  executionDurationMs: z.number().nonnegative(),
  converged: z.boolean(),
  degradationDetected: z.boolean().default(false),
  timestamp: z.string().datetime().optional()
});

export type IRsiEvaluation = z.infer<typeof RsiEvaluationSchema>;

