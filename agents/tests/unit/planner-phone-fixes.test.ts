/**
 * Phone-test bugs: a hill station with no airport or station (Kodaikanal) goes through the nearest hub plus a cab; the
 * origin keeps the city's name; a country ("Vietnam") is narrowed by the hotel or asked about, never a 5905 km cab; no
 * road leg over 300 km; real stage names ("Arrive in Kodaikanal"); free days instead of dev warnings; commute
 * alternatives and own-way removal. Fake tool gateway, fake places, mocked Groq, fixed clock: no live calls.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { groqClient } from '../../src/integrations/groq/groq.client.js';
import { FREE_DAY_NOTE, Journey, MapPoint, roadLegTooLong, validateJourney } from '../../src/shared/contracts/journey.js';
import type { StayResult } from '../../src/shared/contracts/tools.js';
import { GatewayJourneyPlannerService, PlannerError, PlanTripResult } from '../../src/runtime/journey/gateway-journey-planner.service.js';
import { commuteAlternatives } from '../../src/runtime/journey/commute-alternatives.js';
import type { SightseeingPlacesProvider } from '../../src/runtime/journey/sightseeing-places.provider.js';
import { card, FakeGateway, FakeGatewayOptions, startFakeGateway } from '../helpers/fake-tool-gateway.js';

const P = {
  hyderabad: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  charminar: { name: 'Charminar', lat: 17.3616, lng: 78.4747 },
  secunderabad: { name: 'Secunderabad Jn', lat: 17.4344, lng: 78.5013 },
  rgia: { name: 'Rajiv Gandhi International Airport', lat: 17.2403, lng: 78.4294 },
  kodai: { name: 'Kodaikanal', lat: 10.2381, lng: 77.4892 },
  ixm: { name: 'Madurai Airport', lat: 9.8345, lng: 78.0934 },
  kodaiRoad: { name: 'Kodai Road', lat: 10.1768, lng: 77.8826 },
  hanoi: { name: 'Hanoi', lat: 21.0285, lng: 105.8542 },
  hoian: { name: 'Hoi An', lat: 15.8801, lng: 108.338 },
  signature: { name: 'The Signature Hoi An', lat: 15.877, lng: 108.33 },
  dad: { name: 'Da Nang International Airport', lat: 16.0439, lng: 108.1994 },
  goa: { name: 'Goa', lat: 15.4, lng: 73.9 },
  goi: { name: 'Goa International Airport', lat: 15.3808, lng: 73.8314 },
};
const DAY = '2026-12-05';
const at = (hhmm: string, day = DAY) => `${day}T${hhmm}:00+05:30`;
const anyStay: StayResult = { id: 'st', name: 'Lakeview Inn', subtitle: 'Hotel', amount: 3000, nights: 1, totalAmount: 3000, valueState: 'quote' };
const noSights: SightseeingPlacesProvider = { findNear: vi.fn(async () => ({ source: { name: 'openstreetmap_overpass', retrievedAt: '2026-11-14T10:00:00.000Z' }, places: [] })) };

const planner = () => new GatewayJourneyPlannerService(noSights, () => new Date('2026-11-20T09:00:00+05:30'));
const groqSays = (body: Record<string, unknown>) =>
  vi.spyOn(groqClient, 'generateText').mockResolvedValue(JSON.stringify({ title: '', origin: 'Hyderabad', travellers: 1, isLeisure: true, events: [], returnTrip: null, sideTrips: [], nightTravel: false, destinations: [], nights: null, stay: null, startDate: DAY, ...body }) as never);
const ctx = (extra: Record<string, unknown> = {}) => ({ trip: { id: 't1', title: 'New trip', origin: 'Hyderabad', travellers: 1 }, preferences: {}, travellers: 1, ...extra });

let gateway: FakeGateway;
async function world(opts: Partial<FakeGatewayOptions>) {
  gateway = await startFakeGateway({
    places: { hyderabad: P.hyderabad, kodaikanal: P.kodai, goa: P.goa, 'signature hoi an': P.signature, 'hoi an': P.hoian },
    timetable: [],
    stays: [anyStay],
    accessHubs: [{ town: P.kodai, flight: P.ixm, train: P.kodaiRoad }, { town: P.hoian, flight: P.dad }],
    countryHubs: { vietnam: { hub: P.hanoi, options: ['Hanoi', 'Ho Chi Minh City', 'Da Nang'] } },
    cities: { 'signature hoi an': 'Hoi An', kodaikanal: 'Kodaikanal' },
    countries: [{ point: P.hoian, country: 'Vietnam' }, { point: P.hanoi, country: 'Vietnam' }],
    ...opts,
  });
}
afterEach(async () => {
  vi.restoreAllMocks();
  await gateway?.close();
});

function valid(res: PlanTripResult) {
  const journey = Journey.parse(res.journey);
  const events = res.trip.events.map((e, i) => ({ id: `ev_${i + 1}`, label: e.label, at: e.at }));
  expect(validateJourney(journey, { events }).errors).toEqual([]);
  // Never a road leg over 300 km or 6 h.
  expect(journey.stages.map(roadLegTooLong).filter(Boolean)).toEqual([]);
  return journey;
}

const flightTo = (to: MapPoint, from: MapPoint = P.rgia, dep = '10:00', arr = '12:00') =>
  card({ id: 'f1', mode: 'flight', name: 'IndiGo 6E 501', amount: 5200, departAt: at(dep), arriveAt: at(arr), fromPoint: from, toPoint: to });

describe('1. a hill station with no airport or station: Hyderabad → Kodaikanal', () => {
  it('a plain destination is a soft goal (never the old "No option … by 13:30") and flies to Madurai, then a cab to Kodaikanal', async () => {
    await world({ timetable: [flightTo(P.ixm)] });
    groqSays({ destination: 'Kodaikanal' });
    const steps: string[] = [];
    const res = await planner().planJourney(gateway.url, 'tok', 't1', 'Kodaikanal trip on 5 December, budget 50k', ctx(), async (_s, m) => void steps.push(m ?? ''));
    const journey = valid(res);
    expect(journey.stages.map((s) => [s.kind, s.title])).toEqual([
      ['commute', 'Cab to Rajiv Gandhi International Airport'],
      ['transport', 'IndiGo 6E 501'],
      ['commute', 'Cab to Kodaikanal'],
      ['event', 'Arrive in Kodaikanal'],
    ]);
    expect(res.trip.events[0]).toMatchObject({ label: 'Arrive in Kodaikanal', placeText: 'Kodaikanal' });
    // No search for a past date, and progress names the place once.
    expect(gateway.calls.filter((c) => c.tool === 'search_transport').every((c) => c.body.date >= '2026-11-20')).toBe(true);
    expect(steps).toContain('Planning how to reach Kodaikanal');
    expect(steps.some((m) => /Arrive (at|in) Kodaikanal in Kodaikanal/.test(m))).toBe(false);
  });

  it('by train when that is the option: to Kodai Road, then a cab', async () => {
    await world({
      timetable: [card({ id: 't1', mode: 'train', name: '12637 Pandian Express', amount: 900, departAt: at('05:00'), arriveAt: at('13:00'), fromPoint: P.secunderabad, toPoint: P.kodaiRoad })],
    });
    groqSays({ destination: 'Kodaikanal' });
    const journey = valid(await planner().planJourney(gateway.url, 'tok', 't1', 'Kodaikanal on 5 December', ctx()));
    expect(journey.stages.map((s) => s.title)).toEqual(['Cab to Secunderabad Jn', '12637 Pandian Express', 'Cab to Kodaikanal', 'Arrive in Kodaikanal']);
  });

  it('with nothing to the hub, it fails with a clear reason and never a cab of over 300 km', async () => {
    await world({});
    groqSays({ destination: 'Kodaikanal' });
    const run = planner().planJourney(gateway.url, 'tok', 't1', 'Kodaikanal on 5 December', ctx());
    await expect(run).rejects.toBeInstanceOf(PlannerError);
    await expect(run).rejects.toThrow(/too far to go by cab \(over 300 km\)/);
  });
});

describe('2. the origin is the city, never a landmark the geocoder named the point after', () => {
  it('home "Hyderabad" resolved to a point named Charminar is still Hyderabad', async () => {
    await world({ timetable: [flightTo(P.ixm)], places: { hyderabad: P.charminar, kodaikanal: P.kodai } });
    groqSays({ destination: 'Kodaikanal' });
    const res = await planner().planJourney(gateway.url, 'tok', 't1', 'Kodaikanal on 5 December', ctx());
    const journey = valid(res);
    expect(journey.stages[0].from!.name).toBe('Hyderabad');
    expect(journey.title.startsWith('Charminar')).toBe(false);
  });
});

describe('3. a country as the destination', () => {
  it('"Vietnam" with nothing to narrow it asks which city, with the country\'s arrival cities', async () => {
    await world({});
    groqSays({ destination: 'Vietnam' });
    const run = planner().planJourney(gateway.url, 'tok', 't1', 'Vietnam trip on 5 December', ctx());
    await expect(run).rejects.toMatchObject({ kind: 'needs_input', message: 'Which city in Vietnam?', suggestions: ['Hanoi', 'Ho Chi Minh City', 'Da Nang'] });
    expect(gateway.calls.some((c) => c.tool === 'search_transport')).toBe(false);
  });

  it('with The Signature Hoi An: flies to Da Nang, a short cab to the hotel, "Arrive in Hoi An", stays searched near Hoi An', async () => {
    await world({ timetable: [flightTo(P.dad, P.rgia, '06:00', '13:00')] });
    groqSays({ destination: 'Vietnam', stay: 'The Signature Hoi An', nights: 2 });
    const res = await planner().planJourney(gateway.url, 'tok', 't1', 'Vietnam trip on 5 December, staying at The Signature Hoi An', ctx());
    const journey = valid(res);
    expect(journey.stages.slice(0, 4).map((s) => s.title)).toEqual(['Cab to Rajiv Gandhi International Airport', 'IndiGo 6E 501', 'Cab to The Signature Hoi An', 'Arrive in Hoi An']);
    expect(JSON.stringify(journey.stages.map((s) => s.title))).not.toMatch(/Vietnam/);
    const stays = gateway.calls.filter((c) => c.tool === 'search_stays');
    expect(stays.length).toBeGreaterThan(0);
    for (const s of stays) expect(Math.abs(s.body.near.lat - P.hoian.lat)).toBeLessThan(0.5);
    expect(journey.warnings).toContain('Check visa requirements for Vietnam.');
  });

  it('with no flight there, the plan fails clearly: no 5905 km "Cab to Vietnam"', async () => {
    await world({});
    groqSays({ destination: 'Vietnam', stay: 'The Signature Hoi An' });
    await expect(planner().planJourney(gateway.url, 'tok', 't1', 'Vietnam on 5 December, The Signature Hoi An', ctx())).rejects.toThrow(/No train or flight .* too far to go by cab/);
  });
});

describe('5. free days are days, not warnings', () => {
  it('a day with no sightseeing is a free day; the dev note is not in warnings', async () => {
    await world({ timetable: [card({ id: 'g', mode: 'flight', name: 'IndiGo 6E 9', amount: 4000, departAt: at('10:00'), arriveAt: at('11:30'), fromPoint: P.rgia, toPoint: P.goi })] });
    groqSays({ destination: 'Goa', nights: 3 });
    const res = await planner().planJourney(gateway.url, 'tok', 't1', 'Goa for 3 nights from 5 December', ctx());
    valid(res);
    expect(res.journey.freeDays).toEqual([
      { date: '2026-12-06', place: 'Goa', note: FREE_DAY_NOTE },
      { date: '2026-12-07', place: 'Goa', note: FREE_DAY_NOTE },
    ]);
    expect(res.warnings.some((w) => /left free|sightseeing/i.test(w))).toBe(false);
    expect(res.notes.some((n) => /left free/.test(n))).toBe(true);
  });
});

describe('6–7. commute stages: alternatives and remove', () => {
  async function trainPlan() {
    await world({
      timetable: [card({ id: 't1', mode: 'train', name: '12637 Pandian Express', amount: 900, departAt: at('05:00'), arriveAt: at('13:00'), fromPoint: P.secunderabad, toPoint: P.kodaiRoad })],
    });
    groqSays({ destination: 'Kodaikanal' });
    return valid(await planner().planJourney(gateway.url, 'tok', 't1', 'Kodaikanal on 5 December', ctx()));
  }

  it('every commute says whether "Find alternative" can offer anything', async () => {
    const journey = await trainPlan();
    const [toStation, , toTown] = journey.stages;
    // 6 km across Hyderabad: an auto or the metro. 60 km by road from Kodai Road: nothing but the cab.
    expect(toStation.alternativesAvailable).toBe(true);
    expect(commuteAlternatives(toStation)).toEqual(['auto', 'metro']);
    expect(toTown.alternativesAvailable).toBe(false);
    // An airport transfer outside the metro's reach: flagged false.
    expect(commuteAlternatives({ kind: 'commute', mode: 'cab', from: P.hyderabad, to: P.rgia })).toEqual([]);
  });

  it('the station cab gets a real alternative that arrives at the same time; "cheaper" and "faster" stay honest', async () => {
    const journey = await trainPlan();
    const cab = journey.stages[0];
    const res = await planner().replanJourney(gateway.url, 'tok', 't1', journey, { stageId: cab.id, action: 'alternative' });
    const alt = res.journey.stages[0];
    expect(alt).toMatchObject({ id: `${cab.id}-alt`, kind: 'commute', endAt: cab.endAt });
    expect(['auto', 'metro']).toContain(alt.mode);
    expect(alt.title).toMatch(/^(Auto|Metro) to Secunderabad Jn$/);
    expect(res.journey.stages.slice(1)).toEqual(journey.stages.slice(1).map((s) => expect.objectContaining({ id: s.id, startAt: s.startAt })));
    // The fake prices every mode like the cab and times it the same: nothing is cheaper or faster.
    await expect(planner().replanJourney(gateway.url, 'tok', 't1', journey, { stageId: cab.id, action: 'alternative', hint: 'cheaper' })).rejects.toThrow(/No cheaper option/);
    await expect(planner().replanJourney(gateway.url, 'tok', 't1', journey, { stageId: cab.id, action: 'alternative', hint: 'faster' })).rejects.toThrow(/No faster option/);
  });

  it('a flagged cab says there is no other way instead of returning itself unchanged', async () => {
    const journey = await trainPlan();
    const run = planner().replanJourney(gateway.url, 'tok', 't1', journey, { stageId: journey.stages[2].id, action: 'alternative' });
    await expect(run).rejects.toMatchObject({ kind: 'failed', alert: `There's no other way to do ${journey.stages[2].title}, so it stays in your plan.` });
  });

  it('removing a cab keeps the leg as the traveller\'s own way: ownWay true, amount 0, same mode, times and places', async () => {
    const journey = await trainPlan();
    const cab = journey.stages[0];
    const res = await planner().replanJourney(gateway.url, 'tok', 't1', journey, { stageId: cab.id, action: 'remove' });
    const own = res.journey.stages[0];
    expect(own).toMatchObject({ id: `${cab.id}-own`, kind: 'commute', mode: 'cab', ownWay: true, amount: 0, startAt: cab.startAt, endAt: cab.endAt, from: cab.from, to: cab.to, title: 'Your own way to Secunderabad Jn' });
    expect(own.alternativesAvailable).toBe(true);
    expect(res.journey.totals.perPerson).toBe(journey.totals.perPerson! - cab.amount!);
    expect(Journey.safeParse(res.journey).success).toBe(true);
  });
});
