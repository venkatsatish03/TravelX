import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';

vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { Consent, User } = await import('../../shared/models.js');
const { assertConsent } = await import('./consent.service.js');

let app: FastifyInstance;
let userId: string;
const auth = () => ({ authorization: `Bearer ${signUserToken(userId)}` });
const put = (purpose: string, payload: unknown) => app.inject({ method: 'PUT', url: `/v1/consents/${purpose}`, headers: auth(), payload: payload as object });

beforeAll(async () => {
  await startMemoryDb();
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
  await stopMemoryDb();
});

beforeEach(async () => {
  await clearMemoryDb();
  const user = await User.create({ name: 'Aarav', phone: '+919900000001', locale: 'en-IN' });
  userId = String(user._id);
});

describe('consents', () => {
  it('lists every purpose as not granted for a new user', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/consents', headers: auth() });
    expect(res.statusCode).toBe(200);
    const list = res.json().data as { purpose: string; granted: boolean }[];
    expect(list.map((c) => c.purpose)).toEqual(expect.arrayContaining(['location_tracking', 'family_sharing', 'sms_alerts']));
    expect(list.every((c) => !c.granted)).toBe(true);
  });

  it('grants, revokes and grants again on one record', async () => {
    const granted = await put('location_tracking', { granted: true, scope: 'full' });
    expect(granted.statusCode).toBe(200);
    expect(granted.json().data).toMatchObject({ purpose: 'location_tracking', granted: true, scope: 'full', revokedAt: null, policyVersion: '2026-11' });

    const revoked = await put('location_tracking', { granted: false });
    expect(revoked.json().data).toMatchObject({ granted: false });
    expect(revoked.json().data.revokedAt).toEqual(expect.any(String));

    const again = await put('location_tracking', { granted: true, scope: 'read_only' });
    expect(again.json().data).toMatchObject({ granted: true, scope: 'read_only', revokedAt: null });
    expect(await Consent.countDocuments({ userId })).toBe(1);
  });

  it('repeating the same grant keeps the original grantedAt', async () => {
    const first = (await put('sms_alerts', { granted: true })).json().data;
    const second = (await put('sms_alerts', { granted: true })).json().data;
    expect(second.grantedAt).toBe(first.grantedAt);
  });

  it('revoking a consent that was never given is a no-op', async () => {
    const res = await put('family_sharing', { granted: false });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ granted: false, grantedAt: null });
    expect(await Consent.countDocuments({ userId })).toBe(0);
  });

  it('rejects an unknown purpose with 400', async () => {
    const res = await put('mind_reading', { granted: true });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('assertConsent throws CONSENT_REQUIRED 403 until granted, and again after revoke', async () => {
    await expect(assertConsent(userId, 'location_tracking')).rejects.toMatchObject({ code: 'CONSENT_REQUIRED', statusCode: 403 });
    await put('location_tracking', { granted: true });
    await expect(assertConsent(userId, 'location_tracking')).resolves.toBeUndefined();
    await put('location_tracking', { granted: false });
    await expect(assertConsent(userId, 'location_tracking')).rejects.toMatchObject({ code: 'CONSENT_REQUIRED' });
  });

  it('needs a signed-in user', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/consents' });
    expect(res.statusCode).toBe(401);
  });
});
