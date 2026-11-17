/**
 * Groq Whisper Audio Transcription Provider for Voice interactions.
 * Handles audio speech-to-text transcription with language detection and duration tracking.
 *
 * NOTE: Groq natively provides ultra-fast batch and turn-based audio transcription
 * via Whisper Large v3 (and v3 Turbo). For bidirectional full-duplex conversational audio
 * streams (speech-to-speech without intermediate text), Groq does not currently provide
 * native full-duplex live WebSocket audio synthesis. Therefore, speech-to-text uses Groq Whisper,
 * while real-time bidirectional streaming session structures are preserved in the session manager.
 */

import { getLogger } from '../../core/logger.js';
import { groqClient } from '../../integrations/groq/groq.client.js';
import { GroqTranscriptionResult } from '../../integrations/groq/groq.types.js';

const logger = getLogger('GroqAudioProvider');

export interface BaseGroqAudioProvider {
  isConfigured(): boolean;
  transcribeAudio(
    audioBuffer: Buffer | Uint8Array,
    mimeType: string,
    options?: { language?: string; prompt?: string },
  ): Promise<GroqTranscriptionResult>;
}

export class GroqAudioProvider implements BaseGroqAudioProvider {
  public isConfigured(): boolean {
    return groqClient.isConfigured() && !groqClient.isRateLimited();
  }

  public async transcribeAudio(
    audioBuffer: Buffer | Uint8Array,
    mimeType: string,
    options?: { language?: string; prompt?: string },
  ): Promise<GroqTranscriptionResult> {
    logger.info(
      { byteLength: audioBuffer.length, mimeType, language: options?.language },
      'Transcribing audio with Groq Whisper',
    );

    return groqClient.transcribeAudio(audioBuffer, mimeType, options);
  }
}

export const groqAudioProvider = new GroqAudioProvider();

