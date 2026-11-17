import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { circleWorld, grant, type CircleWorld } from '../../testing/circle-world.js';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';

const sockets = vi.hoisted(() => ({ emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), ...sockets }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { CheckIn } = await import('../../shared/models.js');

let app: FastifyInstance;
let w: CircleWorld;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const checkIn = (userId: string, body: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: `/v1/trips/${w.tripId}/checkins`, headers: auth(userId), payload: { capturedAt: ago(1000), ...body } });
const list = (userId: string) => app.inject({ method: 'GET', url: `/v1/trips/${w.tripId}/checkins`, headers: auth(userId) });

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
  sockets.emitToTrip.mockClear();
  vi.stubGlobal('fetch', fakeApis(syntheticWorld()).fetch);
  w = await circleWorld();
});

describe('POST /v1/trips/:id/checkins', () => {
  it('creates once by clientId and emits checkin.created once, without coordinates', async () => {
    const capturedAt = ago(5000);
    const first = await checkIn(w.owner, { clientId: 'c1', kind: 'sos', lat: 13.08, lng: 80.27, note: 'Lost', capturedAt });
    expect(first.statusCode).toBe(201);
    expect(first.json().data).toMatchObject({ kind: 'sos', lat: 13.08, lng: 80.27, hasLocation: true, tripId: 'family-trip' });
    const again = await checkIn(w.owner, { clientId: 'c1', kind: 'sos', lat: 13.08, lng: 80.27, note: 'Lost', capturedAt });
    expect(again.statusCode).toBe(200);
    expect(again.json().data.id).toBe(first.json().data.id);
    expect(await CheckIn.countDocuments({})).toBe(1);
    expect(sockets.emitToTrip).toHaveBeenCalledTimes(1);
    expect(sockets.emitToTrip).toHaveBeenCalledWith('family-trip', 'checkin.created', expect.objectContaining({ kind: 'sos', lat: null, lng: null, hasLocation: true }));
  });

  it('the same clientId for a different check-in is 422 IDEMPOTENCY_KEY_REUSED', async () => {
    await checkIn(w.owner, { clientId: 'c1', kind: 'ok' });
    const res = await checkIn(w.owner, { clientId: 'c1', kind: 'sos' });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('two travellers can use the same clientId', async () => {
    expect((await checkIn(w.owner, { clientId: 'same', kind: 'ok' })).statusCode).toBe(201);
    expect((await checkIn(w.traveller, { clientId: 'same', kind: 'ok' })).statusCode).toBe(201);
  });

  it('circle members cannot check in', async () => {
    const res = await checkIn(w.mum, { clientId: 'c1', kind: 'ok' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
  });

  it('rejects half a location, a future time and a very old time', async () => {
    expect((await checkIn(w.owner, { clientId: 'a', kind: 'ok', lat: 13 })).statusCode).toBe(400);
    const future = await checkIn(w.owner, { clientId: 'b', kind: 'ok', capturedAt: new Date(Date.now() + 10 * 60000).toISOString() });
    expect(future.json()).toMatchObject({ code: 'VALIDATION_FAILED', details: { reason: 'in_future' } });
    const old = await checkIn(w.owner, { clientId: 'c', kind: 'ok', capturedAt: ago(8 * 86400000) });
    expect(old.json()).toMatchObject({ code: 'VALIDATION_FAILED', details: { reason: 'too_old' } });
  });
});

describe('GET /v1/trips/:id/checkins', () => {
  beforeEach(async () => {
    await checkIn(w.owner, { clientId: 'older', kind: 'ok', lat: 13, lng: 80, capturedAt: ago(60000) });
    await checkIn(w.owner, { clientId: 'newer', kind: 'delayed', lat: 14, lng: 81, capturedAt: ago(1000) });
  });

  it('newest first', async () => {
    const res = await list(w.traveller);
    expect(res.json().data.map((c: { clientId: string }) => c.clientId)).toEqual(['newer', 'older']);
    expect(res.json().data[0]).toMatchObject({ lat: 14, lng: 81 });
  });

  it('family see the check-ins, with coordinates only when the traveller shares location with them', async () => {
    const hidden = (await list(w.mum)).json().data;
    expect(hidden.map((c: { kind: string }) => c.kind)).toEqual(['delayed', 'ok']);
    expect(hidden[0]).toMatchObject({ lat: null, lng: null, hasLocation: true });

    await grant(w.owner, 'family_sharing');
    expect((await list(w.mum)).json().data[0]).toMatchObject({ lat: 14, lng: 81 });
    expect((await list(w.friend)).json().data[0]).toMatchObject({ lat: null, lng: null });
  });

  it('a stranger gets NOT_TRIP_MEMBER', async () => {
    expect((await list(w.stranger)).json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
  });
});

describe('POST /v1/trips/:id/checkins/:checkinId/seen', () => {
  const seen = (userId: string, checkinId: string) =>
    app.inject({ method: 'POST', url: `/v1/trips/${w.tripId}/checkins/${checkinId}/seen`, headers: auth(userId) });
  const seenEvents = () => sockets.emitToUser.mock.calls.filter(([, event]) => event === 'checkin.seen');
  let checkinId: string;

  beforeEach(async () => {
    sockets.emitToUser.mockClear();
    checkinId = (await checkIn(w.owner, { clientId: 'seen-1', kind: 'ok' })).json().data.id;
  });

  it('records an accepted circle member once and tells each traveller once', async () => {
    const first = await seen(w.mum, checkinId);
    expect(first.statusCode).toBe(200);
    expect(first.json().data.seenBy).toEqual([{ userId: w.mum, name: 'Mum', seenAt: expect.any(String) }]);
    const again = await seen(w.mum, checkinId);
    expect(again.json().data.seenBy).toEqual(first.json().data.seenBy);

    const events = seenEvents();
    expect(events.map(([userId]) => userId).sort()).toEqual([w.owner, w.traveller].sort());
    for (const [, , payload] of events) expect(payload).toEqual({ checkinId, userId: w.mum, name: 'Mum', seenAt: first.json().data.seenBy[0].seenAt });
  });

  it('each member counts separately, and GET checkins includes seenBy', async () => {
    await seen(w.mum, checkinId);
    await seen(w.friend, checkinId);
    const entry = (await list(w.owner)).json().data.find((c: { id: string }) => c.id === checkinId);
    expect(entry.seenBy.map((s: { name: string }) => s.name)).toEqual(['Mum', 'Friend']);
  });

  it('a traveller marking a check-in seen is not recorded and emits nothing', async () => {
    for (const traveller of [w.owner, w.traveller]) {
      const res = await seen(traveller, checkinId);
      expect(res.statusCode).toBe(200);
      expect(res.json().data.seenBy).toEqual([]);
    }
    expect(seenEvents()).toEqual([]);
  });

  it('a stranger gets NOT_TRIP_MEMBER, and an unknown or other-trip check-in is 404', async () => {
    expect((await seen(w.stranger, checkinId)).json().code).toBe('NOT_TRIP_MEMBER');
    expect((await seen(w.mum, '64b000000000000000000099')).statusCode).toBe(404);
    expect((await seen(w.mum, 'not-an-id')).statusCode).toBe(404);
    await CheckIn.updateOne({ _id: checkinId }, { $set: { tripId: '64b0000000000000000000aa' } });
    expect((await seen(w.mum, checkinId)).statusCode).toBe(404);
  });
});
