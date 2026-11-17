/**
 * How the planner picks: scored options (price, waiting, bad hours, travel time), weighted by the
 * saved preferences; daytime returns; side trips to another city; the VALIDATION_FAILED suggestion
 * retry. Real sentences against a fake tool gateway and a fake places provider (no Groq, no paid
 * providers, no network). Every journey must pass the backend's Journey rules.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { groqClient } from '../../src/integrations/groq/groq.client.js';
import { ClaudeToolsClient, ClaudeToolsError, suggestionRetry } from '../../src/integrations/claude/claude-tools.client.js';
import { osmSlot } from '../../src/integrations/maps/osm-http.js';
import { isArrivalAnchor, Journey, MapPoint, MIN_EVENT_BUFFER_MIN, Stage, validateJourney } from '../../src/shared/contracts/journey.js';
import type { Preferences } from '../../src/shared/contracts/preferences.js';
import { GatewayJourneyPlannerService, PlanTripResult } from '../../src/runtime/journey/gateway-journey-planner.service.js';
import { dayShape, isSightseeingStage } from '../../src/runtime/journey/journey-plan-builder.js';
import { asksForNightTravel, pickStay, scoreContext, scoreOption, snackTitle, weightsFor } from '../../src/runtime/journey/option-scoring.js';
import type { SightseeingPlacesProvider } from '../../src/runtime/journey/sightseeing-places.provider.js';
import { card, FakeGateway, km, startFakeGateway, stay } from '../helpers/fake-tool-gateway.js';

const P = {
  hyderabad: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  kacheguda: { name: 'Kacheguda', lat: 17.3893, lng: 78.4992 },
  rgia: { name: 'Rajiv Gandhi International Airport', lat: 17.2403, lng: 78.4294 },
  bengaluru: { name: 'Bengaluru', lat: 12.9768, lng: 77.5901 },
  ksr: { name: 'KSR Bengaluru', lat: 12.9776, lng: 77.5684 },
  kial: { name: 'Kempegowda International Airport', lat: 13.1976, lng: 77.7075 },
  chennai: { name: 'Chennai', lat: 13.0827, lng: 80.2707 },
  maa: { name: 'Chennai International Airport', lat: 12.9941, lng: 80.1709 },
  delhi: { name: 'New Delhi', lat: 28.6139, lng: 77.209 },
  nizamuddin: { name: 'Hazrat Nizamuddin', lat: 28.5887, lng: 77.2533 },
  del: { name: 'Indira Gandhi International Airport', lat: 28.5562, lng: 77.1 },
  agra: { name: 'Agra', lat: 27.1767, lng: 78.0081 },
  agraCantt: { name: 'Agra Cantt', lat: 27.158, lng: 77.989 },
  taj: { name: 'Taj Mahal', lat: 27.1751, lng: 78.0421 },
};

const timetable = [
  // Hyderabad -> Bengaluru, interview 16 Nov 14:00
  card({ id: 't2', mode: 'train', name: '12785 Kacheguda Bengaluru Express', amount: 395, departAt: '2026-11-15T19:05:00+05:30', arriveAt: '2026-11-16T06:10:00+05:30', fromPoint: P.kacheguda, toPoint: P.ksr }),
  card({ id: 'f3', mode: 'flight', name: 'IndiGo 6E 101', amount: 4400, departAt: '2026-11-16T06:00:00+05:30', arriveAt: '2026-11-16T07:15:00+05:30', fromPoint: P.rgia, toPoint: P.kial }),
  card({ id: 'f4', mode: 'flight', name: 'Akasa QP 1402', amount: 2900, departAt: '2026-11-16T11:30:00+05:30', arriveAt: '2026-11-16T12:45:00+05:30', fromPoint: P.rgia, toPoint: P.kial }),
  // Bengaluru -> Hyderabad, 18 Nov: an overnight train (cheap, lands 05:30) and a noon flight
  card({ id: 'f8', mode: 'flight', name: 'IndiGo 6E 6011', amount: 3500, departAt: '2026-11-18T12:00:00+05:30', arriveAt: '2026-11-18T13:15:00+05:30', fromPoint: P.kial, toPoint: P.rgia }),
  card({ id: 't3', mode: 'train', name: '12786 Bengaluru Kacheguda Express', amount: 410, departAt: '2026-11-18T18:20:00+05:30', arriveAt: '2026-11-19T05:30:00+05:30', fromPoint: P.ksr, toPoint: P.kacheguda }),
  // Hyderabad -> Chennai, interview 25 Nov 15:00: cheap at 05:30 with a long wait, or dearer at 11:00
  card({ id: 'c1', mode: 'flight', name: 'IndiGo 6E 501', amount: 2600, departAt: '2026-11-25T05:30:00+05:30', arriveAt: '2026-11-25T06:40:00+05:30', fromPoint: P.rgia, toPoint: P.maa }),
  card({ id: 'c2', mode: 'flight', name: 'Air India AI 543', amount: 4800, departAt: '2026-11-25T11:00:00+05:30', arriveAt: '2026-11-25T12:10:00+05:30', fromPoint: P.rgia, toPoint: P.maa }),
  // Chennai -> Hyderabad, 27 Nov: a red-eye (cheap) or an afternoon flight
  card({ id: 'c3', mode: 'flight', name: 'IndiGo 6E 602', amount: 2100, departAt: '2026-11-27T23:15:00+05:30', arriveAt: '2026-11-28T00:30:00+05:30', fromPoint: P.maa, toPoint: P.rgia }),
  card({ id: 'c4', mode: 'flight', name: 'IndiGo 6E 604', amount: 3900, departAt: '2026-11-27T14:00:00+05:30', arriveAt: '2026-11-27T15:10:00+05:30', fromPoint: P.maa, toPoint: P.rgia }),
  // Hyderabad -> Delhi, 1 Dec
  card({ id: 'd1', mode: 'flight', name: 'IndiGo 6E 2001', amount: 5200, departAt: '2026-12-01T07:00:00+05:30', arriveAt: '2026-12-01T09:15:00+05:30', fromPoint: P.rgia, toPoint: P.del }),
  card({ id: 'd2', mode: 'flight', name: 'Air India AI 2002', amount: 6100, departAt: '2026-12-01T09:30:00+05:30', arriveAt: '2026-12-01T11:45:00+05:30', fromPoint: P.rgia, toPoint: P.del }),
  // Delhi <-> Agra by train, any day the planner asks for (2 Dec here)
  card({ id: 'g1', mode: 'train', name: '12050 Gatimaan Express', travelClass: 'CC', amount: 755, departAt: '2026-12-02T08:10:00+05:30', arriveAt: '2026-12-02T09:50:00+05:30', fromPoint: P.nizamuddin, toPoint: P.agraCantt }),
  card({ id: 'g2', mode: 'train', name: '12049 Gatimaan Express', travelClass: 'CC', amount: 755, departAt: '2026-12-02T17:50:00+05:30', arriveAt: '2026-12-02T19:30:00+05:30', fromPoint: P.agraCantt, toPoint: P.nizamuddin }),
  // Delhi -> Hyderabad, 7 Dec, no time given: 13:00 or a cheaper 22:30
  card({ id: 'd3', mode: 'flight', name: 'Air India AI 540', amount: 5600, departAt: '2026-12-07T13:00:00+05:30', arriveAt: '2026-12-07T15:15:00+05:30', fromPoint: P.del, toPoint: P.rgia }),
  card({ id: 'd4', mode: 'flight', name: 'IndiGo 6E 2010', amount: 3900, departAt: '2026-12-07T22:30:00+05:30', arriveAt: '2026-12-08T00:45:00+05:30', fromPoint: P.del, toPoint: P.rgia }),
];

// Insertion order matters: "Taj Mahal, Agra" must hit the Taj before Agra.
const places: Record<string, MapPoint> = {
  hyderabad: P.hyderabad,
  bangalore: P.bengaluru,
  bengaluru: P.bengaluru,
  chennai: P.chennai,
  'taj mahal': P.taj,
  agra: P.agra,
  delhi: P.delhi,
};

/** Sights by city, placed around whatever point is asked for. */
const SIGHTS: Array<{ near: MapPoint; list: Array<[string, string]> }> = [
  { near: P.agra, list: [['Agra Fort', 'historic=fort'], ['Taj Mahal', 'historic=monument'], ['Mehtab Bagh', 'leisure=garden'], ['Itimad-ud-Daulah', 'historic=monument']] },
  { near: P.delhi, list: [['Red Fort', 'historic=fort'], ['Qutub Minar', 'historic=monument'], ['India Gate', 'historic=memorial'], ['Lotus Temple', 'amenity=place_of_worship'], ["Humayun's Tomb", 'historic=monument']] },
  { near: P.bengaluru, list: [['Lalbagh Botanical Garden', 'leisure=garden'], ['Bangalore Palace', 'historic=palace'], ['Cubbon Park', 'leisure=park'], ['ISKCON Temple', 'amenity=place_of_worship']] },
  { near: P.chennai, list: [['Marina Beach', 'natural=beach'], ['Fort St. George', 'historic=fort'], ['Kapaleeshwarar Temple', 'amenity=place_of_worship'], ['Government Museum', 'tourism=museum']] },
];

