/**
 * Bidirectional Conversation Translation Service.
 * Manages live traveler-to-local alternating conversations with session history.
 */

import { SessionError } from '../../../core/errors.js';
import { translationRepository } from '../repositories/translation.repository.js';
import { ConversationMessage, ConversationSession, TranslationContext } from '../types.js';
import { LanguageUtils } from '../utils/language-utils.js';
import { languageDetectionService } from './language-detection.service.js';
import { pronunciationService } from './pronunciation.service.js';
import { translationService } from './translation.service.js';

export class ConversationTranslationService {
  /**
   * Starts a new two-way translation conversation session.
   */
  public async startSession(
    userId: string | undefined,
    languageA = 'EN',
    languageB = 'JA',
    context?: TranslationContext,
    speakerAName = 'Traveler',
    speakerBName = 'Local',
  ): Promise<ConversationSession> {
    const normA = LanguageUtils.normalizeTargetLanguage(languageA);
    const normB = LanguageUtils.normalizeTargetLanguage(languageB);

    return translationRepository.createConversationSession({
      userId,
      languageA: normA,
      languageB: normB,
      speakerAName,
      speakerBName,
      context,
      status: 'active',
    });
  }

  /**
   * Translates an incoming conversation turn, automatically routing to the other participant's language.
   */
  public async translateTurn(
    sessionId: string,
    text: string,
    speaker: 'traveler' | 'local' | 'speaker_a' | 'speaker_b' = 'traveler',
  ): Promise<{
    message: ConversationMessage;
    session: ConversationSession;
    history: ConversationMessage[];
  }> {
    const session = await translationRepository.getConversationSession(sessionId);
    if (!session || session.status === 'closed') {
      throw new SessionError(sessionId, `Active conversation session '${sessionId}' not found.`);
    }

    const cleanText = text.trim();
    const detection = await languageDetectionService.detectLanguage(cleanText);
    const detectedBase = detection.language.split(/[-_]/)[0].toUpperCase();
    const langABase = session.languageA.split(/[-_]/)[0].toUpperCase();
    const langBBase = session.languageB.split(/[-_]/)[0].toUpperCase();

    // Determine target language based on detected language or speaker role
    let targetLanguage: string;
    let sourceLanguage: string;

    if (detectedBase === langABase) {
      sourceLanguage = session.languageA;
      targetLanguage = session.languageB;
    } else if (detectedBase === langBBase) {
      sourceLanguage = session.languageB;
      targetLanguage = session.languageA;
    } else {
      // Fallback by speaker role
      if (speaker === 'traveler' || speaker === 'speaker_a') {
        sourceLanguage = session.languageA;
        targetLanguage = session.languageB;
      } else {
        sourceLanguage = session.languageB;
        targetLanguage = session.languageA;
      }
    }

    // Translate via core translation service
    const transResult = await translationService.translateText(cleanText, {
      sourceLanguage,
      targetLanguage,
      context: session.context,
    });

    // Provide transliteration if target is non-Latin
    let transliteration = transResult.transliteration;
    if (!transliteration && LanguageUtils.detectScript(transResult.translatedText) === 'japanese') {
      const guide = await pronunciationService.getPronunciationGuide(
        transResult.translatedText,
        targetLanguage,
      );
      transliteration = guide.romanization;
    }

    // Persist turn message
    const message = await translationRepository.saveConversationMessage({
      sessionId,
      speaker,
      sourceLanguage,
      targetLanguage,
      originalText: cleanText,
      translatedText: transResult.translatedText,
      transliteration,
    });

    const updatedSession =
      (await translationRepository.getConversationSession(sessionId)) || session;
    const history = await translationRepository.getConversationMessages(sessionId);

    return {
      message,
      session: updatedSession,
      history,
    };
  }

  public async getSession(
    sessionId: string,
  ): Promise<{ session: ConversationSession; messages: ConversationMessage[] }> {
    const session = await translationRepository.getConversationSession(sessionId);
    if (!session) {
      throw new SessionError(sessionId, `Conversation session '${sessionId}' not found.`);
    }
    const messages = await translationRepository.getConversationMessages(sessionId);
    return { session, messages };
  }

  public async closeSession(sessionId: string): Promise<boolean> {
    return translationRepository.deleteConversationSession(sessionId);
  }
}

export const conversationTranslationService = new ConversationTranslationService();
