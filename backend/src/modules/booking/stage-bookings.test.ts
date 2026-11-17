import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { circleWorld, type CircleWorld } from '../../testing/circle-world.js';
import { fakeApis, type FakeApis } from '../../testing/fake-apis.js';
import { journeyStages } from '../../testing/journey.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';

const sockets = vi.hoisted(() => ({ emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), ...sockets }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { AgentExecution, Booking, Trip } = await import('../../shared/models.js');
const { findTrip } = await import('../trips/trips.service.js');
const { saveJourneyVersion } = await import('../journey/journey.service.js');
const { raiseSignal } = await import('../autoheal/autoheal.service.js');
const { startAgentRunner } = await import('../../shared/queues.js');
const { IRCTC_SEARCH_URL } = await import('../../providers/registry.js');
const { CommunityTripDetail } = await import('../../shared/contracts/community.js');
const { computeTotals, Journey } = await import('../../shared/contracts/journey.js');

type StageList = ReturnType<typeof journeyStages>;

function inDays(n: number): string {
  return new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
}

const DAY = inDays(3);
const NEXT = inDays(4);
const REFERENCE = 'PNR4521X';
const PHONE = '+91 98765 43210';
const HOTEL_URL = 'https://www.theparkhotels.com/chennai/';
const CONSULATE = { name: 'US Consulate, Chennai', lat: 13.0524, lng: 80.2518 };
const EVENT = { id: 'ev_interview', label: 'Visa interview', at: `${NEXT}T10:00:00+05:30`, place: CONSULATE, placeText: 'US Consulate, Chennai' };

let app: FastifyInstance;
let w: CircleWorld;
let apis: FakeApis;
let jobs: { executionId: string }[];

const auth = (userId: string, extra: Record<string, string> = {}) => ({ authorization: `Bearer ${signUserToken(userId)}`, ...extra });
function call(method: InjectOptions['method'], userId: string, url: string, payload?: unknown, headers: Record<string, string> = {}) {
  return app.inject({ method, url, headers: { ...auth(userId, headers), 'x-correlation-id': `c-${Math.random()}` }, ...(payload === undefined ? {} : { payload: payload as object }) });
}
const stagePath = (stageId: string, rest = '') => `/v1/trips/${w.tripId}/journey/stages/${stageId}${rest}`;
const book = (stageId: string, key: string | null, userId = w.owner) => call('POST', userId, stagePath(stageId, '/booking'), {}, key ? { 'idempotency-key': key } : {});
const addReference = (stageId: string, reference: string, userId = w.owner) => call('POST', userId, stagePath(stageId, '/booking/reference'), { reference });
const bookingUpdates = () => sockets.emitToUser.mock.calls.filter(([, e]) => e === 'booking.updated').map(([to, , payload]) => ({ to, payload }));

/** The interview journey: cab (with a chai break) → train → hotel → auto → visa interview → a sightseeing stop. */
function stages(edit: (list: StageList) => StageList = (l) => l): StageList {
  const base = journeyStages(DAY, NEXT, EVENT).map((s) => {
    if (s.id === 'train') return { ...s, subtitle: `3A · ${REFERENCE} · Ravi has the window, call ${PHONE}` };
    if (s.id === 'stay') return { ...s, subtitle: 'Egmore · Mum meets us', handoffUrl: HOTEL_URL };
    return s;
  });
  const sights = {
    id: 'sights',
    order: base.length + 1,
    kind: 'event' as const,
    title: 'Sightseeing: Marina Beach',
    subtitle: 'Chennai',
    from: { name: 'Marina Beach', lat: 13.05, lng: 80.28 },
    to: { name: 'Marina Beach', lat: 13.05, lng: 80.28 },
    startAt: `${NEXT}T12:00:00+05:30`,
    endAt: `${NEXT}T14:00:00+05:30`,
    durationMin: 120,
    amount: null,
    valueState: 'unknown' as const,
    locked: false,
    extras: [],
    event: { label: 'Sightseeing: Marina Beach', at: `${NEXT}T12:00:00+05:30`, place: { name: 'Marina Beach', lat: 13.05, lng: 80.28 }, kind: 'sightseeing' as const },
  };
  return edit([...base, sights]);
}

async function planJourney(list: StageList = stages()): Promise<void> {
  await Trip.updateOne({ _id: w.tripObjectId }, { $set: { events: [{ ...EVENT, at: new Date(EVENT.at) }], endDate: new Date(`${NEXT}T23:59:59+05:30`) } }).exec();
  await saveJourneyVersion(await findTrip(w.tripId), { stages: list }, w.owner, { reason: 'plan' });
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
  sockets.emitToUser.mockClear();
  sockets.emitToTrip.mockClear();
  apis = fakeApis(syntheticWorld());
  vi.stubGlobal('fetch', apis.fetch);
  jobs = [];
  startAgentRunner(async (job) => {
    jobs.push(job);
  });
  w = await circleWorld();
});