const findNear = vi.fn(async (point: MapPoint) => {
  const city = [...SIGHTS].sort((a, b) => km(point, a.near) - km(point, b.near))[0];
  return {
    source: { name: 'openstreetmap_overpass', retrievedAt: '2026-11-14T10:00:00.000Z' },
    places: city.list.map(([name, kind], i) => ({ name, kind, lat: point.lat + 0.01 * (i + 1), lng: point.lng + (i % 2 ? 0.01 : -0.01) })),
  };
});
const sights: SightseeingPlacesProvider = { findNear };

let gateway: FakeGateway;
// A fixed clock before every date these sentences use, so the "never in the past" rules do not age the tests.
const planner = new GatewayJourneyPlannerService(sights, () => new Date("2026-11-10T09:00:00+05:30"));

beforeAll(async () => {
  gateway = await startFakeGateway({
    places,
    timetable,
    // No coordinates: the planner puts the stay where it searched. Three kinds, three prices.
    stays: [
      { ...stay('s1', 'Zostel Backpackers', 900, { lat: 0, lng: 0 }), subtitle: 'Hostel · dorm bed' },
      { ...stay('s2', 'Hotel Central', 3200, { lat: 0, lng: 0 }), subtitle: 'Hotel' },
      { ...stay('s3', 'The Grand Palace Resort', 9800, { lat: 0, lng: 0 }), subtitle: 'Resort' },
    ].map(({ lat: _lat, lng: _lng, ...s }) => s),
    regions: { karnataka: ['Bengaluru', 'Mysuru', 'Hubballi'] },
  });
});
afterAll(async () => gateway.close());
afterEach(() => {
  vi.restoreAllMocks();
  findNear.mockClear();
});

