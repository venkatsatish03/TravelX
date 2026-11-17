/**
 * Core Text Translation Service.
 * Coordinates DeepL translation, caching, pronunciation enrichment, and history persistence.
 */

import { ProviderUnavailableError, ValidationError } from '../../../core/errors.js';
import { getLogger } from '../../../core/logger.js';
import { groqClient } from '../../../integrations/groq/groq.client.js';
import { deepLTranslationProvider } from '../providers/deepl-translation.provider.js';
import { groqContextProvider } from '../providers/groq-context.provider.js';
import { translationRepository } from '../repositories/translation.repository.js';
import {
  ConfidenceDetails,
  CulturalGuidanceItem,
  TranslatedSegment,
  TranslationOptions,
  TranslationResult,
  UntranslatedSegment,
} from '../types.js';
import { LanguageUtils } from '../utils/language-utils.js';
import { TextNormalizer } from '../utils/text-normalizer.js';
import { culturalContextService } from './cultural-context.service.js';
import { pronunciationService } from './pronunciation.service.js';

const logger = getLogger('TranslationService');

interface CacheEntry {
  result: TranslationResult;
  cachedAt: number;
}

export class TranslationService {
  private cache: Map<string, CacheEntry> = new Map();
  private readonly CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

  /**
   * Infers travel context from text keywords when explicit context is omitted.
   */
  private inferContextFromText(text: string): string | undefined {
    const lower = text.toLowerCase();
    if (/\b(taxi|cab|driver|meter|traffic)\b/i.test(lower)) return 'taxi';
    if (/\b(restaurant|menu|order|bill|check|water|dish|food|eat|waiter)\b/i.test(lower)) return 'restaurant';
    if (/\b(hotel|check-in|check-out|room|reservation|key)\b/i.test(lower)) return 'hotel';
    if (/\b(train|station|subway|metro|platform|ticket|shinkansen)\b/i.test(lower)) return 'transit';
    if (/\b(airport|flight|boarding|gate|luggage|terminal)\b/i.test(lower)) return 'airport';
    if (/\b(doctor|hospital|pain|medicine|pharmacy|allergy|emergency)\b/i.test(lower)) return 'medical';
    return undefined;
  }

  /**
   * Translates text with contextual and pronunciation enrichment.
   */
  public async translateText(
    text: string,
    options: TranslationOptions,
  ): Promise<TranslationResult> {
    const cleanText = TextNormalizer.clean(text);
    if (!cleanText) {
      throw new ValidationError('Text cannot be empty or whitespace-only.');
    }

    // 1. Strict Language Code Validation
    const { sourceLanguage: validSource, targetLanguage: validTarget } =
      LanguageUtils.validateLanguages(options.sourceLanguage, options.targetLanguage);

    // 2. Context Separation: User-provided vs Inferred vs Effective
    const userProvidedContext = (
      options.userProvidedContext ||
      (options.context && options.context !== 'general' ? options.context : undefined)
    )?.trim() || undefined;

    const inferredContext = this.inferContextFromText(cleanText);
    const effectiveTranslationContext = userProvidedContext || inferredContext || 'general';

    const cacheKey = `${validSource || 'auto'}:${validTarget}:${options.formality || 'default'}:${effectiveTranslationContext}:${cleanText}`;

    // 3. Check in-memory cache
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < this.CACHE_TTL_MS) {
      logger.debug(`Returning cached translation for: '${cleanText.slice(0, 30)}...'`);
      return {
        ...cached.result,
        providerUsed: 'cache',
        timestamp: new Date().toISOString(),
      };
    }

    // 4. Verify DeepL Provider Availability (Primary Translation Engine)
    if (!deepLTranslationProvider.isConfigured()) {
      throw new ProviderUnavailableError(
        'deepl',
        'DEEPL_API_KEY is not configured in the application environment.',
      );
    }

