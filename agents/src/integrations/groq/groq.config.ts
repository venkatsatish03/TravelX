/**
 * Groq Configuration Loader and Validator.
 */

import { getEnv } from '../../config/env.js';
import {
  DEFAULT_GROQ_REASONING_MODEL,
  DEFAULT_GROQ_TEXT_MODEL,
  DEFAULT_GROQ_TRANSCRIPTION_MODEL,
  DEFAULT_GROQ_VISION_MODEL,
} from './groq.models.js';
import { GroqClientConfig } from './groq.types.js';

export function getGroqConfig(override?: Partial<GroqClientConfig>): GroqClientConfig {
  const env = getEnv();

  const rawKey = override && 'apiKey' in override ? override.apiKey : env.GROQ_API_KEY;
  const apiKey =
    rawKey && rawKey !== 'your_groq_api_key_here' && rawKey.trim().length > 0
      ? rawKey.trim()
      : undefined;

  const rawBase = override?.baseURL ?? env.GROQ_BASE_URL ?? 'https://api.groq.com';
  const baseURL = rawBase.replace(/\/openai\/v1\/?$/, '').replace(/\/+$/, '') || 'https://api.groq.com';

  return {
    apiKey,
    baseURL,
    textModel: override?.textModel ?? env.GROQ_TEXT_MODEL ?? DEFAULT_GROQ_TEXT_MODEL,
    reasoningModel:
      override?.reasoningModel ?? env.GROQ_REASONING_MODEL ?? DEFAULT_GROQ_REASONING_MODEL,
    visionModel: override?.visionModel ?? env.GROQ_VISION_MODEL ?? DEFAULT_GROQ_VISION_MODEL,
    transcriptionModel:
      override?.transcriptionModel ??
      env.GROQ_TRANSCRIPTION_MODEL ??
      DEFAULT_GROQ_TRANSCRIPTION_MODEL,
    timeoutMs: override?.timeoutMs ?? env.REQUEST_TIMEOUT_MS ?? 15000,
    maxRetries: override?.maxRetries ?? env.EXTERNAL_API_MAX_RETRIES ?? 2,
  };
}