function groqSays(json: unknown) {
  vi.spyOn(groqClient, 'generateText').mockResolvedValueOnce(JSON.stringify(json) as never);
}

async function plan(message: string, preferences: Preferences = {}, origin = 'Hyderabad'): Promise<PlanTripResult> {
  gateway.calls.length = 0;
  return planner.planJourney(gateway.url, 'tok', 'trip_1', message, { trip: { origin, travellers: 1 }, preferences });
}

const ms = (iso: string) => Date.parse(iso);
const clock = (iso: string) => iso.slice(11, 16);

/** Journey rules plus the backward-timing rules this planner promises. */
function expectValid(result: PlanTripResult) {
  const journey = Journey.parse(result.journey);
  if (process.env.DUMP) console.info(journey.stages.map((s) => `${s.startAt.slice(5, 16)} → ${s.endAt.slice(5, 16)}  ${s.kind.padEnd(9)} ${s.id.padEnd(22)} ${s.title} ${s.amount ?? ''}`).join('\n') + '\nwarnings: ' + result.warnings.join(' | '));
  const events = result.trip.events.map((e, i) => ({ id: `ev_${i + 1}`, label: e.label, at: e.at }));
  expect(validateJourney(journey, { events }).errors).toEqual([]);
  const stages = journey.stages;
  stages.forEach((s, i) => {
    expect(s.startAt).toMatch(/\+05:30$/);
    const prev = stages[i - 1];
    if (prev) expect(ms(s.startAt)).toBeGreaterThanOrEqual(ms(prev.endAt));
    if (s.kind === 'event' && !isSightseeingStage(s) && prev) {
      expect(prev.kind).toBe('commute');
      // A plain destination's "Arrive at" is where the traveller arrives, not a deadline with a buffer.
      if (!isArrivalAnchor(s.title)) expect(ms(s.startAt) - ms(prev.endAt)).toBeGreaterThanOrEqual(MIN_EVENT_BUFFER_MIN * 60000);
      else expect(s.startAt).toBe(prev.endAt);
      const before = stages[i - 2];
      if (before?.kind === 'transport') expect(ms(prev.startAt) - ms(before.endAt)).toBeGreaterThanOrEqual(30 * 60000);
    }
  });
  expect(stages.map((s) => s.order)).toEqual(stages.map((_, i) => i + 1));
  expect(new Set(stages.map((s) => s.id)).size).toBe(stages.length);
  // Sightseeing stops are kind 'sightseeing', unlocked, and keep the label; trip events stay fixed and locked.
  for (const s of stages.filter((x) => x.kind === 'event')) {
    if (isSightseeingStage(s)) {
      expect(s.event!.kind).toBe('sightseeing');
      expect(s.locked).toBe(false);
      expect(s.event!.label).toMatch(/^Sightseeing: /);
    } else {
      expect(s.event!.kind).toBe('fixed');
      expect(s.locked).toBe(true);
    }
  }
  return journey;
}

