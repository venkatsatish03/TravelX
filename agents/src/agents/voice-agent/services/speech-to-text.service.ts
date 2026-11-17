/**
 * Speech-to-Text (STT) Service.
 * Validates audio payloads and coordinates transcription with Groq Whisper STT.
 */

import { getLogger } from '../../../core/logger.js';
import { groqSttProvider } from '../providers/groq-stt.provider.js';
import { ISttProvider } from '../providers/stt-provider.interface.js';
import { SttTranscriptionResult } from '../types.js';
import { audioValidationService, AudioValidationService } from './audio-validation.service.js';
import { voiceSessionService, VoiceSessionService } from './voice-session.service.js';

const logger = getLogger('SpeechToTextService');

export class SpeechToTextService {
  constructor(
    private readonly sttProvider: ISttProvider = groqSttProvider,
    private readonly validator: AudioValidationService = audioValidationService,
    private readonly sessionService: VoiceSessionService = voiceSessionService,
  ) {}

  public async transcribe(
    audio: Buffer | Uint8Array,
    mimeType?: string,
    options?: {
      language?: string;
      prompt?: string;
      sessionId?: string;
      userId?: string;
      maxDurationSeconds?: number;
    },
  ): Promise<SttTranscriptionResult> {
    const nodeBuffer = Buffer.isBuffer(audio) ? audio : Buffer.from(audio);

    // 1. Validate audio format, size, duration, and magic bytes
    const validation = this.validator.validateAudio(
      nodeBuffer,
      mimeType,
      options?.maxDurationSeconds,
    );

    logger.info(
      {
        format: validation.format,
        sizeBytes: validation.sizeBytes,
        durationMs: validation.durationMs,
        language: options?.language,
      },
      'Transcribing validated audio buffer',
    );

    // 2. Invoke STT provider
    const result = await this.sttProvider.transcribe(nodeBuffer, validation.mimeType, {
      language: options?.language,
      prompt: options?.prompt,
    });

    // 3. Attach measured duration if provider didn't return one
    if (!result.durationMs && validation.durationMs) {
      result.durationMs = validation.durationMs;
    }

    // 4. Optionally record to voice session history
    if (options?.sessionId) {
      try {
        await this.sessionService.addTranscriptItem(
          options.sessionId,
          {
            role: 'user',
            content: result.text,
            durationMs: result.durationMs,
            confidence: result.confidence,
            detectedLanguage: result.language,
            audioFormat: validation.format,
          },
          options.userId,
        );
      } catch (err) {
        logger.warn(
          { sessionId: options.sessionId, error: (err as Error).message },
          'Failed to persist transcript item into session history',
        );
      }
    }

    return result;
  }
}

export const speechToTextService = new SpeechToTextService();

