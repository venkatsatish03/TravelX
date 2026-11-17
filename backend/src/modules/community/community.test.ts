import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Types } from 'mongoose';
import { BOOKING_REF, PLANNED_PER_PERSON, communityWorld, type CommunityWorld } from '../../testing/community-world.js';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { syntheticWorld } from '../../testing/world.js';

vi.mock('../../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { AgentExecution, Booking, CommunityTrip, Trip, TripVersion, User } = await import('../../shared/models.js');
const { authorDisplayOf, experienceOf } = await import('./community.service.js');
const { startAgentRunner } = await import('../../shared/queues.js');
const { agentContext } = await import('../planning/agent-run.js');
const { CommunityTripDetail, SourceItinerary } = await import('../../shared/contracts/community.js');

let app: FastifyInstance;
let w: CommunityWorld;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', userId: string, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: auth(userId), ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });
const draft = (userId: string) => call('POST', userId, `/v1/trips/${w.tripId}/publish-draft`);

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

describe('C1 · POST /v1/trips/:id/publish-draft', () => {
  it('builds a redacted draft from the selected plan: no booking reference, phone, other names or home address', async () => {
    const res = await draft(w.owner);
    expect(res.statusCode).toBe(200);
    const body = res.json().data;
    const text = JSON.stringify(body);
    for (const secret of [BOOKING_REF, '4521983761', '98765', '43210', 'Nizampet', 'Ravi', 'Mum']) expect(text).not.toContain(secret);

    expect(body).toMatchObject({
      status: 'draft',
      version: 1,
      title: 'Hyderabad → Chennai',
      origin: 'Hyderabad',
      destination: 'Chennai',
      durationDays: 1,
      group: 'pair',
      travelStyle: ['leisure'],
      transportModes: ['road', 'train'],
      tips: [],
      interests: [],
      costs: { planned: PLANNED_PER_PERSON, actual: null, label: 'planned' },
      publishedAt: null,
      isAuthor: true,
    });
    expect(body.itinerary).toHaveLength(3);
    expect(body.itinerary[0]).toMatchObject({ kind: 'road', subtitle: 'From Hyderabad · a fellow traveller drives, call' });
    expect(body.itinerary[0]).not.toHaveProperty('from');
    expect(body.itinerary[0].to).toEqual({ name: 'Hyderabad Deccan', lat: 17.3924, lng: 78.4674 });
    expect(body.itinerary[1].subtitle).toBe('18:10 → 07:00 · 2A · PNR · ref · a fellow traveller meets us');
    expect(body.itinerary[2]).toMatchObject({ kind: 'stay', amount: 4500 });
  });

  it('the season comes from the start date', async () => {
    const { seasonOf } = await import('./community.draft.js');
    expect(['2026-01-10', '2026-04-10', '2026-07-10', '2026-10-10', '2026-12-10'].map(seasonOf)).toEqual(['winter', 'summer', 'monsoon', 'post_monsoon', 'winter']);
  });

  it('is owner only: a co-traveller gets NOT_TRIP_OWNER and a stranger NOT_TRIP_MEMBER', async () => {
    expect((await draft(w.traveller)).json().code).toBe('NOT_TRIP_OWNER');
    expect((await draft(w.stranger)).json().code).toBe('NOT_TRIP_MEMBER');
  });

  it('needs a selected plan', async () => {
    await TripVersion.updateMany({}, { $set: { selectedPlanId: null } });
    const res = await draft(w.owner);
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('INVALID_SELECTION');
  });

  it('a repeat returns the same draft and keeps an edited title', async () => {
    const first = (await draft(w.owner)).json().data;
    await call('PATCH', w.owner, `/v1/community/${first.id}`, { title: 'Overnight to Chennai' });
    const again = (await draft(w.owner)).json().data;
    expect(again.id).toBe(first.id);
    expect(again.title).toBe('Overnight to Chennai');
    expect(await CommunityTrip.countDocuments({})).toBe(1);
  });

  it('a draft is not visible to anyone but the author', async () => {
    const { id } = (await draft(w.owner)).json().data;
    expect((await call('GET', w.owner, `/v1/community/${id}`)).statusCode).toBe(200);
    for (const other of [w.traveller, w.mum, w.stranger]) expect((await call('GET', other, `/v1/community/${id}`)).statusCode).toBe(404);
  });
});

describe('C1 · PATCH and publish', () => {
  let cid: string;
  beforeEach(async () => {
    cid = (await draft(w.owner)).json().data.id;
  });

  it('edits a draft without bumping the version, then publish makes it public', async () => {
    const edited = await call('PATCH', w.owner, `/v1/community/${cid}`, { title: 'Overnight to Chennai', tips: ['Take the 2A coach'], interests: ['Food', 'food', 'Temples'] });
    expect(edited.json().data).toMatchObject({ title: 'Overnight to Chennai', tips: ['Take the 2A coach'], interests: ['food', 'temples'], version: 1, status: 'draft' });

    const published = await call('POST', w.owner, `/v1/community/${cid}/publish`);
    expect(published.statusCode).toBe(200);
    expect(published.json().data).toMatchObject({ status: 'published', version: 1, publishedAt: expect.any(String) });
    expect((await call('POST', w.owner, `/v1/community/${cid}/publish`)).json().data.publishedAt).toBe(published.json().data.publishedAt);
    expect((await call('GET', w.stranger, `/v1/community/${cid}`)).json().data).toMatchObject({ title: 'Overnight to Chennai', isAuthor: false });
    expect((await call('GET', w.stranger, `/v1/community/${cid}`)).json().data).not.toHaveProperty('heldForReview');
  });

  it('a content change to a published trip bumps the version; a visibility change does not', async () => {
    await call('POST', w.owner, `/v1/community/${cid}/publish`);
    expect((await call('PATCH', w.owner, `/v1/community/${cid}`, { tips: ['Book early'] })).json().data.version).toBe(2);
    expect((await call('PATCH', w.owner, `/v1/community/${cid}`, { tips: ['Book early'] })).json().data.version).toBe(2);
    const unlisted = (await call('PATCH', w.owner, `/v1/community/${cid}`, { visibility: 'unlisted' })).json().data;
    expect(unlisted).toMatchObject({ status: 'unlisted', version: 2 });
  });

  it('visibility needs a published trip, and only the author may edit or publish', async () => {
    expect((await call('PATCH', w.owner, `/v1/community/${cid}`, { visibility: 'public' })).json().code).toBe('VALIDATION_FAILED');
    await call('POST', w.owner, `/v1/community/${cid}/publish`);
    expect((await call('PATCH', w.stranger, `/v1/community/${cid}`, { title: 'Mine now' })).json().code).toBe('NOT_TRIP_OWNER');
    expect((await call('POST', w.traveller, `/v1/community/${cid}/publish`)).json().code).toBe('NOT_TRIP_OWNER');
    expect((await call('PATCH', w.owner, `/v1/community/${cid}`, { status: 'removed' })).json().code).toBe('VALIDATION_FAILED');
  });
});

describe('C2 · GET /v1/community/search', () => {
  let cid: string;
  const search = async (query: string) => (await call('GET', w.stranger, `/v1/community/search?${query}`)).json().data as { results: { id: string; title: string }[]; nextCursor: string | null };
  const ids = async (query: string) => (await search(query)).results.map((r) => r.id);
  const seed = (fields: Record<string, unknown>) =>
    CommunityTrip.create({
      sourceTripId: new Types.ObjectId(),
      authorId: new Types.ObjectId(),
      status: 'published',
      title: 'Somewhere',
      origin: 'Pune',
      destination: 'Goa',
      durationDays: 3,
      season: 'winter',
      group: 'group',
      travelStyle: ['leisure'],
      transportModes: ['train'],
      costs: { planned: 9000 },
      publishedAt: new Date(Date.now() - 86400000),
      ...fields,
    });

  beforeEach(async () => {
    cid = (await draft(w.owner)).json().data.id;
    await call('PATCH', w.owner, `/v1/community/${cid}`, { tips: ['Egmore is closer to the consulate'], interests: ['food'] });
    await call('POST', w.owner, `/v1/community/${cid}/publish`);
  });

  it('finds the published trip by destination, case-insensitively, with publishedAt, version and labelled costs', async () => {
    const { results } = await search('destination=chennai');
    expect(results).toEqual([
      expect.objectContaining({ id: cid, version: 1, publishedAt: expect.any(String), costs: { planned: PLANNED_PER_PERSON, actual: null, label: 'planned' } }),
    ]);
    expect(await ids('destination=Chen')).toEqual([]);
  });

  it('filters by budget per person, using the actual cost when there is one', async () => {
    const actual = await seed({ destination: 'Chennai', costs: { planned: 5000, actual: 7000 } });
    expect(await ids(`destination=Chennai&maxBudget=${PLANNED_PER_PERSON}`)).toEqual([cid]);
    expect(await ids(`destination=Chennai&maxBudget=${PLANNED_PER_PERSON - 1}`)).toEqual([]);
    expect((await ids('destination=Chennai&maxBudget=7000')).sort()).toEqual([cid, String(actual._id)].sort());
    expect(PLANNED_PER_PERSON).toBeLessThan(6999);
    expect(await ids('destination=Chennai&maxBudget=6999')).toEqual([cid]);
  });

  it('filters by days, transport, group, style, interest and season', async () => {
    const goa = String((await seed({ interests: ['beaches'], travelStyle: ['leisure'], transportModes: ['flight'], season: 'monsoon' }))._id);
    expect(await ids('minDays=2&maxDays=4')).toEqual([goa]);
    expect(await ids('transport=road')).toEqual([cid]);
    expect(await ids('transport=flight')).toEqual([goa]);
    expect(await ids('group=pair')).toEqual([cid]);
    expect(await ids('interest=Beaches')).toEqual([goa]);
    expect(await ids('season=monsoon')).toEqual([goa]);
    expect((await ids('style=leisure')).sort()).toEqual([cid, goa].sort());
    expect((await call('GET', w.stranger, '/v1/community/search?minDays=5&maxDays=2')).statusCode).toBe(400);
  });

  it('never lists drafts, owner-unlisted or removed trips', async () => {
    await seed({ destination: 'Chennai', status: 'draft' });
    await seed({ destination: 'Chennai', status: 'unlisted' });
    await seed({ destination: 'Chennai', status: 'removed' });
    expect(await ids('destination=Chennai')).toEqual([cid]);
  });

  it('orders by text score when q is given, else by publishedAt then followers, and pages with a cursor', async () => {
    const consulate = String((await seed({ title: 'Consulate day trip to Chennai', destination: 'Chennai', tips: ['consulate queue opens at 7'] }))._id);
    expect((await ids('q=consulate'))[0]).toBe(consulate);
    expect((await ids('q=consulate')).sort()).toEqual([cid, consulate].sort());

    const older = new Date(Date.now() - 7 * 86400000);
    const a = String((await seed({ publishedAt: older, followers: 1 }))._id);
    const b = String((await seed({ publishedAt: older, followers: 5 }))._id);
    const all = await ids('limit=50');
    expect(all.indexOf(cid)).toBeLessThan(all.indexOf(b));
    expect(all.indexOf(b)).toBeLessThan(all.indexOf(a));

    const first = await search('limit=2');
    const second = await search(`limit=2&cursor=${first.nextCursor}`);
    expect(all).toHaveLength(4);
    expect(first.nextCursor).not.toBeNull();
    expect([...first.results, ...second.results].map((r) => r.id)).toEqual(all);
    expect(second.nextCursor).toBeNull();
    expect((await call('GET', w.stranger, '/v1/community/search?cursor=junk')).statusCode).toBe(400);
  });

  it('GET /v1/community/:cid shows the details; an unknown id is 404', async () => {
    const detail = (await call('GET', w.stranger, `/v1/community/${cid}`)).json().data;
    expect(detail).toMatchObject({ id: cid, tips: ['Egmore is closer to the consulate'], itinerary: expect.any(Array) });
    expect((await call('GET', w.stranger, '/v1/community/64b000000000000000000099')).statusCode).toBe(404);
    expect((await call('GET', w.stranger, '/v1/community/nope')).statusCode).toBe(404);
  });
});

describe('C3 · follow', () => {
  let cid: string;
  beforeEach(async () => {
    cid = (await draft(w.owner)).json().data.id;
  });

  it('a draft cannot be followed by others', async () => {
    expect((await call('POST', w.stranger, `/v1/community/${cid}/follow`)).statusCode).toBe(404);
  });

  it('follow twice gives 1 follower, unfollow twice gives 0, and /me/follows lists it meanwhile', async () => {
    await call('POST', w.owner, `/v1/community/${cid}/publish`);
    const [a, b] = await Promise.all([call('POST', w.stranger, `/v1/community/${cid}/follow`), call('POST', w.stranger, `/v1/community/${cid}/follow`)]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect((await call('POST', w.stranger, `/v1/community/${cid}/follow`)).json().data).toEqual({ following: true, followers: 1 });
    expect((await CommunityTrip.findById(cid).orFail()).followers).toBe(1);

    const follows = (await call('GET', w.stranger, '/v1/me/follows')).json().data;
    expect(follows).toEqual([expect.objectContaining({ id: cid, followers: 1, followedAt: expect.any(String) })]);
    expect((await call('GET', w.mum, '/v1/me/follows')).json().data).toEqual([]);

    expect((await call('DELETE', w.stranger, `/v1/community/${cid}/follow`)).json().data).toEqual({ following: false, followers: 0 });
    expect((await call('DELETE', w.stranger, `/v1/community/${cid}/follow`)).json().data).toEqual({ following: false, followers: 0 });
    expect((await call('GET', w.stranger, '/v1/me/follows')).json().data).toEqual([]);
  });

  it('following creates no trips or bookings', async () => {
    await call('POST', w.owner, `/v1/community/${cid}/publish`);
    const before = [await Trip.countDocuments({}), await Booking.countDocuments({})];
    await call('POST', w.stranger, `/v1/community/${cid}/follow`);
    expect([await Trip.countDocuments({}), await Booking.countDocuments({})]).toEqual(before);
  });
});

describe('C3 · POST /v1/community/:cid/clone', () => {
  let cid: string;
  let jobs: { executionId: string }[];
  const body = { startDate: '2026-12-20', travellers: 3, budgetPerPerson: 9000, origin: 'Bengaluru' };
  const clone = (userId: string, key: string | null, payload: unknown = body, id = cid) =>
    app.inject({ method: 'POST', url: `/v1/community/${id}/clone`, headers: { ...auth(userId), ...(key ? { 'idempotency-key': key } : {}) }, payload: payload as Record<string, unknown> });

  beforeEach(async () => {
    jobs = [];
    startAgentRunner(async (job) => {
      jobs.push(job);
    });
    cid = (await draft(w.owner)).json().data.id;
    await call('PATCH', w.owner, `/v1/community/${cid}`, { tips: ['Egmore is the closer station'] });
    await call('POST', w.owner, `/v1/community/${cid}/publish`);
  });

  it('creates a new trip with attribution, starts the planner the same way as agent messages, and leaves the original unchanged', async () => {
    const sourceTrip = await Trip.findById(w.tripObjectId).lean().orFail();
    const sourceVersions = await TripVersion.find({ tripId: w.tripObjectId }).lean();
    const communityBefore = await CommunityTrip.findById(cid).lean().orFail();

    const res = await clone(w.stranger, 'clone-key-0001');
    expect(res.statusCode).toBe(202);
    const { tripId, executionId } = res.json().data;
    expect(tripId).not.toBe(w.tripId);

    const trip = await Trip.findById(tripId).orFail();
    expect(String(trip.ownerId)).toBe(w.stranger);
    expect(trip.clonedFrom).toMatchObject({ version: 1 });
    expect(String(trip.clonedFrom?.communityTripId)).toBe(cid);
    expect(String(trip.clonedFrom?.authorId)).toBe(w.owner);
    expect(trip.origin.city).toBe('Bengaluru');
    expect(trip.destinations[0]?.city).toBe('Chennai');
    expect(trip.travellers).toBe(3);
    expect(trip.budgetPerPerson).toBe(9000);
    expect(trip.criticalEvents).toEqual([]);
    const detail = (await call('GET', w.stranger, `/v1/trips/${tripId}`)).json().data;
    expect(detail.clonedFrom).toEqual({ communityTripId: cid, version: 1, authorId: w.owner });

    const execution = await AgentExecution.findById(executionId).orFail();
    expect(execution).toMatchObject({ goal: 'Personalise this journey for my dates, party and budget', agent: 'trip_planner_agent', status: 'queued' });
    expect(String(execution.tripId)).toBe(tripId);
    expect(jobs).toEqual([{ executionId }]);

    const context = agentContext(trip);
    expect(context['sourceItinerary']).toMatchObject({ communityTripId: cid, version: 1, destination: 'Chennai', tips: ['Egmore is the closer station'] });
    expect(SourceItinerary.parse(context['sourceItinerary']).legs).toHaveLength(3);
    expect(JSON.stringify(context['sourceItinerary'])).not.toContain(BOOKING_REF);

    expect(await Trip.findById(w.tripObjectId).lean().orFail()).toEqual(sourceTrip);
    expect(await TripVersion.find({ tripId: w.tripObjectId }).lean()).toEqual(sourceVersions);
    const communityAfter = await CommunityTrip.findById(cid).lean().orFail();
    expect({ ...communityAfter, clones: 0, updatedAt: null }).toEqual({ ...communityBefore, updatedAt: null });
    expect(communityAfter.clones).toBe(1);
  });

  it('a repeat with the same Idempotency-Key returns the same trip and execution and counts one clone', async () => {
    const first = (await clone(w.stranger, 'clone-key-0002')).json().data;
    const again = await clone(w.stranger, 'clone-key-0002');
    expect(again.json().data).toEqual(first);
    expect(await Trip.countDocuments({ ownerId: w.stranger })).toBe(1);
    expect(await AgentExecution.countDocuments({})).toBe(1);
    expect((await CommunityTrip.findById(cid).orFail()).clones).toBe(1);
    expect(jobs).toHaveLength(1);
  });

  it('needs an Idempotency-Key, a valid body and a visible trip; a key reused for another trip is rejected', async () => {
    expect((await clone(w.stranger, null)).json().code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await clone(w.stranger, 'clone-key-0003', { startDate: 'soon' })).json().code).toBe('VALIDATION_FAILED');
    await clone(w.stranger, 'clone-key-0004');
    const other = await CommunityTrip.create({
      sourceTripId: new Types.ObjectId(), authorId: w.mum, status: 'published', title: 'Elsewhere', origin: 'Pune', destination: 'Goa',
      durationDays: 2, season: 'winter', group: 'solo', costs: { planned: 100 }, publishedAt: new Date(),
    });
    expect((await clone(w.stranger, 'clone-key-0004', body, String(other._id))).json().code).toBe('IDEMPOTENCY_KEY_REUSED');
    await call('PATCH', w.owner, `/v1/community/${cid}`, { visibility: 'unlisted' });
    expect((await clone(w.mum, 'clone-key-0005')).statusCode).toBe(202);
    await CommunityTrip.updateOne({ _id: cid }, { $set: { status: 'draft' } });
    expect((await clone(w.mum, 'clone-key-0006')).statusCode).toBe(404);
  });

  it('a clone spans the same number of days from the new start date', async () => {
    await CommunityTrip.updateOne({ _id: cid }, { $set: { durationDays: 3 } });
    const { tripId } = (await clone(w.stranger, 'clone-key-0007')).json().data;
    const detail = (await call('GET', w.stranger, `/v1/trips/${tripId}`)).json().data;
    const ist = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3600000).toISOString().slice(0, 10);
    expect([ist(detail.startDate), ist(detail.endDate)]).toEqual(['2026-12-20', '2026-12-22']);
  });

  it('a clone gets one arrival anchor at the destination at 14:00 IST on its start date, and stays leisure', async () => {
    const { tripId } = (await clone(w.stranger, 'clone-key-0008')).json().data;
    const detail = (await call('GET', w.stranger, `/v1/trips/${tripId}`)).json().data;
    expect([detail.kind, detail.criticalEvents]).toEqual(['leisure', []]);
    expect(detail.events).toEqual([{ id: expect.stringMatching(/^ev_/), label: `Arrive in ${detail.destinations[0].city}`, at: '2026-12-20T14:00:00+05:30', place: detail.destinationPoint, placeText: detail.destinations[0].label }]);
  });
});

