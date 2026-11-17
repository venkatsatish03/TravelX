/**
 * Planning a cloned community trip (module 7 live test: the copy had 1 traveller instead of 2 and only the way
 * there). The requested travellers, dates and origin are used, and the whole source itinerary is planned: the trip
 * back and the side trips. Fake tool gateway and places provider; Groq must not be called for a clone.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { groqClient } from '../../src/integrations/groq/groq.client.js';
import { Journey, MapPoint, validateJourney } from '../../src/shared/contracts/journey.js';
import { GatewayJourneyPlannerService } from '../../src/runtime/journey/gateway-journey-planner.service.js';
import type { SightseeingPlacesProvider } from '../../src/runtime/journey/sightseeing-places.provider.js';
import { card, FakeGateway, startFakeGateway, stay } from '../helpers/fake-tool-gateway.js';

const P = {
  hyderabad: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  rgia: { name: 'Rajiv Gandhi International Airport', lat: 17.2403, lng: 78.4294 },
  mumbai: { name: 'Mumbai', lat: 19.076, lng: 72.8777 },
  bom: { name: 'Chhatrapati Shivaji Maharaj International Airport', lat: 19.0896, lng: 72.8656 },
  delhi: { name: 'New Delhi', lat: 28.6139, lng: 77.209 },
  nizamuddin: { name: 'Hazrat Nizamuddin', lat: 28.5887, lng: 77.2533 },
  del: { name: 'Indira Gandhi International Airport', lat: 28.5562, lng: 77.1 },
  agraCantt: { name: 'Agra Cantt', lat: 27.158, lng: 77.989 },
};

const timetable = [
  card({ id: 'd1', mode: 'flight', name: 'IndiGo 6E 2001', amount: 5200, departAt: '2026-12-01T07:00:00+05:30', arriveAt: '2026-12-01T09:15:00+05:30', fromPoint: P.rgia, toPoint: P.del }),
  card({ id: 'g1', mode: 'train', name: '12050 Gatimaan Express', travelClass: 'CC', amount: 755, departAt: '2026-12-02T08:10:00+05:30', arriveAt: '2026-12-02T09:50:00+05:30', fromPoint: P.nizamuddin, toPoint: P.agraCantt }),
  card({ id: 'g2', mode: 'train', name: '12049 Gatimaan Express', travelClass: 'CC', amount: 755, departAt: '2026-12-02T17:50:00+05:30', arriveAt: '2026-12-02T19:30:00+05:30', fromPoint: P.agraCantt, toPoint: P.nizamuddin }),
  card({ id: 'd3', mode: 'flight', name: 'Air India AI 540', amount: 5600, departAt: '2026-12-04T13:00:00+05:30', arriveAt: '2026-12-04T15:15:00+05:30', fromPoint: P.del, toPoint: P.rgia }),
];
const places: Record<string, MapPoint> = { hyderabad: P.hyderabad, 'agra cantt': P.agraCantt, agra: P.agraCantt, delhi: P.delhi };
const findNear = vi.fn(async (point: MapPoint) => ({
  source: { name: 'openstreetmap_overpass', retrievedAt: '2026-11-14T10:00:00.000Z' },
  places: ['Red Fort', 'Qutub Minar', 'India Gate'].map((name, i) => ({ name, kind: 'historic=monument', lat: point.lat + 0.01 * (i + 1), lng: point.lng })),
}));
const sights: SightseeingPlacesProvider = { findNear };

/** The community trip as the backend sends it (SourceItinerary): Mumbai → Delhi, a day in Agra, back to Mumbai. */
const sourceItinerary = {
  communityTripId: 'ct_1',
  version: 1,
  title: 'Delhi and Agra in 4 days',
  origin: 'Mumbai',
  destination: 'Delhi',
  durationDays: 4,
  season: 'winter',
  legs: [
    { kind: 'flight', title: 'Mumbai to Delhi', subtitle: '', amount: 5000, from: P.bom, to: P.del },
    { kind: 'stay', title: 'Hotel in Delhi', subtitle: '', amount: 3000 },
    { kind: 'train', title: 'Delhi to Agra', subtitle: '', amount: 755, from: P.nizamuddin, to: P.agraCantt },
    { kind: 'train', title: 'Agra to Delhi', subtitle: '', amount: 755, from: P.agraCantt, to: P.nizamuddin },
    { kind: 'flight', title: 'Delhi to Mumbai', subtitle: '', amount: 5200, from: P.del, to: P.bom },
  ],
  costs: { planned: 20000, actual: null, label: 'planned' },
  experience: null,
  tips: [],
};

