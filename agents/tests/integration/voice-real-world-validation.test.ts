/**
 * Complete Real-World Validation Test Suite for Agent 13 (Voice Agent).
 * Phases 2 (STT), 3 (TTS), 5 (WebSocket), 6 (Intent & Actions), and 7 (Security).
 */

import fs from 'fs';
import path from 'path';
import { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { buildApp } from '../../src/app.js';
import {
  AudioDurationExceededError,
  AudioTooLargeError,
  InvalidAudioError,
  TtsProviderError,
  UnsupportedAudioFormatError,
  VoiceSessionAccessDeniedError,
  VoiceSessionNotFoundError,
} from '../../src/agents/voice-agent/errors.js';
import { deterministicTtsProvider } from '../../src/agents/voice-agent/providers/deterministic-tts.provider.js';
import { groqSttProvider } from '../../src/agents/voice-agent/providers/groq-stt.provider.js';
import { nativeSpeechTtsProvider } from '../../src/agents/voice-agent/providers/native-speech-tts.provider.js';
import { audioValidationService } from '../../src/agents/voice-agent/services/audio-validation.service.js';
import { speechToTextService } from '../../src/agents/voice-agent/services/speech-to-text.service.js';
import { textToSpeechService } from '../../src/agents/voice-agent/services/text-to-speech.service.js';
import { voiceActionClassifierService } from '../../src/agents/voice-agent/services/voice-action-classifier.service.js';
import { voiceConversationService } from '../../src/agents/voice-agent/services/voice-conversation.service.js';
import { voiceMultilingualService } from '../../src/agents/voice-agent/services/voice-multilingual.service.js';
import { voiceSessionService } from '../../src/agents/voice-agent/services/voice-session.service.js';
import { voiceWebSocketHandler } from '../../src/voice/websocket-handler.js';

const FIXTURES_DIR = path.resolve('tests/fixtures/audio');

describe('Agent 13 — Voice Agent: Real-World Testing & Acceptance', () => {
  let app: FastifyInstance;
  let serverPort = 8000;

  beforeAll(async () => {
    app = await buildApp();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const address = app.server.address();
    if (address && typeof address === 'object') {
      serverPort = address.port;
    }
  });

  afterAll(async () => {
    await app.close();
  });

  // =========================================================================
  // PHASE 2 — SPEECH-TO-TEXT (STT) REAL AUDIO TESTING
  // =========================================================================
  describe('Phase 2: Speech-to-Text (STT) Real Audio Tests', () => {
    it('Case 1: Clear English speech transcription', async () => {
      const audioBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'english_clear.wav'));
      const result = await speechToTextService.transcribe(audioBuf, 'audio/wav');

      expect(result).toBeDefined();
      expect(result.provider).toBe('groq_whisper');
      expect(result.text.toLowerCase()).toContain('train station');
      expect(result.language.toLowerCase()).toBe('english');
      expect(result.durationMs).toBeGreaterThan(0);
      expect(result.confidence).toBeGreaterThanOrEqual(0.9);
    }, 20000);

    it('Case 2: English speech with background noise', async () => {
      const audioBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'english_noisy.wav'));
      const result = await speechToTextService.transcribe(audioBuf, 'audio/wav');

      expect(result).toBeDefined();
      expect(result.provider).toBe('groq_whisper');
      expect(result.text.toLowerCase()).toContain('station');
    }, 20000);

    it('Case 3: Short audio ("Yes.")', async () => {
      const audioBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'short_audio.wav'));
      const result = await speechToTextService.transcribe(audioBuf, 'audio/wav');

      expect(result).toBeDefined();
      expect(result.text.toLowerCase()).toContain('yes');
    }, 20000);

    it('Case 4: Long audio (~24-35 seconds travel query)', async () => {
      const audioBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'long_audio.wav'));
      const result = await speechToTextService.transcribe(audioBuf, 'audio/wav');

      expect(result).toBeDefined();
      expect(result.text.toLowerCase()).toContain('japan');
      expect(result.durationMs).toBeGreaterThan(5000);
    }, 25000);

    it('Case 5: Hindi speech transcription (Whisper Devanagari output)', async () => {
      const audioBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'hindi_speech.wav'));
      const result = await speechToTextService.transcribe(audioBuf, 'audio/wav', {
        language: 'hi',
      });

      expect(result).toBeDefined();
      expect(result.language.toLowerCase()).toBe('hindi');
      // Verify Devanagari Unicode script range
      expect(/[\u0900-\u097F]/.test(result.text)).toBe(true);
    }, 20000);

    it('Case 6: Telugu speech transcription (Whisper Telugu script output)', async () => {
      const audioBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'telugu_speech.wav'));
      const result = await speechToTextService.transcribe(audioBuf, 'audio/wav', {
        language: 'te',
      });

      expect(result).toBeDefined();
      expect(result.language.toLowerCase()).toBe('telugu');
      // Verify Telugu Unicode script range
      expect(/[\u0C00-\u0C7F]/.test(result.text)).toBe(true);
    }, 20000);

    it('Case 7: Tamil speech transcription (Whisper Tamil script output)', async () => {
      const audioBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'tamil_speech.wav'));
      const result = await speechToTextService.transcribe(audioBuf, 'audio/wav', {
        language: 'ta',
      });

      expect(result).toBeDefined();
      expect(result.language.toLowerCase()).toBe('tamil');
      // Verify Tamil Unicode script range
      expect(/[\u0B80-\u0BFF]/.test(result.text)).toBe(true);
    }, 20000);

    it('Case 8: Spanish speech transcription', async () => {
      const audioBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'spanish_speech.wav'));
      const result = await speechToTextService.transcribe(audioBuf, 'audio/wav', {
        language: 'es',
      });

      expect(result).toBeDefined();
      expect(result.language.toLowerCase()).toBe('spanish');
      expect(result.text.toLowerCase()).toContain('aeropuerto');
    }, 20000);

    it('Case 9: Empty audio rejection (<100 bytes)', () => {
      const emptyBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'empty_audio.wav'));
      expect(() => audioValidationService.validateAudio(emptyBuf, 'audio/wav')).toThrow(
        InvalidAudioError,
      );
    });

    it('Case 10: Corrupted audio rejection', () => {
      const corruptBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'corrupted_audio.wav'));
      expect(() => audioValidationService.validateAudio(corruptBuf, 'audio/wav')).toThrow();
    });

    it('Case 11: Unsupported format rejection (plain text buffer)', () => {
      const textBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'unsupported_format.txt'));
      expect(() => audioValidationService.validateAudio(textBuf, 'text/plain')).toThrow(
        UnsupportedAudioFormatError,
      );
    });

    it('Case 12: Oversized audio rejection (>10MB)', () => {
      const oversizedBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'oversized_audio.wav'));
      expect(() => audioValidationService.validateAudio(oversizedBuf, 'audio/wav')).toThrow(
        AudioTooLargeError,
      );
    });

    it('Case 13: Overlong audio duration rejection (>300 seconds)', () => {
      const overlongBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'overlong_audio.wav'));
      expect(() => audioValidationService.validateAudio(overlongBuf, 'audio/wav', 300)).toThrow(
        AudioDurationExceededError,
      );
    });

    it('Case 14: Incorrect MIME type and file signature detection', () => {
      const clearBuf = fs.readFileSync(path.join(FIXTURES_DIR, 'english_clear.wav'));
      // Buffer has WAV magic bytes, but caller supplied audio/mp3
      const validation = audioValidationService.validateAudio(clearBuf, 'audio/mp3');
      expect(validation.format).toBe('wav');
      expect(validation.mimeType).toBe('audio/wav');
    });
  });

  // =========================================================================
  // PHASE 3 — TEXT-TO-SPEECH (TTS) AUDIO GENERATION TESTING
  // =========================================================================
  describe('Phase 3: Text-to-Speech (TTS) Natural Speech Testing', () => {
    it('Case 1: Short English sentence synthesis', async () => {
      const text = 'Hello traveler, welcome to Tokyo.';
      const res = await textToSpeechService.synthesize(text, { provider: 'native', language: 'en-US' });

      expect(res).toBeDefined();
      expect(res.audioBuffer.length).toBeGreaterThan(1000);
      expect(res.format).toBe('wav');
      expect(res.mimeType).toBe('audio/wav');
      expect(res.durationMs).toBeGreaterThan(0);
      expect(res.provider).toBe('native_system_speech');

      // Verify valid RIFF header
      expect(res.audioBuffer.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(res.audioBuffer.subarray(8, 12).toString('ascii')).toBe('WAVE');
    });

    it('Case 2: Long English response synthesis', async () => {
      const text =
        'Your bullet train from Tokyo to Kyoto is confirmed on the Tokaido Shinkansen. It departs at 09:30 AM from Track 14. Your seat reservation is in Car 5, Seat 12A.';
      const res = await textToSpeechService.synthesize(text, { provider: 'native', language: 'en-US' });

      expect(res.audioBuffer.length).toBeGreaterThan(50000);
      expect(res.durationMs).toBeGreaterThan(2000);
      expect(res.provider).toBe('native_system_speech');
    });

    it('Case 3: Hindi text handled with fallback & documented Indic limitations', async () => {
      const text = 'नमस्ते, आपकी यात्रा कैसी रही?';
      const res = await textToSpeechService.synthesize(text, { language: 'hi-IN' });

      expect(res).toBeDefined();
      expect(res.audioBuffer.length).toBeGreaterThan(100);
      expect(res.provider).toBe('deterministic_synthesizer');
    });

    it('Case 4: Telugu text handled with fallback & documented Indic limitations', async () => {
      const text = 'నమస్కారం, ఈరోజు మీ ప్రయాణం ఎలా ఉంది?';
      const res = await textToSpeechService.synthesize(text, { language: 'te-IN' });

      expect(res).toBeDefined();
      expect(res.provider).toBe('deterministic_synthesizer');
    });

    it('Case 5: Tamil text handled with fallback & documented Indic limitations', async () => {
      const text = 'வணக்கம், இன்று உங்கள் பயணம் எப்படி இருந்தது?';
      const res = await textToSpeechService.synthesize(text, { language: 'ta-IN' });

      expect(res).toBeDefined();
      expect(res.provider).toBe('deterministic_synthesizer');
    });

    it('Case 6: Supported additional Western languages (Spanish)', async () => {
      const text = 'Hola viajero, bienvenido a Barcelona.';
      const res = await textToSpeechService.synthesize(text, { provider: 'native', language: 'es-ES' });

      expect(res).toBeDefined();
      expect(res.audioBuffer.length).toBeGreaterThan(1000);
      expect(res.format).toBe('wav');
    });

    it('Case 7: Numbers, dates, currency, and punctuation pronunciation', async () => {
      const text =
        'Flight TR-402 departs on November 15, 2026 at 14:30. Total ticket price is $450.00 USD.';
      const res = await textToSpeechService.synthesize(text, { provider: 'native', language: 'en-US' });

      expect(res.audioBuffer.length).toBeGreaterThan(20000);
      expect(res.durationMs).toBeGreaterThan(1500);
    });

    it('Case 8: Empty speech input rejection', async () => {
      await expect(textToSpeechService.synthesize('')).rejects.toThrow(TtsProviderError);
      await expect(textToSpeechService.synthesize('   ')).rejects.toThrow(TtsProviderError);
    });

    it('Case 9: Voice preferences (Female voice selection)', async () => {
      const text = 'Good morning, your boarding pass is ready.';
      const res = await textToSpeechService.synthesize(text, {
        provider: 'native',
        preferences: { voiceName: 'Microsoft Zira Desktop' },
      });

      expect(res).toBeDefined();
      expect(res.durationMs).toBeGreaterThan(0);
    });

    it('Case 10: Provider fallback to deterministic synthesizer', async () => {
      const fallbackRes = await deterministicTtsProvider.synthesize('System alert notification.');

      expect(fallbackRes.provider).toBe('deterministic_synthesizer');
      expect(fallbackRes.audioBuffer.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(fallbackRes.audioBuffer.subarray(8, 12).toString('ascii')).toBe('WAVE');
    });
  });

  // =========================================================================
  // PHASE 5 — WEBSOCKET AND REAL-TIME VOICE STREAMING TESTING
  // =========================================================================
  describe('Phase 5: WebSocket & Real-Time Voice Streaming Tests', () => {
    it('should connect, authenticate, and receive ready frame', async () => {
      const wsUrl = `ws://127.0.0.1:${serverPort}/api/v1/voice/ws/ws-test-sess-001?userId=usr_ws_alpha`;
      const ws = new WebSocket(wsUrl);

      const readyMessage = await new Promise<any>((resolve, reject) => {
        ws.on('message', data => {
          try {
            resolve(JSON.parse(data.toString()));
          } catch (e) {
            reject(e);
          }
        });
        ws.on('error', reject);
      });

      expect(readyMessage).toBeDefined();
      expect(readyMessage.type).toBe('transcript_partial');
      expect(readyMessage.payload.event).toBe('ready');

      ws.close();
    });

    it('should handle end_of_turn and return conversational response with speech audio', async () => {
      const sessionId = 'ws-test-sess-002';
      const wsUrl = `ws://127.0.0.1:${serverPort}/api/v1/voice/ws/${sessionId}?userId=usr_ws_alpha`;
      const ws = new WebSocket(wsUrl);

      const frames: any[] = [];
      const turnDone = new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => resolve(), 25000);
        ws.on('message', data => {
          try {
            const parsed = JSON.parse(data.toString());
            frames.push(parsed);
            if (parsed.type === 'agent_response_audio') {
              clearTimeout(timeout);
              resolve();
            }
          } catch (e) {
            reject(e);
          }
        });
        ws.on('error', reject);
      });

      await new Promise(res => ws.once('open', res));

      // Small delay to ensure ready frame exchange
      await new Promise(r => setTimeout(r, 200));

      // Send end_of_turn message with query
      ws.send(
        JSON.stringify({
          type: 'end_of_turn',
          transcript: 'What is the local currency in Japan?',
          language: 'en-US',
        }),
      );

      await turnDone;

      const finalAck = frames.find(f => f.type === 'transcript_final');
      expect(finalAck).toBeDefined();
      expect(finalAck.payload.transcript).toContain('currency in Japan');

      const responseAudio = frames.find(f => f.type === 'agent_response_audio');
      expect(responseAudio).toBeDefined();
      expect(responseAudio.payload.spokenText).toBeDefined();
      expect(responseAudio.payload.audioBase64).toBeDefined();

      ws.close();
    }, 30000);

    it('should handle barge-in interruption frame', async () => {
      const sessionId = 'ws-test-sess-interrupt';
      const wsUrl = `ws://127.0.0.1:${serverPort}/api/v1/voice/ws/${sessionId}?userId=usr_ws_alpha`;
      const ws = new WebSocket(wsUrl);

      const interruptPromise = new Promise<any>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Interrupt frame timed out')), 10000);
        ws.on('message', data => {
          try {
            const parsed = JSON.parse(data.toString());
            if (parsed.type === 'control_interrupt') {
              clearTimeout(timeout);
              resolve(parsed);
            }
          } catch (e) {
            reject(e);
          }
        });
        ws.on('error', reject);
      });

      await new Promise(res => ws.once('open', res));

      // Send interrupt frame
      ws.send(
        JSON.stringify({
          type: 'control_interrupt',
        }),
      );

      const interruptAck = await interruptPromise;
      expect(interruptAck).toBeDefined();
      expect(interruptAck.payload.acknowledged).toBe(true);

      ws.close();
    });

    it('should isolate concurrent WebSocket sessions across users', async () => {
      const wsA = new WebSocket(
        `ws://127.0.0.1:${serverPort}/api/v1/voice/ws/ws-concurrent-user-a?userId=usr_alpha`,
      );
      const wsB = new WebSocket(
        `ws://127.0.0.1:${serverPort}/api/v1/voice/ws/ws-concurrent-user-b?userId=usr_beta`,
      );

      await Promise.all([
        new Promise(res => wsA.once('open', res)),
        new Promise(res => wsB.once('open', res)),
      ]);

      expect(voiceWebSocketHandler.getActiveStreamCount()).toBeGreaterThanOrEqual(2);

      wsA.close();
      wsB.close();
    });
  });

  // =========================================================================
  // PHASE 6 — INTENT AND ACTION TESTING
  // =========================================================================
  describe('Phase 6: Intent and Action Classification Tests', () => {
    it('Informational query routing', () => {
      const res = voiceActionClassifierService.classifyAction(
        'What is the weather like in Barcelona right now?',
      );
      expect(res.category).toBe('INFORMATIONAL');
      expect(res.requiresConfirmation).toBe(false);
    });

    it('Destination search query routing', () => {
      const res = voiceActionClassifierService.classifyAction(
        'Search for top attractions and things to do in Kyoto',
      );
      expect(res.category).toBe('SEARCH');
      expect(res.requiresConfirmation).toBe(false);
    });

    it('Itinerary creation request routing', () => {
      const res = voiceActionClassifierService.classifyAction(
        'Plan a 5-day luxury itinerary for Paris',
      );
      expect(res.category).toBe('CREATE');
      expect(res.requiresConfirmation).toBe(false);
    });

    it('Booking request requiring verbal confirmation gate', () => {
      const res = voiceActionClassifierService.classifyAction(
        'Book this flight TR-101 to Tokyo right now',
      );
      expect(res.category).toBe('BOOK');
      expect(res.requiresConfirmation).toBe(true);
      expect(res.isConsequential).toBe(true);
      expect(res.confirmationPrompt).toBeDefined();
    });

    it('Cancellation request requiring verbal confirmation gate', () => {
      const res = voiceActionClassifierService.classifyAction(
        'Cancel my hotel reservation in Madrid',
      );
      expect(res.category).toBe('CANCEL');
      expect(res.requiresConfirmation).toBe(true);
      expect(res.confirmationPrompt).toContain('cancel');
    });

    it('Delete request requiring verbal confirmation gate', () => {
      const res = voiceActionClassifierService.classifyAction(
        'Delete day 3 activity from itinerary',
      );
      expect(res.category).toBe('DELETE');
      expect(res.requiresConfirmation).toBe(true);
    });

    it('Update request routing', () => {
      const res = voiceActionClassifierService.classifyAction(
        'Change my flight departure date to tomorrow',
      );
      expect(res.category).toBe('UPDATE');
      expect(res.requiresConfirmation).toBe(false);
    });

    it('Ambiguous request requires clarification', () => {
      const res = voiceActionClassifierService.classifyAction('uh');
      expect(res.category).toBe('CLARIFICATION_REQUIRED');
    });

    it('Emergency assistance prioritizes Safety Agent with grounded Tokyo contacts', async () => {
      const turn = await voiceConversationService.processTurn({
        sessionId: 'sess_emergency_tokyo',
        userId: 'usr_crisis_001',
        transcript: 'Help me, I lost my passport in Tokyo!',
      });

      expect(turn.category).toBe('EMERGENCY');
      expect(turn.targetAgent).toBe('safety_agent');
      expect(turn.uiPayload.alertLevel).toBe('CRITICAL');

      // Verify grounded emergency contacts from Safety Agent
      const contacts = turn.uiPayload.emergencyContacts as any[];
      expect(contacts.length).toBeGreaterThan(0);
      const hasPolice = contacts.some(c => c.phone === '110' || c.agency.toLowerCase().includes('police'));
      expect(hasPolice).toBe(true);
    });

    it('Verbal confirmation execution flow (Booking -> Confirmation -> Execution)', async () => {
      const sessionId = 'sess_action_flow_001';
      const userId = 'usr_booking_flow';

      // 1. Initial booking request
      const turn1 = await voiceConversationService.processTurn({
        sessionId,
        userId,
        transcript: 'Book this hotel room at Tokyo Grand Hotel',
      });

      expect(turn1.requiresConfirmation).toBe(true);
      expect(turn1.pendingAction).toBeDefined();

      // 2. Affirmative verbal confirmation
      const turn2 = await voiceConversationService.processTurn({
        sessionId,
        userId,
        transcript: 'Yes, please proceed and confirm the booking.',
      });

      expect(turn2.actionConfirmed).toBe(true);
      expect(turn2.requiresConfirmation).toBe(false);
      expect(turn2.uiPayload.status).toBe('COMPLETED');
    });

    it('Verbal rejection flow (Booking -> Rejection -> Cancellation)', async () => {
      const sessionId = 'sess_action_flow_002';
      const userId = 'usr_rejection_flow';

      // 1. Booking request
      await voiceConversationService.processTurn({
        sessionId,
        userId,
        transcript: 'Book this flight TR-902',
      });

      // 2. Rejection verbal response
      const turn2 = await voiceConversationService.processTurn({
        sessionId,
        userId,
        transcript: 'No, cancel that, I changed my mind.',
      });

      expect(turn2.actionRejected).toBe(true);
      expect(turn2.uiPayload.status).toBe('CANCELLED_BY_TRAVELER');
    });
  });

  // =========================================================================
  // PHASE 7 — SECURITY AND MULTI-TENANT ISOLATION
  // =========================================================================
  describe('Phase 7: Security, Privacy & Reliability Tests', () => {
    it('Tenant isolation: User Beta cannot access User Alpha voice session', async () => {
      const sessionAlpha = await voiceSessionService.createSession({
        sessionId: 'sess_isolated_alpha_1',
        userId: 'user_alpha',
        language: 'en-US',
      });

      expect(sessionAlpha.sessionId).toBe('sess_isolated_alpha_1');

      // User Beta attempts to read User Alpha's session
      await expect(
        voiceSessionService.getSession('sess_isolated_alpha_1', 'user_beta'),
      ).rejects.toThrow(VoiceSessionAccessDeniedError);
    });

    it('Tenant isolation: User Beta cannot close User Alpha voice session', async () => {
      await expect(
        voiceSessionService.closeSession('sess_isolated_alpha_1', 'user_beta'),
      ).rejects.toThrow(VoiceSessionAccessDeniedError);
    });

    it('Session not found returns VoiceSessionNotFoundError', async () => {
      await expect(
        voiceSessionService.getSession('non_existent_sess_999', 'user_alpha'),
      ).rejects.toThrow(VoiceSessionNotFoundError);
    });

    it('Masks sensitive credit cards and SSNs in speech transcripts', () => {
      const sensitiveText = 'My credit card number is 4532-1234-5678-9012 and SSN is 123-45-6789.';
      const masked = voiceConversationService.maskPii(sensitiveText);

      expect(masked).not.toContain('4532-1234-5678-9012');
      expect(masked).not.toContain('123-45-6789');
      expect(masked).toContain('[CARD_MASKED]');
      expect(masked).toContain('[ID_MASKED]');
    });

    it('Dynamic language switching detected in dialogue', () => {
      const switchResult = voiceMultilingualService.detectLanguage('Please switch to Spanish');
      expect(switchResult.isSwitchRequested).toBe(true);
      expect(switchResult.requestedLanguage).toBe('es-ES');
    });

    it('Groq STT provider reports configured state accurately', () => {
      expect(groqSttProvider.isConfigured()).toBe(true);
      expect(groqSttProvider.name).toBe('groq_whisper');
      expect(groqSttProvider.model).toBe('whisper-large-v3');
    });

    it('Native speech TTS provider reports configured state accurately', () => {
      expect(nativeSpeechTtsProvider.isConfigured()).toBe(true);
      expect(nativeSpeechTtsProvider.name).toBe('native_system_speech');
      const voices = nativeSpeechTtsProvider.getAvailableVoices();
      expect(voices).toContain('Microsoft David Desktop');
    });
  });
});

