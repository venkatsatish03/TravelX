/**
 * JOURNEY AI Engine — Production Translator Agent.
 * Integrates DeepL, Gemini contextual & multimodal intelligence, and voice infrastructure.
 */

import { AgentExecutionStatus, AgentName } from '../../config/constants.js';
import { getLogger } from '../../core/logger.js';
import { AbstractBaseAgent } from '../../orchestration/registry.js';
import { AgentResponse } from '../../orchestration/schemas.js';
import { TravelState } from '../../orchestration/state.js';
import { TranslatorOutput, TranslatorOutputSchema } from './schemas.js';
import { culturalContextService } from './services/cultural-context.service.js';
import { imageTranslationService } from './services/image-translation.service.js';
import { phrasebookService } from './services/phrasebook.service.js';
import { translationService } from './services/translation.service.js';

const logger = getLogger('TranslatorAgent');

export class TranslatorAgent extends AbstractBaseAgent {
  readonly agentName = AgentName.TRANSLATOR;
  readonly description =
    'Translates multilingual travel phrases, interprets menus and signs, facilitates bidirectional conversation, and provides cultural etiquette guidance.';
  readonly supportedIntents = [
    'translate_text',
    'translate_conversation',
    'translate_image',
    'translate_speech',
    'pronunciation',
    'phrasebook',
    'cultural_communication',
    'translation',
  ];
  readonly inputSchema = TranslatorOutputSchema; // validated on return
  readonly outputSchema = TranslatorOutputSchema;

