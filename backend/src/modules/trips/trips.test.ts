import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { fakeApis, type FakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { samplePlans } from '../../testing/plans.js';
import { syntheticWorld } from '../../testing/world.js';

vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { User, Trip, CircleMember } = await import('../../shared/models.js');
const { createTrip, eventsOf, savePlanVersion, getLatestPlans, tripDeadline } = await import('./trips.service.js');
const { migrateEvents } = await import('../../scripts/events.js');
const { TripEvent } = await import('../../shared/contracts/trip.js');
const { Types } = await import('mongoose');

function inDays(n: number): string {
  return new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
}

let app: FastifyInstance;
let apis: FakeApis;
let owner: string;
let stranger: string;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });

async function chennaiTrip(slug?: string): Promise<string> {
  const day = inDays(3);
  const { id } = await createTrip(
    { origin: 'Nizampet, Hyderabad', destination: 'Chennai', startDate: day, endDate: inDays(4), deadline: `${inDays(4)}T10:00:00+05:30`, deadlineLabel: 'Visa interview', travellers: 1, budgetPerPerson: null, purpose: 'business' },
    owner,
    slug ? { slug } : {},
  );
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
  apis = fakeApis(syntheticWorld());
  vi.stubGlobal('fetch', apis.fetch);
  const [a, b] = await User.insertMany([
    { name: 'Aarav', phone: '+919900000001', locale: 'en-IN' },
    { name: 'Stranger', phone: '+919900000099', locale: 'en-IN' },
  ]);
  owner = String(a?._id);
  stranger = String(b?._id);
});

describe('createTrip', () => {
  it('stores both live places and the deadline', async () => {
    const trip = await Trip.findById(await chennaiTrip()).exec();
    expect(trip).toMatchObject({ kind: 'time_critical', title: 'Hyderabad → Chennai', travellers: 1, currency: 'INR', currentVersion: 0 });
    expect(trip?.origin).toMatchObject({ label: 'Nizampet, Hyderabad', city: 'Hyderabad', lat: 17.39 });
    expect(trip?.destinations[0]).toMatchObject({ city: 'Chennai' });
    expect(trip?.criticalEvents[0]?.label).toBe('Visa interview');
    expect(trip?.slug).toBeUndefined();
  });

  it('rejects an unknown place with VALIDATION_FAILED and the field', async () => {
    await expect(
      createTrip({ origin: 'Hyderabad', destination: 'Atlantis', startDate: inDays(3), endDate: null, deadline: null, deadlineLabel: null, travellers: 1, budgetPerPerson: null, purpose: 'leisure' }, owner),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: { field: 'destination', value: 'Atlantis' } });
  });
});

describe('stored agent plans (deprecated)', () => {
  it('savePlanVersion twice gives versions 1 and 2', async () => {
    const id = await chennaiTrip();
    const plans = samplePlans(id);
    expect(await savePlanVersion(id, plans, owner)).toEqual({ version: 1 });
    expect(await savePlanVersion(id, plans, owner, ['a warning'])).toEqual({ version: 2 });
    expect(await getLatestPlans(id)).toMatchObject({ version: 2, warnings: ['a warning'] });
  });

  it.each([
    ['GET', '/plans'],
    ['POST', '/plans/x-recommended/select'],
  ] as const)('%s /v1/trips/:id%s is gone (404)', async (method, path) => {
    await chennaiTrip('chennai');
    const res = await app.inject({ method, url: `/v1/trips/chennai${path}`, headers: auth(owner), ...(method === 'POST' ? { payload: {} } : {}) });
    expect(res.statusCode).toBe(404);
  });
});

