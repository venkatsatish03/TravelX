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
const { LocationPoint } = await import('../../shared/models.js');
const { thinEvenly } = await import('./location.service.js');

let app: FastifyInstance;
let w: CircleWorld;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const point = (id: string, capturedAt: string, extra: Record<string, unknown> = {}) => ({ clientPointId: id, lat: 13.08, lng: 80.27, accuracyM: 12, capturedAt, ...extra });
const sync = (userId: string, points: unknown[]) =>
  app.inject({ method: 'POST', url: `/v1/trips/${w.tripId}/locations/batch`, headers: auth(userId), payload: { points } });
const get = (userId: string, path: string) => app.inject({ method: 'GET', url: `/v1/trips/${w.tripId}/locations/${path}`, headers: auth(userId) });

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
  sockets.emitToUser.mockClear();
  vi.stubGlobal('fetch', fakeApis(syntheticWorld()).fetch);
  w = await circleWorld();
  await grant(w.owner, 'location_tracking');
});

describe('POST /v1/trips/:id/locations/batch', () => {
  it('3 points, repeated, give 3 accepted then 3 duplicates', async () => {
    const points = [point('p1', ago(60000)), point('p2', ago(30000)), point('p3', ago(1000))];
    const first = await sync(w.owner, points);
    expect(first.statusCode).toBe(200);
    expect(first.json().data).toEqual({ accepted: ['p1', 'p2', 'p3'], duplicates: [], rejected: [] });
    const again = await sync(w.owner, points);
    expect(again.json().data).toEqual({ accepted: [], duplicates: ['p1', 'p2', 'p3'], rejected: [] });
    expect(await LocationPoint.countDocuments({})).toBe(3);
  });

  it('a mixed batch: new, already synced, repeated in the batch, too old, in the future and malformed', async () => {
    await sync(w.owner, [point('old-sync', ago(5000))]);
    const res = await sync(w.owner, [
      point('new', ago(2000)),
      point('old-sync', ago(5000)),
      point('new', ago(2000)),
      point('ancient', ago(8 * 86400000)),
      point('future', new Date(Date.now() + 10 * 60000).toISOString()),
      { clientPointId: 'bad', lat: 200, lng: 0, accuracyM: 1, capturedAt: ago(1000) },
      { lat: 1 },
    ]);
    expect(res.json().data).toEqual({
      accepted: ['new'],
      duplicates: ['new', 'old-sync'],
      rejected: [
        { id: 'ancient', index: 3, reason: 'too_old' },
        { id: 'future', index: 4, reason: 'in_future' },
        { id: 'bad', index: 5, reason: 'invalid' },
        { id: null, index: 6, reason: 'invalid' },
      ],
    });
  });

  it('only accepts direct points: a point marked relay is rejected', async () => {
    const res = await sync(w.owner, [point('relayed', ago(1000), { via: 'relay' }), point('mine', ago(1000), { via: 'direct' })]);
    expect(res.json().data).toEqual({ accepted: ['mine'], duplicates: [], rejected: [{ id: 'relayed', index: 0, reason: 'invalid' }] });
    expect(await LocationPoint.findOne({ clientPointId: 'mine' })).toMatchObject({ via: 'direct' });
  });

  it('accepts a point a few minutes ahead of the server clock', async () => {
    const res = await sync(w.owner, [point('skew', new Date(Date.now() + 2 * 60000).toISOString())]);
    expect(res.json().data.accepted).toEqual(['skew']);
  });

  it('needs location_tracking consent', async () => {
    const res = await sync(w.traveller, [point('p1', ago(1000))]);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'CONSENT_REQUIRED', details: { purpose: 'location_tracking' } });
  });

  it('circle members cannot post locations', async () => {
    await grant(w.mum, 'location_tracking');
    const res = await sync(w.mum, [point('p1', ago(1000))]);
    expect(res.json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
  });

  it('rejects more than 500 points with 400', async () => {
    const res = await sync(w.owner, Array.from({ length: 501 }, (_, i) => point(`p${i}`, ago(1000))));
    expect(res.statusCode).toBe(400);
  });

  it('emits location.updated once, for the newest point, to the people allowed to see it', async () => {
    await sync(w.owner, [point('a', ago(60000), { lat: 1 }), point('b', ago(1000), { lat: 2 }), point('c', ago(30000), { lat: 3 })]);
    const events = sockets.emitToUser.mock.calls.filter(([, e]) => e === 'location.updated');
    expect(new Set(events.map(([to]) => to))).toEqual(new Set([w.owner, w.traveller]));
    expect(events[0]?.[2]).toMatchObject({ userId: w.owner, lat: 2 });
  });

  it('with family_sharing, family who can see location get the event too, but not other circle members', async () => {
    await grant(w.owner, 'family_sharing');
    await sync(w.owner, [point('a', ago(1000))]);
    const recipients = sockets.emitToUser.mock.calls.filter(([, e]) => e === 'location.updated').map(([to]) => to);
    expect(new Set(recipients)).toEqual(new Set([w.owner, w.traveller, w.mum]));
  });

  it('a late batch of older points does not announce an old point as the latest', async () => {
    await sync(w.owner, [point('now', ago(1000))]);
    sockets.emitToUser.mockClear();
    await sync(w.owner, [point('earlier', ago(3600000))]);
    expect(sockets.emitToUser).not.toHaveBeenCalled();
  });
});

