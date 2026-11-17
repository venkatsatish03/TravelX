import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';

const captured = vi.hoisted(() => ({ lines: [] as string[] }));
vi.mock('../../shared/logger.js', async () => {
  const { pino } = await import('pino');
  return { logger: pino({ level: 'trace' }, { write: (line: string) => void captured.lines.push(line) }) };
});
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));

const { buildApp } = await import('../../apps/build-app.js');
const { User } = await import('../../shared/models.js');
const { authRequestsByIp, loginFailures, LOGIN_FAILURE_WINDOW_MS, IP_WINDOW_MS } = await import('./attempts.js');
const { hashPassword, verifyPassword } = await import('./password.js');

const PASSWORD = 'monsoon2026';
const valid = { name: 'Aarav Sharma', age: 26, email: 'aarav@tavira.demo', phone: '+919848012345', password: PASSWORD };

let app: FastifyInstance;
const responses: LightMyRequestResponse[] = [];

async function send(url: string, payload: unknown): Promise<LightMyRequestResponse> {
  const res = await app.inject({ method: 'POST', url, payload: payload as object });
  responses.push(res);
  return res;
}
const signup = (body: Record<string, unknown> = {}) => send('/v1/auth/signup', { ...valid, ...body });
const login = (email: string, password: string) => send('/v1/auth/login', { email, password });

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
  loginFailures.clear();
  authRequestsByIp.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('POST /v1/auth/signup', () => {
  it('creates the account and returns a token, the user and onboardingComplete false', async () => {
    const res = await signup();
    expect(res.statusCode).toBe(201);
    const data = res.json().data;
    expect(data).toEqual({ accessToken: expect.any(String), user: { id: expect.any(String), name: 'Aarav Sharma', email: 'aarav@tavira.demo', phone: '+919848012345', age: 26 }, onboardingComplete: false });
    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${data.accessToken}` } });
    expect(me.json().data).toMatchObject({ id: data.user.id, email: 'aarav@tavira.demo', age: 26, homeCity: null, onboardingComplete: false });
    const stored = await User.findById(data.user.id).select('+passwordHash').lean().exec();
    expect(stored?.passwordHash).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{88}$/);
    expect(stored?.onboardingCompletedAt).toBeNull();
  });

  it('trims and lower-cases the email', async () => {
    const res = await signup({ email: '  Aarav@Tavira.Demo ' });
    expect(res.json().data.user.email).toBe('aarav@tavira.demo');
    expect((await login('AARAV@tavira.demo', PASSWORD)).statusCode).toBe(200);
  });

  it('normalises the phone', async () => {
    expect((await signup({ phone: '98480 12345' })).json().data.user.phone).toBe('+919848012345');
  });

  it.each([
    ['name too short', { name: 'A' }, 'name'],
    ['name too long', { name: 'A'.repeat(61) }, 'name'],
    ['age not an integer', { age: 26.5 }, 'age'],
    ['age under 13', { age: 12 }, 'age'],
    ['age over 100', { age: 101 }, 'age'],
    ['age as a string', { age: '26' }, 'age'],
    ['email format', { email: 'aarav.tavira.demo' }, 'email'],
    ['phone not normalisable', { phone: '12345' }, 'phone'],
    ['password too short', { password: 'abc123' }, 'password'],
    ['password too long', { password: `a1${'x'.repeat(71)}` }, 'password'],
    ['password without a digit', { password: 'onlyletters' }, 'password'],
    ['password without a letter', { password: '1234567890' }, 'password'],
    ['missing email', { email: undefined }, 'email'],
  ])('rejects %s with 400 VALIDATION_FAILED on that field', async (_name, body, field) => {
    const res = await signup(body);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_FAILED');
    expect(res.json().details.map((d: { path: string[] }) => d.path[0])).toContain(field);
    expect(await User.countDocuments({})).toBe(0);
  });

  it('a second account with the same email, written differently, is 409 EMAIL_TAKEN', async () => {
    await signup();
    const res = await signup({ email: 'AARAV@Tavira.demo', phone: '+919900000077' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'EMAIL_TAKEN' });
    expect(await User.countDocuments({})).toBe(1);
  });

  it('a second account with the same phone in another format is 409 PHONE_TAKEN', async () => {
    await signup({ phone: '98480 12345' });
    for (const phone of ['+919848012345', '09848012345', '919848012345', '+91 98480-12345']) {
      const res = await signup({ email: `other-${phone.replace(/\D/g, '')}@tavira.demo`, phone });
      expect([phone, res.statusCode, res.json().code]).toEqual([phone, 409, 'PHONE_TAKEN']);
    }
    expect(await User.countDocuments({})).toBe(1);
  });

  it('two signups at once with the same email create one account', async () => {
    const [a, b] = await Promise.all([signup(), signup({ phone: '+919900000077' })]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 409]);
    expect(await User.countDocuments({})).toBe(1);
  });
});

describe('POST /v1/auth/login', () => {
  it('returns the same shape as signup with the real onboardingComplete', async () => {
    const created = (await signup()).json().data;
    await User.updateOne({ _id: created.user.id }, { $set: { onboardingCompletedAt: new Date() } });
    const res = await login('aarav@tavira.demo', PASSWORD);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ accessToken: expect.any(String), user: created.user, onboardingComplete: true });
  });

  it('a wrong password and an unknown email give the same 401 INVALID_CREDENTIALS', async () => {
    await signup();
    const wrong = await login('aarav@tavira.demo', 'monsoon2025');
    const unknown = await login('nobody@tavira.demo', PASSWORD);
    for (const res of [wrong, unknown]) expect(res.statusCode).toBe(401);
    const strip = (r: LightMyRequestResponse) => ({ ...r.json(), requestId: undefined });
    expect(strip(wrong)).toEqual(strip(unknown));
    expect(strip(wrong)).toMatchObject({ status: 'failed', code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect', details: null });
  });

  it('a user without a password (old demo-login account) gets INVALID_CREDENTIALS', async () => {
    await User.create({ name: 'Traveller', phone: '+919900000077', email: 'old@tavira.demo' });
    const res = await login('old@tavira.demo', PASSWORD);
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('INVALID_CREDENTIALS');
  });

  it('5 failed logins lock the email for 15 minutes, even with the right password, then it resets', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await signup();
    await signup({ email: 'ravi@tavira.demo', phone: '+919900000002' });
    for (let i = 0; i < 5; i += 1) expect((await login('aarav@tavira.demo', 'wrong-pass1')).json().code).toBe('INVALID_CREDENTIALS');
    const locked = await login('Aarav@Tavira.Demo', PASSWORD);
    expect(locked.statusCode).toBe(429);
    expect(locked.json()).toMatchObject({ code: 'TOO_MANY_ATTEMPTS', details: { retryAfterSec: expect.any(Number) } });
    expect((await login('ravi@tavira.demo', PASSWORD)).statusCode).toBe(200);
    authRequestsByIp.clear();
    vi.setSystemTime(Date.now() + LOGIN_FAILURE_WINDOW_MS + 1000);
    expect((await login('aarav@tavira.demo', PASSWORD)).statusCode).toBe(200);
  });

  it('a successful login clears earlier failures', async () => {
    await signup();
    for (let i = 0; i < 4; i += 1) await login('aarav@tavira.demo', 'wrong-pass1');
    expect((await login('aarav@tavira.demo', PASSWORD)).statusCode).toBe(200);
    for (let i = 0; i < 4; i += 1) await login('aarav@tavira.demo', 'wrong-pass1');
    expect((await login('aarav@tavira.demo', PASSWORD)).statusCode).toBe(200);
  });

  it('20 signup and login requests per IP per minute, then 429 until the minute passes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    for (let i = 0; i < 20; i += 1) expect((await login(`n${i}@tavira.demo`, PASSWORD)).statusCode).toBe(401);
    const blockedLogin = await login('n20@tavira.demo', PASSWORD);
    const blockedSignup = await signup();
    expect([blockedLogin.statusCode, blockedLogin.json().code]).toEqual([429, 'TOO_MANY_ATTEMPTS']);
    expect([blockedSignup.statusCode, blockedSignup.json().code]).toEqual([429, 'TOO_MANY_ATTEMPTS']);
    expect(await User.countDocuments({})).toBe(0);
    vi.setSystemTime(Date.now() + IP_WINDOW_MS + 1000);
    expect((await signup()).statusCode).toBe(201);
  });
});

describe('passwords', () => {
  it('scrypt hashes are salted and verify only the right password', async () => {
    const [a, b] = await Promise.all([hashPassword(PASSWORD), hashPassword(PASSWORD)]);
    expect(a).not.toBe(b);
    expect(await verifyPassword(PASSWORD, a)).toBe(true);
    expect(await verifyPassword('monsoon2025', a)).toBe(false);
    expect(await verifyPassword(PASSWORD, undefined)).toBe(false);
    expect(await verifyPassword(PASSWORD, 'not-a-hash')).toBe(false);
  });

  it('the password and its hash never appear in any response or captured log', async () => {
    captured.lines.length = 0;
    responses.length = 0;
    const created = (await signup()).json().data;
    await signup();
    await signup({ email: 'x@tavira.demo', phone: '+919900000077', password: 'short1' });
    await login('aarav@tavira.demo', PASSWORD);
    await login('aarav@tavira.demo', `${PASSWORD}x`);
    await login('nobody@tavira.demo', PASSWORD);
    await app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${created.accessToken}` } }).then((r) => responses.push(r));
    const stored = (await User.findById(created.user.id).select('+passwordHash').lean().exec())?.passwordHash ?? '';
    const [, , , , salt = '', hash = ''] = stored.split('$');
    expect(salt.length).toBeGreaterThan(10);
    expect(captured.lines.length).toBeGreaterThan(0);
    for (const text of [...responses.map((r) => r.body), ...captured.lines]) {
      for (const secret of [PASSWORD, 'short1', stored, salt, hash]) expect(text).not.toContain(secret);
      expect(text).not.toMatch(/passwordHash/);
    }
    for (const line of captured.lines) expect(line).not.toContain('aarav@tavira.demo');
  });
});
