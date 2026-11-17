/**
 * Zod validation schemas for the Problem Solver Agent API and internal workflows.
 */

import { z } from 'zod';

export const ProblemCategorySchema = z.enum([
  'flight',
  'accommodation',
  'baggage',
  'transportation',
  'documents',
  'financial',
  'safety',
  'general',
  'mixed',
  'unknown',
]);

export const ProblemSubtypeSchema = z.string().min(1).max(100);

export const ProblemUrgencySchema = z.enum(['LOW', 'MODERATE', 'HIGH', 'CRITICAL']);
export const ProblemSeveritySchema = z.enum(['minor', 'moderate', 'major', 'critical']);

export const ProblemCaseStatusSchema = z.enum([
  'OPEN',
  'ANALYZING',
  'WAITING_FOR_USER',
  'WAITING_FOR_PROVIDER',
  'ACTION_REQUIRED',
  'IN_PROGRESS',
  'RESOLVED',
  'CLOSED',
  'ESCALATED',
]);

export const ActionConfirmationStatusSchema = z.enum([
  'CONFIRMED',
  'EXECUTION_PENDING',
  'EXECUTED',
  'EXECUTION_FAILED',
]);

export const ResolutionSourceTypeSchema = z.enum([
  'verified_live_provider',
  'cached_provider',
  'official_reference',
  'ai_recommendation',
]);

export const ResolutionOptionSchema = z.object({
  optionId: z.string(),
  description: z.string(),
  action: z.string(),
  expectedOutcome: z.string(),
  estimatedTime: z.string(),
  estimatedCost: z.union([z.string(), z.number()]).optional(),
  isEstimatedCost: z.boolean().optional(),
  risks: z.array(z.string()).default([]),
  dependencies: z.array(z.string()).default([]),
  sources: z.array(z.string()).default([]),
  sourceType: ResolutionSourceTypeSchema.optional(),
  confidence: z.number().min(0).max(1).default(0.8),
  requiresConfirmation: z.boolean().default(true),
  status: z
    .enum(['recommended', 'available', 'confirmed', 'executed', 'rejected'])
    .default('recommended'),
});

export const ProblemUnderstandingSchema = z.object({
  category: ProblemCategorySchema,
  subtype: ProblemSubtypeSchema,
  description: z.string(),
  affectedSegments: z.array(z.string()).default([]),
  userLocation: z.string().optional(),
  urgency: ProblemUrgencySchema,
  severity: ProblemSeveritySchema,
  severityScore: z.number().min(0).max(100),
  userImpact: z.string(),
  requiredInformation: z.array(z.string()).default([]),
  isInformationMissing: z.boolean().default(false),
  clarificationQuestions: z.array(z.string()).default([]),
  specialistAgents: z.array(z.string()).default([]),
  immediateActions: z.array(z.string()).default([]),
  potentialResolutions: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1),
  evidence: z.array(z.string()).default([]),
  legalDisclaimer: z.string().optional(),
  emergencyNotice: z.string().optional(),
});

// REST API Input Schemas

export const ProblemClassifyInputSchema = z.object({
  description: z.string().min(3, 'Problem description must be at least 3 characters long'),
  location: z.string().optional(),
  bookingReference: z.string().optional(),
  context: z.record(z.unknown()).optional(),
});

export const ProblemAnalyzeInputSchema = z.object({
  description: z.string().min(3, 'Problem description must be at least 3 characters long'),
  itinerary: z.record(z.unknown()).optional(),
  bookingReferences: z.array(z.string()).optional(),
  userLocation: z.string().optional(),
  travelDateTime: z.string().optional(),
  conversationHistory: z.array(z.record(z.unknown())).optional(),
});

export const ProblemResolveInputSchema = z.object({
  description: z.string().min(3, 'Problem description must be at least 3 characters long'),
  itinerary: z.record(z.unknown()).optional(),
  bookingReferences: z.array(z.string()).optional(),
  userLocation: z.string().optional(),
  travelDateTime: z.string().optional(),
  preferences: z.record(z.unknown()).optional(),
});

export const ProblemContinueInputSchema = z.object({
  additionalInformation: z.string().min(1, 'Additional information cannot be empty'),
  selectedOptionId: z.string().optional(),
  confirmAction: z.boolean().optional(),
});

export const ProblemConfirmActionInputSchema = z.object({
  optionId: z.string().min(1, 'Option ID must be specified'),
  actionName: z.string().min(1, 'Action name must be specified'),
  idempotencyKey: z.string().min(1, 'Idempotency key is required for stateful actions'),
  parameters: z.record(z.unknown()).optional(),
});

export const ProblemEscalateInputSchema = z.object({
  reason: z.string().min(3, 'Reason for escalation must be specified'),
  contactPreference: z.enum(['phone', 'chat', 'consulate', 'emergency']).optional(),
  additionalNotes: z.string().optional(),
});

export const ProblemReopenInputSchema = z.object({
  reason: z.string().min(3, 'Reason for reopening case must be specified'),
});

export const ProblemListQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  status: ProblemCaseStatusSchema.optional(),
  category: ProblemCategorySchema.optional(),
});

// LangGraph Agent compatibility schemas
export const ProblemSolverInputSchema = z.object({
  problemType: z.string().optional(),
  description: z.string().min(1),
  location: z.string().optional(),
  urgencyLevel: z.string().optional(),
  userId: z.string().optional(),
  itinerary: z.record(z.unknown()).optional(),
});

export const ProblemSolverOutputSchema = z.object({
  problemId: z.string().optional(),
  triageAssessment: z.string(),
  category: ProblemCategorySchema,
  subtype: ProblemSubtypeSchema,
  urgency: ProblemUrgencySchema,
  severity: ProblemSeveritySchema,
  status: ProblemCaseStatusSchema,
  immediateActions: z.array(z.string()).default([]),
  stepByStepGuide: z.array(z.string()).default([]),
  resolutionOptions: z.array(ResolutionOptionSchema).default([]),
  contactEntities: z.array(z.record(z.unknown())).default([]),
  documentChecklist: z.array(z.string()).default([]),
  specialistCoordination: z.record(z.unknown()).optional(),
  requiresUserAction: z.boolean().default(false),
  legalDisclaimer: z.string().optional(),
  emergencyNotice: z.string().optional(),
});

export type ProblemClassifyInput = z.infer<typeof ProblemClassifyInputSchema>;
export type ProblemAnalyzeInput = z.infer<typeof ProblemAnalyzeInputSchema>;
export type ProblemResolveInput = z.infer<typeof ProblemResolveInputSchema>;
export type ProblemContinueInput = z.infer<typeof ProblemContinueInputSchema>;
export type ProblemConfirmActionInput = z.infer<typeof ProblemConfirmActionInputSchema>;
export type ProblemEscalateInput = z.infer<typeof ProblemEscalateInputSchema>;
export type ProblemReopenInput = z.infer<typeof ProblemReopenInputSchema>;
export type ProblemListQuery = z.infer<typeof ProblemListQuerySchema>;
export type ProblemSolverInput = z.infer<typeof ProblemSolverInputSchema>;
export type ProblemSolverOutput = z.infer<typeof ProblemSolverOutputSchema>;