    if (!LanguageUtils.isDeepLSupportedTargetLanguage(validTarget)) {
      throw new ValidationError(
        `Target language '${validTarget}' is not supported by DeepL text translation.`,
        { targetLanguage: validTarget },
      );
    }

    // 5. Mixed-Language Segmentation & Execution
    const segments = TextNormalizer.segmentMixedLanguage(cleanText);
    const translatedSegments: TranslatedSegment[] = [];
    const untranslatedSegments: UntranslatedSegment[] = [];
    const targetBase = validTarget.split('-')[0].toUpperCase();

    let primaryTranslation: string;
    let detectedSource = validSource || 'EN';
    const providerUsed = 'deepl' as const;

    const translationOpts: TranslationOptions = {
      ...options,
      sourceLanguage: validSource,
      targetLanguage: validTarget,
      context: effectiveTranslationContext,
      userProvidedContext,
      inferredContext,
      effectiveTranslationContext,
    };

    if (segments.length > 1) {
      // Translate each segment preserving order, boundaries and sentence structure
      const deepLResults = await deepLTranslationProvider.translate(
        segments,
        validSource,
        validTarget,
        translationOpts,
      );

      let foundNonTargetSource: string | undefined;

      for (let i = 0; i < segments.length; i++) {
        const orig = segments[i];
        const res = deepLResults[i];
        const segTranslated = res?.text || orig;
        const segDetected = (res?.detectedSourceLanguage || validSource || 'EN').toUpperCase();

        const isTargetLang = segDetected === targetBase;
        const unchanged = segTranslated.trim() === orig.trim();
        const isTranslated = !isTargetLang && !unchanged;

        if (!foundNonTargetSource && !isTargetLang) {
          foundNonTargetSource = res?.detectedSourceLanguage;
        }

        translatedSegments.push({
          originalText: orig,
          translatedText: segTranslated,
          detectedSourceLanguage: res?.detectedSourceLanguage || validSource,
          isTranslated,
        });

        if (isTargetLang || (unchanged && LanguageUtils.detectScript(orig) === LanguageUtils.detectScript(segTranslated))) {
          untranslatedSegments.push({
            originalText: orig,
            text: orig,
            reason: isTargetLang ? 'already_target_language' : 'untranslated',
            sourceLanguage: res?.detectedSourceLanguage || validSource,
            detectedScriptOrLanguage: res?.detectedSourceLanguage || validSource,
          });
        }
      }

      primaryTranslation = translatedSegments.map(s => s.translatedText).join(' ');
      detectedSource = foundNonTargetSource || deepLResults[0]?.detectedSourceLanguage || validSource || 'EN';
    } else {
      // Single Segment Translation
      const normalizedTravelText = TextNormalizer.normalizeTravelTerms(cleanText);
      const deepLResults = await deepLTranslationProvider.translate(
        normalizedTravelText,
        validSource,
        validTarget,
        translationOpts,
      );

      primaryTranslation = deepLResults[0]?.text || cleanText;
      detectedSource = deepLResults[0]?.detectedSourceLanguage || validSource || 'EN';

      const isTargetLang = detectedSource.toUpperCase() === targetBase;
      const unchanged = primaryTranslation.trim() === cleanText.trim();
      const isTranslated = !isTargetLang && !unchanged;

      translatedSegments.push({
        originalText: cleanText,
        translatedText: primaryTranslation,
        detectedSourceLanguage: detectedSource,
        isTranslated,
      });

      if (isTargetLang || unchanged) {
        untranslatedSegments.push({
          originalText: cleanText,
          text: cleanText,
          reason: isTargetLang ? 'already_target_language' : 'untranslated',
          sourceLanguage: detectedSource,
          detectedScriptOrLanguage: detectedSource,
        });
      }
    }

    // 6. Optional Pronunciation & Romanization
    let transliteration: string | undefined;
    let phoneticPronunciation: string | undefined;
    let syllables: string[] | undefined;

