/**
 * API response schemas and contracts for Fastify endpoints in TypeScript.
 */

import { z } from 'zod';

export const HealthResponseSchema = z.object({
  status: z.string().default('ok'),
  appName: z.string(),
  environment: z.string(),
  timestamp: z.string().default(() => new Date().toISOString()),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ReadinessResponseSchema = z.object({
  status: z.enum(['ready', 'degraded', 'not_ready']),
  appName: z.string(),
  environment: z.string(),
  timestamp: z.string().default(() => new Date().toISOString()),
  dependencies: z.record(z.unknown()),
  providers: z.record(z.unknown()),
});

export type ReadinessResponse = z.infer<typeof ReadinessResponseSchema>;

export const AgentListResponseSchema = z.object({
  totalAgents: z.number(),
  agents: z.array(
    z.object({
      agentName: z.string(),
      description: z.string(),
      supportedIntents: z.array(z.string()),
      isAvailable: z.boolean(),
      inputSchemaName: z.string(),
      outputSchemaName: z.string(),
    }),
  ),
});

export type AgentListResponse = z.infer<typeof AgentListResponseSchema>;

export const AgentHealthResponseSchema = z.object({
  status: z.string(),
  totalAgents: z.number(),
  agents: z.record(z.unknown()),
});

export type AgentHealthResponse = z.infer<typeof AgentHealthResponseSchema>;

export const ErrorResponseSchema = z.object({
  error: z.string(),
  code: z.string(),
  details: z.record(z.unknown()).default({}),
  timestamp: z.string().default(() => new Date().toISOString()),
});

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