describe('author attribution', () => {
  let cid: string;
  const publishAs = (payload?: Record<string, unknown>) => call('POST', w.owner, `/v1/community/${cid}/publish`, payload);

  beforeEach(async () => {
    cid = (await draft(w.owner)).json().data.id;
    await User.updateOne({ _id: w.owner }, { $set: { name: 'Aarav Kumar Sharma' } });
  });

  it('authorDisplayOf gives first name and last initial, never digits or the full surname', () => {
    expect(authorDisplayOf('Aarav Sharma')).toBe('Aarav S.');
    expect(authorDisplayOf('Aarav Kumar Sharma')).toBe('Aarav S.');
    expect(authorDisplayOf('Aarav')).toBe('Aarav');
    expect(authorDisplayOf('  priya   menon ')).toBe('priya M.');
    expect(authorDisplayOf('Ravi 9876543210 Kumar')).toBe('Ravi K.');
    expect(authorDisplayOf('+91 98765 43210')).toBeNull();
    expect(authorDisplayOf('')).toBeNull();
    expect(authorDisplayOf(null)).toBeNull();
  });

  it('a published trip shows "Aarav S." by default, with no surname or phone anywhere', async () => {
    expect((await draft(w.owner)).json().data.authorDisplay).toBeNull();
    const published = (await publishAs()).json().data;
    expect(published.authorDisplay).toBe('Aarav S.');
    const seen = await call('GET', w.stranger, `/v1/community/${cid}`);
    expect(seen.json().data.authorDisplay).toBe('Aarav S.');
    const listed = (await call('GET', w.stranger, '/v1/community/search?destination=Chennai')).json().data.results[0];
    expect(listed.authorDisplay).toBe('Aarav S.');
    for (const body of [seen.body, JSON.stringify(listed)]) {
      expect(body).not.toContain('Sharma');
      expect(body).not.toContain('Kumar');
      expect(body).not.toContain('9900000001');
    }
    expect(CommunityTripDetail.parse(seen.json().data).id).toBe(cid);
  });

  it('showAuthorName false hides the name, a republish keeps that choice, and true brings it back', async () => {
    expect((await publishAs({ showAuthorName: false })).json().data.authorDisplay).toBeNull();
    expect((await call('GET', w.stranger, `/v1/community/${cid}`)).json().data.authorDisplay).toBeNull();
    expect((await publishAs()).json().data.authorDisplay).toBeNull();
    expect((await publishAs({ showAuthorName: true })).json().data.authorDisplay).toBe('Aarav S.');
    expect((await publishAs({ showAuthorName: 'no' })).json().code).toBe('VALIDATION_FAILED');
  });
});

