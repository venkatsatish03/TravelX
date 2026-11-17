/**
 * Audio Validation Service for Voice Agent.
 * Validates audio payloads, headers, magic bytes, MIME types, sizes, and durations.
 */

import {
  AudioDurationExceededError,
  AudioTooLargeError,
  InvalidAudioError,
  UnsupportedAudioFormatError,
} from '../errors.js';
import { AudioValidationResult, SupportedAudioFormat } from '../types.js';

export const MAX_AUDIO_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MIN_AUDIO_SIZE_BYTES = 100; // Under 100 bytes is considered empty or truncated
export const DEFAULT_MAX_AUDIO_DURATION_SEC = 60; // 60 seconds default
export const MAX_ALLOWED_AUDIO_DURATION_SEC = 300; // 5 minutes upper bound

export class AudioValidationService {
  /**
   * Detects the audio format from buffer magic bytes.
   */
  public detectAudioFormat(buffer: Buffer): SupportedAudioFormat | 'unknown' {
    if (!buffer || buffer.length < 4) {
      return 'unknown';
    }

    // WAV: 'RIFF' .... 'WAVE'
    if (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WAVE'
    ) {
      return 'wav';
    }

    // MP3: 'ID3' or MPEG sync frame (0xFF followed by 0xE0 mask)
    if (buffer.length >= 3 && buffer.subarray(0, 3).toString('ascii') === 'ID3') {
      return 'mp3';
    }
    if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) {
      return 'mp3';
    }