describe('trip events', () => {
  it('a deadline becomes one event at the destination, in IST, and criticalEvents stays in step', async () => {
    const id = await chennaiTrip();
    const trip = await Trip.findById(id).exec();
    const [event] = eventsOf(trip!);
    expect(event).toEqual({ id: expect.stringMatching(/^ev_/), label: 'Visa interview', at: `${inDays(4)}T10:00:00+05:30`, place: { name: 'Chennai', lat: 13.08, lng: 80.27 }, placeText: 'Chennai' });
    expect(TripEvent.parse(event)).toEqual(event);
    expect(trip?.criticalEvents).toMatchObject([{ label: 'Visa interview', location: 'Chennai' }]);
    expect(trip?.criticalEvents[0]?.mustArriveBefore?.toISOString()).toBe(new Date(event!.at).toISOString());
  });

  it('events are geocoded from placeText, ordered by time, and win over a deadline', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/trips',
      headers: auth(owner),
      payload: {
        origin: 'Hyderabad',
        destination: 'Chennai',
        startDate: inDays(3),
        title: 'Chennai and Pondy',
        deadline: `${inDays(9)}T10:00:00+05:30`,
        events: [
          { label: 'Beach walk', at: `${inDays(5)}T07:00:00+05:30`, placeText: 'Puducherry' },
          { label: 'Wedding', at: `${inDays(4)}T18:30+05:30`, placeText: 'Chennai' },
        ],
      },
    });
    expect(res.statusCode).toBe(201);
    const detail = (await app.inject({ method: 'GET', url: `/v1/trips/${res.json().data.id}`, headers: auth(owner) })).json().data;
    expect(detail).toMatchObject({ title: 'Chennai and Pondy', kind: 'time_critical', currentJourneyVersion: 0 });
    expect(detail.events.map((e: { label: string; at: string; place: { name: string } }) => [e.label, e.at, e.place.name])).toEqual([
      ['Wedding', `${inDays(4)}T18:30:00+05:30`, 'Chennai'],
      ['Beach walk', `${inDays(5)}T07:00:00+05:30`, 'Puducherry'],
    ]);
    expect(detail.criticalEvents.map((e: { label: string; location: string }) => [e.label, e.location])).toEqual([
      ['Wedding', 'Chennai'],
      ['Beach walk', 'Puducherry'],
    ]);
  });

  it('an event time without +05:30 or an unknown event place is VALIDATION_FAILED', async () => {
    const base = { origin: 'Hyderabad', destination: 'Chennai', startDate: inDays(3) };
    const utc = await app.inject({ method: 'POST', url: '/v1/trips', headers: auth(owner), payload: { ...base, events: [{ label: 'Talk', at: `${inDays(4)}T04:30:00Z`, placeText: 'Chennai' }] } });
    expect(utc.statusCode).toBe(400);
    const nowhere = await app.inject({ method: 'POST', url: '/v1/trips', headers: auth(owner), payload: { ...base, events: [{ label: 'Talk', at: `${inDays(4)}T10:00:00+05:30`, placeText: 'Atlantis' }] } });
    expect(nowhere.json()).toMatchObject({ code: 'VALIDATION_FAILED', details: { field: 'events.0.placeText', value: 'Atlantis' } });
  });

  it('a trip with no events is leisure with an empty list', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/trips', headers: auth(owner), payload: { origin: 'Bengaluru', destination: 'Goa', startDate: inDays(3) } });
    const detail = (await app.inject({ method: 'GET', url: `/v1/trips/${res.json().data.id}`, headers: auth(owner) })).json().data;
    expect(detail).toMatchObject({ kind: 'leisure', events: [], criticalEvents: [] });
  });

  it('an older trip with only criticalEvents reads as events, and migrateEvents stores them', async () => {
    const id = await chennaiTrip();
    await Trip.collection.updateOne({ _id: new Types.ObjectId(id) }, { $unset: { events: '' } });
    const legacy = await Trip.findById(id).exec();
    const read = eventsOf(legacy!);
    expect(read).toEqual([{ id: 'ev_legacy_0', label: 'Visa interview', at: `${inDays(4)}T10:00:00+05:30`, place: { name: 'Chennai', lat: 13.08, lng: 80.27 }, placeText: 'Chennai' }]);
    expect(tripDeadline(legacy!)).toBe(`${inDays(4)}T10:00:00+05:30`);

    expect(await migrateEvents()).toEqual({ checked: 1, updated: 1, skipped: [] });
    expect(eventsOf((await Trip.findById(id).exec())!)).toEqual(read);
    expect(await migrateEvents()).toEqual({ checked: 0, updated: 0, skipped: [] });
  });
});

describe('POST /v1/trips', () => {
  it('creates a trip from a TripDraft and replies 201 with ids', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/trips', headers: auth(owner), payload: { origin: 'Bengaluru', destination: 'Goa', startDate: inDays(3), travellers: 3 } });
    expect(res.statusCode).toBe(201);
    const { id, tripId } = res.json().data;
    expect(tripId).toBe(id);
    const trip = await Trip.findById(id).exec();
    expect(trip).toMatchObject({ title: 'Bengaluru → Goa', travellers: 3, kind: 'leisure' });
    expect(String(trip?.ownerId)).toBe(owner);
  });

  it('an unknown city is VALIDATION_FAILED with details.field', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/trips', headers: auth(owner), payload: { origin: 'Atlantis', destination: 'Goa', startDate: inDays(3) } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED', details: { field: 'origin' } });
  });

  it('a bad body is VALIDATION_FAILED, and a token is required', async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/trips', headers: auth(owner), payload: { origin: 'B' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/v1/trips', payload: { origin: 'Bengaluru', destination: 'Goa', startDate: inDays(3) } })).statusCode).toBe(401);
  });
});

