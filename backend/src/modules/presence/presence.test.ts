import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { circleWorld, type CircleWorld } from '../../testing/circle-world.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';

const sockets = vi.hoisted(() => ({ emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), ...sockets }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const presence = await import('./presence.service.js');
const { DISCONNECT_GRACE_MS, HEARTBEAT_TIMEOUT_MS } = presence;

const TRIP = 'trip-1';
const USER = 'u-traveller';

const updates = () => sockets.emitToTrip.mock.calls.filter(([, e]) => e === 'presence.updated').map(([, , p]) => p as { online: boolean });
const lastUpdate = () => updates().at(-1);

describe('presence transitions', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-11-15T07:50:00Z'));
    presence.resetPresence();
    sockets.emitToTrip.mockClear();
  });
  afterEach(() => {
    presence.resetPresence();
    vi.useRealTimers();
  });

  it('connect + trip join announces online with the full payload', () => {
    presence.socketConnected(USER, 's1');
    presence.travellerJoinedTrip(USER, TRIP);
    expect(sockets.emitToTrip).toHaveBeenCalledWith(TRIP, 'presence.updated', {
      tripId: TRIP,
      userId: USER,
      state: 'online',
      online: true,
      lastSeenAt: '2026-11-15T07:50:00.000Z',
    });
    expect(updates()).toHaveLength(1);
  });

  it('disconnect keeps the traveller online through the 60 s grace, then goes offline with lastSeenAt at disconnect', () => {
    presence.socketConnected(USER, 's1');
    presence.travellerJoinedTrip(USER, TRIP);
    vi.advanceTimersByTime(10_000);
    presence.socketDisconnected(USER, 's1');
    vi.advanceTimersByTime(DISCONNECT_GRACE_MS - 1);
    expect(lastUpdate()?.online).toBe(true);
    vi.advanceTimersByTime(1);
    expect(lastUpdate()).toEqual({ tripId: TRIP, userId: USER, state: 'offline', online: false, lastSeenAt: '2026-11-15T07:50:10.000Z' });
  });

  it('a reconnect inside the grace period cancels it and emits nothing', () => {
    presence.socketConnected(USER, 's1');
    presence.travellerJoinedTrip(USER, TRIP);
    presence.socketDisconnected(USER, 's1');
    vi.advanceTimersByTime(30_000);
    presence.socketConnected(USER, 's2');
    vi.advanceTimersByTime(DISCONNECT_GRACE_MS);
    expect(updates()).toHaveLength(1);
    expect(lastUpdate()?.online).toBe(true);
  });

  it('no heartbeat for 90 s marks offline even with the socket still open', () => {
    presence.socketConnected(USER, 's1');
    presence.travellerJoinedTrip(USER, TRIP);
    vi.advanceTimersByTime(30_000);
    presence.heartbeat(USER);
    vi.advanceTimersByTime(HEARTBEAT_TIMEOUT_MS - 1);
    expect(lastUpdate()?.online).toBe(true);
    vi.advanceTimersByTime(1);
    expect(lastUpdate()).toMatchObject({ state: 'offline', online: false, lastSeenAt: '2026-11-15T07:50:30.000Z' });
  });

  it('heartbeats keep the traveller online; a heartbeat after a timeout brings them back online', () => {
    presence.socketConnected(USER, 's1');
    presence.travellerJoinedTrip(USER, TRIP);
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(30_000);
      presence.heartbeat(USER);
    }
    expect(updates()).toHaveLength(1);
    vi.advanceTimersByTime(HEARTBEAT_TIMEOUT_MS);
    expect(lastUpdate()?.online).toBe(false);
    presence.heartbeat(USER);
    expect(lastUpdate()?.online).toBe(true);
    expect(updates()).toHaveLength(3);
  });

  it('reconnect after going offline announces online again at once', () => {
    presence.socketConnected(USER, 's1');
    presence.travellerJoinedTrip(USER, TRIP);
    presence.socketDisconnected(USER, 's1');
    vi.advanceTimersByTime(DISCONNECT_GRACE_MS);
    expect(lastUpdate()?.online).toBe(false);
    presence.socketConnected(USER, 's2');
    expect(lastUpdate()).toMatchObject({ tripId: TRIP, userId: USER, online: true });
  });

  it('away is announced at once with lastSeenAt, and a later socket drop or silence keeps it away', () => {
    presence.socketConnected(USER, 's1');
    presence.travellerJoinedTrip(USER, TRIP);
    vi.advanceTimersByTime(5_000);
    presence.away(USER);
    expect(lastUpdate()).toEqual({ tripId: TRIP, userId: USER, state: 'away', online: false, lastSeenAt: '2026-11-15T07:50:05.000Z' });
    vi.advanceTimersByTime(HEARTBEAT_TIMEOUT_MS);
    presence.socketDisconnected(USER, 's1');
    vi.advanceTimersByTime(DISCONNECT_GRACE_MS * 2);
    expect(updates()).toHaveLength(2);
    expect(lastUpdate()).toMatchObject({ state: 'away', lastSeenAt: '2026-11-15T07:50:05.000Z' });
  });

  it('coming back to the foreground (heartbeat) after away is online at once', () => {
    presence.socketConnected(USER, 's1');
    presence.travellerJoinedTrip(USER, TRIP);
    presence.away(USER);
    vi.advanceTimersByTime(20_000);
    presence.heartbeat(USER);
    expect(lastUpdate()).toMatchObject({ state: 'online', online: true, lastSeenAt: '2026-11-15T07:50:20.000Z' });
  });

  it('reconnecting after away (socket dropped meanwhile) is online at once', () => {
    presence.socketConnected(USER, 's1');
    presence.travellerJoinedTrip(USER, TRIP);
    presence.away(USER);
    presence.socketDisconnected(USER, 's1');
    vi.advanceTimersByTime(10 * 60_000);
    presence.socketConnected(USER, 's2');
    expect(lastUpdate()).toMatchObject({ state: 'online' });
  });

  it('a socket drop without away becomes offline, not away', () => {
    presence.socketConnected(USER, 's1');
    presence.travellerJoinedTrip(USER, TRIP);
    presence.socketDisconnected(USER, 's1');
    vi.advanceTimersByTime(DISCONNECT_GRACE_MS);
    expect(lastUpdate()).toMatchObject({ state: 'offline' });
  });

  it('one of two sockets closing does not start the grace timer', () => {
    presence.socketConnected(USER, 's1');
    presence.socketConnected(USER, 's2');
    presence.travellerJoinedTrip(USER, TRIP);
    presence.socketDisconnected(USER, 's1');
    vi.advanceTimersByTime(DISCONNECT_GRACE_MS);
    expect(updates()).toHaveLength(1);
  });
});