const transports = (s: Stage[]) => s.filter((x) => x.kind === 'transport');

describe('planner picks: sentences', () => {
  it('Delhi on Dec 1, back to Hyderabad Dec 7, a day trip to Agra for the Taj Mahal in between', async () => {
    groqSays({
      title: 'Hyderabad → Delhi',
      origin: 'Hyderabad',
      destination: 'Delhi',
      travellers: 1,
      startDate: '2026-12-01',
      endDate: '2026-12-07',
      isLeisure: true,
      events: [],
      returnTrip: { date: '2026-12-07', time: null },
      sideTrips: [{ place: 'Agra', date: null, sights: ['Taj Mahal'] }],
      nightTravel: false,
    });
    const result = await plan(
      'I want to go to Delhi on December 1st and come back to Hyderabad on December 7th and in between I want to revisit Agra and see the Taj Mahal',
    );
    const journey = expectValid(result);
    const s = journey.stages;
    const t = transports(s);

    // There: a flight on Dec 1. Agra on Dec 2, the first full free day: train there and back the same day.
    expect(t[0].startAt.startsWith('2026-12-01')).toBe(true);
    expect(t[0].to!.name).toBe('Indira Gandhi International Airport');
    const toAgra = t.find((x) => x.title === '12050 Gatimaan Express')!;
    const fromAgra = t.find((x) => x.title === '12049 Gatimaan Express')!;
    expect(toAgra.startAt).toBe('2026-12-02T08:10:00+05:30');
    expect(fromAgra.startAt).toBe('2026-12-02T17:50:00+05:30');

    // Sightseeing in Agra between the two trains, the Taj Mahal first.
    const agraVisits = s.filter((x) => isSightseeingStage(x) && ms(x.startAt) > ms(toAgra.endAt) && ms(x.endAt) < ms(fromAgra.startAt));
    expect(agraVisits[0].title).toBe('Taj Mahal');
    expect(agraVisits.length).toBeGreaterThanOrEqual(2);
    expect(agraVisits.every((v) => km(v.event!.place, P.agra) < 25)).toBe(true);

    // The night before the day trip ends when the traveller leaves for the station, not at 09:30.
    const stayBefore = s[s.indexOf(toAgra) - 2];
    expect(stayBefore.kind).toBe('stay');
    expect(stayBefore.endAt).toBe(s[s.indexOf(toAgra) - 1].startAt);

    // Delhi sightseeing on other free days too, near Delhi.
    const delhiVisits = s.filter((x) => isSightseeingStage(x) && km(x.event!.place, P.delhi) < 25);
    expect(delhiVisits.length).toBeGreaterThanOrEqual(1);
    expect(delhiVisits.every((v) => !v.startAt.startsWith('2026-12-02'))).toBe(true);

    // Home on Dec 7 with no time given: the 13:00 flight, not the cheaper 22:30 one.
    const home = t.at(-1)!;
    expect(home.title).toBe('Air India AI 540');
    expect(s.at(-1)!.id).toBe('ret-home');
    // Every night is in Delhi.
    expect(s.filter((x) => x.kind === 'stay').every((x) => km(x.to!, P.delhi) < 25)).toBe(true);
  });

  it('Bangalore visa interview 16 Nov 2 PM, see places in between, back on the 18th', async () => {
    const says = () =>
      groqSays({
        title: 'Hyderabad → Bangalore',
        origin: 'Hyderabad',
        travellers: 1,
        isLeisure: false,
        events: [{ label: 'Visa interview', date: '2026-11-16', time: '14:00', placeText: 'Bangalore' }],
        returnTrip: { date: '2026-11-18', time: null },
        sideTrips: [],
        nightTravel: false,
      });
    const sentence =
      'I want to go to Bangalore for a visa interview on 16th of November at 2pm and return back to Hyderabad on 18th. In between I can also see some places nearby Bangalore.';

    says();
    const result = await plan(sentence);
    const s = expectValid(result).stages;
    expect(transports(s)[0].title).toBe('IndiGo 6E 101'); // the cheaper 11:30 lands too late
    expect(s.find((x) => x.id === 'e1-event')!.startAt).toBe('2026-11-16T14:00:00+05:30');
    expect(s.filter((x) => x.kind === 'stay')).toHaveLength(2);
    const visits = s.filter(isSightseeingStage);
    expect(visits.length).toBeGreaterThanOrEqual(1);
    expect(visits.length).toBeLessThanOrEqual(3);
    expect(visits.every((v) => v.startAt.startsWith('2026-11-17'))).toBe(true);
    // No time given for the return: a daytime departure on the 18th.
    const back = transports(s).at(-1)!;
    expect(back.startAt.startsWith('2026-11-18')).toBe(true);
    expect(Number(clock(back.startAt).slice(0, 2))).toBeGreaterThanOrEqual(8);
    expect(Number(clock(back.startAt).slice(0, 2))).toBeLessThan(20);

    // Comfort: the 12:00 flight home rather than the overnight train that lands at 05:30.
    says();
    const comfy = expectValid(await plan(sentence, { budgetStyle: 'comfort' })).stages;
    expect(transports(comfy).at(-1)!.title).toBe('IndiGo 6E 6011');
    expect(back.title).toBe('12786 Bengaluru Kacheguda Express');
  });
});