/** agentContext(trip) for the clone: 2 travellers from Hyderabad, 1-4 Dec, and the arrival anchor. */
const context = (extra: Record<string, unknown> = {}) => ({
  trip: { id: 'trip_clone', title: 'Delhi and Agra in 4 days', travellers: 2, origin: 'Hyderabad', destination: 'Delhi', startDate: '2026-12-01', endDate: '2026-12-04' },
  events: [{ id: 'ev_1', label: 'Arrive at New Delhi in Delhi', at: '2026-12-01T12:00:00+05:30', place: P.delhi, placeText: 'Delhi' }],
  travellers: 2,
  sourceItinerary,
  cloneRun: true,
  ...extra,
});
const CLONE_MESSAGE = 'Personalise this journey for my dates, party and budget';

let gateway: FakeGateway;
const planner = new GatewayJourneyPlannerService(sights);
beforeAll(async () => {
  gateway = await startFakeGateway({ places, timetable, stays: [stay('s1', 'Hotel Connaught', 4000, P.delhi)] });
});
afterAll(async () => gateway.close());
afterEach(() => vi.restoreAllMocks());

describe('planner: a cloned community trip', () => {
  it('keeps 2 travellers and plans the way there, the Agra day trip and the trip back home', async () => {
    const groq = vi.spyOn(groqClient, 'generateText');
    const res = await planner.planJourney(gateway.url, 'tok', 'trip_clone', CLONE_MESSAGE, context());
    expect(groq).not.toHaveBeenCalled();

    expect(res.trip.travellers).toBe(2);
    expect(res.journey.travellers).toBe(2);
    const journey = Journey.parse(res.journey);
    const events = res.trip.events.map((e, i) => ({ id: `ev_${i + 1}`, label: e.label, at: e.at }));
    expect(validateJourney(journey, { events }).errors).toEqual([]);

    const trains = journey.stages.filter((s) => s.kind === 'transport').map((s) => s.title);
    expect(trains).toEqual(['IndiGo 6E 2001', '12050 Gatimaan Express', '12049 Gatimaan Express', 'Air India AI 540']);
    // From the requested origin and back to it on the end date, not the author's Mumbai.
    expect(journey.stages[0].from!.name).toBe('Hyderabad');
    const last = journey.stages.at(-1)!;
    expect(last.to!.name).toBe('Hyderabad');
    expect(last.startAt.slice(0, 10)).toBe('2026-12-04');
    // Priced for two (stays are per room, so the group total is above one person's, not exactly double).
    expect(journey.totals.group!).toBeGreaterThan(journey.totals.perPerson!);
  });

  it('an itinerary that only lists the way there, through another city: still planned there and back, no side trip to the stopover', async () => {
    // Like the seeded "Hyderabad → Araku Valley": a flight to another city's airport, then a cab on to the destination.
    const jaipur = { name: 'Jaipur International Airport', lat: 26.8242, lng: 75.8122 };
    const oneWay = { ...sourceItinerary, legs: [{ kind: 'flight', title: 'Mumbai to Jaipur', subtitle: '', amount: 4000, from: P.bom, to: jaipur }, { kind: 'road', title: 'Jaipur to Delhi', subtitle: '', amount: 3000, from: jaipur, to: P.delhi }, { kind: 'stay', title: 'Hotel', subtitle: '', amount: 3000 }] };
    const res = await planner.planJourney(gateway.url, 'tok', 'trip_clone', CLONE_MESSAGE, context({ sourceItinerary: oneWay }));
    const titles = res.journey.stages.filter((s) => s.kind === 'transport').map((s) => s.title);
    expect(titles).toEqual(['IndiGo 6E 2001', 'Air India AI 540']);
    expect(res.journey.stages.some((s) => /Jaipur/.test(s.title))).toBe(false);
    expect(res.journey.stages.at(-1)!.to!.name).toBe('Hyderabad');
    expect(res.journey.travellers).toBe(2);
  });

  it('without the backend flag, an empty message on a cloned trip is planned the same way', async () => {
    const groq = vi.spyOn(groqClient, 'generateText');
    const res = await planner.planJourney(gateway.url, 'tok', 'trip_clone', '', context({ cloneRun: undefined }));
    expect(groq).not.toHaveBeenCalled();
    expect(res.journey.travellers).toBe(2);
    expect(res.journey.stages.at(-1)!.to!.name).toBe('Hyderabad');
  });

  it('a message that does not say how many travel keeps the trip travellers', async () => {
    vi.spyOn(groqClient, 'generateText').mockResolvedValueOnce(
      JSON.stringify({ title: 'Hyderabad → Delhi', origin: 'Hyderabad', destination: 'Delhi', travellers: null, isLeisure: true, startDate: '2026-12-01', events: [], returnTrip: null, sideTrips: [] }) as never,
    );
    const res = await planner.planJourney(gateway.url, 'tok', 'trip_clone', 'Plan Delhi from 1 Dec', context({ sourceItinerary: undefined, cloneRun: undefined }));
    expect(res.trip.travellers).toBe(2);
  });
});