describe('presence in GET responses', () => {
  let app: FastifyInstance;
  let w: CircleWorld;
  const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });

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
    presence.resetPresence();
    w = await circleWorld();
  });

  it('a family member sees an online traveller on the circle GET', async () => {
    presence.socketConnected(w.traveller, 's1');
    presence.travellerJoinedTrip(w.traveller, w.tripId);
    const res = await app.inject({ method: 'GET', url: `/v1/trips/${w.tripId}/circle`, headers: auth(w.mum) });
    expect(res.statusCode).toBe(200);
    const t = (res.json().data as { travellers: { userId: string; presence: { online: boolean; lastSeenAt: string | null } }[] }).travellers;
    expect(t.find((x) => x.userId === w.traveller)?.presence).toMatchObject({ online: true });
    expect(t.find((x) => x.userId === w.owner)?.presence).toEqual({ state: 'offline', online: false, lastSeenAt: null });
  });

  it('away is read back from storage after a restart; a stored online reads as offline', async () => {
    const { Presence } = await import('./presence.model.js');
    presence.socketConnected(w.traveller, 's1');
    presence.travellerJoinedTrip(w.traveller, w.tripId);
    presence.away(w.traveller);
    await vi.waitFor(async () => expect((await Presence.findOne({ userId: w.traveller }))?.state).toBe('away'));
    presence.resetPresence();
    const get = async () => ((await app.inject({ method: 'GET', url: `/v1/trips/${w.tripId}/circle`, headers: auth(w.mum) })).json().data as { travellers: { userId: string; presence: { state: string } }[] }).travellers.find((x) => x.userId === w.traveller)?.presence;
    expect(await get()).toMatchObject({ state: 'away', online: false });
    await Presence.updateOne({ userId: w.traveller }, { $set: { state: 'online' } });
    expect(await get()).toMatchObject({ state: 'offline', online: false });
  });

  it('lastSeenAt is read back from storage after a restart, on circle and locations/last', async () => {
    presence.socketConnected(w.traveller, 's1');
    presence.travellerJoinedTrip(w.traveller, w.tripId);
    await vi.waitFor(async () => {
      const { Presence } = await import('./presence.model.js');
      expect(await Presence.countDocuments({ userId: w.traveller })).toBe(1);
    });
    presence.resetPresence();
    const circle = await app.inject({ method: 'GET', url: `/v1/trips/${w.tripId}/circle`, headers: auth(w.mum) });
    const p = (circle.json().data as { travellers: { userId: string; presence: { online: boolean; lastSeenAt: string | null } }[] }).travellers.find((x) => x.userId === w.traveller)?.presence;
    expect(p?.online).toBe(false);
    expect(p?.lastSeenAt).toEqual(expect.any(String));
    const last = await app.inject({ method: 'GET', url: `/v1/trips/${w.tripId}/locations/last`, headers: auth(w.mum) });
    expect(last.statusCode).toBe(200);
    const entry = (last.json().data as { userId: string; presence: unknown }[]).find((x) => x.userId === w.traveller);
    expect(entry?.presence).toEqual(p);
  });
});