describe('planner picks: personalization', () => {
  const chennaiSays = () =>
    groqSays({
      title: 'Hyderabad → Chennai',
      origin: 'Hyderabad',
      travellers: 1,
      events: [{ label: 'Job interview', date: '2026-11-25', time: '15:00', placeText: 'Chennai' }],
      returnTrip: { date: '2026-11-27', time: null },
      sideTrips: [],
      nightTravel: false,
    });
  const sentence = 'Job interview in Chennai on 25 Nov at 3 PM, back home on the 27th';

  it('the same sentence with budget vs comfort preferences gives different picks', async () => {
    chennaiSays();
    const budget = await plan(sentence, { budgetStyle: 'budget', pace: 'PACKED', stay: ['hostel'] });
    chennaiSays();
    const comfort = await plan(sentence, { budgetStyle: 'comfort', pace: 'RELAXED', travelsWith: ['family'] });
    const b = expectValid(budget).stages;
    const c = expectValid(comfort).stages;

    // Budget: the cheap 05:30 flight, waiting in Chennai. Comfort: 11:00, no dawn start, short wait.
    expect(transports(b)[0].title).toBe('IndiGo 6E 501');
    expect(transports(c)[0].title).toBe('Air India AI 543');
    // Stays: the hostel for budget; comfort skips the cheapest for the middle of the range.
    expect(b.find((x) => x.kind === 'stay')!.title).toBe('Zostel Backpackers');
    expect(c.find((x) => x.kind === 'stay')!.title).toBe('Hotel Central');
    // Pace: up to 4 stops on the free day when packed, at most 2 when relaxed with family.
    const bv = b.filter(isSightseeingStage);
    const cv = c.filter(isSightseeingStage);
    expect(bv.length).toBeGreaterThan(cv.length);
    expect(cv.length).toBeLessThanOrEqual(2);
    expect(cv.every((v) => v.durationMin === 120)).toBe(true);
    // Home with no time given: both skip the 23:15 red-eye for the 14:00 flight.
    expect(transports(b).at(-1)!.title).toBe('IndiGo 6E 604');
    expect(transports(c).at(-1)!.title).toBe('IndiGo 6E 604');
    expect(comfort.journey.totals.perPerson!).toBeGreaterThan(budget.journey.totals.perPerson!);
  });

  it('interests rank the places, diet names the snack break, and the saved home city is the start', async () => {
    groqSays({
      title: 'Hyderabad → Bangalore',
      origin: null,
      travellers: 1,
      events: [{ label: 'Visa interview', date: '2026-11-16', time: '14:00', placeText: 'Bangalore' }],
      returnTrip: { date: '2026-11-18', time: null },
      sideTrips: [],
    });
    const result = await plan(
      'Visa interview in Bangalore on 16 Nov 2 PM, back on the 18th',
      { interests: ['spiritual'], diet: 'veg', homeCity: P.hyderabad, trainClass: 'SL', transport: { preferred: ['train'], avoid: [] } },
      '',
    );
    const s = expectValid(result).stages;
    expect(findNear.mock.calls[0][1]).toMatchObject({ interests: ['spiritual'] });
    expect(s.filter(isSightseeingStage)[0].title).toBe('ISKCON Temple');
    // The saved preferred mode (train) is searched first, asking for the saved class (SL).
    const searched = gateway.calls.filter((c) => c.tool === 'search_transport').map((c) => c.body.mode);
    expect(searched[0]).toBe('train');
    expect(gateway.calls.find((c) => c.tool === 'search_transport' && c.body.mode === 'train')!.body.travelClass).toBe('SL');
    expect(gateway.calls[0].body.from).toEqual(P.hyderabad);
    expect(snackTitle({ diet: 'veg' })).toBe('Snack break (veg)');
  });
});