    // OGG: 'OggS'
    if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS') {
      return 'ogg';
    }

    // M4A: 'ftyp' at offset 4
    if (buffer.length >= 8 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
      return 'm4a';
    }

    // AAC (ADTS): syncword 0xFFF (0xFF followed by 0xF0 mask)
    if (buffer.length >= 2 && buffer[0] === 0xff && (buffer[1] & 0xf0) === 0xf0) {
      return 'm4a';
    }

    // WEBM: EBML signature 1A 45 DF A3
    if (
      buffer.length >= 4 &&
      buffer[0] === 0x1a &&
      buffer[1] === 0x45 &&
      buffer[2] === 0xdf &&
      buffer[3] === 0xa3
    ) {
      return 'webm';
    }

    return 'unknown';
  }

  /**
   * Extracts sampleRate, channels, and duration from WAV headers.
   */
  public parseWavHeader(buffer: Buffer): {
    channels: number;
    sampleRate: number;
    byteRate: number;
    durationMs: number;
  } | null {
    if (buffer.length < 44) return null;
    if (
      buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      buffer.subarray(8, 12).toString('ascii') !== 'WAVE'
    ) {
      return null;
    }

    try {
      const channels = buffer.readUInt16LE(22);
      const sampleRate = buffer.readUInt32LE(24);
      const byteRate = buffer.readUInt32LE(28);

      let dataOffset = 36;
      let dataSize = 0;

      // Find data chunk
      while (dataOffset + 8 <= buffer.length) {
        const chunkId = buffer.subarray(dataOffset, dataOffset + 4).toString('ascii');
        const chunkSize = buffer.readUInt32LE(dataOffset + 4);
        if (chunkId === 'data') {
          dataSize = chunkSize;
          break;
        }
        dataOffset += 8 + chunkSize;
      }

      if (dataSize === 0) {
        dataSize = buffer.length - 44;
      }

      const durationMs = byteRate > 0 ? (dataSize / byteRate) * 1000 : 0;
      return { channels, sampleRate, byteRate, durationMs };
    } catch {
      return null;
    }
  }

  /**
   * Validates an audio buffer against size, format, and duration limits.
   */
  public validateAudio(
    buffer: Buffer | Uint8Array,
    declaredMimeType?: string,
    maxDurationSeconds: number = DEFAULT_MAX_AUDIO_DURATION_SEC,
  ): AudioValidationResult {
    if (!buffer || buffer.length === 0) {
      throw new InvalidAudioError('Audio buffer is empty');
    }

    const nodeBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);

    if (nodeBuffer.length < MIN_AUDIO_SIZE_BYTES) {
      throw new InvalidAudioError(
        `Audio payload is too small (${nodeBuffer.length} bytes, minimum ${MIN_AUDIO_SIZE_BYTES} bytes required)`,
      );
    }

    if (nodeBuffer.length > MAX_AUDIO_SIZE_BYTES) {
      throw new AudioTooLargeError(nodeBuffer.length, MAX_AUDIO_SIZE_BYTES);
    }

    const detectedFormat = this.detectAudioFormat(nodeBuffer);
    const mime = (declaredMimeType || '').toLowerCase();

    // Determine effective format
    let effectiveFormat: SupportedAudioFormat | 'unknown' = detectedFormat;
    if (effectiveFormat === 'unknown') {
      if (mime.includes('wav')) effectiveFormat = 'wav';
      else if (mime.includes('mpeg') || mime.includes('mp3')) effectiveFormat = 'mp3';
      else if (mime.includes('ogg')) effectiveFormat = 'ogg';
      else if (mime.includes('m4a') || mime.includes('mp4') || mime.includes('aac')) effectiveFormat = 'm4a';
      else if (mime.includes('webm')) effectiveFormat = 'webm';
      else if (mime.includes('pcm') || mime.includes('raw')) {
        // Raw 16-bit PCM must have an even byte count
        if (nodeBuffer.length % 2 === 0) {
          effectiveFormat = 'pcm_16000';
        }
      }
    }

    if (effectiveFormat === 'unknown') {
      throw new UnsupportedAudioFormatError(
        declaredMimeType || 'unrecognized audio binary header',
      );
    }

    // Calculate duration
    let durationMs = 0;
    let sampleRate = 16000;
    let channels = 1;

    if (effectiveFormat === 'wav') {
      const wavMeta = this.parseWavHeader(nodeBuffer);
      if (wavMeta) {
        durationMs = wavMeta.durationMs;
        sampleRate = wavMeta.sampleRate;
        channels = wavMeta.channels;
      } else {
        // Fallback estimate for wav: standard 16kHz mono 16-bit is 32000 bytes/sec
        durationMs = ((nodeBuffer.length - 44) / 32000) * 1000;
      }
    } else if (effectiveFormat === 'pcm_16000') {
      // 16-bit mono 16kHz = 32 bytes per millisecond
      durationMs = nodeBuffer.length / 32;
    } else if (effectiveFormat === 'mp3') {
      // Approximate MP3 duration assuming average 128 kbps (16000 bytes/sec)
      durationMs = (nodeBuffer.length / 16000) * 1000;
    } else {
      // Conservative estimate for compressed audio (~96 kbps)
      durationMs = (nodeBuffer.length / 12000) * 1000;
    }

    const maxSeconds = Math.min(maxDurationSeconds, MAX_ALLOWED_AUDIO_DURATION_SEC);
    if (durationMs > maxSeconds * 1000) {
      throw new AudioDurationExceededError(durationMs / 1000, maxSeconds);
    }

    const resolvedMime =
      effectiveFormat === 'wav'
        ? 'audio/wav'
        : effectiveFormat === 'mp3'
          ? 'audio/mpeg'
          : effectiveFormat === 'ogg'
            ? 'audio/ogg'
            : effectiveFormat === 'm4a'
              ? 'audio/m4a'
              : effectiveFormat === 'webm'
                ? 'audio/webm'
                : 'audio/pcm';

    return {
      valid: true,
      format: effectiveFormat,
      mimeType: resolvedMime,
      sizeBytes: nodeBuffer.length,
      durationMs: Math.round(durationMs),
      sampleRate,
      channels,
    };
  }
}

export const audioValidationService = new AudioValidationService();

