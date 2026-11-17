import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { circleWorld, type CircleWorld } from '../../testing/circle-world.js';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';

const sockets = vi.hoisted(() => ({ emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), ...sockets }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { LocationShare, LocationPoint } = await import('../../shared/models.js');

let app: FastifyInstance;
let w: CircleWorld;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const url = () => `/v1/trips/${w.tripId}/location-sharing`;
const toggle = (userId: string, enabled: boolean) => app.inject({ method: 'PUT', url: url(), headers: auth(userId), payload: { enabled } });
const send = (userId: string, capturedAt = ago(1000), lat = 13.08) =>
  app.inject({ method: 'POST', url: `${url()}/point`, headers: auth(userId), payload: { lat, lng: 80.27, accuracyM: 12, capturedAt } });
const read = (userId: string) => app.inject({ method: 'GET', url: url(), headers: auth(userId) });
const sharingEvents = () => sockets.emitToTrip.mock.calls.filter(([, event]) => event === 'location.updated').map(([, , payload]) => payload);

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

describe('live location sharing', () => {
  it('starts off: GET gives { enabled: false } and a point is rejected with LOCATION_SHARING_OFF', async () => {
    expect((await read(w.owner)).json().data).toEqual({ enabled: false });
    const res = await send(w.owner);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ status: 'failed', code: 'LOCATION_SHARING_OFF' });
    expect(await LocationShare.countDocuments({ point: { $ne: null } })).toBe(0);
  });

  it('only the trip owner can toggle or send points', async () => {
    for (const who of [w.traveller, w.mum]) {
      expect((await toggle(who, true)).json()).toMatchObject({ status: 'failed', code: 'NOT_TRIP_OWNER' });
    }
    expect((await toggle(w.owner, true)).json().data).toEqual({ enabled: true, userId: w.owner, point: null, updatedAt: null });
    expect((await send(w.mum)).json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
  });

  it('a circle member reads only the latest point; no history is stored or returned', async () => {
    await toggle(w.owner, true);
    await send(w.owner, ago(120000), 13.0);
    await send(w.owner, ago(1000), 13.1);
    await send(w.owner, ago(60000), 12.9);
    const data = (await read(w.mum)).json().data;
    expect(data).toMatchObject({ enabled: true, userId: w.owner, point: { lat: 13.1, lng: 80.27, accuracyM: 12 } });
    expect(Object.keys(data).sort()).toEqual(['enabled', 'point', 'updatedAt', 'userId']);
    expect(await LocationShare.countDocuments({})).toBe(1);
    expect(await LocationPoint.countDocuments({})).toBe(0);
    expect(sharingEvents().at(-1)).toMatchObject({ tripId: 'family-trip', userId: w.owner, source: 'sharing', enabled: true, lat: 13.1 });
  });

  it('a non-member gets 403', async () => {
    await toggle(w.owner, true);
    await send(w.owner);
    const res = await read(w.stranger);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ status: 'failed', code: 'NOT_TRIP_MEMBER' });
  });

  it('turning sharing off hides the point at once, emits enabled: false and rejects new points', async () => {
    await toggle(w.owner, true);
    await send(w.owner);
    expect((await toggle(w.owner, false)).json().data).toEqual({ enabled: false });
    expect((await read(w.mum)).json().data).toEqual({ enabled: false });
    expect(sharingEvents().at(-1)).toEqual({ tripId: 'family-trip', userId: w.owner, source: 'sharing', enabled: false });
    expect((await send(w.owner)).json()).toMatchObject({ code: 'LOCATION_SHARING_OFF' });
    expect((await toggle(w.owner, true)).json().data).toEqual({ enabled: true, userId: w.owner, point: null, updatedAt: null });
  });

  it('rejects a malformed point and one from the future', async () => {
    await toggle(w.owner, true);
    const bad = await app.inject({ method: 'POST', url: `${url()}/point`, headers: auth(w.owner), payload: { lat: 200, lng: 0, accuracyM: 1, capturedAt: ago(0) } });
    expect(bad.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await send(w.owner, new Date(Date.now() + 10 * 60000).toISOString())).json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('circle.updated', () => {
  it('is emitted to the trip room when a member is removed', async () => {
    const list = await app.inject({ method: 'GET', url: `/v1/trips/${w.tripId}/circle`, headers: auth(w.owner) });
    const mum = list.json().data.members.find((m: { name: string }) => m.name === 'Mum');
    await app.inject({ method: 'DELETE', url: `/v1/trips/${w.tripId}/circle/${mum.id}`, headers: auth(w.owner) });
    expect(sockets.emitToTrip).toHaveBeenCalledWith('family-trip', 'circle.updated', { tripId: 'family-trip' });
  });

  it('is emitted to the trip room when an invited member joins', async () => {
    const invite = await app.inject({ method: 'POST', url: `/v1/trips/${w.tripId}/circle`, headers: auth(w.owner), payload: { name: 'Stranger', phone: '+919900000099', role: 'family' } });
    sockets.emitToTrip.mockClear();
    const join = await app.inject({ method: 'POST', url: '/v1/circle/join', headers: auth(w.stranger), payload: { inviteCode: invite.json().data.inviteCode } });
    expect(join.json().data.inviteStatus).toBe('accepted');
    expect(sockets.emitToTrip).toHaveBeenCalledWith('family-trip', 'circle.updated', { tripId: 'family-trip' });
  });
});
