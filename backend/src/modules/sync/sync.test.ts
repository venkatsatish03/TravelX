import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { bookablePlans } from '../../testing/booking-world.js';
import { circleWorld, type CircleWorld } from '../../testing/circle-world.js';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';

const sockets = vi.hoisted(() => ({ emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), ...sockets }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { CircleMember } = await import('../../shared/models.js');
const { savePlanVersion, selectPlan } = await import('../trips/trips.service.js');
const { matchesEtag } = await import('./sync.service.js');

let app: FastifyInstance;
let w: CircleWorld;

const auth = (userId: string, extra: Record<string, string> = {}) => ({ authorization: `Bearer ${signUserToken(userId)}`, ...extra });
const bundle = (userId: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url: `/v1/trips/${w.tripId}/offline-bundle`, headers: auth(userId, headers) });
const post = (userId: string, url: string, payload: unknown, headers: Record<string, string> = {}) => app.inject({ method: 'POST', url, headers: auth(userId, headers), payload: payload as object });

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
  vi.stubGlobal('fetch', fakeApis(syntheticWorld()).fetch);
  w = await circleWorld();
});

async function planAndBook(): Promise<void> {
  await savePlanVersion(w.tripId, bookablePlans(w.tripId), w.owner);
  const planId = `${w.tripId}-recommended`;
  await selectPlan(w.tripId, planId, { stay: 1 });
  const approval = (await post(w.owner, '/v1/approvals', { tripId: w.tripId, planId })).json().data;
  await post(w.owner, `/v1/approvals/${approval.id}/confirm`, {});
  for (const legId of ['main', 'stay']) {
    const booking = (await post(w.owner, '/v1/bookings', { approvalId: approval.id, legId }, { 'idempotency-key': `key-${legId}-0001` })).json().data;
    await post(w.owner, `/v1/bookings/${booking.id}/reference`, { reference: `PNR-${legId}` });
  }
}

