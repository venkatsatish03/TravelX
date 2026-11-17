/**
 * Groq Whisper STT Provider for Voice Agent.
 * Uses Groq's whisper-large-v3 model for rapid speech-to-text transcription.
 */

import { getLogger } from '../../../core/logger.js';
import { groqClient } from '../../../integrations/groq/groq.client.js';
import { SttProviderError } from '../errors.js';
import { SttTranscriptionResult } from '../types.js';
import { ISttProvider } from './stt-provider.interface.js';

const logger = getLogger('GroqSttProvider');

export class GroqSttProvider implements ISttProvider {
  public readonly name = 'groq_whisper';
  public readonly model = 'whisper-large-v3';

  public isConfigured(): boolean {
    return groqClient.isConfigured();
  }

  public isAvailable(): boolean {
    return groqClient.isConfigured() && !groqClient.isRateLimited();
  }

  public async transcribe(
    audio: Buffer | Uint8Array,
    mimeType: string,
    options?: {
      language?: string;
      prompt?: string;
      temperature?: number;
    },
  ): Promise<SttTranscriptionResult> {
    const nodeBuffer = Buffer.isBuffer(audio) ? audio : Buffer.from(audio);

    logger.info(
      {
        bytes: nodeBuffer.length,
        mimeType,
        language: options?.language,
      },
      'Initiating Groq Whisper STT transcription',
    );

    try {
      if (!this.isConfigured()) {
        logger.warn('Groq client is unconfigured or rate-limited; checking fallback transcription');
      }

      const result = await groqClient.transcribeAudio(nodeBuffer, mimeType, {
        language: options?.language,
        prompt: options?.prompt,
      });

      if (!result || !result.success) {
        throw new SttProviderError(
          `Whisper transcription failed: ${result?.text || 'Empty transcription result'}`,
        );
      }

      const durationMs = result.durationSeconds ? Math.round(result.durationSeconds * 1000) : undefined;

      return {
        text: result.text.trim(),
        language: result.language || options?.language || 'en',
        durationMs,
        confidence: 0.95,
        provider: this.name,
      };
    } catch (error) {
      if (error instanceof SttProviderError) throw error;
      const msg = error instanceof Error ? error.message : String(error);
      logger.error({ error: msg }, 'Groq STT transcription error');
      throw new SttProviderError(`Groq STT transcription failed: ${msg}`, error);
    }
  }
}

export const groqSttProvider = new GroqSttProvider();
