/**
 * Explicit requests in the message are honoured (module 7 live test: "the Friday train" gave a Saturday-morning
 * flight and Marina Beach was missing): the day, mode and named train or flight for the way there and back, and the
 * sights the traveller names. When one can't be honoured the plan says why in warnings. Fake tool gateway, Groq
 * mocked, no network.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { groqClient } from '../../src/integrations/groq/groq.client.js';
import { Journey, MapPoint, Stage, validateJourney } from '../../src/shared/contracts/journey.js';
import { departureWish, GatewayJourneyPlannerService, PlanTripResult } from '../../src/runtime/journey/gateway-journey-planner.service.js';
import { isSightseeingStage } from '../../src/runtime/journey/journey-plan-builder.js';
import type { SightseeingPlacesProvider } from '../../src/runtime/journey/sightseeing-places.provider.js';
import { card, FakeGateway, startFakeGateway, stay } from '../helpers/fake-tool-gateway.js';

const P = {
  hyderabad: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  secunderabad: { name: 'Secunderabad', lat: 17.4337, lng: 78.5016 },
  rgia: { name: 'Rajiv Gandhi International Airport', lat: 17.2403, lng: 78.4294 },
  chennai: { name: 'Chennai', lat: 13.0827, lng: 80.2707 },
  central: { name: 'Chennai Central', lat: 13.0827, lng: 80.2752 },
  maa: { name: 'Chennai International Airport', lat: 12.9941, lng: 80.1709 },
  marina: { name: 'Marina Beach', lat: 13.05, lng: 80.2824 },
};

const timetable = [
  // There: a Saturday-morning flight (what the planner picked before) and the Friday overnight train.
  card({ id: 'f1', mode: 'flight', name: 'IndiGo 6E 501', amount: 2600, departAt: '2026-11-21T06:00:00+05:30', arriveAt: '2026-11-21T07:10:00+05:30', fromPoint: P.rgia, toPoint: P.maa }),
  card({ id: 't1', mode: 'train', name: '12759 Charminar Express', amount: 690, departAt: '2026-11-20T18:00:00+05:30', arriveAt: '2026-11-21T07:00:00+05:30', fromPoint: P.secunderabad, toPoint: P.central }),
  // Back on Sunday: a flight and a train.
  card({ id: 'f2', mode: 'flight', name: 'IndiGo 6E 602', amount: 3100, departAt: '2026-11-22T13:00:00+05:30', arriveAt: '2026-11-22T14:15:00+05:30', fromPoint: P.maa, toPoint: P.rgia }),
  card({ id: 't2', mode: 'train', name: '12760 Charminar Express', amount: 690, departAt: '2026-11-22T18:10:00+05:30', arriveAt: '2026-11-23T08:00:00+05:30', fromPoint: P.central, toPoint: P.secunderabad }),
];

const places: Record<string, MapPoint> = { hyderabad: P.hyderabad, 'marina beach': P.marina, chennai: P.chennai };
const findNear = vi.fn(async (point: MapPoint) => ({
  source: { name: 'openstreetmap_overpass', retrievedAt: '2026-11-14T10:00:00.000Z' },
  places: [{ name: 'Fort St. George', kind: 'historic=fort', lat: point.lat + 0.01, lng: point.lng }],
}));
const sights: SightseeingPlacesProvider = { findNear };

let gateway: FakeGateway;
const planner = new GatewayJourneyPlannerService(sights);

beforeAll(async () => {
  gateway = await startFakeGateway({ places, timetable, stays: [stay('s1', 'Hotel Marina Towers', 3000, P.chennai)] });
});
afterAll(async () => gateway.close());
beforeEach(() => {
  // "Friday" is read against today: Sunday 15 Nov 2026.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-15T09:00:00+05:30'));
  gateway.calls.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const MESSAGE = 'Take the Friday train from Hyderabad to Chennai for my client meeting on Saturday 21 Nov at 10 AM, see Marina Beach, and come back on Sunday.';

/** What Groq reads from MESSAGE, with the fields given. */
function groqSays(extra: Record<string, unknown> = {}) {
  vi.spyOn(groqClient, 'generateText').mockResolvedValueOnce(
    JSON.stringify({
      title: 'Hyderabad → Chennai',
      origin: 'Hyderabad',
      destination: 'Chennai',
      travellers: 1,
      isLeisure: false,
      missingTime: false,
      events: [{ label: 'Client meeting', date: '2026-11-21', time: '10:00', placeText: 'Chennai', durationMin: 60 }],
      returnTrip: { date: '2026-11-22', time: null },
      sideTrips: [],
      nightTravel: false,
      ...extra,
    }) as never,
  );
}

