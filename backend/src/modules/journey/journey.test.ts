import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { fakeApis } from '../../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../../testing/memory-db.js';
import { circleWorld, type CircleWorld } from '../../testing/circle-world.js';
import { journeyStages } from '../../testing/journey.js';
import { syntheticWorld } from '../../testing/world.js';

vi.mock('../../providers/live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { buildApp } = await import('../../apps/build-app.js');
const { signUserToken } = await import('../../shared/http.js');
const { JourneyVersion, Trip } = await import('../../shared/models.js');
const { createTrip, eventsOf, findTrip } = await import('../trips/trips.service.js');
const { saveJourneyVersion } = await import('./journey.service.js');
const { Journey } = await import('../../shared/contracts/journey.js');

function inDays(n: number): string {
  return new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
}

const DAY = inDays(3);
const NEXT = inDays(4);

let app: FastifyInstance;
let w: CircleWorld;

const auth = (userId: string) => ({ authorization: `Bearer ${signUserToken(userId)}` });
const getJourney = (userId: string | null, trip = w.tripId) =>
  app.inject({ method: 'GET', url: `/v1/trips/${trip}/journey`, ...(userId ? { headers: auth(userId) } : {}) });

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

async function interviewTrip() {
  const { id } = await createTrip(
    { origin: 'Nizampet, Hyderabad', destination: 'Chennai', startDate: DAY, endDate: NEXT, deadline: `${NEXT}T10:00:00+05:30`, deadlineLabel: 'Visa interview', travellers: 1, budgetPerPerson: null, purpose: 'business' },
    w.owner,
    { slug: 'interview' },
  );
  return findTrip(id);
}

describe('GET /v1/trips/:id/journey', () => {
  it('is 409 JOURNEY_NOT_READY before the first journey is saved', async () => {
    const res = await getJourney(w.owner);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'JOURNEY_NOT_READY' });
  });

  it('a traveller gets the current journey with handoff links and computed group totals', async () => {
    await saveJourneyVersion(await findTrip(w.tripId), { stages: journeyStages(DAY, NEXT) }, w.owner, { reason: 'plan' });
    const res = await getJourney(w.traveller);
    expect(res.statusCode).toBe(200);
    const journey = Journey.parse(res.json().data);
    expect(journey).toMatchObject({ tripId: 'family-trip', version: 1, title: 'Hyderabad → Chennai', travellers: 2, currency: 'INR', warnings: [] });
    expect(journey.totals).toEqual({
      perPerson: 380 + 30 + 1675 + 1200,
      group: (380 + 30 + 1675) * 2 + 2400,
      headline: 'group',
      approxPortionPerPerson: 380 + 30,
      travelMin: 40 + 765 + 25,
      startAt: `${DAY}T16:30:00+05:30`,
      endAt: `${NEXT}T09:25:00+05:30`,
    });
    expect(journey.stages.map((s) => s.handoffUrl ?? null)).toEqual(['https://example.test/cab', 'https://example.test/irctc', null, null]);
  });

  it('a circle member gets the same journey without any handoffUrl', async () => {
    await saveJourneyVersion(await findTrip(w.tripId), { stages: journeyStages(DAY, NEXT) }, w.owner, { reason: 'plan' });
    const res = await getJourney(w.mum);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('handoffUrl');
    expect(res.json().data.stages).toHaveLength(4);
    expect(res.json().data.totals).toEqual((await getJourney(w.owner)).json().data.totals);
  });

  it('401 without a token, 403 for a stranger, 404 for an unknown trip', async () => {
    expect((await getJourney(null)).statusCode).toBe(401);
    expect((await getJourney(w.stranger)).json()).toMatchObject({ code: 'NOT_TRIP_MEMBER' });
    expect((await getJourney(w.owner, 'nowhere')).json()).toMatchObject({ code: 'TRIP_NOT_FOUND' });
  });
});

