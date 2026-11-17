import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { circleWorld, type CircleWorld } from '../../testing/circle-world.js';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';

vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { signToolToken } = await import('../../integrations/ai/tokens.js');
const { Trip, User, UserPreferences } = await import('../../shared/models.js');
const { authRequestsByIp } = await import('../auth/attempts.js');

let app: FastifyInstance;
let w: CircleWorld;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, userId: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(userId), ...(payload === undefined ? {} : { payload: payload as object }) });
const prefs = (userId: string) => call('GET', '/v1/me/preferences', userId);
const patch = (userId: string, body: unknown) => call('PATCH', '/v1/me/preferences', userId, body);

const FULL = {
  interests: ['heritage', 'food'],
  transport: { preferred: ['train'], avoid: ['bus'] },
  trainClass: '3A',
  budgetStyle: 'mid',
  pace: 'BALANCED',
  travelsWith: ['family', 'friends'],
  diet: 'veg',
  stay: ['homestay'],
  homeCity: 'Hyderabad',
};

beforeAll(async () => {
  await startMemoryDb();
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
  await stopMemoryDb();
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  await clearMemoryDb();
  authRequestsByIp.clear();
  vi.stubGlobal('fetch', fakeApis(syntheticWorld()).fetch);
  w = await circleWorld();
  await User.updateOne({ _id: w.owner }, { $set: { email: 'aarav@tavira.demo', age: 26 } });
});

describe('onboarding flag', () => {
  it('is false after signup and true after complete, on /me and on the next login; complete is idempotent', async () => {
    const signup = await app.inject({ method: 'POST', url: '/v1/auth/signup', payload: { name: 'Neha', age: 31, email: 'neha@tavira.demo', phone: '9848012345', password: 'monsoon2026' } });
    const { user, accessToken, onboardingComplete } = signup.json().data;
    expect(onboardingComplete).toBe(false);
    expect((await prefs(user.id)).json().data).toEqual({ preferences: {}, onboardingComplete: false });

    const first = await call('POST', '/v1/me/onboarding/complete', user.id);
    expect(first.statusCode).toBe(200);
    expect(first.json().data).toEqual({ onboardingComplete: true, onboardingCompletedAt: expect.any(String) });
    const again = await call('POST', '/v1/me/onboarding/complete', user.id);
    expect(again.json().data.onboardingCompletedAt).toBe(first.json().data.onboardingCompletedAt);

    const me = await app.inject({ method: 'GET', url: '/v1/me', headers: { authorization: `Bearer ${accessToken}` } });
    expect(me.json().data).toMatchObject({ email: 'neha@tavira.demo', phone: '+919848012345', age: 31, homeCity: null, onboardingComplete: true });
    const login = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'neha@tavira.demo', password: 'monsoon2026' } });
    expect(login.json().data.onboardingComplete).toBe(true);
  });

  it('complete is allowed when every question was skipped', async () => {
    const res = await call('POST', '/v1/me/onboarding/complete', w.mum);
    expect(res.json().data.onboardingComplete).toBe(true);
    expect((await prefs(w.mum)).json().data).toEqual({ preferences: {}, onboardingComplete: true });
  });
});

