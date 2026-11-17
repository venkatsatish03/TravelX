import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { bookablePlans } from '../../testing/booking-world.js';
import { fakeApis, type FakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';

const emits = vi.hoisted(() => ({ emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: emits.emitToTrip, emitToUser: emits.emitToUser }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { Booking, Trip, User } = await import('../../shared/models.js');
const { createTrip, savePlanVersion } = await import('../trips/trips.service.js');
const { toolHandlers } = await import('../../providers/tools.js');
const { IRCTC_SEARCH_URL } = await import('../../providers/registry.js');

let app: FastifyInstance;
let owner: string;
let stranger: string;
let tripId: string;
let apis: FakeApis;
const auth = (userId: string, extra: Record<string, string> = {}) => ({ authorization: `Bearer ${signUserToken(userId)}`, ...extra });
const post = (url: string, userId: string, payload: unknown, headers: Record<string, string> = {}) => app.inject({ method: 'POST', url, headers: auth(userId, headers), payload: payload as object });
const book = (approvalId: string, legId: string, key: string, userId = owner) => post('/v1/bookings', userId, { approvalId, legId }, { 'idempotency-key': key });

async function approval(confirm: boolean): Promise<string> {
  await savePlanVersion(tripId, bookablePlans(tripId), owner);
  const id = (await post('/v1/approvals', owner, { tripId, planId: `${tripId}-recommended` })).json().data.id as string;
  if (confirm) await post(`/v1/approvals/${id}/confirm`, owner, {});
  return id;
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
  emits.emitToTrip.mockClear();
  emits.emitToUser.mockClear();
  apis = fakeApis(syntheticWorld());
  vi.stubGlobal('fetch', apis.fetch);
  const [a, b] = await User.insertMany([
    { name: 'Aarav', phone: '+919900000001', locale: 'en-IN' },
    { name: 'Stranger', phone: '+919900000099', locale: 'en-IN' },
  ]);
  owner = String(a?._id);
  stranger = String(b?._id);
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  ({ id: tripId } = await createTrip({ origin: 'Nizampet, Hyderabad', destination: 'Chennai', startDate: day, endDate: null, deadline: null, deadlineLabel: null, travellers: 2, budgetPerPerson: null, purpose: 'leisure' }, owner));
});

describe('POST /v1/bookings', () => {
  it('needs an Idempotency-Key header', async () => {
    const id = await approval(true);
    const res = await post('/v1/bookings', owner, { approvalId: id, legId: 'main' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
  });

  it('needs a confirmed approval that contains the leg', async () => {
    const pendingId = await approval(false);
    expect((await book(pendingId, 'main', 'book-pending-1')).json()).toMatchObject({ code: 'APPROVAL_NOT_CONFIRMED' });
    const confirmedId = await approval(true);
    expect((await book(confirmedId, 'first-mile', 'book-road-0001')).json()).toMatchObject({ code: 'INVALID_SELECTION' });
    expect((await book(confirmedId, 'main', 'book-stranger-1', stranger)).statusCode).toBe(404);
  });

  it('Check: approval → confirm → booking with K → same K, same id → reference → confirmed with a socket event', async () => {
    const id = await approval(true);
    const first = await book(id, 'main', 'K-0000000001');
    expect(first.statusCode).toBe(201);
    const booking = first.json().data;
    expect(booking).toMatchObject({ legId: 'main', kind: 'train', provider: 'irctc', status: 'handoff', handoffUrl: IRCTC_SEARCH_URL, reference: null, amount: 3350 });

    expect(emits.emitToUser).toHaveBeenCalledWith(owner, 'booking.updated', { bookingId: booking.id, tripId, stageId: null, legId: 'main', status: 'handoff', reference: null });
    emits.emitToUser.mockClear();

    const again = await book(id, 'main', 'K-0000000001');
    expect(again.statusCode).toBe(200);
    expect(again.json().data.id).toBe(booking.id);
    expect(await Booking.countDocuments()).toBe(1);
    expect(emits.emitToUser).not.toHaveBeenCalled();

    const confirmed = await post(`/v1/bookings/${booking.id}/reference`, owner, { reference: '4521367890' });
    expect(confirmed.json().data).toMatchObject({ id: booking.id, status: 'confirmed', reference: '4521367890' });
    expect(emits.emitToUser).toHaveBeenCalledWith(owner, 'booking.updated', { bookingId: booking.id, tripId, stageId: null, legId: 'main', status: 'confirmed', reference: '4521367890' });
    const stored = await Booking.findById(booking.id).lean();
    expect(stored?.history.map((h) => h.status)).toEqual(['handoff', 'confirmed']);

    const repeat = await post(`/v1/bookings/${booking.id}/reference`, owner, { reference: '4521367890' });
    expect(repeat.json().data.status).toBe('confirmed');
    expect((await Booking.findById(booking.id).lean())?.history).toHaveLength(2);
  });

  it('reusing K for a different leg is IDEMPOTENCY_KEY_REUSED; a hotel has no handoff link', async () => {
    const id = await approval(true);
    await book(id, 'main', 'K-0000000002');
    const reused = await book(id, 'stay', 'K-0000000002');
    expect(reused.statusCode).toBe(422);
    expect(reused.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    const stay = await book(id, 'stay', 'K-0000000003');
    expect(stay.json().data).toMatchObject({ kind: 'stay', status: 'handoff', handoffUrl: null });
  });

  it('a flight hands off to a Google Flights search for the trip route and date, with no API call', async () => {
    const plans = bookablePlans(tripId);
    const flight = { id: 'main', kind: 'flight' as const, title: 'Test Air TA AB0', subtitle: '06:30 → 07:45', state: 'Quote' as const, amount: 4200 };
    await savePlanVersion(tripId, { ...plans, plans: plans.plans.map((p) => ({ ...p, legs: [flight] })) }, owner);
    const approvalId = (await post('/v1/approvals', owner, { tripId, planId: `${tripId}-recommended` })).json().data.id as string;
    await post(`/v1/approvals/${approvalId}/confirm`, owner, {});
    const before = { ...apis.calls };
    const res = await book(approvalId, 'main', 'K-flight-0001');
    const date = (await Trip.findById(tripId).lean())!.startDate;
    const day = new Date(date.getTime() + 5.5 * 3600000).toISOString().slice(0, 10);
    expect(res.json().data).toMatchObject({ kind: 'flight', provider: 'airline', status: 'handoff', amount: 8400 });
    expect(res.json().data.handoffUrl).toBe(`https://www.google.com/travel/flights?q=Flights%20from%20Hyderabad%20to%20Chennai%20on%20${day}`);
    expect(apis.calls).toEqual(before);
  });

  it("a hotel hands off to the hotel's own link carried on its leg; non-web links are dropped", async () => {
    const plans = bookablePlans(tripId);
    const withLink = (url: string) => ({ ...plans, plans: plans.plans.map((p) => ({ ...p, legs: p.legs.map((l) => (l.id === 'stay' ? { ...l, handoffUrl: url } : l)) })) });
    for (const [url, expected, key] of [
      ['https://www.theparkhotels.com/chennai/', 'https://www.theparkhotels.com/chennai/', 'K-hotel-0001'],
      ['ftp://hotel.example/', null, 'K-hotel-0002'],
    ] as const) {
      await savePlanVersion(tripId, withLink(url), owner);
      const approvalId = (await post('/v1/approvals', owner, { tripId, planId: `${tripId}-recommended` })).json().data.id as string;
      await post(`/v1/approvals/${approvalId}/confirm`, owner, {});
      expect((await book(approvalId, 'stay', key)).json().data).toMatchObject({ kind: 'stay', handoffUrl: expected });
    }
  });

  it('a booking is never confirmed without a reference', async () => {
    const id = await approval(true);
    const res = await book(id, 'main', 'K-0000000004');
    expect(res.json().data.status).toBe('handoff');
    expect((await post(`/v1/bookings/${res.json().data.id}/reference`, owner, { reference: '' })).statusCode).toBe(400);
    expect((await Booking.findById(res.json().data.id).lean())?.status).toBe('handoff');
  });
});

describe('reading bookings', () => {
  it('GET /v1/trips/:id/bookings for members, and get_booking_status for the agent', async () => {
    const id = await approval(true);
    await book(id, 'main', 'K-0000000005');
    await book(id, 'stay', 'K-0000000006');
    const list = await app.inject({ method: 'GET', url: `/v1/trips/${tripId}/bookings`, headers: auth(owner) });
    expect(list.json().data.map((b: { legId: string }) => b.legId)).toEqual(['main', 'stay']);
    expect((await app.inject({ method: 'GET', url: `/v1/trips/${tripId}/bookings`, headers: auth(stranger) })).statusCode).toBe(403);

    const tool = await toolHandlers.get_booking_status({ tripId }, { userId: owner, tripId, correlationId: 'c' });
    expect(tool.bookings.map((b) => [b.legId, b.status])).toEqual([['main', 'handoff'], ['stay', 'handoff']]);
  });
});