  async execute(state: TravelState): Promise<AgentResponse> {
    const startTime = Date.now();
    const query = state.query || '';
    logger.info(`Executing ${this.agentName} (Production Agent) for query: '${query}'`);

    const tripContext = (state.tripContext as Record<string, unknown>) || {};
    const userContext = (state.userContext as Record<string, unknown>) || {};
    const metadata = (tripContext.metadata as Record<string, unknown>) || {};
    const targetCountry =
      (tripContext.country as string) ||
      (tripContext.destination as string) ||
      (userContext.country as string) ||
      (userContext.city as string) ||
      'Japan';
    const isJapan =
      targetCountry.toLowerCase().includes('japan') ||
      targetCountry.toLowerCase().includes('tokyo') ||
      targetCountry.toLowerCase().includes('kyoto') ||
      targetCountry.toLowerCase().includes('osaka');
    const targetLang = isJapan ? 'JA' : 'EN-US';

    try {
      // Determine operation from query or state intent
      const lowerQuery = query.toLowerCase();

      // Case 1: Image / Menu translation
      if (
        lowerQuery.includes('menu') ||
        lowerQuery.includes('sign') ||
        lowerQuery.includes('translate this image') ||
        metadata.image
      ) {
        const imageBase64 = (metadata.image as string) || '';
        if (imageBase64) {
          const mimeType = (metadata.mimeType as string) || 'image/jpeg';
          const imgResult = await imageTranslationService.translateImage(
            imageBase64,
            mimeType,
            'menu',
            'EN',
          );

          const output: TranslatorOutput = {
            agentName: 'translator_agent',
            status: 'success',
            operation: 'translate_image',
            translatedText: imgResult.fullTranslatedText,
            detectedSourceLanguage: imgResult.detectedLanguage,
            targetLanguage: imgResult.targetLanguage,
            menuItems: imgResult.menuItems,
            allergenWarning: imgResult.allergenWarning,
            providerUsed: imgResult.providerUsed,
            confidence: 0.95,
            syllables: [],
            culturalNotes: imgResult.generalAdvice || [],
            alternatives: [],
            timestamp: new Date().toISOString(),
          };

          return {
            agentName: this.agentName,
            status: AgentExecutionStatus.SUCCESS,
            result: output,
            confidence: 0.95,
            sources: ['Gemini Multimodal OCR', 'DeepL Translation'],
            retrievedAt: new Date().toISOString(),
            warnings: [],
            requiresUserAction: false,
            error: null,
          };
        }
      }

      // Case 2: Phrasebook request
      if (
        lowerQuery.includes('phrasebook') ||
        lowerQuery.includes('common phrases') ||
        lowerQuery.includes('how to say')
      ) {
        const phrases = phrasebookService.getPhrasesForDestination(targetCountry, targetLang);
        const top = phrases.slice(0, 5);
        const textSummary = top
          .map(p => `• ${p.originalPhrase}: ${p.translation} (${p.transliteration || ''})`)
          .join('\n');

        const output: TranslatorOutput = {
          agentName: 'translator_agent',
          status: 'success',
          operation: 'phrasebook',
          translatedText: textSummary,
          detectedSourceLanguage: 'EN',
          targetLanguage: targetLang,
          providerUsed: 'phrasebook',
          confidence: 1.0,
          syllables: [],
          culturalNotes: ['Curated native travel phrasebook'],
          alternatives: top.map(p => p.translation),
          timestamp: new Date().toISOString(),
        };

        return {
          agentName: this.agentName,
          status: AgentExecutionStatus.SUCCESS,
          result: output,
          confidence: 1.0,
          sources: ['Curated Travel Phrasebook'],
          retrievedAt: new Date().toISOString(),
          warnings: [],
          requiresUserAction: false,
          error: null,
        };
      }

      // Case 3: Cultural Communication & Etiquette
      if (
        lowerQuery.includes('etiquette') ||
        lowerQuery.includes('polite') ||
        lowerQuery.includes('how to ask')
      ) {
        const advice = await culturalContextService.getSituationalEtiquette(query, targetLang);

        const output: TranslatorOutput = {
          agentName: 'translator_agent',
          status: 'success',
          operation: 'cultural_communication',
          translatedText: advice.recommendedPhrase,
          detectedSourceLanguage: 'EN',
          targetLanguage: advice.targetLanguage,
          transliteration: advice.naturalMeaning,
          providerUsed: 'cultural_service',
          confidence: 0.95,
          syllables: [],
          culturalNotes: [
            advice.culturalContext,
            ...(advice.nonVerbalCues?.map(c => `Gesture: ${c}`) || []),
            advice.relevantCaution ? `Caution: ${advice.relevantCaution}` : '',
          ].filter(Boolean),
          alternatives: advice.alternativeWording || [],
          timestamp: new Date().toISOString(),
        };

        return {
          agentName: this.agentName,
          status: AgentExecutionStatus.SUCCESS,
          result: output,
          confidence: 0.95,
          sources: ['Intercultural Communication Intelligence'],
          retrievedAt: new Date().toISOString(),
          warnings: [],
          requiresUserAction: false,
          error: null,
        };
      }

      // Case 4: Default Text Translation
      let textToTranslate = query
        .replace(/^(please )?translate(:|\s+into\s+[a-z]+:?)?/i, '')
        .replace(/^how (do you|to) say\s+/i, '')
        .replace(/\s+in (japanese|french|spanish|german|italian)\??$/i, '')
        .trim();

      if (!textToTranslate) textToTranslate = query;

      const transResult = await translationService.translateText(textToTranslate, {
        targetLanguage: targetLang,
        context: 'general',
        userId: state.userId,
      });

      const elapsed = Date.now() - startTime;
      logger.info(
        `Translation completed in ${elapsed}ms: '${textToTranslate}' -> '${transResult.translatedText}'`,
      );

      const output: TranslatorOutput = {
        agentName: 'translator_agent',
        status: 'success',
        operation: 'translate_text',
        translatedText: transResult.translatedText,
        detectedSourceLanguage: transResult.detectedSourceLanguage,
        targetLanguage: transResult.targetLanguage,
        transliteration: transResult.transliteration,
        phoneticPronunciation: transResult.phoneticPronunciation,
        syllables: transResult.syllables || [],
        culturalNotes: transResult.culturalNotes || [],
        alternatives: transResult.alternatives || [],
        providerUsed: transResult.providerUsed,
        confidence: transResult.confidence ?? 0.98,
        timestamp: transResult.timestamp,
      };

      return {
        agentName: this.agentName,
        status: AgentExecutionStatus.SUCCESS,
        result: output,
        confidence: output.confidence ?? 1.0,
        sources: [transResult.providerUsed === 'deepl' ? 'DeepL API' : 'Translation Service'],
        retrievedAt: output.timestamp,
        warnings: [],
        requiresUserAction: false,
        error: null,
      };
    } catch (err) {
      logger.error(`TranslatorAgent execution error: ${(err as Error).message}`);
      return {
        agentName: this.agentName,
        status: AgentExecutionStatus.FAILURE,
        result: null,
        confidence: 0.0,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: ['Translation execution failed.'],
        error: (err as Error).message,
        requiresUserAction: false,
      };
    }
  }
}

export const translatorAgent = new TranslatorAgent();