    const targetScript = LanguageUtils.detectScript(primaryTranslation);
    if (
      options.includePronunciation !== false &&
      (targetScript === 'japanese' || targetScript === 'korean' || targetScript === 'chinese')
    ) {
      const pronGuide = await pronunciationService.getPronunciationGuide(
        primaryTranslation,
        validTarget,
      );
      transliteration = pronGuide.romanization;
      phoneticPronunciation = pronGuide.ipaPhonetics;
      syllables = pronGuide.syllables;
    }

    // 7. Optional Cultural Guidance & Situational Notes
    let culturalNotes: string[] | undefined;
    let alternatives: string[] | undefined;
    let culturalGuidance: CulturalGuidanceItem[] | undefined;

    // Check curated verified advice first
    const curated = culturalContextService.getCuratedAdvice(
      effectiveTranslationContext,
      validTarget,
    );
    if (curated) {
      culturalGuidance = [
        {
          category: effectiveTranslationContext,
          advice: curated.culturalContext,
          note: curated.culturalContext,
          source: 'verified',
          relevantCaution: curated.relevantCaution,
        },
      ];
      culturalNotes = [curated.culturalContext];
      if (curated.alternativeWording && curated.alternativeWording.length > 0) {
        alternatives = curated.alternativeWording;
      }
    } else if (
      groqContextProvider.isAvailable() &&
      effectiveTranslationContext &&
      effectiveTranslationContext !== 'general'
    ) {
      const groqEtiquette = await groqContextProvider.getCulturalContextNotes(
        cleanText,
        primaryTranslation,
        validTarget,
        effectiveTranslationContext,
      );
      if (groqEtiquette) {
        culturalNotes = groqEtiquette.notes;
        alternatives = groqEtiquette.alternatives;
        if (groqEtiquette.notes && groqEtiquette.notes.length > 0) {
          culturalGuidance = groqEtiquette.notes.map(note => ({
            category: 'etiquette',
            advice: note,
            note,
            source: 'generated' as const,
          }));
        }
      }
    }

    const confidenceDetails: ConfidenceDetails = {
      score: null,
      type: 'unavailable',
      explanation: 'DeepL does not provide numeric confidence scores for standard text translations',
      reason: 'DeepL does not provide numeric confidence scores for standard text translations',
    };

    const result: TranslationResult = {
      originalText: cleanText,
      translatedText: primaryTranslation,
      detectedSourceLanguage: detectedSource,
      targetLanguage: validTarget,
      transliteration,
      phoneticPronunciation,
      syllables,
      context: effectiveTranslationContext,
      userProvidedContext,
      inferredContext,
      effectiveTranslationContext,
      formality: options.formality,
      tone: options.tone,
      providerUsed,
      confidence: null,
      confidenceDetails,
      alternatives,
      culturalNotes,
      culturalGuidance,
      segments: translatedSegments,
      untranslatedSegments,
      timestamp: new Date().toISOString(),
    };

    // Store in cache
    this.cache.set(cacheKey, { result, cachedAt: Date.now() });

    // Asynchronously save to user translation history if userId provided
    if (options.userId) {
      void translationRepository.saveHistory({
        userId: options.userId,
        sourceLanguage: detectedSource,
        targetLanguage: validTarget,
        originalText: cleanText,
        translatedText: primaryTranslation,
        context: effectiveTranslationContext,
        providerUsed,
      });
    }

