/**
 * Text-to-Speech (TTS) Service.
 * Coordinates speech synthesis and session transcript tracking.
 */

import { getLogger } from '../../../core/logger.js';
import { deterministicTtsProvider } from '../providers/deterministic-tts.provider.js';
import { nativeSpeechTtsProvider } from '../providers/native-speech-tts.provider.js';
import { ITtsProvider } from '../providers/tts-provider.interface.js';
import { TtsSynthesisResult, VoicePreferences } from '../types.js';
import { voiceSessionService, VoiceSessionService } from './voice-session.service.js';

const logger = getLogger('TextToSpeechService');

export class TextToSpeechService {
  constructor(
    private readonly ttsProvider: ITtsProvider = deterministicTtsProvider,
    private readonly sessionService: VoiceSessionService = voiceSessionService,
  ) {}

  public async synthesize(
    text: string,
    options?: {
      language?: string;
      preferences?: VoicePreferences;
      sessionId?: string;
      userId?: string;
      provider?: 'native' | 'deterministic' | 'cloud';
    },
  ): Promise<TtsSynthesisResult> {
    logger.info(
      {
        textLength: text.length,
        language: options?.language,
        voiceName: options?.preferences?.voiceName,
        provider: options?.provider,
      },
      'Synthesizing spoken audio',
    );

    const targetProvider =
      options?.provider === 'native' ||
      options?.preferences?.voiceName?.startsWith('Microsoft') ||
      nativeSpeechTtsProvider.isConfigured()
        ? nativeSpeechTtsProvider
        : this.ttsProvider;

    // Do not use a tone generator or placeholder audio as a substitute for speech
    if (targetProvider.name === 'deterministic_synthesizer') {
      logger.info('No genuine TTS provider is configured on host; skipping tone generator fallback');
      return {
        audioBuffer: Buffer.alloc(0),
        audioBase64: '',
        durationMs: 0,
        format: 'wav',
        mimeType: 'audio/wav',
        sampleRate: 16000,
        channels: 1,
        bitDepth: 16,
        provider: 'unconfigured',
      };
    }

    const result = await targetProvider.synthesize(text, {
      language: options?.language,
      preferences: options?.preferences,
    });

    if (options?.sessionId) {
      try {
        await this.sessionService.addTranscriptItem(
          options.sessionId,
          {
            role: 'assistant',
            content: text,
            durationMs: result.durationMs,
            confidence: 1.0,
            detectedLanguage: options.language,
            audioFormat: result.format,
          },
          options.userId,
        );
      } catch (err) {
        logger.warn(
          { sessionId: options.sessionId, error: (err as Error).message },
          'Failed to record synthesized speech into session transcripts',
        );
      }
    }

    return result;
  }

  public getAvailableVoices(): string[] {
    return this.ttsProvider.getAvailableVoices();
  }
}

export const textToSpeechService = new TextToSpeechService();

