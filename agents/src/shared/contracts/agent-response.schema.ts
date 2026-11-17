import { z } from 'zod';
import { AgentIdentifierSchema } from './agent-request.schema.js';

export const ExecutionStatusSchema = z.enum([
  'success',
  'partial',
  'requires_approval',
  'failed'
]);
export type ExecutionStatus = z.infer<typeof ExecutionStatusSchema>;

export const AgentWarningSchema = z.object({
  code: z.string(),
  message: z.string(),
  affectedField: z.string().optional(),
  severity: z.enum(['INFO', 'WARNING', 'CRITICAL'])
});
export type AgentWarning = z.infer<typeof AgentWarningSchema>;

export const SourceReferenceSchema = z.object({
  provider: z.string(),
  sourceType: z.enum([
    'LIVE_API',
    'DATABASE_CACHE',
    'GOVERNMENT_FEED',
    'HISTORICAL_ESTIMATE',
    'SIMULATED_MOCK'
  ]),
  retrievedAt: z.string().datetime(),
  freshnessSeconds: z.number().nonnegative().optional(),
  sourceUrl: z.string().url().optional(),
  confidence: z.number().min(0).max(1).default(1.0)
});
export type SourceReference = z.infer<typeof SourceReferenceSchema>;

export const ApprovalRequirementSchema = z.object({
  actionId: z.string().uuid(),
  actionType: z.enum([
    'BOOKING_PURCHASE',
    'RESERVATION_HOLD',
    'BOOKING_CANCELLATION',
    'EXPENSE_PAYMENT',
    'LOCATION_SHARING',
    'COMMUNITY_PUBLICATION'
  ]),
  offerSummary: z.object({
    provider: z.string(),
    description: z.string(),
    totalPayable: z.number().nonnegative(),
    currency: z.string().length(3),
    breakdown: z.record(z.string(), z.number()),
    cancellationPolicy: z.string(),
    termsUrl: z.string().url().optional()
  }),
  termsHash: z.string(),
  expiresAt: z.string().datetime()
});
export type ApprovalRequirement = z.infer<typeof ApprovalRequirementSchema>;

export const TraceInfoSchema = z.object({
  traceId: z.string().uuid(),
  spanId: z.string().uuid(),
  executionDurationMs: z.number().nonnegative(),
  tokenUsage: z.object({
    promptTokens: z.number().int().nonnegative(),
    completionTokens: z.number().int().nonnegative(),
    totalTokens: z.number().int().nonnegative()
  }).optional(),
  rsiIterations: z.number().int().nonnegative().default(1),
  rsiFinalScore: z.number().min(0).max(1).optional(),
  rslAppliedVersion: z.string().nullish()
});
export type TraceInfo = z.infer<typeof TraceInfoSchema>;

export const EvaluationMetadataSchema = z.object({
  evaluationId: z.string().optional(),
  qualityScore: z.number().min(0).max(1),
  iterations: z.number().int().nonnegative(),
  deficiencies: z.array(z.object({
    category: z.enum(['FACTUAL', 'LOGICAL', 'CONSTRAINT']),
    description: z.string(),
    fieldPath: z.string(),
    severity: z.enum(['WARNING', 'BLOCKING'])
  })).default([]),
  refinementDirectives: z.array(z.string()).default([])
});
export type EvaluationMetadata = z.infer<typeof EvaluationMetadataSchema>;

export const AgentResponseSchema = z.object({
  requestId: z.string().min(1),
  agent: AgentIdentifierSchema,
  agentVersion: z.string().default('1.0.0'),
  status: ExecutionStatusSchema,
  data: z.record(z.string(), z.unknown()).optional(),
  structuredResult: z.record(z.string(), z.unknown()),
  naturalLanguageResponse: z.string().min(1),
  approvalRequired: ApprovalRequirementSchema.optional(),
  warnings: z.array(z.union([z.string(), AgentWarningSchema])).default([]),
  sources: z.array(z.any()).default([]),
  evaluationMetadata: EvaluationMetadataSchema.optional(),
  timestamps: z.object({
    receivedAt: z.string().datetime(),
    processedAt: z.string().datetime(),
    completedAt: z.string().datetime()
  }),
  schemaVersion: z.literal('2.0'),
  trace: TraceInfoSchema
});
export type AgentResponse<TResult = Record<string, unknown>> = Omit<z.infer<typeof AgentResponseSchema>, 'structuredResult'> & {
  structuredResult: TResult;
};

