import { getEnv } from '../../config/env.js';
import { ProviderUnavailableError } from '../../core/errors.js';

export interface BaseTranslationClient {
  isConfigured(): boolean;
  translateText(
    text: string,
    targetLang: string,
    sourceLang?: string,
  ): Promise<Record<string, unknown>>;
  healthCheck(): Promise<Record<string, unknown>>;
}

export class TranslationClient implements BaseTranslationClient {
  private readonly apiKey?: string;

  constructor(apiKeyOverride?: string) {
    this.apiKey = apiKeyOverride ?? getEnv().TRANSLATION_API_KEY;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  async translateText(
    _text: string,
    _targetLang: string,
    _sourceLang?: string,
  ): Promise<Record<string, unknown>> {
    if (!this.isConfigured()) {
      throw new ProviderUnavailableError('translation', 'TRANSLATION_API_KEY is not configured.');
    }
    throw new Error('Translation provider will be implemented in subsequent phases.');
  }

  async healthCheck(): Promise<Record<string, unknown>> {
    const configured = this.isConfigured();
    return {
      provider: 'translation',
      configured,
      status: configured ? 'ready' : 'unconfigured',
    };
  }
}

export const translationClient = new TranslationClient();
