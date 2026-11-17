/**
 * Integration tests for Voice Agent REST Endpoints (Phase 1).
 */

import { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';

describe('Voice Agent API Integration Tests', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  // 1. Voice Health Check
  it('GET /api/v1/voice/health should return 200 with voice engine status', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/voice/health',
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(['healthy', 'degraded']).toContain(body.status);
    expect(body.sttProvider.name).toBe('groq_whisper');
    expect(body.ttsProvider.name).toBe('deterministic_synthesizer');
  });

  // 2. Reject Session Creation Without Authentication
  it('POST /api/v1/voice/sessions should return 401 when x-user-id is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/voice/sessions',
      payload: {
        language: 'en-US',
      },
    });

    expect(res.statusCode).toBe(401);
  });

  // 3. Create Voice Session
  let testSessionId = '';
  it('POST /api/v1/voice/sessions should create session and return 201', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/voice/sessions',
      headers: {
        'x-user-id': 'voice_tester_1',
      },
      payload: {
        language: 'en-US',
        voicePreferences: {
          voiceName: 'Puck',
          speed: 1.0,
        },
      },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.sessionId).toBeDefined();
    expect(body.userId).toBe('voice_tester_1');
    expect(body.status).toBe('active');
    testSessionId = body.sessionId;
  });

  // 4. Retrieve Voice Session
  it('GET /api/v1/voice/sessions/:sessionId should return 200 with session details', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/voice/sessions/${testSessionId}`,
      headers: {
        'x-user-id': 'voice_tester_1',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.sessionId).toBe(testSessionId);
    expect(body.userId).toBe('voice_tester_1');
  });

  // 5. Cross-user session access rejection (403)
  it('GET /api/v1/voice/sessions/:sessionId should return 403 for unauthorized user', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/voice/sessions/${testSessionId}`,
      headers: {
        'x-user-id': 'intruder_user',
      },
    });

    expect(res.statusCode).toBe(403);
    const body = res.json();
    expect(body.code).toBe('VOICE_SESSION_UNAUTHORIZED');
  });

  // 6. Non-existent session (404)
  it('GET /api/v1/voice/sessions/:sessionId should return 404 for missing session', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/voice/sessions/non_existent_session_id',
      headers: {
        'x-user-id': 'voice_tester_1',
      },
    });

    expect(res.statusCode).toBe(404);
  });

  // 7. Text-to-Speech synthesis (JSON payload)
  it('POST /api/v1/voice/synthesize should return 200 with audioBase64 and metadata', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/voice/synthesize',
      headers: {
        'x-user-id': 'voice_tester_1',
      },
      payload: {
        text: 'Your flight to Paris is confirmed for tomorrow morning.',
        language: 'en-US',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.audioBase64).toBeDefined();
    expect(body.format).toBe('wav');
    expect(body.durationMs).toBeGreaterThan(0);
  });

  // 8. Text-to-Speech synthesis with binary Accept header
  it('POST /api/v1/voice/synthesize with Accept: audio/wav should return binary WAV bytes', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/voice/synthesize',
      headers: {
        'x-user-id': 'voice_tester_1',
        Accept: 'audio/wav',
      },
      payload: {
        text: 'Boarding begins at gate 14B.',
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('audio/wav');
    expect(res.rawPayload.length).toBeGreaterThan(44);
    expect(res.rawPayload.subarray(0, 4).toString('ascii')).toBe('RIFF');
  });

  // 9. Audio validation rejection for invalid audio payload
  it('POST /api/v1/voice/transcribe should return 400 for corrupt audio base64', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/voice/transcribe',
      headers: {
        'x-user-id': 'voice_tester_1',
      },
      payload: {
        audioBase64: Buffer.from('too small').toString('base64'),
        mimeType: 'audio/wav',
      },
    });

    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.code).toBe('INVALID_AUDIO');
  });

  // 10. Conversational turn execution
  it('POST /api/v1/voice/turn should return dual spoken and UI response', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/voice/turn',
      headers: {
        'x-user-id': 'voice_tester_1',
      },
      payload: {
        sessionId: testSessionId,
        transcript: 'Find me boutique hotels near Central Station',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.spokenText).toBeDefined();
    expect(body.uiPayload).toBeDefined();
    expect(body.audioBase64).toBeDefined();
    expect(body.audioDurationMs).toBeGreaterThan(0);
    expect(body.turnCount).toBeGreaterThanOrEqual(1);
  });

  // 11. Close session
  it('DELETE /api/v1/voice/sessions/:sessionId should close the session', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/v1/voice/sessions/${testSessionId}`,
      headers: {
        'x-user-id': 'voice_tester_1',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('closed');
  });
});

