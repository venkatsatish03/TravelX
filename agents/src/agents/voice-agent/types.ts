/**
 * Core type definitions for Agent 13: Voice Agent (voice_agent).
 */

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

export interface VoicePreferences {
  voiceName?: string;
  speed?: number; // 0.5 to 2.0, default 1.0
  pitch?: number; // -20.0 to 20.0, default 0.0
  volume?: number; // 0.0 to 1.0, default 1.0
  sampleRate?: number; // e.g. 16000, 24000
}

export interface VoiceTranscriptItem {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  durationMs?: number;
  confidence?: number;
  detectedLanguage?: string;
  audioFormat?: string;
}

export interface VoicePendingAction {
  actionId: string;
  actionType: 'BOOK' | 'CANCEL' | 'DELETE' | 'UPDATE' | 'HIGH_VALUE_TRANSACTION';
  targetAgent: string;
  details: Record<string, unknown>;
  confirmationPrompt: string;
  createdAt: string;
  expiresAt: string;
}

export interface VoiceSessionRecord {
  sessionId: string;
  userId: string;
  status: VoiceSessionStatus;
  createdAt: string;
  lastActiveAt: string;
  turnCount: number;
  language: string;
  voicePreferences: VoicePreferences;
  metadata: Record<string, unknown>;
  transcripts: VoiceTranscriptItem[];
  pendingAction?: VoicePendingAction | null;
}

export type SupportedAudioFormat = 'wav' | 'mp3' | 'ogg' | 'm4a' | 'webm' | 'pcm_16000';

export interface AudioValidationResult {
  valid: boolean;
  format: SupportedAudioFormat | 'unknown';
  mimeType: string;
  sizeBytes: number;
  durationMs?: number;
  sampleRate?: number;
  channels?: number;
  error?: string;
  errorCode?: string;
}

export interface SttTranscriptionResult {
  text: string;
  language: string;
  durationMs?: number;
  confidence: number;
  words?: Array<{ word: string; start: number; end: number }>;
  provider: string;
}

export interface TtsSynthesisResult {
  audioBuffer: Buffer;
  audioBase64: string;
  mimeType: string;
  format: SupportedAudioFormat;
  durationMs: number;
  sampleRate: number;
  bitDepth: number;
  channels: number;
  provider: string;
}

export interface VoiceHealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  sttProvider: {
    name: string;
    available: boolean;
    model: string;
  };
  ttsProvider: {
    name: string;
    available: boolean;
    voices: string[];
  };
  activeSessions: number;
  timestamp: string;
}

