import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';
import { journeyStages } from '../../testing/journey.js';
import { circleWorld, type CircleWorld } from '../../testing/circle-world.js';

vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { AgentExecution, CircleMember, CommunityTrip, LocationShare, Trip, JourneyVersion } = await import('../../shared/models.js');
const { findTrip, createTrip } = await import('./trips.service.js');
const { saveJourneyVersion } = await import('../journey/journey.service.js');
const { mainDestinations, purgeDeletedTrips, RESTORE_WINDOW_MS } = await import('./trips.lifecycle.js');

let app: FastifyInstance;
let w: CircleWorld;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const DAY = new Date(Date.now() + 3 * 86400000 + 5.5 * 3600000).toISOString().slice(0, 10);
const NEXT = new Date(Date.now() + 4 * 86400000 + 5.5 * 3600000).toISOString().slice(0, 10);

async function call(method: 'GET' | 'POST' | 'DELETE', url: string, userId: string, payload?: unknown) {
  const res = await app.inject({ method, url: `/v1${url}`, headers: auth(userId), ...(payload !== undefined ? { payload: payload as object } : {}) });
  // Unwraps the success envelope; errors are returned as sent ({ code, message, details }).
  return { statusCode: res.statusCode, json: () => { const body = res.json(); return body?.status === 'success' ? body.data : body; } };
}

async function withJourney(tripId: string, owner: string): Promise<void> {
  await saveJourneyVersion(await findTrip(tripId), { stages: journeyStages(DAY, NEXT) }, owner, { reason: 'plan' });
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
  w = await circleWorld();
  await withJourney(w.tripId, w.owner);
});

describe('main destinations', () => {
  it('keeps stays and events, drops home, stations and cab stops', async () => {
    const trip = await findTrip(w.tripId);
    const journey = { stages: journeyStages(DAY, NEXT) } as never;
    const out = await mainDestinations(trip, journey);
    expect(out.map((d) => d.name)).toEqual(['Chennai']);
  });

  it('adds the town of a side trip and de-duplicates by city', async () => {
    const trip = await findTrip(w.tripId);
    const base = journeyStages(DAY, NEXT);
    const pondy = { name: 'Puducherry', lat: 11.94, lng: 79.81 };
    const marina = { name: 'Marina Beach', lat: 13.05, lng: 80.28 };
    const sight = (id: string, place: typeof pondy) => ({ ...base[2]!, id, kind: 'event' as const, locked: false, event: { label: place.name, at: base[2]!.startAt, place, kind: 'sightseeing' as const } });
    const out = await mainDestinations(trip, { stages: [...base, sight('s1', marina), sight('s2', pondy), sight('s3', pondy)] } as never);
    expect(out.map((d) => d.name)).toEqual(['Chennai', 'Puducherry']);
  });
});

describe('finish a trip', () => {
  it('completes idempotently, stores destinations, stops sharing and shows on the travel map', async () => {
    await LocationShare.create({ tripId: w.tripObjectId, userId: w.owner, enabled: true, point: null });
    const first = await call('POST', `/trips/${w.tripId}/complete`, w.owner);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ status: 'completed', destinations: [{ name: 'Chennai' }] });
    const again = await call('POST', `/trips/${w.tripId}/complete`, w.traveller);
    expect(again.json().completedAt).toBe(first.json().completedAt);
    expect((await LocationShare.findOne({ tripId: w.tripObjectId }))?.enabled).toBe(false);

    const map = await call('GET', '/me/travel-map', w.owner);
    expect(map.json()).toEqual([{ tripId: w.tripId, title: 'Hyderabad → Chennai', completedAt: first.json().completedAt, destinations: [{ name: 'Chennai', lat: 13.08, lng: 80.27 }] }]);
    expect((await call('GET', '/me/travel-map', w.mum)).json()).toEqual([]);
  });

  it('lists only completed trips on the travel map', async () => {
    expect((await call('GET', '/me/travel-map', w.owner)).json()).toEqual([]);
  });

  it('undo puts the previous status back', async () => {
    const before = (await findTrip(w.tripId)).status;
    await call('POST', `/trips/${w.tripId}/complete`, w.owner);
    const undo = await call('DELETE', `/trips/${w.tripId}/complete`, w.owner);
    expect(undo.json()).toMatchObject({ status: before, completedAt: null });
    expect((await call('GET', '/me/travel-map', w.owner)).json()).toEqual([]);
    expect((await call('DELETE', `/trips/${w.tripId}/complete`, w.owner)).json().code).toBe('NOTHING_TO_UNDO');
  });

  it('refuses undo after 24 hours', async () => {
    await call('POST', `/trips/${w.tripId}/complete`, w.owner);
    await Trip.updateOne({ _id: w.tripObjectId }, { $set: { completedAt: new Date(Date.now() - 25 * 3600000) } });
    const res = await call('DELETE', `/trips/${w.tripId}/complete`, w.owner);
    expect(res.statusCode).toBe(409);
    expect(res.json().details).toMatchObject({ reason: 'undo_expired' });
  });

  it('circle members cannot complete', async () => {
    const res = await call('POST', `/trips/${w.tripId}/complete`, w.mum);
    expect(res.statusCode).toBe(403);
    expect((await call('POST', `/trips/${w.tripId}/complete`, w.stranger)).statusCode).toBe(403);
  });
});

