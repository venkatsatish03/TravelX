/**
 * Shared orchestration contracts and schemas for JOURNEY AI Engine in TypeScript.
 */

import { z } from 'zod';
import { AgentExecutionStatus, ExecutionMode, TravelIntent } from '../config/constants.js';

export const AgentResponseSchema = z.object({
  agentName: z.string(),
  status: z.nativeEnum(AgentExecutionStatus).default(AgentExecutionStatus.NOT_IMPLEMENTED),
  result: z.unknown().nullable().default(null),
  confidence: z.number().min(0).max(1).default(1.0),
  sources: z.array(z.string()).default([]),
  retrievedAt: z.string().default(() => new Date().toISOString()),
  warnings: z.array(z.string()).default([]),
  requiresUserAction: z.boolean().default(false),
  error: z.string().nullable().default(null),
});

export type AgentResponse = z.infer<typeof AgentResponseSchema>;

export const TravelRequestSchema = z.object({
  userId: z.string().min(1, 'User ID is required'),
  sessionId: z.string().min(1, 'Session ID is required'),
  message: z.string().min(1, 'Message query is required'),
  context: z.record(z.unknown()).default({}),
  preferredLanguage: z.string().default('en'),
  metadata: z.record(z.unknown()).default({}),
});

export type TravelRequest = z.infer<typeof TravelRequestSchema>;

export interface AgentRegistrationInfo {
  agentName: string;
  description: string;
  supportedIntents: string[];
  isAvailable: boolean;
  inputSchemaName: string;
  outputSchemaName: string;
}

export const RouteDecisionSchema = z.object({
  primaryAgent: z.string().nullable().default(null),
  intent: z.nativeEnum(TravelIntent).default(TravelIntent.UNSUPPORTED),
  selectedAgents: z.array(z.string()).default([]),
  secondaryAgents: z.array(z.string()).default([]),
  executionMode: z.nativeEnum(ExecutionMode).default(ExecutionMode.SINGLE),
  confidence: z.number().min(0).max(1).default(1.0),
  isAmbiguous: z.boolean().default(false),
  requiresMultiAgent: z.boolean().default(false),
  reasoning: z.string().default(''),
});

export type RouteDecision = z.infer<typeof RouteDecisionSchema>;