describe('trips routes', () => {
  it('lists my trips and shows trip details', async () => {
    const id = await chennaiTrip('chennai');
    const list = await app.inject({ method: 'GET', url: '/v1/trips', headers: auth(owner) });
    expect(list.json().data).toEqual([expect.objectContaining({ id, slug: 'chennai', title: 'Hyderabad → Chennai', startDate: inDays(3) })]);
    expect((await app.inject({ method: 'GET', url: '/v1/trips', headers: auth(stranger) })).json().data).toEqual([]);
    const detail = await app.inject({ method: 'GET', url: `/v1/trips/${id}`, headers: auth(owner) });
    expect(detail.json().data).toMatchObject({ id, kind: 'time_critical', travellers: 1 });
  });

  it('followed trips carry the owner name; own trips do not', async () => {
    const id = await chennaiTrip('chennai');
    await CircleMember.create({ tripId: id, userId: stranger, name: 'Stranger', phone: '+919900000099', role: 'family', canSeeLocation: true, inviteStatus: 'accepted', inviteCode: 'FOLLOW23', invitedBy: owner });
    const followed = (await app.inject({ method: 'GET', url: '/v1/trips', headers: auth(stranger) })).json().data;
    expect(followed).toEqual([expect.objectContaining({ id, role: 'circle', ownerName: 'Aarav' })]);
    const own = (await app.inject({ method: 'GET', url: '/v1/trips', headers: auth(owner) })).json().data;
    expect(own[0]).not.toHaveProperty('ownerName');
  });

  it('trip details carry the geocoded origin and destination as map points', async () => {
    const id = await chennaiTrip('chennai');
    const data = (await app.inject({ method: 'GET', url: `/v1/trips/${id}`, headers: auth(owner) })).json().data;
    expect(data.originPoint).toEqual({ name: data.origin.label, lat: data.origin.lat, lng: data.origin.lng });
    expect(data.destinationPoint).toEqual({ name: 'Chennai', lat: data.destinations[0].lat, lng: data.destinations[0].lng });
    expect(typeof data.originPoint.lat).toBe('number');
  });

  it('a trip without a destination leaves destinationPoint out', async () => {
    const id = await chennaiTrip('chennai');
    await Trip.updateOne({ _id: id }, { $set: { destinations: [] } });
    const data = (await app.inject({ method: 'GET', url: `/v1/trips/${id}`, headers: auth(owner) })).json().data;
    expect(data.originPoint).toBeDefined();
    expect(data).not.toHaveProperty('destinationPoint');
  });

  it('options/train returns live cards with retrievedAt; bus explains why it is empty; boat is a 400', async () => {
    const id = await chennaiTrip();
    const train = await app.inject({ method: 'GET', url: `/v1/trips/${id}/options/train`, headers: auth(owner) });
    expect(train.statusCode).toBe(200);
    const cards = train.json().data.cards;
    expect(cards.length, `no train cards: ${JSON.stringify(train.json().data)} calls ${JSON.stringify(apis.calls)}`).toBeGreaterThan(0);
    expect(cards.every((c: { retrievedAt?: string; tag: string }) => Boolean(c.retrievedAt) && c.tag === 'Fare per IR table')).toBe(true);

    const bus = await app.inject({ method: 'GET', url: `/v1/trips/${id}/options/bus`, headers: auth(owner) });
    expect(bus.json().data).toMatchObject({ cards: [], note: expect.stringContaining('redBus') });

    expect((await app.inject({ method: 'GET', url: `/v1/trips/${id}/options/boat`, headers: auth(owner) })).statusCode).toBe(400);
  });

  it('every route needs a member', async () => {
    const id = await chennaiTrip();
    for (const url of [`/v1/trips/${id}`, `/v1/trips/${id}/options/train`]) {
      expect((await app.inject({ method: 'GET', url, headers: auth(stranger) })).json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
    }
  });
});
