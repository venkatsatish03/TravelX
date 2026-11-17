import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Types } from 'mongoose';
import { BOOKING_REF, communityWorld, type CommunityWorld } from '../testing/community-world.js';
import { grant } from '../testing/circle-world.js';
import { fakeApis } from '../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../testing/memory-db.js';
import { syntheticWorld } from '../testing/world.js';
import { readOnlyToolSchemas } from '../shared/contracts/tools.js';

vi.mock('../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('./live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../apps/build-app.js');
const { signToolToken } = await import('../integrations/ai/tokens.js');
const { signUserToken } = await import('../shared/http.js');
const { Approval, Booking, CircleMember, CommunityTrip, LocationPoint, Trip, User } = await import('../shared/models.js');
const { createTrip } = await import('../modules/trips/trips.service.js');

let app: FastifyInstance;
let w: CommunityWorld;

const PHONES = ['+91', '9900000', '98111', '98222', '98765'];

const tool = (name: string, payload: Record<string, unknown>, tripId = w.tripId) =>
  app.inject({ method: 'POST', url: `/internal/tools/${name}`, headers: { authorization: `Bearer ${signToolToken({ sub: w.owner, tripId, requestId: 'req-read-tools' })}` }, payload });

function expectNoPhones(body: string): void {
  for (const p of PHONES) expect(body).not.toContain(p);
}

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
  w = await communityWorld();
});

describe('get_trip', () => {
  it('returns the trip summary with points, dates and the selected plan, and the circle as names and roles only', async () => {
    await CircleMember.create({ tripId: w.tripObjectId, name: 'Invited Aunt', phone: '+919833333333', role: 'family', canSeeLocation: true, inviteStatus: 'invited', inviteCode: 'AUNTCODE', invitedBy: w.owner });
    const res = await tool('get_trip', { tripId: w.tripId });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.trip).toMatchObject({
      slug: 'family-trip',
      origin: { label: 'Nizampet, Hyderabad', city: 'Hyderabad' },
      destination: { label: 'Chennai', city: 'Chennai' },
      originPoint: { name: 'Nizampet, Hyderabad', lat: w.home.lat, lng: w.home.lng },
      destinationPoint: { name: 'Chennai', lat: expect.any(Number), lng: expect.any(Number) },
      deadline: null,
      travellers: 2,
      selectedPlanId: `${w.tripId}-recommended`,
    });
    expect(data.circle).toEqual([
      { name: 'Mum', role: 'family' },
      { name: 'Friend', role: 'friend' },
    ]);
    expectNoPhones(res.body);
  });
});

describe('get_bookings', () => {
  it('returns kind, title, status, provider and amount, never the reference', async () => {
    const approval = await Approval.create({
      tripId: w.tripObjectId, userId: w.owner, planId: `${w.tripId}-recommended`, version: 1,
      items: [{ legId: 'stay', kind: 'stay', title: 'Sample Hotel', amount: 9000, provider: 'hotel' }],
      total: 9000, status: 'confirmed', expiresAt: new Date(Date.now() + 60000),
    });
    await Booking.create({ tripId: w.tripObjectId, userId: w.owner, approvalId: approval._id, legId: 'stay', kind: 'stay', provider: 'hotel', status: 'handoff', handoffUrl: 'https://hotel.test/book', amount: 9000, idempotencyKey: 'read-tools-0001' });
    const res = await tool('get_bookings', { tripId: w.tripId });
    expect(res.statusCode).toBe(200);
    const { bookings } = res.json().data;
    expect(bookings).toEqual([
      { id: expect.any(String), legId: 'main', kind: 'train', title: 'main', status: 'confirmed', provider: 'irctc', amount: 3350 },
      { id: expect.any(String), legId: 'stay', kind: 'stay', title: 'Sample Hotel', status: 'handoff', provider: 'hotel', amount: 9000 },
    ]);
    expect(res.body).not.toContain(BOOKING_REF);
    expect(res.body).not.toContain('reference');
    expect(res.body).not.toContain('hotel.test');
  });
});

