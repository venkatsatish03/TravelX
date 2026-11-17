import { describe, expect, it } from 'vitest';
import { audioProcessor } from '../../src/voice/audio-processor.js';
import { geminiLiveProvider } from '../../src/voice/providers/gemini-live-provider.js';
import { groqAudioProvider } from '../../src/voice/providers/groq-audio-provider.js';
import { voiceSessionManager } from '../../src/voice/session-manager.js';

describe('Voice Architecture', () => {
  it('should validate 16-bit mono PCM chunks and calculate duration', () => {
    // 2 bytes per sample, 16000 samples per second = 32000 bytes per second
    // 3200 bytes = 100ms
    const validChunk = Buffer.alloc(3200);
    expect(audioProcessor.validatePcmChunk(validChunk)).toBe(true);
    expect(audioProcessor.calculateDurationMs(3200)).toBeCloseTo(100.0, 1);

    // Odd number of bytes is invalid for 16-bit PCM
    const invalidChunk = Buffer.alloc(15);
    expect(audioProcessor.validatePcmChunk(invalidChunk)).toBe(false);
    expect(audioProcessor.validatePcmChunk(null)).toBe(false);
  });

  it('should manage voice session lifecycle', () => {
    const session = voiceSessionManager.createSession({
      userId: 'voice_user_1',
      language: 'fr-FR',
      voiceName: 'Kore',
    });

    expect(session.sessionId).toBeDefined();
    expect(session.userId).toBe('voice_user_1');
    expect(session.status).toBe('active');
    expect(voiceSessionManager.countActiveSessions()).toBeGreaterThanOrEqual(1);

    const fetched = voiceSessionManager.getSession(session.sessionId);
    expect(fetched.sessionId).toBe(session.sessionId);

    voiceSessionManager.closeSession(session.sessionId);
    expect(() => voiceSessionManager.getSession(session.sessionId)).toThrow();
  });

  it('should report GeminiLiveProvider configuration status without throwing', () => {
    expect(typeof geminiLiveProvider.isConfigured()).toBe('boolean');
  });

  it('should report GroqAudioProvider configuration status without throwing', () => {
    expect(typeof groqAudioProvider.isConfigured()).toBe('boolean');
  });
});