describe('planner picks: VALIDATION_FAILED suggestions', () => {
  it('retries once with the first suggestion and says so', async () => {
    groqSays({
      title: 'Hyderabad → Karnataka',
      origin: 'Hyderabad',
      travellers: 1,
      events: [{ label: 'Visa interview', date: '2026-11-16', time: '14:00', placeText: 'Karnataka' }],
      returnTrip: null,
      sideTrips: [],
    });
    const result = await plan('Visa interview in Karnataka on 16 Nov at 2 PM');
    const journey = expectValid(result);
    const commutes = gateway.calls.filter((c) => c.tool === 'estimate_commute');
    expect(commutes[0].body.to).toBe('Karnataka');
    expect(commutes[1].body.to).toBe('Bengaluru');
    expect(journey.stages.find((x) => x.id === 'e1-event')!.event!.place.name).toBe('Bengaluru');
    expect(result.warnings).toContain("Could not use 'Karnataka' as a place, so I planned with Bengaluru, the first place the search suggested.");
  });

  it('only retries a text field the error names, and only when there is a suggestion', () => {
    const err = (details: unknown, code = 'VALIDATION_FAILED') => new ClaudeToolsError('x', 'RESPONSE_ERROR', 400, code, details);
    const body = { tripId: 't', from: 'Hyderabad', to: 'Karnataka' };
    expect(suggestionRetry(err({ field: 'to', suggestions: ['Bengaluru', 'Mysuru'] }), body)).toEqual({ field: 'to', from: 'Karnataka', to: 'Bengaluru' });
    expect(suggestionRetry(err({ field: 'to', value: 'Atlantis' }), body)).toBeNull();
    expect(suggestionRetry(err({ field: 'to', suggestions: [] }), body)).toBeNull();
    expect(suggestionRetry(err({ field: 'to', suggestions: ['Bengaluru'] }, 'NOT_FOUND'), body)).toBeNull();
    expect(suggestionRetry(err({ field: 'near', suggestions: ['Bengaluru'] }), { near: { name: 'x', lat: 1, lng: 2 } })).toBeNull();
  });

  it('gives up after one retry', async () => {
    const client = new ClaudeToolsClient({ baseUrl: gateway.url, token: 't' });
    gateway.calls.length = 0;
    // The fake never knows "Atlantis": a plain 400, no suggestions, no retry.
    await expect(client.estimateCommute({ tripId: 't', from: 'Hyderabad', to: 'Atlantis', mode: 'cab' })).rejects.toBeInstanceOf(ClaudeToolsError);
    expect(gateway.calls).toHaveLength(1);
  });
});

