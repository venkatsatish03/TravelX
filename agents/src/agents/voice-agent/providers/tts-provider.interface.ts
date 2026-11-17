/**
 * Text-to-Speech (TTS) Provider Interface.
 */

import { TtsSynthesisResult, VoicePreferences } from '../types.js';

export interface ITtsProvider {
  readonly name: string;
  isConfigured(): boolean;
  synthesize(
    text: string,
    options?: {
      language?: string;
      preferences?: VoicePreferences;
    },
  ): Promise<TtsSynthesisResult>;
  getAvailableVoices(): string[];
}

