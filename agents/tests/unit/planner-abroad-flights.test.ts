/**
 * Phone test: Explore → Phuket, 1–21 February 2027. Flights abroad (connecting ones too) are planned, never dropped
 * for missing coordinates, never replaced by a cab over 300 km; the trip has the flight, the cab to the hotel, the
 * stays and the flight back. Phuket & Krabi: the 165 km road hop between them is fine, and the trip flies home from
 * Krabi. Fake tool gateway, fake places, mocked Groq, fixed clock: no live calls.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { groqClient } from '../../src/integrations/groq/groq.client.js';
import { Journey, roadLegTooLong, validateJourney } from '../../src/shared/contracts/journey.js';
import type { StayResult, TransportOption } from '../../src/shared/contracts/tools.js';
import { GatewayJourneyPlannerService, PlanTripResult } from '../../src/runtime/journey/gateway-journey-planner.service.js';
import type { SightseeingPlacesProvider } from '../../src/runtime/journey/sightseeing-places.provider.js';
import { card, FakeGateway, startFakeGateway } from '../helpers/fake-tool-gateway.js';

const P = {
  hyderabad: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  hyd: { name: 'Rajiv Gandhi International Airport', lat: 17.2313, lng: 78.4299 },
  phuket: { name: 'Phuket', lat: 7.8804, lng: 98.3923 },
  hkt: { name: 'Phuket International Airport', lat: 8.1133, lng: 98.3174 },
  krabi: { name: 'Krabi', lat: 8.0863, lng: 98.9063 },
  kbv: { name: 'Krabi International Airport', lat: 8.0956, lng: 98.989 },
};
const stays: StayResult[] = [{ id: 's', name: 'Patong Beach Hotel', subtitle: 'Hotel', amount: 4200, nights: 1, totalAmount: 4200, valueState: 'quote', lat: 7.8961, lng: 98.2969 }];
const noSights: SightseeingPlacesProvider = { findNear: vi.fn(async () => ({ source: { name: 'openstreetmap_overpass', retrievedAt: '2026-11-14T10:00:00.000Z' }, places: [] })) };
const planner = () => new GatewayJourneyPlannerService(noSights, () => new Date('2026-11-20T09:00:00+05:30'));
const ctx = { trip: { id: 't1', title: 'New trip', origin: 'Hyderabad', travellers: 1 }, originPoint: P.hyderabad, preferences: {}, travellers: 1 };
const groqSays = (body: Record<string, unknown>) =>
  vi.spyOn(groqClient, 'generateText').mockResolvedValue(JSON.stringify({ title: '', origin: 'Hyderabad', travellers: 1, isLeisure: true, events: [], sideTrips: [], nightTravel: false, destinations: [], nights: null, stay: null, ...body }) as never);

const fly = (id: string, name: string, day: string, dep: string, arr: string, amount: number, from: typeof P.hyd, to: typeof P.hyd) =>
  card({ id, mode: 'flight', name, amount, departAt: `${day}T${dep}:00+05:30`, arriveAt: `${day}T${arr}:00+05:30`, fromPoint: from, toPoint: to });
/** What the phone saw: the backend could not place the airports. */
const pointless = (c: TransportOption): TransportOption => {
  const { fromPoint: _f, toPoint: _t, ...rest } = c;
  return rest as TransportOption;
};

let gateway: FakeGateway;
afterEach(async () => {
  vi.restoreAllMocks();
  await gateway?.close();
});

function valid(res: PlanTripResult) {
  const journey = Journey.parse(res.journey);
  const events = res.trip.events.map((e, i) => ({ id: `ev_${i + 1}`, label: e.label, at: e.at }));
  expect(validateJourney(journey, { events }).errors).toEqual([]);
  expect(journey.stages.map(roadLegTooLong).filter(Boolean)).toEqual([]);
  return journey;
}

