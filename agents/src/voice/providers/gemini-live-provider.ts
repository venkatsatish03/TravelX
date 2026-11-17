/**
 * Google Gemini Live real-time bidirectional audio streaming provider in TypeScript.
 */

import { getEnv } from '../../config/env.js';
import { ProviderUnavailableError } from '../../core/errors.js';
import { logger } from '../../core/logger.js';

export interface BaseGeminiLiveProvider {
  isConfigured(): boolean;
  createLiveSession(sessionId: string, systemPrompt: string): Promise<unknown>;
}

export class GeminiLiveProvider implements BaseGeminiLiveProvider {
  private apiKey?: string;
  private modelName: string;

  constructor() {
    const env = getEnv();
    this.apiKey = env.GEMINI_API_KEY;
    this.modelName = env.GEMINI_LIVE_MODEL;
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  public async createLiveSession(sessionId: string, systemPrompt: string): Promise<unknown> {
    if (!this.isConfigured()) {
      throw new ProviderUnavailableError(
        'gemini_live',
        'GEMINI_API_KEY is not configured for Live audio streaming.',
      );
    }
    logger.info(
      { sessionId, modelName: this.modelName, systemPrompt },
      'Establishing Gemini Live session',
    );
    throw new Error('Gemini Live streaming will be implemented in Phase 2.');
  }
}

export const geminiLiveProvider = new GeminiLiveProvider();
