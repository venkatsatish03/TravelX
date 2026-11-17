import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Types } from 'mongoose';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';

const demo = vi.hoisted(() => ({ on: true }));
vi.mock('../../shared/config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../shared/config.js')>();
  return { ...real, config: Object.create(real.config, { DEMO_LOGIN: { get: () => demo.on } }) };
});
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));

const { buildApp } = await import('../../apps/build-app.js');
const { CircleMember, User } = await import('../../shared/models.js');
const { demoLogin } = await import('./auth.service.js');

const PHONE = '+919833333333';
let app: FastifyInstance;

const login = (phone: string) => app.inject({ method: 'POST', url: '/v1/auth/demo-login', payload: { phone } });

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
  demo.on = true;
});

describe('demo login with DEMO_LOGIN on', () => {
  it('logs in an existing user by phone, and the token works on /v1/me', async () => {
    const user = await User.create({ name: 'Aarav', phone: PHONE, locale: 'hi-IN' });
    const res = await login(PHONE);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.user).toEqual({ id: String(user._id), name: 'Aarav', phone: PHONE });
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${res.json().data.accessToken}` } });
    expect(me.json().data).toMatchObject({ name: 'Aarav', phone: PHONE, locale: 'hi-IN' });
  });

  it('normalises the phone before the lookup', async () => {
    const user = await User.create({ name: 'Aarav', phone: '+919848012345' });
    for (const phone of ['98480 12345', '09848012345', '919848012345', '+91 98480-12345']) {
      const res = await login(phone);
      expect([phone, res.statusCode, res.json().data?.user.id]).toEqual([phone, 200, String(user._id)]);
    }
  });

  it('no longer creates an unknown phone, even with a pending circle invite', async () => {
    await CircleMember.create({ tripId: new Types.ObjectId(), name: 'Mum', phone: PHONE, role: 'family', canSeeLocation: true, inviteStatus: 'invited', inviteCode: 'INVITE01', invitedBy: new Types.ObjectId() });
    const res = await login(PHONE);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'USER_NOT_FOUND' });
    expect(await User.countDocuments({})).toBe(0);
  });

  it('a phone that cannot be normalised is 400 VALIDATION_FAILED on phone', async () => {
    const res = await login('12345');
    expect(res.statusCode).toBe(400);
    expect(res.json().details).toEqual([expect.objectContaining({ path: ['phone'] })]);
  });
});

describe('demo login with DEMO_LOGIN off', () => {
  it('the route stays hidden and creates nobody', async () => {
    demo.on = false;
    await User.create({ name: 'Aarav', phone: PHONE });
    const res = await login(PHONE);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'NOT_FOUND' });
    expect(await User.countDocuments({})).toBe(1);
  });

  it('demoLogin for an unknown phone throws USER_NOT_FOUND and creates nobody', async () => {
    demo.on = false;
    await expect(demoLogin(PHONE)).rejects.toMatchObject({ code: 'USER_NOT_FOUND' });
    expect(await User.countDocuments({})).toBe(0);
  });
});