describe('GET /v1/trips/:id/offline-bundle', () => {
  it('the bundled trip carries origin and destination map points', async () => {
    const { trip } = (await bundle(w.mum)).json().data;
    expect(trip.originPoint).toEqual({ name: 'Nizampet, Hyderabad', lat: expect.any(Number), lng: expect.any(Number) });
    expect(trip.destinationPoint).toEqual({ name: 'Chennai', lat: expect.any(Number), lng: expect.any(Number) });
  });

  it('returns 304 on a repeat with the same ETag', async () => {
    const first = await bundle(w.owner);
    expect(first.statusCode).toBe(200);
    const etag = first.headers['etag'] as string;
    expect(etag).toMatch(/^"[A-Za-z0-9_-]+"$/);
    const again = await bundle(w.owner, { 'if-none-match': etag });
    expect(again.statusCode).toBe(304);
    expect(again.body).toBe('');
    expect(again.headers['etag']).toBe(etag);
  });

  it('a change to the trip changes the ETag', async () => {
    const etag = (await bundle(w.owner)).headers['etag'] as string;
    await post(w.owner, `/v1/trips/${w.tripId}/checkins`, { clientId: 'c1', kind: 'ok', capturedAt: new Date().toISOString() });
    const after = await bundle(w.owner, { 'if-none-match': etag });
    expect(after.statusCode).toBe(200);
    expect(after.headers['etag']).not.toBe(etag);
  });

  it('before any plan: readiness says what is missing', async () => {
    await CircleMember.deleteMany({});
    const data = (await bundle(w.owner)).json().data;
    expect(data).toMatchObject({ selectedPlan: null, bookings: [], circle: [], checkIns: [] });
    expect(data.readiness).toEqual({ hasPlan: false, hasBookingRefs: false, hasCircle: false, missing: ['plan', 'circle'] });
    expect(data.generatedAt).toEqual(expect.any(String));
  });

  it('a planned and booked trip is ready, with selections applied and booking references', async () => {
    await planAndBook();
    const data = (await bundle(w.owner)).json().data;
    expect(data.version).toBe(1);
    expect(data.trip).toMatchObject({ slug: 'family-trip' });
    const stay = data.selectedPlan.legs.find((l: { id: string }) => l.id === 'stay');
    expect(stay).toMatchObject({ amount: 4500, selectedOption: 1 });
    expect(data.selectedPlan).toMatchObject({ perPersonTotal: 1675 + 4500, groupTotal: (1675 + 4500) * 2 });
    expect(data.bookings.map((b: { legId: string; reference: string }) => [b.legId, b.reference])).toEqual([
      ['main', 'PNR-main'],
      ['stay', 'PNR-stay'],
    ]);
    expect(data.bookings[0].handoffUrl).toEqual(expect.any(String));
    expect(data.circle.map((m: { name: string }) => m.name)).toEqual(['Mum', 'Friend']);
    expect(data.circle[0]).not.toHaveProperty('inviteCode');
    expect(data.circle.map((m: { phone: string }) => m.phone)).toEqual(['+919811111111', '+919822222222']);
    expect(data.travellers.map((t: { name: string; phone: string }) => [t.name, t.phone])).toEqual([['Aarav', '+919900000001'], ['Ravi', '+919900000002']]);
    expect(data.readiness).toEqual({ hasPlan: true, hasBookingRefs: true, hasCircle: true, missing: [] });
  });

  it("a circle member's bundle has the travellers' phones and no other member's phone", async () => {
    const res = await bundle(w.mum);
    const data = res.json().data;
    expect(data.travellers).toEqual([
      { userId: w.owner, name: 'Aarav', phone: '+919900000001' },
      { userId: w.traveller, name: 'Ravi', phone: '+919900000002' },
    ]);
    expect(data.circle).toEqual([
      expect.objectContaining({ userId: w.mum, name: 'Mum', phone: '+919811111111' }),
      { name: 'Friend', role: 'friend' },
    ]);
    expect(res.body).not.toContain('+919822222222');
  });

  it('lists the legs still missing a booking reference', async () => {
    await savePlanVersion(w.tripId, bookablePlans(w.tripId), w.owner);
    await selectPlan(w.tripId, `${w.tripId}-recommended`, {});
    const { readiness } = (await bundle(w.owner)).json().data;
    expect(readiness).toEqual({ hasPlan: true, hasBookingRefs: false, hasCircle: true, missing: ['booking_ref:main', 'booking_ref:stay'] });
  });

  it('circle members get bookings as kind, title and status only, with no references or handoff links', async () => {
    await planAndBook();
    const res = await bundle(w.mum);
    const data = res.json().data;
    expect(data.bookings).toEqual([
      { stageId: null, kind: 'train', title: '12760 Charminar Exp', status: 'confirmed' },
      { stageId: null, kind: 'stay', title: 'Sample Hotel', status: 'confirmed' },
    ]);
    expect(res.body).not.toContain('PNR-');
    expect(res.body).not.toContain('handoffUrl');
    expect(data.readiness).toMatchObject({ hasPlan: true, hasCircle: true, missing: [] });

    const travellerView = (await bundle(w.traveller)).json().data;
    expect(travellerView.bookings[0]).toMatchObject({ reference: 'PNR-main', handoffUrl: expect.any(String) });
  });

  it("a circle member's readiness never lists booking_ref items", async () => {
    await savePlanVersion(w.tripId, bookablePlans(w.tripId), w.owner);
    await selectPlan(w.tripId, `${w.tripId}-recommended`, {});
    expect((await bundle(w.mum)).json().data.readiness).toEqual({ hasPlan: true, hasBookingRefs: false, hasCircle: true, missing: [] });
    expect((await bundle(w.owner)).json().data.readiness.missing).toEqual(['booking_ref:main', 'booking_ref:stay']);
  });

  it('GET /v1/trips/:id/bookings and booking.updated hide references from circle members too', async () => {
    sockets.emitToUser.mockClear();
    await planAndBook();
    const forMum = (await app.inject({ method: 'GET', url: `/v1/trips/${w.tripId}/bookings`, headers: auth(w.mum) })).json().data;
    expect(forMum[0]).toEqual({ stageId: null, kind: 'train', title: '12760 Charminar Exp', status: 'confirmed' });
    const updates = sockets.emitToUser.mock.calls.filter(([, e]) => e === 'booking.updated');
    const toMum = updates.filter(([to]) => to === w.mum).map(([, , p]) => p);
    const toOwner = updates.filter(([to]) => to === w.owner).map(([, , p]) => p);
    expect(toMum.map((p) => p.status).sort()).toEqual(['confirmed', 'confirmed', 'handoff', 'handoff']);
    for (const p of toMum) expect(p).not.toHaveProperty('reference');
    expect(toOwner.find((p) => p.status === 'confirmed' && p.legId === 'main')).toMatchObject({ reference: 'PNR-main' });
    expect(toOwner.filter((p) => p.status === 'handoff').every((p) => p.reference === null)).toBe(true);
    expect(sockets.emitToTrip.mock.calls.some(([, e]) => e === 'booking.updated')).toBe(false);
  });

  it('circle members can download it; strangers cannot', async () => {
    expect((await bundle(w.mum)).statusCode).toBe(200);
    expect((await bundle(w.stranger)).json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
  });

  it('If-None-Match handles lists, weak tags and *', () => {
    expect(matchesEtag('"a", W/"b"', '"b"')).toBe(true);
    expect(matchesEtag('*', '"x"')).toBe(true);
    expect(matchesEtag('"a"', '"b"')).toBe(false);
    expect(matchesEtag(undefined, '"b"')).toBe(false);
  });
});