describe('Explore → Phuket, 1–21 February 2027', () => {
  it('flies there (a connecting flight is one stage, "via Kuala Lumpur"), cabs to the hotel, stays, and flies back', async () => {
    gateway = await startFakeGateway({
      places: { hyderabad: P.hyderabad, phuket: P.phuket },
      timetable: [
        // Without coordinates, as on the phone: kept, with the cities' points.
        pointless(fly('6e285', 'IndiGo 6E 285', '2027-02-01', '06:00', '13:00', 16500, P.hyd, P.hkt)),
        fly('ak68', 'AirAsia AK 68 via Kuala Lumpur', '2027-02-01', '07:00', '14:30', 11800, P.hyd, P.hkt),
        fly('fd120', 'Thai AirAsia FD 120 via Bangkok', '2027-02-21', '12:00', '18:00', 12400, P.hkt, P.hyd),
      ],
      stays,
      countries: [{ point: P.phuket, country: 'Thailand' }],
    });
    groqSays({ destination: 'Phuket', startDate: '2027-02-01', endDate: '2027-02-21', returnTrip: { date: '2027-02-21', time: null } });
    const res = await planner().planJourney(gateway.url, 'tok', 't1', 'Phuket from 2027-02-01 to 2027-02-21 and back', ctx);
    const journey = valid(res);

    const kinds = journey.stages.map((s) => s.kind);
    expect(kinds.slice(0, 4)).toEqual(['commute', 'transport', 'commute', 'event']);
    const there = journey.stages[1];
    expect(there.title).toBe('AirAsia AK 68 via Kuala Lumpur');
    expect(there.to).toEqual(P.hkt);
    expect(journey.stages[3].title).toBe('Arrive in Phuket');
    expect(journey.stages.filter((s) => s.kind === 'stay')).toHaveLength(20);
    expect(journey.stages.find((s) => s.kind === 'commute' && s.title === 'Cab to Patong Beach Hotel')).toBeDefined();
    const back = journey.stages.filter((s) => s.kind === 'transport').at(-1)!;
    expect(back).toMatchObject({ title: 'Thai AirAsia FD 120 via Bangkok', from: P.hkt, to: P.hyd });
    expect(journey.stages.at(-1)).toMatchObject({ kind: 'commute', to: P.hyderabad });
    expect(res.warnings).toContain('Check visa requirements for Thailand.');
    expect(res.warnings.some((w) => /coordinates|cab \(about/i.test(w))).toBe(false);
  });

  it('with only flights the backend could not place, the trip still flies (city points) and never takes a 2000 km cab', async () => {
    gateway = await startFakeGateway({
      places: { hyderabad: P.hyderabad, phuket: P.phuket },
      timetable: [pointless(fly('6e285', 'IndiGo 6E 285', '2027-02-01', '06:00', '13:00', 16500, P.hyd, P.hkt))],
      stays,
      countries: [{ point: P.phuket, country: 'Thailand' }],
    });
    groqSays({ destination: 'Phuket', startDate: '2027-02-01', nights: 2 });
    const journey = valid(await planner().planJourney(gateway.url, 'tok', 't1', 'Phuket on 2027-02-01 for 2 nights', ctx));
    const flight = journey.stages.find((s) => s.kind === 'transport')!;
    expect(flight).toMatchObject({ title: 'IndiGo 6E 285', from: P.hyderabad, to: P.phuket });
  });
});

describe('Phuket & Krabi', () => {
  it('a cab between them (well under 300 km) and the flight home from Krabi', async () => {
    gateway = await startFakeGateway({
      places: { hyderabad: P.hyderabad, phuket: P.phuket, krabi: P.krabi },
      timetable: [
        fly('ak68', 'AirAsia AK 68 via Kuala Lumpur', '2027-02-01', '07:00', '14:30', 11800, P.hyd, P.hkt),
        fly('fd140', 'Thai AirAsia FD 140 via Bangkok', '2027-02-05', '12:00', '18:00', 12900, P.kbv, P.hyd),
      ],
      // A stay with no coordinates is where it was searched (near each town), as the fake can't vary hotels by town.
      stays: [{ ...stays[0]!, lat: undefined, lng: undefined }],
      countries: [{ point: P.phuket, country: 'Thailand' }, { point: P.krabi, country: 'Thailand' }],
    });
    groqSays({ destination: 'Phuket', destinations: ['Phuket', 'Krabi'], startDate: '2027-02-01', nights: 4, returnTrip: { date: '2027-02-05', time: null } });
    const res = await planner().planJourney(gateway.url, 'tok', 't1', 'Phuket & Krabi from 2027-02-01, 4 nights, then home', ctx);
    const journey = valid(res);
    expect(journey.stages.filter((s) => s.kind === 'event').map((s) => s.title)).toEqual(['Arrive in Phuket', 'Arrive in Krabi']);
    const hop = journey.stages[journey.stages.findIndex((s) => s.title === 'Arrive in Krabi') - 1];
    expect(hop).toMatchObject({ kind: 'commute', mode: 'cab' });
    expect(journey.stages.filter((s) => s.kind === 'transport').map((s) => s.title)).toEqual(['AirAsia AK 68 via Kuala Lumpur', 'Thai AirAsia FD 140 via Bangkok']);
  });
});