describe('experience badge', () => {
  let cid: string;
  const publishNow = () => call('POST', w.owner, `/v1/community/${cid}/publish`);

  beforeEach(async () => {
    cid = (await draft(w.owner)).json().data.id;
  });

  it('experienceOf: travelled only when the trip ended before today in IST', () => {
    const now = new Date('2026-11-13T20:00:00Z');
    expect(experienceOf({ endDate: new Date('2026-11-13T18:29:59Z') }, now)).toBe('travelled');
    expect(experienceOf({ endDate: new Date('2026-11-14T18:29:59Z') }, now)).toBe('planned');
    expect(experienceOf({ endDate: new Date('2026-11-15T18:29:59Z') }, now)).toBe('planned');
  });

  it('is null on a draft, planned at publish for a future trip, and travelled after a republish once the trip has ended', async () => {
    expect((await draft(w.owner)).json().data.experience).toBeNull();
    expect((await publishNow()).json().data).toMatchObject({ experience: 'planned', version: 1 });
    expect(await CommunityTrip.findById(cid).orFail()).toMatchObject({ experience: 'planned' });

    await Trip.updateOne({ _id: w.tripObjectId }, { $set: { startDate: new Date(Date.now() - 4 * 86400000), endDate: new Date(Date.now() - 2 * 86400000) } });
    expect((await call('GET', w.stranger, `/v1/community/${cid}`)).json().data.experience).toBe('planned');
    const republished = (await publishNow()).json().data;
    expect(republished).toMatchObject({ experience: 'travelled', status: 'published' });
    expect(await CommunityTrip.findById(cid).orFail()).toMatchObject({ experience: 'travelled' });
  });

  it('search filters by experience', async () => {
    await publishNow();
    await CommunityTrip.create({
      sourceTripId: new Types.ObjectId(), authorId: w.mum, status: 'published', title: 'Been there', origin: 'Pune', destination: 'Chennai',
      durationDays: 2, season: 'winter', group: 'solo', costs: { planned: 100 }, publishedAt: new Date(), experience: 'travelled',
    });
    const ids = async (q: string) => (await call('GET', w.stranger, `/v1/community/search?${q}`)).json().data.results.map((r: { id: string; experience: string }) => [r.id === cid ? 'ours' : 'theirs', r.experience]);
    expect(await ids('experience=planned')).toEqual([['ours', 'planned']]);
    expect(await ids('experience=travelled')).toEqual([['theirs', 'travelled']]);
    expect((await call('GET', w.stranger, '/v1/community/search?experience=maybe')).statusCode).toBe(400);
  });

  it('a clone passes the experience to the planner', async () => {
    startAgentRunner(async () => {});
    await publishNow();
    const res = await app.inject({ method: 'POST', url: `/v1/community/${cid}/clone`, headers: { ...auth(w.stranger), 'idempotency-key': 'clone-exp-0001' }, payload: { startDate: '2026-12-20', travellers: 1, origin: 'Pune' } });
    const trip = await Trip.findById(res.json().data.tripId).orFail();
    expect(agentContext(trip)['sourceItinerary']).toMatchObject({ experience: 'planned' });
  });
});