    return result;
  }

  /**
   * Batch translation for multiple text strings in a single call.
   */
  public async translateBatch(
    texts: string[],
    targetLanguage: string,
    sourceLanguage?: string,
  ): Promise<TranslationResult[]> {
    const { sourceLanguage: validSource, targetLanguage: validTarget } =
      LanguageUtils.validateLanguages(sourceLanguage, targetLanguage);

    const cleanTexts = texts.map(t => {
      const cleaned = TextNormalizer.clean(t);
      if (!cleaned) {
        throw new ValidationError('Batch text item cannot be empty or whitespace-only.');
      }
      return cleaned;
    });

    if (!deepLTranslationProvider.isConfigured()) {
      throw new ProviderUnavailableError(
        'deepl',
        'DEEPL_API_KEY is not configured in the application environment.',
      );
    }

    if (!LanguageUtils.isDeepLSupportedTargetLanguage(validTarget)) {
      throw new ValidationError(
        `Target language '${validTarget}' is not supported by DeepL text translation.`,
        { targetLanguage: validTarget },
      );
    }

    const deepLResults = await deepLTranslationProvider.translate(
      cleanTexts,
      validSource,
      validTarget,
    );

    const targetBase = validTarget.split('-')[0].toUpperCase();
    const now = new Date().toISOString();

    return deepLResults.map((tr, idx) => {
      const orig = cleanTexts[idx] || '';
      const detected = tr.detectedSourceLanguage || validSource || 'EN';
      const isTargetLang = detected.toUpperCase() === targetBase;
      const unchanged = tr.text.trim() === orig.trim();

      const segments: TranslatedSegment[] = [
        {
          originalText: orig,
          translatedText: tr.text,
          detectedSourceLanguage: detected,
          isTranslated: !isTargetLang && !unchanged,
        },
      ];

      const untranslatedSegments: UntranslatedSegment[] =
        isTargetLang || unchanged
          ? [
              {
                originalText: orig,
                text: orig,
                reason: isTargetLang ? 'already_target_language' : 'untranslated',
                sourceLanguage: detected,
                detectedScriptOrLanguage: detected,
              },
            ]
          : [];

      return {
        originalText: orig,
        translatedText: tr.text,
        detectedSourceLanguage: detected,
        targetLanguage: validTarget,
        providerUsed: 'deepl' as const,
        confidence: null,
        confidenceDetails: {
          score: null,
          type: 'unavailable' as const,
          explanation: 'DeepL does not provide numeric confidence scores for standard text translations',
          reason: 'DeepL does not provide numeric confidence scores for standard text translations',
        },
        segments,
        untranslatedSegments,
        timestamp: now,
      };
    });
  }

  /**
   * High-accuracy translation via Groq AI model for complex reasoning or assistive queries.
   */
  public async translateViaGroq(
    text: string,
    targetLang: string,
    sourceLang?: string,
    options?: TranslationOptions,
  ): Promise<{ text: string; detectedSource?: string }> {
    if (!groqClient.isConfigured() || !text.trim()) {
      return { text };
    }

    const targetMeta = LanguageUtils.getLanguageMetadata(targetLang);
    const targetName = targetMeta.name || targetLang;
    const sourceConstraint = sourceLang ? `from ${sourceLang}` : '';
    const formalityNote = options?.formality ? `Formality level: ${options.formality}.` : '';
    const contextNote = options?.context ? `Travel context: ${options.context}.` : '';

    const prompt = `You are a professional travel translator.
Translate the following travel phrase accurately into ${targetName} (${targetLang}) ${sourceConstraint}.
${formalityNote}
${contextNote}

Source Text:
"${text}"

Return STRICT JSON ONLY:
{
  "translatedText": "Translated text in target language",
  "detectedSourceLanguage": "ISO 2-letter language code of original input (e.g. EN, JA, FR, ES)"
}
DO NOT invent unnatural honorifics or fabricated social etiquette.`;

    try {
      const response = await groqClient.generateText(
        prompt,
        'You are an expert multilingual travel translator. Output valid JSON only with no extra commentary.',
      );
      const cleanJson = response
        .trim()
        .replace(/^```(?:json)?/i, '')
        .replace(/```$/i, '')
        .trim();
      const parsed = JSON.parse(cleanJson);
      return {
        text: parsed.translatedText || text,
        detectedSource: parsed.detectedSourceLanguage || sourceLang,
      };
    } catch (err) {
      logger.warn(`Groq translation helper failed: ${(err as Error).message}`);
      return { text };
    }
  }

  public clearCache(): void {
    this.cache.clear();
  }
}

export const translationService = new TranslationService();
