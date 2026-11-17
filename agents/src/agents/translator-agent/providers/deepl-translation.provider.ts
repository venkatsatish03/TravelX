/**
 * DeepL Translation Provider for JOURNEY AI Engine.
 * Supports DeepL API Free and DeepL API Pro.
 */

import { getEnv } from '../../../config/env.js';
import {
  AuthenticationError,
  ProviderUnavailableError,
  ValidationError,
} from '../../../core/errors.js';
import { getLogger } from '../../../core/logger.js';
import {
  DeepLUsageResult,
  LanguageDetectionResult,
  ProviderTranslationResult,
  SupportedLanguage,
  TranslationOptions,
} from '../types.js';
import { LanguageUtils } from '../utils/language-utils.js';
import { ITranslationProvider } from './translation-provider.interface.js';

const logger = getLogger('DeepLTranslationProvider');

// Languages supporting formality in DeepL
const DEEPL_FORMALITY_LANGUAGES = [
  'DE',
  'FR',
  'IT',
  'ES',
  'NL',
  'PL',
  'PT-PT',
  'PT-BR',
  'RU',
  'JA',
];

export class DeepLTranslationProvider implements ITranslationProvider {
  readonly name = 'deepl';
  private apiKey?: string;
  private baseUrl: string;

  constructor(apiKeyOverride?: string, baseUrlOverride?: string) {
    const env = getEnv();
    this.apiKey = apiKeyOverride ?? env.DEEPL_API_KEY;
    const rawBase =
      baseUrlOverride ??
      env.DEEPL_API_BASE_URL ??
      (this.apiKey?.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com');

    // Normalize base URL so it never has trailing slashes or duplicate /v2
    this.baseUrl = rawBase.replace(/\/v2(\/translate)?\/?$/, '').replace(/\/+$/, '');
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  public isProAccount(): boolean {
    return Boolean(this.apiKey && !this.apiKey.endsWith(':fx'));
  }

  /**
   * Translates one or multiple texts via DeepL /v2/translate.
   */
  public async translate(
    text: string | string[],
    sourceLang: string | undefined,
    targetLang: string,
    options?: TranslationOptions,
  ): Promise<ProviderTranslationResult[]> {
    if (!this.isConfigured()) {
      throw new ProviderUnavailableError(
        'deepl',
        'DEEPL_API_KEY is not configured in the application environment.',
      );
    }

    const texts = Array.isArray(text) ? text : [text];
    if (texts.length === 0 || texts.every(t => !t.trim())) {
      return texts.map(t => ({ text: t, detectedSourceLanguage: sourceLang }));
    }

    const normalizedTarget = LanguageUtils.normalizeTargetLanguage(targetLang);
    const normalizedSource = LanguageUtils.normalizeSourceLanguage(sourceLang);

    // Build payload
    const bodyPayload: Record<string, unknown> = {
      text: texts,
      target_lang: normalizedTarget,
    };

    if (normalizedSource) {
      bodyPayload.source_lang = normalizedSource;
    }

    // Formality support
    if (options?.formality && options.formality !== 'default') {
      const baseTarget = normalizedTarget.split('-')[0];
      if (
        DEEPL_FORMALITY_LANGUAGES.includes(baseTarget) ||
        DEEPL_FORMALITY_LANGUAGES.includes(normalizedTarget)
      ) {
        let formalityValue: string = 'default';
        if (
          options.formality === 'formal' ||
          options.formality === 'more' ||
          options.formality === 'prefer_more'
        ) {
          formalityValue = 'prefer_more';
        } else if (
          options.formality === 'informal' ||
          options.formality === 'less' ||
          options.formality === 'prefer_less'
        ) {
          formalityValue = 'prefer_less';
        }
        bodyPayload.formality = formalityValue;
      }
    }

    // Context parameter (DeepL context feature)
    if (options?.context && options.context !== 'general') {
      bodyPayload.context = `Travel setting: ${options.context}`;
    }

    const endpoint = `${this.baseUrl}/v2/translate`;
    const responseData = await this.executeDeepLRequest<{
      translations: Array<{ detected_source_language: string; text: string }>;
    }>(endpoint, 'POST', bodyPayload);

    return responseData.translations.map(tr => ({
      text: tr.text,
      detectedSourceLanguage: tr.detected_source_language,
    }));
  }

  /**
   * Detects source language by translating an empty or brief probe through DeepL.
   */
  public async detectLanguage(text: string): Promise<LanguageDetectionResult> {
    if (!text || !text.trim()) {
      return { language: 'EN', confidence: 0.0, isReliable: false, providerUsed: this.name };
    }

    if (!this.isConfigured()) {
      // Offline fallback heuristic
      const heuristic = LanguageUtils.detectLanguageHeuristic(text);
      return { language: heuristic, confidence: 0.8, isReliable: true, providerUsed: 'heuristic' };
    }

    try {
      // DeepL determines source language on any translation; we probe with EN-US or DE
      const probeTarget = LanguageUtils.detectScript(text) === 'latin' ? 'JA' : 'EN-US';
      const results = await this.translate(text.slice(0, 200), undefined, probeTarget);
      const detected = results[0]?.detectedSourceLanguage || 'EN';
      return {
        language: detected,
        confidence: 0.95,
        isReliable: true,
        providerUsed: this.name,
      };
    } catch {
      const fallback = LanguageUtils.detectLanguageHeuristic(text);
      return {
        language: fallback,
        confidence: 0.75,
        isReliable: false,
        providerUsed: 'heuristic_fallback',
      };
    }
  }

  /**
   * Retrieves list of supported languages from DeepL.
   */
  public async getSupportedLanguages(
    type: 'source' | 'target' = 'target',
  ): Promise<SupportedLanguage[]> {
    if (!this.isConfigured()) {
      return this.getStaticFallbackLanguages();
    }

    try {
      const endpoint = `${this.baseUrl}/v2/languages?type=${type}`;
      const langs = await this.executeDeepLRequest<
        Array<{ language: string; name: string; supports_formality?: boolean }>
      >(endpoint, 'GET');

      return langs.map(l => {
        const meta = LanguageUtils.getLanguageMetadata(l.language);
        return {
          code: l.language,
          name: l.name || meta.name,
          nativeName: meta.nativeName,
          supportsFormality: Boolean(l.supports_formality),
          isSource: type === 'source',
          isTarget: type === 'target',
        };
      });
    } catch (err) {
      logger.warn(
        `Failed to fetch live languages from DeepL: ${(err as Error).message}. Returning cached registry.`,
      );
      return this.getStaticFallbackLanguages();
    }
  }

  /**
   * Retrieves account character usage metrics from DeepL /v2/usage.
   */
  public async getUsage(): Promise<DeepLUsageResult> {
    if (!this.isConfigured()) {
      throw new ProviderUnavailableError('deepl', 'DEEPL_API_KEY is not configured.');
    }

    const endpoint = `${this.baseUrl}/v2/usage`;
    const usage = await this.executeDeepLRequest<{
      character_count: number;
      character_limit: number;
    }>(endpoint, 'GET');

    const percent =
      usage.character_limit > 0
        ? Math.round((usage.character_count / usage.character_limit) * 10000) / 100
        : 0;

    return {
      characterCount: usage.character_count,
      characterLimit: usage.character_limit,
      percentUsed: percent,
      isPro: this.isProAccount(),
    };
  }

  private async executeDeepLRequest<T>(
    url: string,
    method: 'GET' | 'POST',
    body?: Record<string, unknown>,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `DeepL-Auth-Key ${this.apiKey}`,
      Accept: 'application/json',
      'User-Agent': 'JourneyAIEngine/1.0',
    };

    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
    }

    const maxRetries = 2;
    let attempt = 0;

    while (attempt <= maxRetries) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 12000);

