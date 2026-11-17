/**
 * Zod schemas for Agent 13: Voice Agent validation.
 */

import { z } from 'zod';

export const VoicePreferencesSchema = z.object({
  voiceName: z.string().optional().default('Puck'),
  speed: z.number().min(0.25).max(3.0).optional().default(1.0),
  pitch: z.number().min(-20).max(20).optional().default(0.0),
  volume: z.number().min(0.0).max(1.0).optional().default(1.0),
  sampleRate: z.number().optional().default(16000),
});

export const VoiceSessionInitRequestSchema = z.object({
  userId: z.string().min(1, 'User identifier is required'),
  sessionId: z.string().optional(),
  language: z.string().optional().default('en-US'),
  voicePreferences: VoicePreferencesSchema.optional(),
  metadata: z.record(z.unknown()).optional().default({}),
});

export type VoiceSessionInitRequest = z.input<typeof VoiceSessionInitRequestSchema>;

export const VoiceTranscribeRequestSchema = z.object({
  audioBase64: z.string().min(1, 'audioBase64 is required when not sending multipart audio'),
  mimeType: z.string().default('audio/wav'),
  language: z.string().optional(),
  prompt: z.string().optional(),
  sessionId: z.string().optional(),
});

export type VoiceTranscribeRequest = z.infer<typeof VoiceTranscribeRequestSchema>;

export const VoiceSynthesizeRequestSchema = z.object({
  text: z.string().min(1, 'text is required').max(5000, 'text must not exceed 5000 characters'),
  language: z.string().optional().default('en-US'),
  voicePreferences: VoicePreferencesSchema.optional(),
  format: z.enum(['wav', 'pcm_16000', 'mp3']).optional().default('wav'),
});

export type VoiceSynthesizeRequest = z.infer<typeof VoiceSynthesizeRequestSchema>;

export const VoiceConversationTurnRequestSchema = z.object({
  sessionId: z.string().min(1, 'sessionId is required'),
  transcript: z.string().min(1, 'transcript is required'),
  detectedLanguage: z.string().optional(),
  audioFormat: z.string().optional().default('wav'),
  metadata: z.record(z.unknown()).optional(),
});

export type VoiceConversationTurnRequest = z.infer<typeof VoiceConversationTurnRequestSchema>;

export const VoiceInputSchema = z
  .object({
    sessionId: z.string().describe('Active voice session ID'),
    transcript: z.string().describe('Speech transcript'),
    audioFormat: z.string().default('pcm_16000'),
    language: z.string().optional().default('en-US'),
  })
  .describe('VoiceInputSchema');

export type VoiceInput = z.infer<typeof VoiceInputSchema>;

export const VoiceOutputSchema = z
  .object({
    spokenText: z.string(),
    uiPayload: z.record(z.unknown()).optional().default({}),
    intent: z.string(),
    targetAgent: z.string(),
    audioStreamUrl: z.string().optional(),
    audioBase64: z.string().optional(),
    endOfTurn: z.boolean().default(true),
    requiresConfirmation: z.boolean().default(false),
    actionType: z.string().optional(),
  })
  .describe('VoiceOutputSchema');

export type VoiceOutput = z.infer<typeof VoiceOutputSchema>;
