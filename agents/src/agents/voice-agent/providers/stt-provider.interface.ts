/**
 * Speech-to-Text (STT) Provider Interface.
 */

import { SttTranscriptionResult } from '../types.js';

export interface ISttProvider {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  transcribe(
    audio: Buffer | Uint8Array,
    mimeType: string,
    options?: {
      language?: string;
      prompt?: string;
      temperature?: number;
    },
  ): Promise<SttTranscriptionResult>;
}

