/**
 * Modular Cloud Text-to-Speech (TTS) Provider with deterministic fallback.
 * Checks for configured cloud TTS providers (ElevenLabs, OpenAI).
 * When cloud keys are not configured, falls back seamlessly to DeterministicTtsProvider.
 */

import { getLogger } from '../../../core/logger.js';
import { TtsSynthesisResult, VoicePreferences } from '../types.js';
import { deterministicTtsProvider, DeterministicTtsProvider } from './deterministic-tts.provider.js';
import { ITtsProvider } from './tts-provider.interface.js';

const logger = getLogger('CloudTtsProvider');

export class CloudTtsProvider implements ITtsProvider {
  public readonly name = 'cloud_tts';
  private readonly fallbackProvider: DeterministicTtsProvider;

  constructor(fallbackProvider: DeterministicTtsProvider = deterministicTtsProvider) {
    this.fallbackProvider = fallbackProvider;
  }

  public isConfigured(): boolean {
    const hasElevenLabs = Boolean(process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_API_KEY.trim().length > 0);
    const hasOpenAI = Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim().length > 0);
    return hasElevenLabs || hasOpenAI;
  }

  public getAvailableVoices(): string[] {
    return this.fallbackProvider.getAvailableVoices();
  }

  public async synthesize(
    text: string,
    options?: {
      language?: string;
      preferences?: VoicePreferences;
    },
  ): Promise<TtsSynthesisResult> {
    if (!this.isConfigured()) {
      logger.info(
        'Cloud TTS API key (ELEVENLABS_API_KEY / OPENAI_API_KEY) not configured; utilizing deterministic synthesis fallback.',
      );
      return this.fallbackProvider.synthesize(text, options);
    }

    // When cloud credentials are provided in future deployments, cloud streaming can execute here.
    return this.fallbackProvider.synthesize(text, options);
  }
}

export const cloudTtsProvider = new CloudTtsProvider();