describe('delete a trip', () => {
  it('soft-deletes, hides it everywhere, removes the circle, and restores it', async () => {
    const res = await call('DELETE', `/trips/${w.tripId}`, w.owner, {});
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ tripId: w.tripId, unpublished: false });
    expect((await call('GET', `/trips/${w.tripId}`, w.owner)).statusCode).toBe(404);
    expect((await call('GET', '/trips', w.owner)).json()).toEqual([]);
    expect((await call('GET', '/trips', w.mum)).json()).toEqual([]);
    expect(await CircleMember.countDocuments({ tripId: w.tripObjectId, inviteStatus: 'accepted' })).toBe(0);

    const restored = await call('POST', `/trips/${w.tripId}/restore`, w.owner);
    expect(restored.json()).toMatchObject({ restored: true });
    expect((await call('GET', `/trips/${w.tripId}`, w.owner)).statusCode).toBe(200);
    expect((await call('GET', '/trips', w.mum)).json()).toHaveLength(1);
  });

  it('only the owner can delete; circle members and co-travellers get 403', async () => {
    expect((await call('DELETE', `/trips/${w.tripId}`, w.mum, {})).statusCode).toBe(403);
    expect((await call('DELETE', `/trips/${w.tripId}`, w.traveller, {})).json().code).toBe('NOT_TRIP_OWNER');
    expect((await call('DELETE', `/trips/${w.tripId}`, w.stranger, {})).statusCode).toBe(403);
    await call('DELETE', `/trips/${w.tripId}`, w.owner, {});
    expect((await call('POST', `/trips/${w.tripId}/restore`, w.mum)).statusCode).toBe(404);
  });

  it('refuses with TRIP_BUSY while a plan is running', async () => {
    await AgentExecution.create({ requestId: 'r1', userId: w.owner, tripId: w.tripObjectId, agent: 'trip_planner_agent', goal: 'x', mode: 'replan', status: 'running' });
    const res = await call('DELETE', `/trips/${w.tripId}`, w.owner, {});
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('TRIP_BUSY');
  });

  it('keeps a published community copy unless unpublish is asked', async () => {
    const copy = { sourceTripId: w.tripObjectId, authorId: w.owner, status: 'published', version: 1 };
    await CommunityTrip.collection.insertOne({ ...copy, sourceTripId: new (await import('mongoose')).Types.ObjectId(w.tripObjectId) });
    const info = (await call('GET', `/trips/${w.tripId}`, w.owner)).json();
    expect(info.deletion).toEqual({ bookingsWithPnr: 0, communityPublished: true });
    await call('DELETE', `/trips/${w.tripId}`, w.owner, {});
    expect((await CommunityTrip.collection.findOne({}))?.status).toBe('published');
    await call('POST', `/trips/${w.tripId}/restore`, w.owner);
    expect((await call('DELETE', `/trips/${w.tripId}`, w.owner, { unpublish: true })).json().unpublished).toBe(true);
    expect((await CommunityTrip.collection.findOne({}))?.status).toBe('removed');
  });

  it('purges after 30 days and then cannot be restored', async () => {
    await call('DELETE', `/trips/${w.tripId}`, w.owner, {});
    expect(await purgeDeletedTrips()).toBe(0);
    expect(await purgeDeletedTrips(new Date(Date.now() + RESTORE_WINDOW_MS + 60000))).toBe(1);
    expect(await JourneyVersion.countDocuments({ tripId: w.tripObjectId })).toBe(0);
    expect((await call('POST', `/trips/${w.tripId}/restore`, w.owner)).statusCode).toBe(404);
  });
});

describe('leave a trip', () => {
  it('a circle member leaves and loses access; the owner cannot leave', async () => {
    const res = await call('POST', `/trips/${w.tripId}/leave`, w.mum);
    expect(res.json()).toEqual({ tripId: w.tripId, left: true });
    expect((await call('GET', `/trips/${w.tripId}`, w.mum)).statusCode).toBe(403);
    expect((await call('POST', `/trips/${w.tripId}/leave`, w.owner)).statusCode).toBe(400);
  });
});

describe('bulk draft delete', () => {
  it('deletes only the owner’s drafts with no journey', async () => {
    const draft = await Trip.create({ ownerId: w.owner, travellers: 1, title: 'New trip', origin: (await findTrip(w.tripId)).origin, destinations: [], startDate: new Date(), endDate: new Date(), status: 'draft' });
    const { id: planned } = await createTrip({ origin: 'Hyderabad', destination: 'Goa', startDate: DAY, endDate: null, deadline: null, deadlineLabel: null, travellers: 1, budgetPerPerson: null, purpose: 'leisure' }, w.owner);
    const res = await call('DELETE', '/trips/drafts', w.owner);
    expect(res.json()).toEqual({ deleted: 1, tripIds: [String(draft._id)], skipped: [] });
    const left = (await call('GET', '/trips', w.owner)).json().map((t: { id: string }) => t.id);
    expect(left).toEqual(expect.arrayContaining([w.tripObjectId, planned]));
    expect(left).not.toContain(String(draft._id));
  });
});
