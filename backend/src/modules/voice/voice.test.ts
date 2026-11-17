import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

vi.hoisted(() => {
  process.env.AI_SERVICE_URL = 'http://agents.test/v1';
  process.env.AI_TOOL_SECRET = 'voice-test-secret-0123456789';
});

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { transcriptionsByUser, TRANSCRIBE_LIMIT_PER_MIN } = await import('./voice.routes.js');
const { MAX_AUDIO_BYTES } = await import('./voice.service.js');

const aarav = '64b000000000000000000001';
const meera = '64b000000000000000000002';
const M4A = Buffer.from('\x00\x00\x00\x20ftypM4A \x00\x00\x00\x00M4A mp42isom\x00\x00\x00\x08free', 'binary');

type Forwarded = { url: string; field: string[]; name: string; type: string; bytes: Buffer };
let forwarded: Forwarded[];
let agentReply: () => Promise<Response> | Response;

function agentJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

async function multipart(parts: Array<{ field: string; bytes: Buffer; name?: string; type?: string }>) {
  const form = new FormData();
  for (const p of parts) form.append(p.field, new Blob([new Uint8Array(p.bytes)], { type: p.type ?? '' }), p.name ?? 'blob');
  const req = new Request('http://local/', { method: 'POST', body: form });
  return { payload: Buffer.from(await req.arrayBuffer()), headers: { 'content-type': req.headers.get('content-type')! } };
}

let app: FastifyInstance;

