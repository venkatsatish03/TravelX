/**
 * Language detection service.
 */

import { getLogger } from '../../../core/logger.js';
import { deepLTranslationProvider } from '../providers/deepl-translation.provider.js';
import { LanguageDetectionResult } from '../types.js';
import { LanguageUtils } from '../utils/language-utils.js';

const logger = getLogger('LanguageDetectionService');

export class LanguageDetectionService {
  public async detectLanguage(text: string): Promise<LanguageDetectionResult> {
    const trimmed = text.trim();
    if (!trimmed) {
      return {
        language: 'EN',
        confidence: 0.0,
        isReliable: false,
        providerUsed: 'none',
      };
    }

    try {
      if (deepLTranslationProvider.isConfigured()) {
        return await deepLTranslationProvider.detectLanguage(trimmed);
      }
    } catch (err) {
      logger.warn(
        `DeepL language detection failed: ${(err as Error).message}. Using heuristic fallback.`,
      );
    }

    const heuristicLang = LanguageUtils.detectLanguageHeuristic(trimmed);
    return {
      language: heuristicLang,
      confidence: 0.8,
      isReliable: true,
      providerUsed: 'heuristic',
    };
  }
}

export const languageDetectionService = new LanguageDetectionService();
