/**
 * Audio chunk validation, PCM conversion, and format utilities in TypeScript.
 */

export class AudioProcessor {
  public static readonly DEFAULT_SAMPLE_RATE: number = 16000;
  public static readonly BYTES_PER_SAMPLE: number = 2; // 16-bit linear PCM
  public static readonly CHANNELS: number = 1; // Mono

  public static validatePcmChunk(chunk: Buffer | Uint8Array | null | undefined): boolean {
    if (!chunk || chunk.length === 0) {
      return false;
    }
    // Each sample is 2 bytes, so length must be an even integer
    return chunk.length % AudioProcessor.BYTES_PER_SAMPLE === 0;
  }

  public static calculateDurationMs(chunkLengthBytes: number): number {
    const bytesPerSecond =
      AudioProcessor.DEFAULT_SAMPLE_RATE *
      AudioProcessor.BYTES_PER_SAMPLE *
      AudioProcessor.CHANNELS;

    if (bytesPerSecond === 0) {
      return 0.0;
    }
    return (chunkLengthBytes / bytesPerSecond) * 1000.0;
  }
}

export const audioProcessor = AudioProcessor;