        const response = await fetch(url, {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });

        clearTimeout(timeoutId);

        if (response.ok) {
          return (await response.json()) as T;
        }

        const status = response.status;
        const errorText = await response.text();

        // 403: Forbidden - Bad Auth Key
        if (status === 403) {
          logger.error('DeepL authentication failed: invalid or unauthorized API key.');
          throw new AuthenticationError('DeepL API authorization failed: Invalid API Key.');
        }

        // 456: Quota Exceeded
        if (status === 456) {
          logger.error('DeepL translation quota exceeded (HTTP 456).');
          throw new ProviderUnavailableError(
            'deepl',
            'DeepL API character translation quota has been exceeded.',
          );
        }

        // 400: Bad Request (e.g. unsupported language pair)
        if (status === 400) {
          logger.warn(`DeepL Bad Request (HTTP 400): ${errorText}`);
          throw new ValidationError(`DeepL API request invalid: ${errorText}`);
        }

        // 429: Too Many Requests (Transient burst)
        if (status === 429 && attempt < maxRetries) {
          attempt++;
          const waitMs = Math.pow(2, attempt) * 1000 + Math.random() * 300;
          logger.warn(
            `DeepL rate limit (429). Retrying attempt ${attempt}/${maxRetries} in ${Math.round(waitMs)}ms...`,
          );
          await new Promise(r => setTimeout(r, waitMs));
          continue;
        }