describe('POST /v1/trips/:id/journey/stages/:stageId/booking', () => {
  it('a train stage: 201 handoff to the IRCTC search, fare × travellers; the same key gives the same booking', async () => {
    await planJourney();
    const first = await book('train', 'stage-key-0001');
    expect(first.statusCode, first.body).toBe(201);
    const booking = first.json().data;
    expect(booking).toEqual({
      id: expect.any(String),
      stageId: 'train',
      legId: 'train',
      journeyVersion: 1,
      kind: 'train',
      title: '12760 Charminar Exp',
      provider: 'irctc',
      status: 'handoff',
      handoffUrl: IRCTC_SEARCH_URL,
      reference: null,
      amount: 1675 * 2,
    });
    expect(bookingUpdates().find((u) => u.to === w.owner)?.payload).toEqual({ bookingId: booking.id, tripId: w.tripId, stageId: 'train', legId: 'train', status: 'handoff', reference: null });

    sockets.emitToUser.mockClear();
    const retry = await book('train', 'stage-key-0001');
    expect(retry.statusCode).toBe(200);
    expect(retry.json().data).toEqual(booking);
    expect(await Booking.countDocuments()).toBe(1);
    expect(bookingUpdates()).toEqual([]);
  });

  it('a second key for a stage that already has a standing booking returns it; reusing a key for another stage is 422', async () => {
    await planJourney();
    const first = (await book('train', 'stage-key-0002')).json().data;
    const other = await book('train', 'stage-key-0003', w.traveller);
    expect(other.statusCode).toBe(200);
    expect(other.json().data.id).toBe(first.id);
    const reused = await book('stay', 'stage-key-0002');
    expect(reused.statusCode).toBe(422);
    expect(reused.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it("a stay: the hotel's own link from the stage and the room price × rooms; a non-web link is dropped", async () => {
    await planJourney();
    expect((await book('stay', 'stage-key-0004')).json().data).toMatchObject({ kind: 'stay', provider: 'hotel', handoffUrl: HOTEL_URL, amount: 2400 * 1, title: 'Sample Hotel' });
    await planJourney(stages((l) => l.map((s) => (s.id === 'stay' ? { ...s, id: 'stay-2', handoffUrl: 'ftp://hotel.example/' } : s))));
    expect((await book('stay-2', 'stage-key-0005')).json().data).toMatchObject({ kind: 'stay', handoffUrl: null });
  });

  it("a flight: a Google Flights search for the stage's own route and IST date, with no provider call", async () => {
    await planJourney(stages((l) => l.map((s) => (s.id === 'train' ? { ...s, id: 'flight', mode: 'flight' as const, title: 'Test Air TA 101', amount: 4200 } : s))));
    const before = { ...apis.calls };
    const res = await book('flight', 'stage-key-0006');
    expect(res.json().data).toMatchObject({ stageId: 'flight', kind: 'flight', provider: 'airline', amount: 8400 });
    expect(res.json().data.handoffUrl).toBe(`https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from Hyderabad Central to Chennai Central on ${DAY}`)}`);
    expect(apis.calls).toEqual(before);
  });

  it('only transport (train or flight) and stay stages with a price can be booked', async () => {
    await planJourney(stages((l) => l.map((s) => (s.id === 'stay' ? { ...s, amount: null, valueState: 'unknown' as const } : s))));
    for (const stageId of ['to-station', 'event', 'sights', 'stay']) {
      const res = await book(stageId, `stage-key-no-${stageId}`);
      expect(res.statusCode, stageId).toBe(400);
      expect(res.json()).toMatchObject({ code: 'INVALID_SELECTION', details: { stageId } });
    }
    expect((await book('nope', 'stage-key-0007')).json()).toMatchObject({ code: 'STAGE_NOT_FOUND' });
    expect(await Booking.countDocuments()).toBe(0);
  });

  it('travellers only, and the Idempotency-Key header is required', async () => {
    expect((await book('train', 'stage-key-0008')).json()).toMatchObject({ code: 'JOURNEY_NOT_READY' });
    await planJourney();
    expect((await book('train', null)).json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
    expect((await book('train', 'short')).statusCode).toBe(400);
    expect((await book('train', 'stage-key-0009', w.mum)).json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
    expect((await book('train', 'stage-key-0010', w.stranger)).json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
    expect(await Booking.countDocuments()).toBe(0);
  });
});

describe('POST /v1/trips/:id/journey/stages/:stageId/booking/reference', () => {
  it('confirms the booking; travellers get the reference in booking.updated and circle members do not', async () => {
    await planJourney();
    const { id } = (await book('train', 'stage-key-0011')).json().data;
    sockets.emitToUser.mockClear();
    const res = await addReference('train', REFERENCE, w.traveller);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data).toMatchObject({ id, stageId: 'train', status: 'confirmed', reference: REFERENCE });
    const updates = bookingUpdates();
    for (const traveller of [w.owner, w.traveller]) {
      expect(updates.find((u) => u.to === traveller)?.payload).toEqual({ bookingId: id, tripId: w.tripId, stageId: 'train', legId: 'train', status: 'confirmed', reference: REFERENCE });
    }
    for (const member of [w.mum, w.friend]) {
      expect(updates.find((u) => u.to === member)?.payload).toEqual({ bookingId: id, tripId: w.tripId, stageId: 'train', legId: 'train', status: 'confirmed' });
    }
    const repeat = await addReference('train', REFERENCE);
    expect(repeat.json().data.status).toBe('confirmed');
    expect((await Booking.findById(id).lean())?.history.map((h) => h.status)).toEqual(['handoff', 'confirmed']);
  });

  it('404 before a booking is started, 400 for a bad reference, 403 for circle members', async () => {
    await planJourney();
    expect((await addReference('train', REFERENCE)).json()).toMatchObject({ code: 'NOT_FOUND' });
    await book('train', 'stage-key-0012');
    expect((await addReference('train', '')).statusCode).toBe(400);
    expect((await addReference('train', 'no!good')).statusCode).toBe(400);
    expect((await addReference('train', REFERENCE, w.mum)).json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
    expect((await Booking.findOne().lean())?.status).toBe('handoff');
  });
});

describe('GET /v1/trips/:id/bookings', () => {
  it('travellers get each booking with its stageId; circle members get stageId, kind, title and status only', async () => {
    await planJourney();
    await book('train', 'stage-key-0013');
    await book('stay', 'stage-key-0014');
    await addReference('train', REFERENCE);
    const mine = (await call('GET', w.owner, `/v1/trips/${w.tripId}/bookings`)).json().data;
    expect(mine.map((b: { stageId: string; status: string; reference: string | null }) => [b.stageId, b.status, b.reference])).toEqual([['train', 'confirmed', REFERENCE], ['stay', 'handoff', null]]);
    const res = await call('GET', w.mum, `/v1/trips/${w.tripId}/bookings`);
    expect(res.json().data).toEqual([
      { stageId: 'train', kind: 'train', title: '12760 Charminar Exp', status: 'confirmed' },
      { stageId: 'stay', kind: 'stay', title: 'Sample Hotel', status: 'handoff' },
    ]);
    expect(res.body).not.toContain(REFERENCE);
    expect((await call('GET', w.stranger, `/v1/trips/${w.tripId}/bookings`)).statusCode).toBe(403);
  });
});

describe('a confirmed booking locks its stage', () => {
  async function bookedTrain(): Promise<void> {
    await planJourney();
    await book('train', 'stage-key-0015');
    await addReference('train', REFERENCE);
  }

  it('replans: alternative and remove are 409 STAGE_LOCKED with reason booked; GET /journey shows it locked', async () => {
    await planJourney();
    await book('train', 'stage-key-0016');
    // A handoff without a reference does not lock anything yet.
    expect((await call('GET', w.owner, `/v1/trips/${w.tripId}/journey`)).json().data.stages.find((s: { id: string }) => s.id === 'train').locked).toBe(false);
    await addReference('train', REFERENCE);
    for (const res of [await call('POST', w.owner, stagePath('train', '/alternative'), {}), await call('DELETE', w.owner, stagePath('train'))]) {
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'STAGE_LOCKED', details: { stageId: 'train', reason: 'booked' } });
    }
    const journey = (await call('GET', w.owner, `/v1/trips/${w.tripId}/journey`)).json().data;
    expect(journey.stages.find((s: { id: string }) => s.id === 'train').locked).toBe(true);
    expect(jobs).toEqual([]);
  });

  it('heals: a delay on the booked train heals from the stage after it with the train shifted; a cancellation is a warning', async () => {
    await bookedTrain();
    const trip = await findTrip(w.tripId);
    const delayed = await raiseSignal(trip, { stageId: 'train', kind: 'delay', minutes: 240, source: 'simulated' });
    expect(delayed?.signal?.outcome).toBe('healing');
    const execution = await AgentExecution.findById(delayed?.signal?.executionId).lean();
    expect(execution?.change).toMatchObject({ stageId: 'stay', action: 'heal', shift: { stageId: 'train', minutes: 240 } });

    await AgentExecution.updateMany({}, { $set: { status: 'completed' } }).exec();
    const cancelled = await raiseSignal(trip, { stageId: 'train', kind: 'cancel', source: 'simulated' });
    expect(cancelled?.signal).toMatchObject({ outcome: 'minor', message: "Train 12760 was cancelled. It's booked, so your plan keeps it: check with the operator" });
  });

  it('a sightseeing stop is not locked: removing it queues a replan', async () => {
    await bookedTrain();
    const res = await call('DELETE', w.owner, stagePath('sights'));
    expect(res.statusCode, res.body).toBe(202);
    const execution = await AgentExecution.findById(res.json().data.executionId).lean();
    expect(execution?.change).toMatchObject({ stageId: 'sights', action: 'remove' });
    // The fixed event is still locked.
    expect((await call('DELETE', w.owner, stagePath('event'))).json()).toMatchObject({ code: 'STAGE_LOCKED', details: { reason: 'event' } });
  });
});

describe('GET /v1/trips/:id/journey/stages/:stageId/options', () => {
  it("searches the stage's own route, date and mode; a repeat comes from the cache", async () => {
    await planJourney();
    const res = await call('GET', w.owner, stagePath('train', '/options'));
    expect(res.statusCode, res.body).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ stageId: 'train', mode: 'train', date: DAY, title: 'Trains to Chennai', filters: expect.any(Array) });
    expect(data.cards.length).toBeGreaterThan(0);
    expect(data.cards.every((c: { mode: string }) => c.mode === 'train')).toBe(true);
    expect(data).not.toHaveProperty('warnings');
    const calls = { ...apis.calls };
    const card = (c: { name: string; amount: number; departAt: string }) => [c.name, c.amount, c.departAt];
    expect((await call('GET', w.owner, stagePath('train', '/options'))).json().data.cards.map(card)).toEqual(data.cards.map(card));
    expect(apis.calls).toEqual(calls);
  });

  it("a stage whose stations can't be placed gives an empty picker with a note, not an error", async () => {
    const sea = { name: 'Bay of Bengal', lat: 15, lng: 88 };
    await planJourney(stages((l) => l.map((s) => (s.id === 'train' ? { ...s, from: sea } : s))));
    const res = await call('GET', w.owner, stagePath('train', '/options'));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data).toMatchObject({ stageId: 'train', mode: 'train', cards: [], filters: [], note: expect.stringMatching(/^Options for this stage can't be looked up right now: /) });
  });

  it('only transport stages; travellers only; unknown stages 404', async () => {
    await planJourney();
    expect((await call('GET', w.owner, stagePath('to-station', '/options'))).json()).toMatchObject({ code: 'INVALID_SELECTION' });
    expect((await call('GET', w.owner, stagePath('stay', '/options'))).json()).toMatchObject({ code: 'INVALID_SELECTION' });
    expect((await call('GET', w.owner, stagePath('nope', '/options'))).json()).toMatchObject({ code: 'STAGE_NOT_FOUND' });
    expect((await call('GET', w.mum, stagePath('train', '/options'))).json()).toMatchObject({ code: 'NOT_TRIP_OWNER' });
  });
});

describe('deprecated routes', () => {
  it('the approvals flow and /options/:mode still answer, with a Deprecation header', async () => {
    await planJourney();
    const options = await call('GET', w.owner, `/v1/trips/${w.tripId}/options/train`);
    expect(options.statusCode).toBe(200);
    expect(options.headers['deprecation']).toBe('true');
    const approvals = await call('POST', w.owner, '/v1/approvals', { tripId: w.tripId, planId: 'x' });
    expect(approvals.headers['deprecation']).toBe('true');
    expect((await call('GET', w.owner, `/v1/trips/${w.tripId}/journey`)).headers['deprecation']).toBeUndefined();
  });
});

describe('offline bundle', () => {
  it('carries the current journey and bookings by stageId; circle members get no links or references', async () => {
    await planJourney();
    await book('train', 'stage-key-0017');
    await addReference('train', REFERENCE);
    await call('POST', w.owner, stagePath('to-station', '/status'), { status: 'done' });
    const mine = (await call('GET', w.owner, `/v1/trips/${w.tripId}/offline-bundle`)).json().data;
    const journey = Journey.parse(mine.journey);
    expect(journey.totals).toEqual(computeTotals(journey.stages, 2));
    expect(mine.journey.stages.map((s: { id: string; status: string }) => [s.id, s.status])).toEqual([['to-station', 'done'], ['train', 'planned'], ['stay', 'planned'], ['to-event', 'planned'], ['event', 'planned'], ['sights', 'planned']]);
    expect(mine.journey.stages.find((s: { id: string }) => s.id === 'train')).toMatchObject({ locked: true, handoffUrl: expect.any(String) });
    expect(mine.bookingsByStage).toEqual({ train: expect.objectContaining({ stageId: 'train', status: 'confirmed', reference: REFERENCE, handoffUrl: IRCTC_SEARCH_URL }) });
    expect(mine.readiness).toMatchObject({ hasPlan: true, hasBookingRefs: false, missing: ['booking_ref:stay'] });

    const res = await call('GET', w.mum, `/v1/trips/${w.tripId}/offline-bundle`);
    const theirs = res.json().data;
    expect(theirs.journey.version).toBe(1);
    expect(theirs.bookingsByStage).toEqual({ train: { stageId: 'train', kind: 'train', title: '12760 Charminar Exp', status: 'confirmed' } });
    expect(res.body).not.toContain('handoffUrl');
    expect(JSON.stringify([theirs.bookings, theirs.bookingsByStage])).not.toContain(REFERENCE);
    expect(res.body).not.toContain('"reference"');
    expect(theirs.readiness).toEqual({ hasPlan: true, hasBookingRefs: false, hasCircle: true, missing: [] });
  });

  it('a trip with no journey has journey null', async () => {
    expect((await call('GET', w.owner, `/v1/trips/${w.tripId}/offline-bundle`)).json().data).toMatchObject({ journey: null, bookingsByStage: {} });
  });
});

describe('community publish from the journey', () => {
  const words = ['Aarav', 'Ravi', 'Mum', 'Friend', 'Nizampet', 'Visa interview', 'US Consulate', REFERENCE, '98765'];

  it('publish-draft builds the itinerary from the stages and extras, redacted; publish and clone with an arrival anchor work', async () => {
    await planJourney();
    await book('train', 'stage-key-0018');
    await addReference('train', REFERENCE);
    const res = await call('POST', w.owner, `/v1/trips/${w.tripId}/publish-draft`);
    expect(res.statusCode, res.body).toBe(200);
    const draft = CommunityTripDetail.parse(res.json().data);
    expect(draft.itinerary.map((l) => [l.kind, l.title, l.amount])).toEqual([
      ['road', 'Cab to Hyderabad Central', 380],
      ['road', 'Chai at the station', 30],
      ['train', '12760 Charminar Exp', 1675],
      ['stay', 'Sample Hotel', 1200],
      ['road', 'Auto to the venue', null],
    ]);
    expect(draft.itinerary[1]!.subtitle).toBe('Break · 15 min');
    expect(draft.transportModes).toEqual(['road', 'train']);
    expect([draft.origin, draft.destination, draft.durationDays, draft.costs.planned]).toEqual(['Hyderabad', 'Chennai', 2, 380 + 30 + 1675 + 1200]);
    for (const word of words) expect(res.body, word).not.toContain(word);
    // The cab's start is the home area and the auto ends at the venue: both points are dropped.
    expect(draft.itinerary[0]!.from).toBeUndefined();
    expect(draft.itinerary[4]!.to).toBeUndefined();
    expect(draft.itinerary[2]).toMatchObject({ from: { name: 'Hyderabad Central' }, to: { name: 'Chennai Central' } });

    const published = await call('POST', w.owner, `/v1/community/${draft.id}/publish`, { showAuthorName: false });
    expect(published.statusCode, published.body).toBe(200);
    expect(published.json().data).toMatchObject({ status: 'published', authorDisplay: null });

    const clone = await call('POST', w.stranger, `/v1/community/${draft.id}/clone`, { startDate: inDays(10), travellers: 1, origin: 'Bengaluru' }, { 'idempotency-key': 'clone-journey-0001' });
    expect(clone.statusCode, clone.body).toBe(202);
    const cloned = await Trip.findById(clone.json().data.tripId).lean().orFail();
    expect(cloned.events.map((e) => [e.label, e.placeText])).toEqual([['Arrive in Chennai', 'Chennai']]);
    expect((cloned.sourceItinerary as { legs: { kind: string }[] }).legs.map((l) => l.kind)).toEqual(['road', 'road', 'train', 'stay', 'road']);
    expect(jobs.length).toBe(1);
  });

  it('a trip with no journey falls back to the selected-plan path (PLANS_NOT_READY with no plans either)', async () => {
    const res = await call('POST', w.owner, `/v1/trips/${w.tripId}/publish-draft`);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'PLANS_NOT_READY' });
  });
});