describe('PATCH /v1/me/preferences', () => {
  it('saves one screen at a time without touching the others, and null clears a field', async () => {
    await patch(w.owner, { interests: ['beaches', 'food', 'beaches'] });
    await patch(w.owner, { transport: { preferred: ['train', 'flight'], avoid: ['bus'] } });
    await patch(w.owner, { trainClass: '2A' });
    await patch(w.owner, { travelsWith: ['partner', 'friends', 'partner'] });
    const res = await patch(w.owner, { pace: 'RELAXED', homeCity: '  Nizampet,   Hyderabad ' });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({
      preferences: {
        interests: ['beaches', 'food'],
        transport: { preferred: ['train', 'flight'], avoid: ['bus'] },
        trainClass: '2A',
        travelsWith: ['partner', 'friends'],
        pace: 'RELAXED',
        homeCity: { name: 'Nizampet, Hyderabad', city: 'Hyderabad', label: 'Nizampet, Hyderabad', lat: 17.39, lng: 78.49 },
      },
      onboardingComplete: false,
    });
    const cleared = await patch(w.owner, { trainClass: null, interests: [] });
    expect(cleared.json().data.preferences).toMatchObject({ interests: [], pace: 'RELAXED' });
    expect(cleared.json().data.preferences).not.toHaveProperty('trainClass');
    const doc = await UserPreferences.findOne({ userId: w.owner }).lean();
    expect(doc).toMatchObject({ source: 'user' });
    expect(await UserPreferences.countDocuments({})).toBe(1);
  });

  it.each([
    ['an unknown interest', { interests: ['casinos'] }],
    ['a lower-case pace', { pace: 'relaxed' }],
    ['an unknown train class', { trainClass: '3E' }],
    ['an unknown key', { budget: 'mid' }],
    ['a string for a list', { stay: 'hostel' }],
    ['a single travelsWith string', { travelsWith: 'solo' }],
    ['an unknown travelsWith value', { travelsWith: ['solo', 'colleagues'] }],
    ['an unknown transport mode', { transport: { preferred: ['ship'] } }],
    ['a mode both preferred and avoided', { transport: { preferred: ['train', 'bus'], avoid: ['bus'] } }],
  ])('rejects %s with 400 VALIDATION_FAILED and saves nothing', async (_name, body) => {
    const res = await patch(w.owner, body);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_FAILED');
    expect(await UserPreferences.countDocuments({})).toBe(0);
  });

  it('names the conflicting mode on transport.avoid', async () => {
    const res = await patch(w.owner, { transport: { preferred: ['road'], avoid: ['road'] } });
    expect(res.json().details).toEqual([expect.objectContaining({ path: ['transport', 'avoid'], message: expect.stringContaining('road') })]);
  });

  it.each([
    ['Hyderbad', 'Hyderabad'],
    ['Chenai', 'Chennai'],
    ['Banglore', 'Bengaluru'],
  ])('a home city typed as %s is saved as %s', async (typed, saved) => {
    const res = await patch(w.owner, { homeCity: typed });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.preferences.homeCity).toMatchObject({ name: saved });
  });

  it('an unknown home city is 400 VALIDATION_FAILED on homeCity', async () => {
    const res = await patch(w.owner, { homeCity: 'Qwzxv Plkjhgf' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED', details: { field: 'homeCity', suggestions: expect.any(Array) } });
  });
});

describe('PUT /v1/me/preferences', () => {
  it('replaces every answer', async () => {
    await patch(w.owner, FULL);
    const res = await call('PUT', '/v1/me/preferences', w.owner, { pace: 'PACKED', diet: 'jain' });
    expect(res.json().data.preferences).toEqual({ pace: 'PACKED', diet: 'jain' });
    expect((await call('PUT', '/v1/me/preferences', w.owner, { pace: 'FAST' })).statusCode).toBe(400);
  });
});

describe('GET /v1/me', () => {
  it('includes email, phone, age, homeCity and onboardingComplete', async () => {
    await patch(w.owner, { homeCity: 'Hyderabad' });
    const res = await call('GET', '/v1/me', w.owner);
    expect(res.json().data).toEqual({ id: w.owner, name: 'Aarav', phone: '+919900000001', locale: 'en-IN', email: 'aarav@tavira.demo', age: 26, homeCity: { name: 'Hyderabad', city: 'Hyderabad', label: 'Hyderabad', lat: 17.39, lng: 78.49 }, onboardingComplete: false });
  });
});

describe('POST /v1/trips origin', () => {
  const body = { destination: 'Chennai', startDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) };

  it('defaults to the home city when origin is missing', async () => {
    await patch(w.owner, { homeCity: 'Hyderabad' });
    const res = await call('POST', '/v1/trips', w.owner, body);
    expect(res.statusCode).toBe(201);
    const trip = await Trip.findById(res.json().data.id).lean();
    expect(trip?.origin).toMatchObject({ label: 'Hyderabad', city: 'Hyderabad' });
  });

  it('an explicit origin wins over the home city', async () => {
    await patch(w.owner, { homeCity: 'Hyderabad' });
    const res = await call('POST', '/v1/trips', w.owner, { ...body, origin: 'Pune' });
    expect((await Trip.findById(res.json().data.id).lean())?.origin.city).toBe('Pune');
  });

  it('without an origin or a home city it is 400 VALIDATION_FAILED on origin', async () => {
    const res = await call('POST', '/v1/trips', w.owner, body);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED', details: { field: 'origin' } });
  });
});

describe('get_traveller_preferences', () => {
  const tool = (sub: string) =>
    app.inject({ method: 'POST', url: '/internal/tools/get_traveller_preferences', headers: { authorization: `Bearer ${signToolToken({ sub, tripId: w.tripId, requestId: 'req-prefs' })}` }, payload: { tripId: w.tripId } });

  it("returns the token user's answers and age only", async () => {
    await patch(w.owner, FULL);
    await User.updateOne({ _id: w.traveller }, { $set: { age: 27 } });
    await patch(w.traveller, { diet: 'nonveg' });
    const owner = await tool(w.owner);
    expect(owner.statusCode).toBe(200);
    expect(owner.json().data).toEqual({ preferences: { ...FULL, homeCity: { name: 'Hyderabad', city: 'Hyderabad', label: 'Hyderabad', lat: 17.39, lng: 78.49 } }, travellerAge: 26, onboardingComplete: false });
    expect((await tool(w.traveller)).json().data).toEqual({ preferences: { diet: 'nonveg' }, travellerAge: 27, onboardingComplete: false });
  });

  it('refuses another trip and keeps the answers out of the tool audit log', async () => {
    await patch(w.owner, FULL);
    const other = await app.inject({ method: 'POST', url: '/internal/tools/get_traveller_preferences', headers: { authorization: `Bearer ${signToolToken({ sub: w.owner, tripId: w.tripId, requestId: 'r' })}` }, payload: { tripId: 'other-trip' } });
    expect(other.json().code).toBe('TOOL_SCOPE_DENIED');
    await tool(w.owner);
    const { ToolInvocation } = await import('../../shared/models.js');
    const logged = JSON.stringify(await ToolInvocation.find({ tool: 'get_traveller_preferences' }).lean());
    for (const secret of ['heritage', 'Hyderabad', 'travellerAge', '"age"', 'veg']) expect(logged).not.toContain(secret);
  });
});

describe('privacy', () => {
  it("circle members never see the owner's preferences, age or email", async () => {
    await patch(w.owner, FULL);
    expect((await prefs(w.mum)).json().data).toEqual({ preferences: {}, onboardingComplete: false });
    expect((await call('GET', `/v1/users/${w.owner}/preferences`, w.mum)).statusCode).toBe(404);
    const urls = [`/v1/trips/${w.tripId}`, `/v1/trips/${w.tripId}/circle`, `/v1/trips/${w.tripId}/offline-bundle`, '/v1/trips'];
    for (const viewer of [w.mum, w.friend, w.traveller]) {
      for (const url of urls) {
        const res = await call('GET', url, viewer);
        expect([url, res.statusCode < 500]).toEqual([url, true]);
        for (const secret of ['aarav@tavira.demo', 'heritage', 'homestay', '"age"', 'BALANCED']) expect([url, res.body.includes(secret)]).toEqual([url, false]);
      }
    }
  });
});
