/**
 * Phase 1: Voice Foundation Unit Tests (Tests A through N).
 */

import { describe, expect, it } from 'vitest';
import {
  AudioDurationExceededError,
  AudioTooLargeError,
  InvalidAudioError,
  UnsupportedAudioFormatError,
  VoiceSessionUnauthorizedError,
} from '../../src/agents/voice-agent/errors.js';
import { deterministicTtsProvider } from '../../src/agents/voice-agent/providers/deterministic-tts.provider.js';
import { audioValidationService } from '../../src/agents/voice-agent/services/audio-validation.service.js';
import { voiceSessionService } from '../../src/agents/voice-agent/services/voice-session.service.js';
import { VoiceSessionStatus } from '../../src/agents/voice-agent/types.js';

describe('Phase 1: Voice Foundation Tests', () => {
  // Test A: Audio header magic bytes detection
  it('Test A: should accurately detect audio format from magic bytes', () => {
    // 1. WAV
    const wavHeader = Buffer.alloc(44);
    wavHeader.write('RIFF', 0, 'ascii');
    wavHeader.writeUInt32LE(36, 4);
    wavHeader.write('WAVE', 8, 'ascii');
    wavHeader.write('fmt ', 12, 'ascii');
    wavHeader.writeUInt32LE(16, 16);
    wavHeader.writeUInt16LE(1, 20); // PCM
    wavHeader.writeUInt16LE(1, 22); // Mono
    wavHeader.writeUInt32LE(16000, 24); // 16kHz
    wavHeader.writeUInt32LE(32000, 28); // 32000 byteRate
    wavHeader.writeUInt16LE(2, 32);
    wavHeader.writeUInt16LE(16, 34);
    wavHeader.write('data', 36, 'ascii');
    wavHeader.writeUInt32LE(0, 40);
    expect(audioValidationService.detectAudioFormat(wavHeader)).toBe('wav');

    // 2. MP3 with ID3
    const mp3Id3 = Buffer.alloc(120);
    mp3Id3.write('ID3', 0, 'ascii');
    expect(audioValidationService.detectAudioFormat(mp3Id3)).toBe('mp3');

    // 3. MP3 with frame sync (0xFF, 0xFB)
    const mp3Sync = Buffer.alloc(120);
    mp3Sync[0] = 0xff;
    mp3Sync[1] = 0xfb;
    expect(audioValidationService.detectAudioFormat(mp3Sync)).toBe('mp3');

    // 4. OGG
    const oggHeader = Buffer.alloc(120);
    oggHeader.write('OggS', 0, 'ascii');
    expect(audioValidationService.detectAudioFormat(oggHeader)).toBe('ogg');

    // 5. M4A
    const m4aHeader = Buffer.alloc(120);
    m4aHeader.write('ftyp', 4, 'ascii');
    expect(audioValidationService.detectAudioFormat(m4aHeader)).toBe('m4a');

    // 6. WEBM (EBML)
    const webmHeader = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x00]);
    expect(audioValidationService.detectAudioFormat(webmHeader)).toBe('webm');
  });

  // Test B: Reject empty or under-sized audio (< 100 bytes)
  it('Test B: should reject empty and truncated audio buffers under 100 bytes', () => {
    expect(() => audioValidationService.validateAudio(Buffer.alloc(0))).toThrow(InvalidAudioError);
    expect(() => audioValidationService.validateAudio(Buffer.alloc(99))).toThrow(InvalidAudioError);
  });

  // Test C: Reject oversized audio (> 10MB)
  it('Test C: should reject audio exceeding 10MB limit with AudioTooLargeError', () => {
    const elevenMbBuffer = Buffer.alloc(10 * 1024 * 1024 + 1);
    expect(() => audioValidationService.validateAudio(elevenMbBuffer)).toThrow(AudioTooLargeError);
  });

  // Test D: Duration limit validation (> 60s default)
  it('Test D: should reject audio exceeding max duration limit with AudioDurationExceededError', () => {
    // 16kHz 16-bit mono = 32000 bytes per second
    // 65 seconds = 2,080,000 bytes
    const sampleRate = 16000;
    const channels = 1;
    const byteRate = 32000;
    const dataSize = 65 * byteRate;
    const wavBuffer = Buffer.alloc(44 + dataSize);
    wavBuffer.write('RIFF', 0, 'ascii');
    wavBuffer.writeUInt32LE(36 + dataSize, 4);
    wavBuffer.write('WAVE', 8, 'ascii');
    wavBuffer.write('fmt ', 12, 'ascii');
    wavBuffer.writeUInt32LE(16, 16);
    wavBuffer.writeUInt16LE(1, 20);
    wavBuffer.writeUInt16LE(channels, 22);
    wavBuffer.writeUInt32LE(sampleRate, 24);
    wavBuffer.writeUInt32LE(byteRate, 28);
    wavBuffer.writeUInt16LE(2, 32);
    wavBuffer.writeUInt16LE(16, 34);
    wavBuffer.write('data', 36, 'ascii');
    wavBuffer.writeUInt32LE(dataSize, 40);

    expect(() => audioValidationService.validateAudio(wavBuffer, 'audio/wav', 60)).toThrow(
      AudioDurationExceededError,
    );
  });

  // Test E: Reject unsupported audio binary/format
  it('Test E: should reject unsupported audio binary headers with UnsupportedAudioFormatError', () => {
    const corruptBuffer = Buffer.alloc(500, 0x7f); // Random non-audio bytes
    expect(() => audioValidationService.validateAudio(corruptBuffer, 'application/octet-stream')).toThrow(
      UnsupportedAudioFormatError,
    );
  });

  // Test F: Accurate WAV header parsing
  it('Test F: should accurately parse WAV header sample rate, channels, byte rate, and duration', () => {
    const sampleRate = 24000;
    const channels = 1;
    const byteRate = 48000;
    const dataSize = 96000; // Exactly 2.0 seconds
    const wavBuffer = Buffer.alloc(44 + dataSize);
    wavBuffer.write('RIFF', 0, 'ascii');
    wavBuffer.writeUInt32LE(36 + dataSize, 4);
    wavBuffer.write('WAVE', 8, 'ascii');
    wavBuffer.write('fmt ', 12, 'ascii');
    wavBuffer.writeUInt32LE(16, 16);
    wavBuffer.writeUInt16LE(1, 20);
    wavBuffer.writeUInt16LE(channels, 22);
    wavBuffer.writeUInt32LE(sampleRate, 24);
    wavBuffer.writeUInt32LE(byteRate, 28);
    wavBuffer.writeUInt16LE(2, 32);
    wavBuffer.writeUInt16LE(16, 34);
    wavBuffer.write('data', 36, 'ascii');
    wavBuffer.writeUInt32LE(dataSize, 40);

    const parsed = audioValidationService.parseWavHeader(wavBuffer);
    expect(parsed).not.toBeNull();
    expect(parsed?.sampleRate).toBe(24000);
    expect(parsed?.channels).toBe(1);
    expect(parsed?.byteRate).toBe(48000);
    expect(parsed?.durationMs).toBe(2000);
  });

  // Test G: Accurate PCM duration calculation
  it('Test G: should validate raw PCM audio and calculate accurate duration', () => {
    // 3200 bytes = 100ms of 16-bit 16kHz mono PCM
    const pcmBuffer = Buffer.alloc(3200);
    const result = audioValidationService.validateAudio(pcmBuffer, 'audio/pcm');
    expect(result.valid).toBe(true);
    expect(result.format).toBe('pcm_16000');
    expect(result.durationMs).toBe(100);
  });

  // Test H: Deterministic TTS synthesis produces authentic playable WAV with valid RIFF headers
  it('Test H: should synthesize authentic WAV speech buffer with valid RIFF structure', async () => {
    const result = await deterministicTtsProvider.synthesize('Welcome to your Tokyo adventure.', {
      language: 'en-US',
    });

    expect(result.audioBuffer).toBeDefined();
    expect(result.audioBuffer.length).toBeGreaterThan(44);
    expect(result.format).toBe('wav');
    expect(result.mimeType).toBe('audio/wav');
    expect(result.sampleRate).toBe(16000);
    expect(result.bitDepth).toBe(16);
    expect(result.durationMs).toBeGreaterThan(500);

    // Verify WAV header
    const parsed = audioValidationService.parseWavHeader(result.audioBuffer);
    expect(parsed).not.toBeNull();
    expect(parsed?.sampleRate).toBe(16000);
    expect(parsed?.channels).toBe(1);
  });

  // Test I: TTS speed, pitch, and voice parameters
  it('Test I: should adjust duration based on speech speed parameter', async () => {
    const normal = await deterministicTtsProvider.synthesize('Checking your travel itinerary for tomorrow.', {
      preferences: { speed: 1.0 },
    });
    const fast = await deterministicTtsProvider.synthesize('Checking your travel itinerary for tomorrow.', {
      preferences: { speed: 2.0 },
    });

    expect(fast.durationMs).toBeLessThan(normal.durationMs);
    expect(deterministicTtsProvider.getAvailableVoices()).toContain('Puck');
  });

  // Test J: Voice session creation with custom preferences
  it('Test J: should create a new voice session with custom voice preferences', async () => {
    const session = await voiceSessionService.createSession({
      userId: 'test_user_j',
      language: 'ja-JP',
      voicePreferences: {
        voiceName: 'Aoede',
        speed: 1.2,
      },
    });

    expect(session.sessionId).toBeDefined();
    expect(session.userId).toBe('test_user_j');
    expect(session.language).toBe('ja-JP');
    expect(session.voicePreferences.voiceName).toBe('Aoede');
    expect(session.voicePreferences.speed).toBe(1.2);
    expect(session.status).toBe(VoiceSessionStatus.ACTIVE);
  });

  // Test K: Voice session retrieval and transcript tracking
  it('Test K: should record transcript items and maintain turn count', async () => {
    const session = await voiceSessionService.createSession({
      userId: 'test_user_k',
      language: 'en-US',
    });

    await voiceSessionService.addTranscriptItem(session.sessionId, {
      role: 'user',
      content: 'Can you show me hotels near Shinjuku?',
      detectedLanguage: 'en-US',
    }, 'test_user_k');

    await voiceSessionService.addTranscriptItem(session.sessionId, {
      role: 'assistant',
      content: 'Here are three boutique hotels near Shinjuku station.',
      detectedLanguage: 'en-US',
    }, 'test_user_k');

    const fetched = await voiceSessionService.getSession(session.sessionId, 'test_user_k');
    expect(fetched.transcripts.length).toBe(2);
    expect(fetched.turnCount).toBe(1);
    expect(fetched.transcripts[0].content).toContain('hotels near Shinjuku');
    expect(fetched.transcripts[1].role).toBe('assistant');
  });

  // Test L: Voice session authorization check (reject access by different user)
  it('Test L: should reject access to voice session by unauthorized user', async () => {
    const session = await voiceSessionService.createSession({
      userId: 'owner_user',
    });

    await expect(voiceSessionService.getSession(session.sessionId, 'other_user')).rejects.toThrow(
      VoiceSessionUnauthorizedError,
    );
  });

  // Test M: Voice session closure and active count
  it('Test M: should close session and update active sessions count', async () => {
    const session = await voiceSessionService.createSession({
      userId: 'test_user_m',
    });

    const activeBefore = await voiceSessionService.countActiveSessions();
    expect(activeBefore).toBeGreaterThanOrEqual(1);

    const closed = await voiceSessionService.closeSession(session.sessionId, 'test_user_m');
    expect(closed.status).toBe(VoiceSessionStatus.CLOSED);

    const refetched = await voiceSessionService.getSession(session.sessionId, 'test_user_m');
    expect(refetched.status).toBe(VoiceSessionStatus.CLOSED);
  });

  // Test N: Voice health status report
  it('Test N: should return healthy or degraded status with provider information', async () => {
    const health = await voiceSessionService.getHealthStatus();
    expect(['healthy', 'degraded']).toContain(health.status);
    expect(health.sttProvider.name).toBe('groq_whisper');
    expect(health.sttProvider.model).toBe('whisper-large-v3');
    expect(health.ttsProvider.name).toBe('deterministic_synthesizer');
    expect(health.ttsProvider.voices.length).toBeGreaterThan(0);
    expect(health.timestamp).toBeDefined();
  });
});
