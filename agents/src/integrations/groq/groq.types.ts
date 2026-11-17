/**
 * Type definitions for the Centralized Groq Provider layer.
 */

export interface GroqClientConfig {
  apiKey?: string;
  baseURL: string;
  textModel: string;
  reasoningModel: string;
  visionModel: string;
  transcriptionModel: string;
  timeoutMs: number;
  maxRetries: number;
}

export interface GroqChatOptions {
  model?: string;
  systemInstruction?: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  correlationId?: string;
}

export interface GroqClassificationResult {
  category: string;
  confidence: number;
  explanation?: string;
}

export interface GroqVisionOptions {
  model?: string;
  systemInstruction?: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  correlationId?: string;
}

export interface GroqOcrSection {
  title?: string;
  text: string;
  type?: string;
}

export interface GroqOcrItem {
  name: string;
  translatedName?: string;
  description?: string;
  price?: string;
  currency?: string;
  category?: string;
  dietaryInfo?: string[];
  visibleAllergens?: string[];
  notes?: string;
}

export interface GroqOcrResult {
  success: boolean;
  provider: 'groq';
  model: string;
  detectedLanguage: string;
  extractedText: string;
  sections: GroqOcrSection[];
  items: GroqOcrItem[];
  uncertainRegions: string[];
  confidence: number | null;
  sourceMetadata: {
    provider: string;
    status: 'live' | 'mocked' | 'cached';
    processingTimeMs?: number;
    modelUsed: string;
  };
  generalAdvice?: string[];
  allergenWarning?: string;
}

export interface GroqTranscriptionResult {
  success: boolean;
  text: string;
  language?: string;
  durationSeconds?: number;
  provider: 'groq';
  model: string;
}

export interface GroqHealthStatus {
  provider: 'groq';
  configured: boolean;
  rateLimited: boolean;
  rateLimitResetTime: string | null;
  models: {
    text: string;
    reasoning: string;
    vision: string;
    transcription: string;
  };
  status: 'ready' | 'unconfigured' | 'rate_limited' | 'degraded';
}

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

