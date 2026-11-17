import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const aarav = { _id: '64b000000000000000000001', name: 'Aarav', phone: '+919900000001', locale: 'en-IN' };

const userModel = vi.hoisted(() => ({
  findOne: vi.fn(),
  findById: vi.fn(),
}));

vi.mock('../../shared/models.js', () => ({ User: userModel, UserPreferences: { findOne: () => ({ exec: async () => null }) } }));

const { buildApp } = await import('../../apps/build-app.js');

function resolvesTo(value: unknown) {
  return { exec: async () => value };
}

describe('auth', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    userModel.findOne.mockImplementation(({ phone }: { phone: string }) => resolvesTo(phone === aarav.phone ? aarav : null));
    userModel.findById.mockImplementation((id: string) => resolvesTo(id === aarav._id ? aarav : null));
  });

  it('demo login returns a token that works on /v1/me', async () => {
    const login = await app.inject({ method: 'POST', url: '/v1/auth/demo-login', payload: { phone: aarav.phone } });
    expect(login.statusCode).toBe(200);
    const body = login.json();
    expect(body.status).toBe('success');
    expect(body.data.user).toEqual({ id: aarav._id, name: 'Aarav', phone: aarav.phone });
    expect(typeof body.data.accessToken).toBe('string');

    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${body.data.accessToken}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json().data).toEqual({ id: aarav._id, name: 'Aarav', phone: aarav.phone, locale: 'en-IN', email: null, age: null, homeCity: null, onboardingComplete: false });
  });

  it('malformed phone returns 400 VALIDATION_FAILED', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/demo-login', payload: { phone: '12345' } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ status: 'failed', code: 'VALIDATION_FAILED' });
  });

  it('/v1/me without a token returns 401 UNAUTHENTICATED', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/me' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ status: 'failed', code: 'UNAUTHENTICATED' });
  });
});

describe('response envelope', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('wraps success bodies in the shared success shape', async () => {
    const res = await app.inject({ method: 'GET', url: '/health', headers: { 'x-correlation-id': 'env-1' } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-correlation-id']).toBe('env-1');
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['createdAt', 'data', 'requestId', 'schemaVersion', 'status', 'warnings']);
    expect(body).toMatchObject({ requestId: 'env-1', status: 'success', warnings: [], schemaVersion: '1.0' });
    expect(body.data).toMatchObject({ status: expect.stringMatching(/^(ok|degraded)$/), database: { type: 'mongodb' } });
    expect(new Date(body.createdAt).toISOString()).toBe(body.createdAt);
  });

  it('returns errors in the shared failure shape', async () => {
    const res = await app.inject({ method: 'GET', url: '/nope', headers: { 'x-correlation-id': 'env-2' } });
    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['code', 'details', 'message', 'requestId', 'status']);
    expect(body).toMatchObject({ requestId: 'env-2', status: 'failed', code: 'NOT_FOUND', details: null });
  });

  it('puts zod issues in details for VALIDATION_FAILED', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/demo-login', payload: {} });
    expect(res.statusCode).toBe(400);
    expect(res.json().details).toEqual([expect.objectContaining({ path: ['phone'] })]);
  });

  it('maps malformed JSON to 400 rather than 500', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/demo-login', headers: { 'content-type': 'application/json' }, payload: '{bad' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ status: 'failed', code: 'VALIDATION_FAILED' });
  });

  it('hides unexpected errors behind 500 INTERNAL', async () => {
    userModel.findOne.mockImplementation(() => ({ exec: async () => { throw new Error('secret stack detail'); } }));
    const res = await app.inject({ method: 'POST', url: '/v1/auth/demo-login', payload: { phone: aarav.phone } });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ status: 'failed', code: 'INTERNAL', message: 'Something went wrong', details: null });
    expect(res.body).not.toContain('secret stack detail');
  });

  it('generates a correlation id when none or an unsafe one is sent', async () => {
    const res = await app.inject({ method: 'GET', url: '/', headers: { 'x-correlation-id': 'bad id\r\nx' } });
    expect(res.headers['x-correlation-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.json().requestId).toBe(res.headers['x-correlation-id']);
  });
});