describe('GET /v1/trips/:id/locations/last', () => {
  it('a family member sees the last location with stale correct', async () => {
    await grant(w.owner, 'family_sharing');
    await grant(w.traveller, 'location_tracking', 'family_sharing');
    await sync(w.owner, [point('o1', ago(20 * 60000)), point('o2', ago(16 * 60000))]);
    await sync(w.traveller, [point('t1', ago(2 * 60000), { lat: 13.1 })]);
    const res = await get(w.mum, 'last');
    expect(res.statusCode).toBe(200);
    const byUser = Object.fromEntries((res.json().data as { userId: string; ageSec: number | null }[]).map((e) => [e.userId, e]));
    expect(byUser[w.owner]).toMatchObject({ name: 'Aarav', stale: true, point: { capturedAt: expect.any(String) } });
    expect(byUser[w.owner].ageSec).toBeGreaterThanOrEqual(16 * 60);
    expect(byUser[w.traveller]).toMatchObject({ name: 'Ravi', stale: false, point: { lat: 13.1 } });
    expect(byUser[w.traveller].ageSec).toBeLessThan(900);
  });

  it('family get every traveller: one without family_sharing comes back hidden as not_shared', async () => {
    await grant(w.owner, 'family_sharing');
    await sync(w.owner, [point('o1', ago(1000))]);
    const res = await get(w.mum, 'last');
    expect(res.json().data).toEqual([
      expect.objectContaining({ userId: w.owner, name: 'Aarav', shared: true, point: expect.objectContaining({ lat: 13.08 }) }),
      { userId: w.traveller, name: 'Ravi', shared: false, reason: 'not_shared', presence: { state: 'offline', online: false, lastSeenAt: null } },
    ]);
  });

  it('a traveller who shares but has no points yet is shared with point null', async () => {
    await grant(w.traveller, 'family_sharing');
    const entry = (await get(w.mum, 'last')).json().data.find((e: { userId: string }) => e.userId === w.traveller);
    expect(entry).toEqual({ userId: w.traveller, name: 'Ravi', shared: true, point: null, ageSec: null, stale: true, presence: { state: 'offline', online: false, lastSeenAt: null } });
  });

  it('a circle member without canSeeLocation gets every traveller hidden as not_allowed', async () => {
    await grant(w.owner, 'family_sharing');
    await sync(w.owner, [point('o1', ago(1000))]);
    expect((await get(w.friend, 'last')).json().data).toEqual([
      { userId: w.owner, name: 'Aarav', shared: false, reason: 'not_allowed', presence: { state: 'offline', online: false, lastSeenAt: null } },
      { userId: w.traveller, name: 'Ravi', shared: false, reason: 'not_allowed', presence: { state: 'offline', online: false, lastSeenAt: null } },
    ]);
  });

  it('travellers see each other, and a traveller with no points is stale with no point', async () => {
    await sync(w.owner, [point('o1', ago(1000))]);
    const res = await get(w.traveller, 'last');
    const byUser = Object.fromEntries((res.json().data as { userId: string; ageSec: number | null }[]).map((e) => [e.userId, e]));
    expect(byUser[w.owner]).toMatchObject({ shared: true, stale: false });
    expect(byUser[w.traveller]).toMatchObject({ shared: true, point: null, ageSec: null, stale: true, presence: { state: 'offline', online: false, lastSeenAt: null } });
  });

  it('a stranger gets NOT_TRIP_MEMBER', async () => {
    expect((await get(w.stranger, 'last')).json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
  });
});

describe('regression: GET /v1/trips/chennai/locations/last through the HTTP routes', () => {
  const consent = (userId: string, purpose: string, granted: boolean) =>
    app.inject({ method: 'PUT', url: `/v1/consents/${purpose}`, headers: auth(userId), payload: { granted } });
  const last = async (userId: string) => {
    const res = await app.inject({ method: 'GET', url: '/v1/trips/chennai/locations/last', headers: auth(userId) });
    expect(res.statusCode).toBe(200);
    return res.json().data as { userId: string; shared: boolean; reason?: string; stale?: boolean; ageSec?: number | null; point?: { capturedAt: string } | null }[];
  };
  const owners = (entries: Awaited<ReturnType<typeof last>>) => entries.find((e) => e.userId === w.owner);
  let batch: Awaited<ReturnType<typeof app.inject>>;

  beforeEach(async () => {
    await clearMemoryDb();
    w = await circleWorld('chennai');
    expect((await consent(w.owner, 'location_tracking', true)).statusCode).toBe(200);
    expect((await consent(w.owner, 'family_sharing', true)).statusCode).toBe(200);
    batch = await app.inject({
      method: 'POST',
      url: '/v1/trips/chennai/locations/batch',
      headers: auth(w.owner),
      payload: { points: [point('pm-p1', ago(50 * 60000)), point('pm-p2', ago(40 * 60000)), point('pm-p3', ago(30 * 60000), { lat: 17.44 })] },
    });
  });

  it('the owner batch-syncs three points', () => {
    expect(batch.statusCode).toBe(200);
    expect(batch.json().data).toEqual({ accepted: ['pm-p1', 'pm-p2', 'pm-p3'], duplicates: [], rejected: [] });
  });

  it('the owner sees their own newest point, marked stale', async () => {
    expect(owners(await last(w.owner))).toMatchObject({ shared: true, stale: true, point: { lat: 17.44 } });
  });

  it('an accepted circle member with canSeeLocation sees the owner, stale and with capturedAt', async () => {
    const entry = owners(await last(w.mum));
    expect(entry).toMatchObject({ shared: true, stale: true, point: { lat: 17.44, capturedAt: expect.any(String) } });
    expect(entry?.ageSec).toBeGreaterThanOrEqual(30 * 60);
  });

  it('a circle member with canSeeLocation false does not see the owner', async () => {
    const entry = owners(await last(w.friend));
    expect(entry).toEqual({ userId: w.owner, name: 'Aarav', shared: false, reason: 'not_allowed', presence: { state: 'offline', online: false, lastSeenAt: null } });
  });

  it('after the owner revokes family_sharing the circle member no longer sees them', async () => {
    expect((await consent(w.owner, 'family_sharing', false)).statusCode).toBe(200);
    expect(owners(await last(w.mum))).toEqual({ userId: w.owner, name: 'Aarav', shared: false, reason: 'not_shared', presence: { state: 'offline', online: false, lastSeenAt: null } });
  });
});

describe('GET /v1/trips/:id/locations/trail', () => {
  it('returns breadcrumbs oldest first within the window', async () => {
    await sync(w.owner, [point('a', ago(3 * 3600000)), point('b', ago(2 * 3600000)), point('c', ago(3600000))]);
    const res = await get(w.owner, `trail?from=${encodeURIComponent(ago(2.5 * 3600000))}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ userId: w.owner, total: 2 });
    expect(res.json().data.points).toHaveLength(2);
  });

  it('thins to at most 2000 points, keeping the first and last', async () => {
    const docs = Array.from({ length: 2500 }, (_, i) => ({
      tripId: w.tripObjectId, userId: w.owner, clientPointId: `p${i}`, lat: 13, lng: 80, position: { type: 'Point', coordinates: [80, 13] },
      accuracyM: 5, capturedAt: new Date(Date.now() - (2500 - i) * 1000), receivedAt: new Date(), via: 'direct',
    }));
    await LocationPoint.insertMany(docs);
    const res = await get(w.owner, 'trail');
    const body = res.json().data;
    expect(body.total).toBe(2500);
    expect(body.points).toHaveLength(2000);
    expect(body.points[0].capturedAt).toBe(docs[0]?.capturedAt.toISOString());
    expect(body.points[1999].capturedAt).toBe(docs[2499]?.capturedAt.toISOString());
  });

  it('family get 403 CONSENT_REQUIRED for the trail of a traveller who has not shared', async () => {
    await sync(w.owner, [point('a', ago(1000))]);
    const res = await get(w.mum, `trail?userId=${w.owner}`);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'CONSENT_REQUIRED', details: { reason: 'not_shared' } });
  });

  it('a circle member without canSeeLocation gets 403 LOCATION_NOT_ALLOWED, even for a sharing traveller', async () => {
    await grant(w.owner, 'family_sharing');
    await sync(w.owner, [point('a', ago(1000))]);
    const res = await get(w.friend, `trail?userId=${w.owner}`);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'LOCATION_NOT_ALLOWED', details: { reason: 'not_allowed' } });
  });

  it('family can read the trail of a sharing traveller', async () => {
    await grant(w.owner, 'family_sharing');
    await sync(w.owner, [point('a', ago(1000))]);
    const res = await get(w.mum, `trail?userId=${w.owner}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ userId: w.owner, total: 1 });
  });

  it('a userId who is not a traveller on the trip is 404', async () => {
    expect((await get(w.owner, `trail?userId=${w.mum}`)).statusCode).toBe(404);
  });

  it('thinEvenly spreads picks across the whole list', () => {
    expect(thinEvenly([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4)).toEqual([1, 4, 7, 10]);
    expect(thinEvenly([1, 2], 5)).toEqual([1, 2]);
  });
});
