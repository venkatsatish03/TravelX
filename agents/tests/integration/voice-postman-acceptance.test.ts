/**
 * Complete Postman Acceptance and API Verification Suite for Agent 13: Voice Agent.
 * Executes all phases sequentially matching docs/postman/journey_voice_api.postman_collection.json.
 */

import { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';

describe('Agent 13 — Complete Postman Acceptance and API Verification Suite', () => {
  let app: FastifyInstance;
  const testUserId = 'pm-voice-user-001';
  let activeSessionId = '';

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  // Section 1: Foundation
  describe('1. Voice Foundation Endpoints', () => {
    it('1.1 should verify voice health and active providers', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/voice/health',
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(['healthy', 'degraded']).toContain(body.status);
      expect(body.sttProvider.name).toBe('groq_whisper');
      expect(body.sttProvider.model).toBe('whisper-large-v3');
      expect(body.ttsProvider.name).toBe('deterministic_synthesizer');
    });

    it('1.2 should create a new voice session', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/voice/sessions',
        headers: { 'x-user-id': testUserId },
        payload: {
          language: 'en-US',
          voicePreferences: { voiceName: 'Puck', speed: 1.0 },
        },
      });

      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body.sessionId).toBeDefined();
      expect(body.status).toBe('active');
      expect(body.userId).toBe(testUserId);
      activeSessionId = body.sessionId;
    });

    it('1.3 should fetch the active voice session state', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/voice/sessions/${activeSessionId}`,
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.sessionId).toBe(activeSessionId);
      expect(body.userId).toBe(testUserId);
      expect(body.status).toBe('active');
    });

    it('1.4 should reject cross-user access with 403', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/v1/voice/sessions/${activeSessionId}`,
        headers: { 'x-user-id': 'unauthorized-stranger-999' },
      });

      expect(res.statusCode).toBe(403);
      const body = res.json();
      expect(body.code).toBe('VOICE_SESSION_UNAUTHORIZED');
    });
  });

  // Section 2: Speech Synthesis & Audio Processing
  describe('2. Speech Synthesis & Audio Processing', () => {
    it('2.1 should synthesize text to base64 audio and duration metrics', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/voice/synthesize',
        headers: { 'x-user-id': testUserId },
        payload: {
          text: 'Welcome to Tokyo! Your hotel is booked near Shinjuku.',
          language: 'en-US',
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.format).toBe('wav');
      expect(body.durationMs).toBeGreaterThan(0);
      expect(body.audioBase64).toBeDefined();
      expect(body.sampleRate).toBe(16000);
    });

    it('2.2 should synthesize text to binary WAV bytes when Accept: audio/wav', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/voice/synthesize',
        headers: {
          'x-user-id': testUserId,
          Accept: 'audio/wav',
        },
        payload: {
          text: 'Proceed to gate 42 for flight departure.',
        },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('audio/wav');
      expect(res.rawPayload.length).toBeGreaterThan(44);
      expect(res.rawPayload.subarray(0, 4).toString('ascii')).toBe('RIFF');
    });

    it('2.3 should reject corrupt audio on transcribe with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/voice/transcribe',
        headers: { 'x-user-id': testUserId },
        payload: {
          audioBase64: 'dG9vX3NtYWxs',
          mimeType: 'audio/wav',
        },
      });

      expect(res.statusCode).toBe(400);
      const body = res.json();
      expect(body.code).toBe('INVALID_AUDIO');
    });
  });

  // Section 3: Conversational Voice Turns & Actions
  describe('3. Conversational Voice Turns & Actions', () => {
    it('3.1 should execute flight search turn and produce dual spoken and UI payload', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/voice/turn',
        headers: { 'x-user-id': testUserId },
        payload: {
          sessionId: activeSessionId,
          transcript: 'Find me morning flights to Tokyo',
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.spokenText).toBeDefined();
      expect(body.uiPayload.type).toBe('flight_search_results');
      expect(body.audioBase64).toBeDefined();
    });

    it('3.2 should require verbal confirmation for consequential BOOK action', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/voice/turn',
        headers: { 'x-user-id': testUserId },
        payload: {
          sessionId: activeSessionId,
          transcript: 'Book this flight for me now',
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.requiresConfirmation).toBe(true);
      expect(body.pendingAction.actionType).toBe('BOOK');
      expect(body.spokenText.toLowerCase()).toContain('confirm');
    });

    it('3.3 should execute pending action when user replies with verbal confirmation', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/voice/turn',
        headers: { 'x-user-id': testUserId },
        payload: {
          sessionId: activeSessionId,
          transcript: 'Yes, confirm and book it',
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.actionConfirmed).toBe(true);
      expect(body.spokenText.toLowerCase()).toContain('confirmed');
      expect(body.uiPayload.status).toBe('COMPLETED');
    });

    it('3.4 should fast-path emergency SOS requests directly to Safety without confirmation', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/voice/turn',
        headers: { 'x-user-id': testUserId },
        payload: {
          sessionId: activeSessionId,
          transcript: 'Emergency! I lost my passport and need immediate crisis help',
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.category).toBe('EMERGENCY');
      expect(body.targetAgent).toBe('safety_agent');
      expect(body.uiPayload.alertLevel).toBe('CRITICAL');
      expect(body.requiresConfirmation).toBe(false);
    });

    it('3.5 should perform dynamic language switch mid-session', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/voice/turn',
        headers: { 'x-user-id': testUserId },
        payload: {
          sessionId: activeSessionId,
          transcript: 'Switch to Spanish please',
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.language).toBe('es-ES');
      expect(body.uiPayload.action).toBe('LANGUAGE_SWITCHED');
      expect(body.spokenText.toLowerCase()).toContain('español');
    });

    it('3.6 should close the session', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: `/api/v1/voice/sessions/${activeSessionId}`,
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.status).toBe('closed');
    });
  });
});