        // 500 / 503: Temporary outage
        if ((status === 500 || status === 503) && attempt < maxRetries) {
          attempt++;
          const waitMs = 1500 * attempt;
          logger.warn(`DeepL server error (${status}). Retrying in ${waitMs}ms...`);
          await new Promise(r => setTimeout(r, waitMs));
          continue;
        }

        throw new ProviderUnavailableError(
          'deepl',
          `DeepL API responded with HTTP ${status}: ${errorText || response.statusText}`,
        );
      } catch (err) {
        if (
          err instanceof AuthenticationError ||
          err instanceof ValidationError ||
          (err as { name?: string }).name === 'ProviderUnavailableError'
        ) {
          throw err;
        }

        if ((err as Error).name === 'AbortError') {
          throw new ProviderUnavailableError('deepl', 'DeepL API request timed out after 12000ms.');
        }

        if (attempt < maxRetries) {
          attempt++;
          const waitMs = 1000 * attempt;
          logger.warn(
            `DeepL network error: ${(err as Error).message}. Retrying attempt ${attempt}/${maxRetries}...`,
          );
          await new Promise(r => setTimeout(r, waitMs));
          continue;
        }

        logger.error(`DeepL API request failed: ${(err as Error).message}`);
        throw new ProviderUnavailableError(
          'deepl',
          `DeepL network connection error: ${(err as Error).message}`,
        );
      }
    }

    throw new ProviderUnavailableError('deepl', 'DeepL request execution exhausted retries.');
  }

  private getStaticFallbackLanguages(): SupportedLanguage[] {
    return [
      {
        code: 'JA',
        name: 'Japanese',
        nativeName: '日本語',
        supportsFormality: true,
        isTarget: true,
      },
      {
        code: 'EN-US',
        name: 'English (US)',
        nativeName: 'English (US)',
        supportsFormality: false,
        isTarget: true,
      },
      {
        code: 'EN-GB',
        name: 'English (UK)',
        nativeName: 'English (UK)',
        supportsFormality: false,
        isTarget: true,
      },
      {
        code: 'FR',
        name: 'French',
        nativeName: 'Français',
        supportsFormality: true,
        isTarget: true,
      },
      {
        code: 'ES',
        name: 'Spanish',
        nativeName: 'Español',
        supportsFormality: true,
        isTarget: true,
      },
      {
        code: 'DE',
        name: 'German',
        nativeName: 'Deutsch',
        supportsFormality: true,
        isTarget: true,
      },
      {
        code: 'IT',
        name: 'Italian',
        nativeName: 'Italiano',
        supportsFormality: true,
        isTarget: true,
      },
      {
        code: 'ZH',
        name: 'Chinese (Simplified)',
        nativeName: '中文',
        supportsFormality: false,
        isTarget: true,
      },
      {
        code: 'KO',
        name: 'Korean',
        nativeName: '한국어',
        supportsFormality: false,
        isTarget: true,
      },
    ];
  }
}

export const deepLTranslationProvider = new DeepLTranslationProvider();