async function plan(message = MESSAGE): Promise<PlanTripResult> {
  return planner.planJourney(gateway.url, 'tok', 'trip_maa', message, { trip: { origin: 'Hyderabad', travellers: 1 } });
}

function expectValid(result: PlanTripResult): Stage[] {
  const journey = Journey.parse(result.journey);
  const events = result.trip.events.map((e, i) => ({ id: `ev_${i + 1}`, label: e.label, at: e.at }));
  expect(validateJourney(journey, { events }).errors).toEqual([]);
  return journey.stages;
}
const transports = (s: Stage[]) => s.filter((x) => x.kind === 'transport');

describe('planner: explicit requests in the message', () => {
  it('"the Friday train" takes the Friday train, not the Saturday-morning flight; Marina Beach is in the plan', async () => {
    groqSays({ outbound: { mode: 'train', date: '2026-11-20', service: null }, returnTravel: null, sights: ['Marina Beach'] });
    const result = await plan();
    const s = expectValid(result);

    const there = transports(s)[0];
    expect(there.title).toBe('12759 Charminar Express');
    expect(there.startAt.slice(0, 10)).toBe('2026-11-20');
    // Only Friday trains were searched for the way there.
    const out = gateway.calls.filter((c) => c.tool === 'search_transport' && c.body.to.name === 'Chennai');
    expect(out.map((c) => `${c.body.mode} ${c.body.date}`)).toEqual(['train 2026-11-20']);

    const marina = s.find((x) => isSightseeingStage(x) && x.title.startsWith('Marina Beach'));
    expect(marina).toBeDefined();
    // After the meeting, on Saturday.
    expect(marina!.startAt.slice(0, 10)).toBe('2026-11-21');
    expect(Date.parse(marina!.startAt)).toBeGreaterThan(Date.parse('2026-11-21T11:00:00+05:30'));
    expect(result.warnings.join(' ')).not.toMatch(/Couldn't/);
  });

  it('honours the Friday train even when Groq leaves the field out (read from the text)', async () => {
    groqSays({ sights: ['Marina Beach'] });
    const s = expectValid(await plan());
    expect(transports(s)[0].title).toBe('12759 Charminar Express');
  });

  it('reads "<weekday> train" from the text, but not "the Sunday train back"', () => {
    expect(departureWish('the Friday train to Chennai', '2026-11-15')).toEqual({ mode: 'train', date: '2026-11-20', service: null });
    expect(departureWish("Friday's flight please", '2026-11-15')).toEqual({ mode: 'flight', date: '2026-11-20', service: null });
    expect(departureWish('leave on Friday by train', '2026-11-15')).toEqual({ mode: 'train', date: '2026-11-20', service: null });
    expect(departureWish('meeting in Chennai, come back home on the Sunday train', '2026-11-15')).toBeNull();
    expect(departureWish('a meeting on Friday', '2026-11-15')).toBeNull();
  });

  it('a named train for the way back is used even though the flight scores better', async () => {
    groqSays({ outbound: null, returnTravel: { mode: 'train', service: 'Charminar Express' }, sights: [] });
    const s = expectValid(await plan('Meeting in Chennai Saturday 21 Nov 10 AM, back on Sunday on the Charminar Express.'));
    expect(transports(s).at(-1)!.title).toBe('12760 Charminar Express');
  });

  it('a request that cannot be met falls back and says why in warnings', async () => {
    groqSays({ outbound: { mode: 'flight', date: '2026-11-20', service: null }, sights: [] });
    const result = await plan('Take the Friday flight to Chennai for my meeting on Saturday 21 Nov at 10 AM, back on Sunday.');
    const s = expectValid(result);
    expect(transports(s)[0].title).toBe('IndiGo 6E 501');
    expect(result.warnings.find((w) => w.startsWith("Couldn't plan the flight on 2026-11-20 to Client meeting"))).toMatch(/Planned the best other option instead\.$/);
  });

  it('a named sight with no free time for it is reported, not silently dropped', async () => {
    groqSays({ returnTrip: null, outbound: null, sights: ['Marina Beach'] });
    const result = await plan('Meeting in Chennai Saturday 21 Nov 10 AM, see Marina Beach.');
    expectValid(result);
    expect(result.warnings).toContain("Couldn't fit a visit to Marina Beach: the trip has no free time near it that is long enough.");
  });
});
