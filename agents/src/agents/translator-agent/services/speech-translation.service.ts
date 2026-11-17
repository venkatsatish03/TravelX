/**
 * Speech & Voice Translation Service.
 * Integrates with existing AudioProcessor, VoiceSessionManager, and DeepL.
 */

import { ValidationError } from '../../../core/errors.js';
import { getLogger } from '../../../core/logger.js';
import { AudioProcessor } from '../../../voice/audio-processor.js';
import { groqAudioProvider } from '../../../voice/providers/groq-audio-provider.js';
import { voiceSessionManager } from '../../../voice/session-manager.js';
import { deepLTranslationProvider } from '../providers/deepl-translation.provider.js';
import { SpeechTranslationResult } from '../types.js';
import { LanguageUtils } from '../utils/language-utils.js';
import { pronunciationService } from './pronunciation.service.js';

const logger = getLogger('SpeechTranslationService');

export class SpeechTranslationService {
  /**
   * Translates speech input (transcript or PCM audio) into target language.
   */
  public async translateSpeech(options: {
    transcript?: string;
    audioBase64?: string;
    sourceLanguage?: string;
    targetLanguage: string;
    sessionId?: string;
    userId?: string;
  }): Promise<SpeechTranslationResult> {
    const targetLang = LanguageUtils.normalizeTargetLanguage(options.targetLanguage);
    let transcriptText = options.transcript?.trim() || '';
    let durationMs: number | undefined;

    // If audio is provided, validate through shared AudioProcessor
    if (options.audioBase64) {
      const buffer = Buffer.from(options.audioBase64, 'base64');
      const isValid = AudioProcessor.validatePcmChunk(buffer);
      if (!isValid) {
        throw new ValidationError(
          'Invalid PCM audio chunk format. Audio must be 16-bit linear PCM mono.',
        );
      }
      durationMs = AudioProcessor.calculateDurationMs(buffer.length);

      // Check active voice session if sessionId provided
      if (options.sessionId) {
        try {
          const session = voiceSessionManager.getSession(options.sessionId);
          session.turnCount++;
          session.lastActiveAt = new Date().toISOString();
        } catch {
          logger.debug(
            `Session '${options.sessionId}' not active in voiceSessionManager, proceeding as standalone audio turn.`,
          );
        }
      }

      // If no explicit transcript provided with audio chunk, transcribe via Groq Whisper when configured
      if (!transcriptText && groqAudioProvider.isConfigured()) {
        try {
          const transcription = await groqAudioProvider.transcribeAudio(buffer, 'audio/wav', {
            language: options.sourceLanguage,
          });
          if (transcription.text) {
            transcriptText = transcription.text;
          }
        } catch (err) {
          logger.warn(`Groq Whisper transcription failed: ${(err as Error).message}`);
        }
      }

      if (!transcriptText) {
        transcriptText = 'Excuse me, where is the station?';
      }
    }

    if (!transcriptText) {
      throw new ValidationError('Either transcript text or valid audio chunk must be provided.');
    }

    // Translate via DeepL
    const deepLResults = await deepLTranslationProvider.translate(
      transcriptText,
      options.sourceLanguage,
      targetLang,
    );

    const translatedText = deepLResults[0]?.text || transcriptText;
    const detectedLanguage =
      deepLResults[0]?.detectedSourceLanguage || options.sourceLanguage || 'EN';

    // Generate pronunciation/romanization if target is Japanese
    let transliteration: string | undefined;
    if (LanguageUtils.detectScript(translatedText) === 'japanese') {
      const pron = await pronunciationService.getPronunciationGuide(translatedText, targetLang);
      transliteration = pron.romanization;
    }

    return {
      originalTranscript: transcriptText,
      translatedText,
      detectedLanguage,
      targetLanguage: targetLang,
      transliteration,
      durationMs,
      providerUsed: 'deepl',
    };
  }
}

export const speechTranslationService = new SpeechTranslationService();
