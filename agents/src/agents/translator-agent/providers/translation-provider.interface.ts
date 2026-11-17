/**
 * Translation provider interface abstraction.
 */

import {
  DeepLUsageResult,
  LanguageDetectionResult,
  ProviderTranslationResult,
  SupportedLanguage,
  TranslationOptions,
} from '../types.js';

export interface ITranslationProvider {
  readonly name: string;

  /**
   * Translates one or multiple text strings.
   */
  translate(
    text: string | string[],
    sourceLang: string | undefined,
    targetLang: string,
    options?: TranslationOptions,
  ): Promise<ProviderTranslationResult[]>;

  /**
   * Detects the language of a text string.
   */
  detectLanguage(text: string): Promise<LanguageDetectionResult>;

  /**
   * Returns list of supported languages by this provider.
   */
  getSupportedLanguages(type?: 'source' | 'target'): Promise<SupportedLanguage[]>;

  /**
   * Returns account usage metrics if supported.
   */
  getUsage?(): Promise<DeepLUsageResult>;

  /**
   * Returns whether provider is properly configured with credentials.
   */
  isConfigured(): boolean;
}