async function upload(opts: { as?: string; bytes?: Buffer; name?: string; type?: string; field?: string } = {}) {
  const { payload, headers } = await multipart([{ field: opts.field ?? 'audio', bytes: opts.bytes ?? M4A, name: opts.name ?? 'clip.m4a', type: opts.type ?? 'audio/m4a' }]);
  return app.inject({
    method: 'POST',
    url: '/v1/voice/transcribe',
    payload,
    headers: { ...headers, authorization: `Bearer ${signUserToken(opts.as ?? aarav)}` },
  });
}

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  forwarded = [];
  transcriptionsByUser.clear();
  agentReply = () =>
    agentJson({ text: ' Visa interview in Chennai on Friday at 10 AM ', detectedLanguage: 'en', durationMs: 3200, confidence: 0.94, provider: 'groq-whisper', audioFormat: 'm4a' });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const form = init.body as FormData;
    const file = form.get('audio') as File;
    forwarded.push({ url, field: [...form.keys()], name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) });
    return agentReply();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('POST /v1/voice/transcribe', () => {
  it('needs a signed-in user', async () => {
    const { payload, headers } = await multipart([{ field: 'audio', bytes: M4A, name: 'clip.m4a', type: 'audio/m4a' }]);
    const res = await app.inject({ method: 'POST', url: '/v1/voice/transcribe', payload, headers });
    expect([res.statusCode, res.json().code]).toEqual([401, 'UNAUTHENTICATED']);
    expect(forwarded).toEqual([]);
  });

  it('accepts an m4a and forwards it unchanged: same field, filename, MIME type and bytes', async () => {
    const res = await upload();
    expect(res.statusCode).toBe(200);
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0]).toEqual({ url: 'http://agents.test/v1/voice/transcribe', field: ['audio'], name: 'clip.m4a', type: 'audio/m4a', bytes: M4A });
  });

  it('maps the agents reply to { text, language, durationMs, confidence }', async () => {
    const res = await upload();
    expect(res.json()).toMatchObject({
      status: 'success',
      data: { text: 'Visa interview in Chennai on Friday at 10 AM', language: 'en', durationMs: 3200, confidence: 0.94 },
    });
    expect(Object.keys(res.json().data).sort()).toEqual(['confidence', 'durationMs', 'language', 'text']);
  });

  it.each(['audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/webm;codecs=opus', 'audio/flac'])('accepts %s', async (type) => {
    const res = await upload({ type, name: 'clip.bin' });
    expect(res.statusCode).toBe(200);
    expect(forwarded[0]?.type).toBe(type);
  });

  it('rejects an unsupported type without calling the agents', async () => {
    const res = await upload({ type: 'video/mp4', name: 'clip.mp4' });
    expect([res.statusCode, res.json().code]).toEqual([400, 'INVALID_AUDIO']);
    expect(forwarded).toEqual([]);
  });

  it('maps the agents 400 and UNSUPPORTED_MEDIA_TYPE to INVALID_AUDIO', async () => {
    agentReply = () => agentJson({ error: 'Unsupported audio format', code: 'UNSUPPORTED_AUDIO_FORMAT' }, 400);
    const bad = await upload();
    expect([bad.statusCode, bad.json().code]).toEqual([400, 'INVALID_AUDIO']);
    agentReply = () => agentJson({ error: 'nope', code: 'UNSUPPORTED_MEDIA_TYPE' }, 415);
    const unsupported = await upload();
    expect([unsupported.statusCode, unsupported.json().code]).toEqual([400, 'INVALID_AUDIO']);
  });

  it('rejects a file over 10 MB with AUDIO_TOO_LARGE before calling the agents', async () => {
    const res = await upload({ bytes: Buffer.alloc(MAX_AUDIO_BYTES + 1) });
    expect([res.statusCode, res.json().code]).toEqual([413, 'AUDIO_TOO_LARGE']);
    expect(forwarded).toEqual([]);
  });

  it('accepts a file of exactly 10 MB', async () => {
    const res = await upload({ bytes: Buffer.alloc(MAX_AUDIO_BYTES) });
    expect(res.statusCode).toBe(200);
    expect(forwarded[0]?.bytes.length).toBe(MAX_AUDIO_BYTES);
  });

  it('maps the agents 413 to AUDIO_TOO_LARGE', async () => {
    agentReply = () => agentJson({ error: 'too big', code: 'AUDIO_TOO_LARGE' }, 413);
    const res = await upload();
    expect([res.statusCode, res.json().code]).toEqual([413, 'AUDIO_TOO_LARGE']);
  });

  it('an empty transcript is INVALID_AUDIO "Couldn\'t hear anything"', async () => {
    agentReply = () => agentJson({ text: '   ', detectedLanguage: 'en', durationMs: 900, confidence: 0, provider: 'groq-whisper', audioFormat: 'm4a' });
    const res = await upload();
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'INVALID_AUDIO', message: "Couldn't hear anything" });
  });

  it('a missing audio field is INVALID_AUDIO', async () => {
    const res = await upload({ field: 'file' });
    expect([res.statusCode, res.json().code]).toEqual([400, 'INVALID_AUDIO']);
    expect(forwarded).toEqual([]);
  });

  it('agents down is AI_SERVICE_FAILED (502)', async () => {
    agentReply = () => {
      throw new TypeError('fetch failed');
    };
    const res = await upload();
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ code: 'AI_SERVICE_FAILED', details: { reason: 'network' } });
  });

  it('an agents timeout is AI_SERVICE_FAILED (502)', async () => {
    agentReply = () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    };
    const res = await upload();
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ code: 'AI_SERVICE_FAILED', details: { reason: 'timeout' } });
  });

  it('an agents 500 is AI_SERVICE_FAILED and the reply body is not passed on', async () => {
    agentReply = () => agentJson({ error: 'Groq said: Visa interview in Chennai', code: 'VOICE_SERVER_ERROR' }, 500);
    const res = await upload();
    expect([res.statusCode, res.json().code]).toEqual([502, 'AI_SERVICE_FAILED']);
    expect(res.body).not.toContain('Visa interview');
  });

  it(`allows ${TRANSCRIBE_LIMIT_PER_MIN} transcriptions per user per minute, then 429; other users are unaffected`, async () => {
    for (let i = 0; i < TRANSCRIBE_LIMIT_PER_MIN; i += 1) expect((await upload()).statusCode).toBe(200);
    const blocked = await upload();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ code: 'TOO_MANY_ATTEMPTS', details: { retryAfterSec: expect.any(Number) } });
    expect(forwarded).toHaveLength(TRANSCRIBE_LIMIT_PER_MIN);
    expect((await upload({ as: meera })).statusCode).toBe(200);
  });
});