describe('planner picks: scoring and preferences (units)', () => {
  const at = (hhmm: string, day = '2026-11-25') => `${day}T${hhmm}:00+05:30`;
  const option = (dep: string, arr: string, price: number, waitMin: number | null = 90) => ({
    mode: 'flight' as const,
    price,
    departAt: at(dep),
    arriveAt: at(arr),
    travelMin: 120,
    waitMin,
  });

  it('penalises waiting beyond 60-120 min and travel between 23:00 and 06:00, unless asked for', () => {
    const ctx = scoreContext({});
    expect(scoreOption(option('09:00', '10:00', 3000, 90), ctx).parts.wait).toBe(0);
    expect(scoreOption(option('09:00', '10:00', 3000, 240), ctx).parts.wait).toBe(2 * weightsFor({}).waitPerHour);
    expect(scoreOption(option('05:30', '06:40', 3000), ctx).parts.badHours).toBe(weightsFor({}).badHour);
    expect(scoreOption(option('06:00', '07:00', 3000), ctx).parts.badHours).toBe(0);
    expect(scoreOption(option('05:30', '06:40', 3000), scoreContext({}, { nightOk: true })).parts.badHours).toBe(0);
    expect(asksForNightTravel('book me an overnight train to Chennai')).toBe(true);
    expect(asksForNightTravel('train to Chennai on 25 Nov')).toBe(false);
  });

  it('budget weighs price most, comfort weighs time and hours most', () => {
    const cheapDawn = option('05:30', '06:40', 2600, 400);
    const dearer = option('11:00', '12:10', 4800, 70);
    const pick = (p: Preferences) => (scoreOption(cheapDawn, scoreContext(p)).total < scoreOption(dearer, scoreContext(p)).total ? 'cheap' : 'dear');
    expect(pick({ budgetStyle: 'budget' })).toBe('cheap');
    expect(pick({ budgetStyle: 'comfort' })).toBe('dear');
    expect(weightsFor({ travelsWith: ['family'] }).badHour).toBeGreaterThan(weightsFor({}).badHour);
  });

  it('a return with no time prefers daytime departures', () => {
    const ctx = scoreContext({}, { daytime: true });
    expect(scoreOption(option('13:00', '15:15', 5600, null), ctx).total).toBeLessThan(scoreOption(option('22:30', '23:59', 3900, null), ctx).total);
  });

  it('stay, pace and family preferences', () => {
    const stays = [
      { name: 'Zostel', subtitle: 'Hostel', amount: 900 },
      { name: 'Hotel Central', subtitle: 'Hotel', amount: 3200 },
      { name: 'Grand Resort', subtitle: 'Resort', amount: 9800 },
    ];
    expect(pickStay(stays, {})!.name).toBe('Zostel');
    expect(pickStay(stays, { stay: ['premium'] })!.name).toBe('Grand Resort');
    expect(pickStay(stays, { stay: ['budget_hotel'] })!.name).toBe('Hotel Central');
    expect(pickStay(stays, { budgetStyle: 'comfort' })!.name).toBe('Hotel Central');
    expect(dayShape({ pace: 'PACKED' }).maxVisits).toBe(4);
    expect(dayShape({ pace: 'RELAXED' }).maxVisits).toBe(2);
    expect(dayShape({ pace: 'PACKED', travelsWith: ['family'] }).maxVisits).toBe(2);
  });

  it('OSM calls to one host start at least the interval apart', async () => {
    const t0 = Date.now();
    await Promise.all([osmSlot('osm.test', 40), osmSlot('osm.test', 40), osmSlot('osm.test', 40)]);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(75);
  });
});
