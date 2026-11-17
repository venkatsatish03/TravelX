/**
 * Zod schemas and TypeScript types for real-time voice sessions and WebSocket protocol events.
 */

import { z } from 'zod';

export const VoiceSessionStatus = {
  CONNECTING: 'connecting',
  ACTIVE: 'active',
  SPEAKING: 'speaking',
  LISTENING: 'listening',
  PAUSED: 'paused',
  CLOSED: 'closed',
  ERROR: 'error',
} as const;

export type VoiceSessionStatus = (typeof VoiceSessionStatus)[keyof typeof VoiceSessionStatus];

export const VoiceSessionCreateSchema = z.object({
  userId: z.string().min(1, 'User identifier is required'),
  sessionId: z.string().optional(),
  language: z.string().default('en-US'),
  voiceName: z.string().default('Puck'),
});

export type VoiceSessionCreate = z.infer<typeof VoiceSessionCreateSchema>;

export const VoiceSessionStateSchema = z.object({
  sessionId: z.string(),
  userId: z.string(),
  status: z.nativeEnum(VoiceSessionStatus).default(VoiceSessionStatus.CONNECTING),
  createdAt: z.string().default(() => new Date().toISOString()),
  lastActiveAt: z.string().default(() => new Date().toISOString()),
  turnCount: z.number().default(0),
  language: z.string().default('en-US'),
  metadata: z.record(z.unknown()).default({}),
});

export type VoiceSessionState = z.infer<typeof VoiceSessionStateSchema>;

export const VoiceFrameType = {
  AUDIO_CHUNK: 'audio_chunk',
  TRANSCRIPT_PARTIAL: 'transcript_partial',
  TRANSCRIPT_FINAL: 'transcript_final',
  AGENT_RESPONSE_AUDIO: 'agent_response_audio',
  CONTROL_INTERRUPT: 'control_interrupt',
  ERROR: 'error',
} as const;

export type VoiceFrameType = (typeof VoiceFrameType)[keyof typeof VoiceFrameType];

export const VoiceWebSocketMessageSchema = z.object({
  type: z.nativeEnum(VoiceFrameType),
  sessionId: z.string(),
  payload: z.unknown().optional(),
  timestamp: z.string().default(() => new Date().toISOString()),
});

export type VoiceWebSocketMessage = z.infer<typeof VoiceWebSocketMessageSchema>;
