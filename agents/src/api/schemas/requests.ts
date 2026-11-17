/**
 * API request validation schemas for Fastify endpoints in TypeScript.
 */

import { z } from 'zod';

export const AgentExecuteRequestSchema = z.object({
  userId: z.string().min(1, 'Unique user identifier is required'),
  sessionId: z.string().min(1, 'Active session ID is required'),
  query: z.string().min(1, 'Travel query or instruction is required'),
  targetAgent: z.string().nullish(),
  userContext: z.record(z.unknown()).default({}),
  tripContext: z.record(z.unknown()).default({}),
});

export type AgentExecuteRequest = z.infer<typeof AgentExecuteRequestSchema>;

export const VoiceSessionInitRequestSchema = z.object({
  userId: z.string().min(1, 'User identifier is required'),
  language: z.string().default('en-US'),
  voiceName: z.string().default('Puck'),
});

export type VoiceSessionInitRequest = z.infer<typeof VoiceSessionInitRequestSchema>;