describe('saveJourneyVersion', () => {
  it('each save is a new version with its reason; the trip points at the newest', async () => {
    const trip = await findTrip(w.tripId);
    await saveJourneyVersion(trip, { stages: journeyStages(DAY, NEXT) }, w.owner, { reason: 'plan' });
    const shorter = journeyStages(DAY, NEXT).filter((s) => s.id !== 'stay').map((s, i) => ({ ...s, order: i + 1 }));
    const saved = await saveJourneyVersion(trip, { stages: shorter, title: 'Straight to the venue' }, w.owner, { reason: 'remove', changedFromStageId: 'stay' });
    expect(saved).toMatchObject({ version: 2, title: 'Straight to the venue' });

    expect((await Trip.findById(w.tripObjectId).exec())?.currentJourneyVersion).toBe(2);
    const rows = await JourneyVersion.find({ tripId: w.tripObjectId }).sort({ version: 1 }).lean();
    expect(rows.map((r) => [r.version, r.reason, r.changedFromStageId ?? null, String(r.createdBy)])).toEqual([
      [1, 'plan', null, w.owner],
      [2, 'remove', 'stay', w.owner],
    ]);
    expect((await getJourney(w.owner)).json().data).toMatchObject({ version: 2, totals: { perPerson: 380 + 30 + 1675 } });
  });

  it('a journey with every trip event in place is saved; the check\'s stage-id notes stay out of the traveller\'s warnings', async () => {
    const trip = await interviewTrip();
    const [event] = eventsOf(trip);
    const stages = journeyStages(DAY, NEXT, event).map((s) => (s.id === 'to-event' ? { ...s, endAt: `${NEXT}T09:45:00+05:30`, durationMin: 45 } : s));
    const saved = await saveJourneyVersion(trip, { stages, warnings: ['Trains fill fast this week'] }, w.owner, { reason: 'plan' });
    expect(saved.warnings).toEqual(['Trains fill fast this week']);
    expect(saved.totals.headline).toBe('person');
  });

  it('a journey missing a trip event is AI_OUTPUT_INVALID and nothing is saved', async () => {
    const trip = await interviewTrip();
    await expect(saveJourneyVersion(trip, { stages: journeyStages(DAY, NEXT) }, w.owner, { reason: 'plan' })).rejects.toMatchObject({
      code: 'AI_OUTPUT_INVALID',
      details: { errors: [expect.stringContaining('Visa interview')] },
    });
    expect(await JourneyVersion.countDocuments({ tripId: trip._id })).toBe(0);
    expect((await getJourney(w.owner, 'interview')).json()).toMatchObject({ code: 'JOURNEY_NOT_READY' });
  });

  it('stages that break the Stage contract are AI_OUTPUT_INVALID', async () => {
    const trip = await findTrip(w.tripId);
    const [first] = journeyStages(DAY, NEXT);
    await expect(saveJourneyVersion(trip, { stages: [{ ...first, amount: 12.5 }] }, w.owner, { reason: 'plan' })).rejects.toMatchObject({ code: 'AI_OUTPUT_INVALID' });
    await expect(saveJourneyVersion(trip, { stages: [] }, w.owner, { reason: 'plan' })).rejects.toMatchObject({ code: 'AI_OUTPUT_INVALID' });
  });

  it('two saves racing for the same version: one wins, the other is JOURNEY_BUSY', async () => {
    const [a, b] = await Promise.all([findTrip(w.tripId), findTrip(w.tripId)]);
    const results = await Promise.allSettled([
      saveJourneyVersion(a, { stages: journeyStages(DAY, NEXT) }, w.owner, { reason: 'plan' }),
      saveJourneyVersion(b, { stages: journeyStages(DAY, NEXT) }, w.owner, { reason: 'plan' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'JOURNEY_BUSY' } });
    expect(await JourneyVersion.countDocuments({ tripId: w.tripObjectId })).toBe(1);
  });
});
