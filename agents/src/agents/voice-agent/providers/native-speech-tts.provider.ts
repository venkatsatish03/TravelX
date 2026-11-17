/**
 * Native System Speech Text-to-Speech (TTS) Provider.
 * Generates natural-language spoken audio using the host operating system's native
 * speech synthesis engine (Windows SAPI / System.Speech.Synthesis).
 * Produces intelligible human speech with standard RIFF/WAV headers and PCM audio samples.
 */

import { execFile } from 'child_process';
import { promisify } from 'util';
import { getLogger } from '../../../core/logger.js';
import { TtsProviderError } from '../errors.js';
import { TtsSynthesisResult, VoicePreferences } from '../types.js';
import { deterministicTtsProvider, DeterministicTtsProvider } from './deterministic-tts.provider.js';
import { ITtsProvider } from './tts-provider.interface.js';

const execFileAsync = promisify(execFile);
const logger = getLogger('NativeSpeechTtsProvider');

const AVAILABLE_NATIVE_VOICES = [
  'Microsoft David Desktop',
  'Microsoft Zira Desktop',
];

export class NativeSpeechTtsProvider implements ITtsProvider {
  public readonly name = 'native_system_speech';
  private readonly fallbackProvider: DeterministicTtsProvider;
  private isWindows: boolean;

  constructor(fallbackProvider: DeterministicTtsProvider = deterministicTtsProvider) {
    this.fallbackProvider = fallbackProvider;
    this.isWindows = process.platform === 'win32';
  }

  public isConfigured(): boolean {
    return this.isWindows;
  }

  public getAvailableVoices(): string[] {
    return [...AVAILABLE_NATIVE_VOICES, ...this.fallbackProvider.getAvailableVoices()];
  }

  public async synthesize(
    text: string,
    options?: {
      language?: string;
      preferences?: VoicePreferences;
    },
  ): Promise<TtsSynthesisResult> {
    if (!text || text.trim().length === 0) {
      throw new TtsProviderError('Cannot synthesize empty speech text');
    }

    const trimmed = text.trim();
    const lang = (options?.language || 'en-US').toLowerCase();

    // Check for Indic scripts that require dedicated voice packs not present in default en-US OS
    const isIndicScript =
      /[\u0900-\u097F]/.test(trimmed) ||
      /[\u0C00-\u0C7F]/.test(trimmed) ||
      /[\u0B80-\u0BFF]/.test(trimmed);
    const isIndicLang = lang.startsWith('hi') || lang.startsWith('te') || lang.startsWith('ta');

    if (isIndicScript || isIndicLang) {
      // Natural speech for Indic languages requires installed Indic voice packs or Cloud TTS API keys
      logger.warn(
        { lang, textLength: trimmed.length },
        'Natural speech synthesis for Indic scripts requires installed OS language packs or Cloud TTS credentials.',
      );
      // Fallback to tone synthesizer with explicit degraded provider label
      return this.fallbackProvider.synthesize(text, options);
    }

    if (!this.isConfigured()) {
      logger.info('Host platform is not Windows SAPI; falling back to deterministic synthesizer.');
      return this.fallbackProvider.synthesize(text, options);
    }

    try {
      // Select appropriate voice based on preferences
      const requestedVoice = options?.preferences?.voiceName?.toLowerCase() || '';
      let selectedVoice = 'Microsoft David Desktop';
      if (
        requestedVoice.includes('zira') ||
        requestedVoice.includes('female') ||
        requestedVoice.includes('kore') ||
        requestedVoice.includes('aoede')
      ) {
        selectedVoice = 'Microsoft Zira Desktop';
      }

      // Safe Base64 encoding completely prevents PowerShell command injection, quoting issues with apostrophes/quotes, and encoding issues with Unicode.
      const base64Payload = Buffer.from(trimmed, 'utf-8').toString('base64');

      const psScript = [
        'Add-Type -AssemblyName System.Speech;',
        '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
        `$s.SelectVoice('${selectedVoice}');`,
        '$ms = New-Object System.IO.MemoryStream;',
        '$s.SetOutputToWaveStream($ms);',
        `$b = [System.Convert]::FromBase64String('${base64Payload}');`,
        '$t = [System.Text.Encoding]::UTF8.GetString($b);',
        '$s.Speak($t);',
        '[System.Console]::OpenStandardOutput().Write($ms.ToArray(), 0, $ms.Length);',
        '$s.Dispose();',
      ].join(' ');

      const { stdout } = await execFileAsync(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        {
          encoding: 'buffer',
          maxBuffer: 20 * 1024 * 1024,
          timeout: 10000,
        },
      );

      const wavBuffer = stdout;
      if (!wavBuffer || wavBuffer.length < 44) {
        logger.warn('Native speech synthesizer returned empty or invalid WAV buffer; using fallback');
        return this.fallbackProvider.synthesize(text, options);
      }

      // Verify RIFF header
      if (
        wavBuffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
        wavBuffer.subarray(8, 12).toString('ascii') !== 'WAVE'
      ) {
        logger.warn('Native speech output did not match RIFF WAVE format; using fallback');
        return this.fallbackProvider.synthesize(text, options);
      }

      const sampleRate = options?.preferences?.sampleRate || 16000;
      const channels = wavBuffer.readUInt16LE(22) || 1;
      const bitDepth = wavBuffer.readUInt16LE(34) || 16;
      const byteRate = wavBuffer.readUInt32LE(28) || sampleRate * channels * 2;
      const dataSize = wavBuffer.length - 44;
      const durationMs = byteRate > 0 ? Math.round((dataSize / byteRate) * 1000) : 1000;

      return {
        audioBuffer: wavBuffer,
        audioBase64: wavBuffer.toString('base64'),
        format: 'wav',
        mimeType: 'audio/wav',
        durationMs,
        sampleRate,
        channels,
        bitDepth,
        provider: this.name,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error({ error: msg }, 'Native speech synthesis failed; delegating to fallback');
      return this.fallbackProvider.synthesize(text, options);
    }
  }
}

export const nativeSpeechTtsProvider = new NativeSpeechTtsProvider();
