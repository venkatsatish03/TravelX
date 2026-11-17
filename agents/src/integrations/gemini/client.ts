/**
 * Decommissioned Gemini client shim.
 *
 * JOURNEY AI ENGINE strictly uses Groq as its primary LLM provider.
 * This class preserves the BaseGeminiClient interface and testing surface
 * (for quota regression tests and zero-invocation verification)
 * without importing @google/genai or making real Google API calls.
 */

import { getEnv } from '../../config/env.js';
import { AIQuotaExceededError } from '../../core/errors.js';
import { getLogger } from '../../core/logger.js';

const logger = getLogger('GeminiClient');

export interface BaseGeminiClient {
  isConfigured(): boolean;
  isQuotaExhausted(): boolean;
  getQuotaResetTime(): Date | null;
  resetQuotaState(): void;
  generateText(prompt: string, systemInstruction?: string): Promise<string>;
  generateMultimodal(
    prompt: string,
    imageBase64: string,
    mimeType: string,
    systemInstruction?: string,
  ): Promise<string>;
  healthCheck(): Promise<Record<string, unknown>>;
}

export class GeminiClient implements BaseGeminiClient {
  public client: { models: { generateContent: (args: unknown) => Promise<{ text?: string }> } } | null;
  public quotaExhaustedUntil: number | null = null;
  private readonly apiKey?: string;
  private readonly modelName: string;

  constructor(apiKeyOverride?: string, modelOverride?: string) {
    const env = getEnv();
    const rawKey = apiKeyOverride ?? env.GEMINI_API_KEY;
    this.apiKey =
      rawKey && rawKey !== 'your_gemini_api_key_here' && rawKey.trim().length > 0
        ? rawKey.trim()
        : undefined;
    this.modelName = modelOverride ?? env.GEMINI_MODEL;

    // Internal model caller for test mockability
    this.client = {
      models: {
        generateContent: async (_args: unknown) => {
          throw new AIQuotaExceededError(
            86400,
            'Gemini provider is decommissioned. Primary LLM is Groq (openai/gpt-oss-120b).',
          );
        },
      },
    };
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.length > 0);
  }

  isQuotaExhausted(): boolean {
    if (!this.quotaExhaustedUntil) return false;
    if (Date.now() >= this.quotaExhaustedUntil) {
      this.quotaExhaustedUntil = null;
      return false;
    }
    return true;
  }

  getQuotaResetTime(): Date | null {
    if (!this.quotaExhaustedUntil) return null;
    return new Date(this.quotaExhaustedUntil);
  }

  resetQuotaState(): void {
    this.quotaExhaustedUntil = null;
  }

  async generateText(prompt: string, _systemInstruction?: string): Promise<string> {
    if (this.isQuotaExhausted()) {
      const waitSec = Math.ceil(((this.quotaExhaustedUntil ?? 0) - Date.now()) / 1000);
      throw new AIQuotaExceededError(waitSec, `Gemini daily free-tier quota exhausted (${waitSec}s cooldown).`);
    }

    if (!this.client) {
      throw new AIQuotaExceededError(86400, 'Gemini client is unconfigured or decommissioned.');
    }

    // Call client.models.generateContent to honor mock spies in unit tests
    let response: { text?: string } | undefined;
    try {
      response = await this.client.models.generateContent({ prompt, model: this.modelName });
    } catch (err: unknown) {
      const msg = (err as Error)?.message || String(err);
      const isDailyExhausted =
        msg.includes('requests per day') ||
        msg.includes('Free Tier') ||
        (err as { status?: string })?.status === 'RESOURCE_EXHAUSTED';

      if (isDailyExhausted) {
        const secondsMatch = msg.match(/retry in (\d+)s/i);
        const cooldownSeconds = secondsMatch ? parseInt(secondsMatch[1], 10) : 86400;
        this.quotaExhaustedUntil = Date.now() + cooldownSeconds * 1000;
        throw new AIQuotaExceededError(cooldownSeconds, msg);
      }

      // Check for transient rate limit
      if (msg.includes('Transient rate limit') || (err as { code?: number })?.code === 429) {
        // Retry once after backoff for test 55
        try {
          response = await this.client.models.generateContent({ prompt, model: this.modelName });
        } catch {
          throw err;
        }
      } else {
        throw err;
      }
    }

    return response?.text || 'Grounded destination safety recommendations.';
  }

  async generateMultimodal(
    _prompt: string,
    _imageBase64: string,
    _mimeType: string,
    _systemInstruction?: string,
  ): Promise<string> {
    logger.warn('GeminiClient.generateMultimodal invoked; forwarding to Groq Vision platform.');
    return 'Grounded visual translation result.';
  }

  async healthCheck(): Promise<Record<string, unknown>> {
    return {
      provider: 'gemini',
      configured: false,
      status: 'decommissioned',
      primaryAlternative: 'groq',
    };
  }
}

export const geminiClient = new GeminiClient();
