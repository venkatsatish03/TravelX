/**
 * End-to-end integration test verifying that the Vite proxy target routes correctly
 * to the Fastify backend on port 4000 (or ephemeral port) for all voice agent endpoints.
 */

import { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { buildApp } from '../../src/app.js';

describe('Voice Agent Vite Proxy & HTTP/WebSocket Endpoints E2E', () => {
  let app: FastifyInstance;
  let serverUrl: string;
  let wsServerUrl: string;

  beforeAll(async () => {
    app = await buildApp();
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    serverUrl = address.replace(/\/$/, '');
    wsServerUrl = serverUrl.replace(/^http/, 'ws');
  });

  afterAll(async () => {
    await app.close();
  });

  // 1. Health check
  it('1. GET /health should respond with 200 OK', async () => {
    const res = await fetch(`${serverUrl}/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ok');
    expect(body.appName).toBe('journey-ai-engine');
  });

  // 2. Reject unauthenticated voice session creation
  it('2. POST /api/v1/voice/sessions should return 401 when unauthenticated', async () => {
    const res = await fetch(`${serverUrl}/api/v1/voice/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: 'en-US' }),
    });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe('UNAUTHORIZED');
  });

  // 3. Create voice session with x-user-id header
  let activeSessionId = '';
  it('3. POST /api/v1/voice/sessions should create an active session', async () => {
    const res = await fetch(`${serverUrl}/api/v1/voice/sessions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': 'usr_wanderlust_001',
      },
      body: JSON.stringify({
        language: 'en-US',
        voicePreferences: { voiceName: 'Puck', speed: 1.0 },
      }),
    });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.sessionId).toBeDefined();
    expect(body.status).toBe('active');
    expect(body.userId).toBe('usr_wanderlust_001');
    expect(body.wsUrl).toBe(`/voice/ws/${body.sessionId}`);
    activeSessionId = body.sessionId;
  });

  // 4. Retrieve created session
  it('4. GET /api/v1/voice/sessions/:sessionId should retrieve the active session', async () => {
    const res = await fetch(`${serverUrl}/api/v1/voice/sessions/${activeSessionId}`, {
      headers: { 'x-user-id': 'usr_wanderlust_001' },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.sessionId).toBe(activeSessionId);
    expect(body.status).toBe('active');
  });

  // 5. Transcribe audio upload (multipart)
  it('5. POST /api/v1/voice/transcribe should process multipart audio upload', async () => {
    // Generate valid 16-bit mono 16kHz WAV header with silence
    const sampleRate = 16000;
    const numSamples = 16000 * 1; // 1 second
    const dataSize = numSamples * 2;
    const header = Buffer.alloc(44);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + dataSize, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20); // PCM
    header.writeUInt16LE(1, 22); // mono
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(sampleRate * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(dataSize, 40);
    const pcmData = Buffer.alloc(dataSize);
    const wavBuffer = Buffer.concat([header, pcmData]);

    const formData = new FormData();
    const blob = new Blob([wavBuffer], { type: 'audio/wav' });
    formData.append('audio', blob, 'test.wav');
    formData.append('sessionId', activeSessionId);

    const res = await fetch(`${serverUrl}/api/v1/voice/transcribe`, {
      method: 'POST',
      headers: {
        'x-user-id': 'usr_wanderlust_001',
      },
      body: formData,
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toBeDefined();
    expect(typeof body.text).toBe('string');
  });

  // 6. Conversational Voice Turn Execution
  it('6. POST /api/v1/voice/turn should execute voice turn and return spoken response', async () => {
    const res = await fetch(`${serverUrl}/api/v1/voice/turn`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': 'usr_wanderlust_001',
      },
      body: JSON.stringify({
        sessionId: activeSessionId,
        transcript: 'Where can I find vegetarian ramen in Tokyo?',
      }),
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.sessionId).toBe(activeSessionId);
    expect(body.spokenText).toBeDefined();
    expect(body.spokenText.length).toBeGreaterThan(0);
    expect(body.audioBase64).toBeDefined();
  });

  // 7. WebSocket streaming connection
  it('7. WS /api/v1/voice/ws/:sessionId should establish a WebSocket connection', async () => {
    return new Promise<void>((resolve, reject) => {
      const wsUrl = `${wsServerUrl}/api/v1/voice/ws/${activeSessionId}?userId=usr_wanderlust_001`;
      const ws = new WebSocket(wsUrl);

      ws.on('open', () => {
        // Send a ping/config frame
        ws.send(JSON.stringify({ type: 'config', language: 'en-US' }));
        setTimeout(() => {
          ws.close();
          resolve();
        }, 300);
      });

      ws.on('error', (err) => {
        reject(err);
      });
    });
  });

  // 8. Error states & guardrails
  it('8. POST /api/v1/voice/transcribe should reject payload without audio', async () => {
    const res = await fetch(`${serverUrl}/api/v1/voice/transcribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': 'usr_wanderlust_001',
      },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('VALIDATION_ERROR');
  });
});