describe('get_last_locations', () => {
  it('follows the circle viewer rules: shared travellers with their point, others not_shared', async () => {
    await grant(w.owner, 'family_sharing');
    const capturedAt = new Date(Date.now() - 60000);
    await LocationPoint.create({ tripId: w.tripObjectId, userId: w.owner, clientPointId: 'rt-1', lat: 13.08, lng: 80.27, position: { type: 'Point', coordinates: [80.27, 13.08] }, accuracyM: 10, capturedAt, receivedAt: new Date(), via: 'direct' });
    await LocationPoint.create({ tripId: w.tripObjectId, userId: w.traveller, clientPointId: 'rt-2', lat: 13.1, lng: 80.3, position: { type: 'Point', coordinates: [80.3, 13.1] }, accuracyM: 10, capturedAt, receivedAt: new Date(), via: 'direct' });
    const res = await tool('get_last_locations', { tripId: w.tripId });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.locations).toEqual([
      { userId: w.owner, name: 'Aarav', shared: true, point: { lat: 13.08, lng: 80.27, accuracyM: 10, capturedAt: capturedAt.toISOString() }, ageSec: expect.any(Number), stale: false },
      { userId: w.traveller, name: 'Ravi', shared: false, reason: 'not_shared' },
    ]);
    expect(res.body).not.toContain('80.3');
    expectNoPhones(res.body);
  });

  it('a sharing traveller with no points is shared with point null and stale', async () => {
    await grant(w.traveller, 'family_sharing');
    const entry = (await tool('get_last_locations', { tripId: w.tripId })).json().data.locations.find((l: { userId: string }) => l.userId === w.traveller);
    expect(entry).toEqual({ userId: w.traveller, name: 'Ravi', shared: true, point: null, ageSec: null, stale: true });
  });
});

describe('get_community_trip', () => {
  let cid: string;
  const userCall = (method: 'POST' | 'PATCH', url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${signUserToken(w.owner)}` }, ...(payload ? { payload } : {}) });

  beforeEach(async () => {
    await User.updateOne({ _id: w.owner }, { $set: { name: 'Aarav Sharma' } });
    cid = (await userCall('POST', `/v1/trips/${w.tripId}/publish-draft`)).json().data.id;
  });

  it('returns the published view only, without author-only fields', async () => {
    expect((await tool('get_community_trip', { tripId: w.tripId, communityTripId: cid })).json().code).toBe('NOT_FOUND');
    await userCall('POST', `/v1/community/${cid}/publish`);
    const res = await tool('get_community_trip', { tripId: w.tripId, communityTripId: cid });
    expect(res.statusCode).toBe(200);
    const view = res.json().data.communityTrip;
    expect(view).toMatchObject({ id: cid, status: 'published', authorDisplay: 'Aarav S.', isAuthor: false, itinerary: expect.any(Array) });
    expect(view).not.toHaveProperty('heldForReview');
    expect(view).not.toHaveProperty('sourceTripId');
    expect(res.body).not.toContain('Sharma');
    expect(res.body).not.toContain(BOOKING_REF);
    expectNoPhones(res.body);
  });

  it('a community trip from another trip can be read, but a held, draft or unknown one cannot', async () => {
    await userCall('POST', `/v1/community/${cid}/publish`);
    const other = await createTrip({ origin: 'Pune', destination: 'Goa', startDate: '2026-12-20', endDate: null, deadline: null, deadlineLabel: null, travellers: 1, budgetPerPerson: null, purpose: 'leisure' }, w.stranger, { slug: 'other-trip' });
    const asOther = (communityTripId: string) =>
      app.inject({ method: 'POST', url: '/internal/tools/get_community_trip', headers: { authorization: `Bearer ${signToolToken({ sub: w.stranger, tripId: other.tripId, requestId: 'req-other' })}` }, payload: { tripId: other.tripId, communityTripId } });
    expect((await asOther(cid)).statusCode).toBe(200);
    await CommunityTrip.updateOne({ _id: cid }, { $set: { status: 'unlisted', heldForReview: true } });
    expect((await asOther(cid)).statusCode).toBe(404);
    expect((await asOther(String(new Types.ObjectId()))).statusCode).toBe(404);
    expect((await asOther('nope')).statusCode).toBe(404);
  });
});

describe('scope', () => {
  it('every read-only tool refuses a tripId other than the token trip with TOOL_SCOPE_DENIED', async () => {
    const other = await createTrip({ origin: 'Pune', destination: 'Goa', startDate: '2026-12-20', endDate: null, deadline: null, deadlineLabel: null, travellers: 1, budgetPerPerson: null, purpose: 'leisure' }, w.stranger, { slug: 'other-trip' });
    for (const name of Object.keys(readOnlyToolSchemas)) {
      const payload = { tripId: other.tripId, communityTripId: String(new Types.ObjectId()) };
      const res = await tool(name, payload);
      expect([name, res.statusCode, res.json().code]).toEqual([name, 403, 'TOOL_SCOPE_DENIED']);
      const byId = await tool(name, { ...payload, tripId: other.id });
      expect([name, byId.json().code]).toEqual([name, 'TOOL_SCOPE_DENIED']);
    }
    expect(await Trip.countDocuments({})).toBe(2);
  });
});
