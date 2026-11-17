/**
 * Planner fixes: a missing date is asked for (not taken from a draft trip's default), a plain destination is a soft
 * arrival goal, nothing is planned in the past, trips abroad fly (and split their nights), and a cloned trip keeps the
 * source trip's mode per leg. Fake tool gateway, fake places, mocked Groq, fixed clock: no live calls.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { groqClient } from '../../src/integrations/groq/groq.client.js';
import { Journey, MapPoint, validateJourney } from '../../src/shared/contracts/journey.js';
import type { StayResult } from '../../src/shared/contracts/tools.js';
import { GatewayJourneyPlannerService, PlannerError, PlanTripResult, splitNights, userStartDate } from '../../src/runtime/journey/gateway-journey-planner.service.js';
import { resolveCalendarDate, resolveDatePhrase, resolveRelativeDate } from '../../src/runtime/journey/date-phrases.js';
import { scoreContext, scoreOption } from '../../src/runtime/journey/option-scoring.js';
import type { SightseeingPlacesProvider } from '../../src/runtime/journey/sightseeing-places.provider.js';
import { card, FakeGateway, km, startFakeGateway } from '../helpers/fake-tool-gateway.js';

const P = {
  hyderabad: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  secunderabad: { name: 'Secunderabad Jn', lat: 17.4344, lng: 78.5013 },
  rgia: { name: 'Rajiv Gandhi International Airport', lat: 17.2403, lng: 78.4294 },
  goa: { name: 'Goa', lat: 15.4, lng: 73.9 },
  goi: { name: 'Goa International Airport', lat: 15.3808, lng: 73.8314 },
  chennai: { name: 'Chennai', lat: 13.0827, lng: 80.2707 },
  central: { name: 'Chennai Central', lat: 13.0827, lng: 80.2757 },
  maa: { name: 'Chennai International Airport', lat: 12.9941, lng: 80.1709 },
  phuket: { name: 'Phuket', lat: 7.8804, lng: 98.3923 },
  hkt: { name: 'Phuket International Airport', lat: 8.1132, lng: 98.3169 },
  krabi: { name: 'Krabi', lat: 8.0863, lng: 98.9063 },
};
const places: Record<string, MapPoint> = { hyderabad: P.hyderabad, goa: P.goa, chennai: P.chennai, phuket: P.phuket, krabi: P.krabi };

const flight = (id: string, departAt: string, arriveAt: string, amount: number, from: MapPoint = P.rgia, to: MapPoint = P.goi) =>
  card({ id, mode: 'flight', name: `IndiGo 6E ${id}`, amount, departAt, arriveAt, fromPoint: from, toPoint: to });
/** A stay with no coordinates: it is where the search was (near). */
const anyStay: StayResult = { id: 'st', name: 'Seaside Inn', subtitle: 'Hotel', amount: 3000, nights: 1, totalAmount: 3000, valueState: 'quote' };

const sights: SightseeingPlacesProvider = {
  findNear: vi.fn(async (point: MapPoint) => ({
    source: { name: 'openstreetmap_overpass', retrievedAt: '2026-11-14T10:00:00.000Z' },
    places: ['Old Fort', 'Sea Museum'].map((name, i) => ({ name: `${name} ${point.name}`, kind: 'historic=monument', lat: point.lat + 0.01 * (i + 1), lng: point.lng })),
  })),
};

const planner = (now: string) => new GatewayJourneyPlannerService(sights, () => new Date(now));
const groqSays = (body: Record<string, unknown>) =>
  vi.spyOn(groqClient, 'generateText').mockResolvedValue(JSON.stringify({ title: '', origin: 'Hyderabad', travellers: 1, isLeisure: true, events: [], returnTrip: null, sideTrips: [], nightTravel: false, destinations: [], nights: null, ...body }) as never);
const ctx = (trip: Record<string, unknown> = {}) => ({ trip: { id: 't1', title: 'New trip', origin: 'Hyderabad', travellers: 1, ...trip }, originPoint: P.hyderabad, preferences: {}, travellers: 1 });

function valid(res: PlanTripResult) {
  const journey = Journey.parse(res.journey);
  const events = res.trip.events.map((e, i) => ({ id: `ev_${i + 1}`, label: e.label, at: e.at }));
  expect(validateJourney(journey, { events }).errors).toEqual([]);
  return journey;
}

let gateway: FakeGateway;
async function world(timetable: ReturnType<typeof card>[]) {
  gateway = await startFakeGateway({
    places,
    timetable,
    stays: [anyStay],
    countries: [{ point: P.phuket, country: 'Thailand' }, { point: P.krabi, country: 'Thailand' }],
  });
}
afterEach(async () => {
  vi.restoreAllMocks();
  await gateway?.close();
});

describe('1. a trip with no date', () => {
  beforeAll(() => undefined);

  it('asks "When do you want to go to Goa?" with one-tap answers, not the draft trip\'s default date', async () => {
    await world([]);
    groqSays({ destination: 'Goa', startDate: null });
    const run = planner('2026-11-20T09:00:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Plan a trip to Goa', ctx({ status: 'draft', startDate: '2026-11-20', datesSet: false }));
    await expect(run).rejects.toBeInstanceOf(PlannerError);
    await expect(run).rejects.toMatchObject({ kind: 'needs_input', message: 'When do you want to go to Goa?', suggestions: ['Tomorrow', 'This weekend'] });
    expect(gateway.calls).toEqual([]);
  });

  it('a start date the traveller set is used', async () => {
    await world([flight('1', '2026-12-05T10:00:00+05:30', '2026-12-05T11:30:00+05:30', 4000)]);
    groqSays({ destination: 'Goa', startDate: null });
    const res = await planner('2026-11-20T09:00:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Plan a trip to Goa', ctx({ status: 'planning', startDate: '2026-12-05', datesSet: true }));
    expect(res.trip.events[0].at.slice(0, 10)).toBe('2026-12-05');
  });

  it('userStartDate: only dates the traveller set (datesSet, else any trip that is not a draft)', () => {
    expect(userStartDate({ startDate: '2026-12-05', datesSet: false })).toBeNull();
    expect(userStartDate({ startDate: '2026-12-05', status: 'draft' })).toBeNull();
    expect(userStartDate({ startDate: '2026-12-05', status: 'planning' })).toBe('2026-12-05');
    expect(userStartDate({ startDate: '2026-12-05', datesSet: true, status: 'draft' })).toBe('2026-12-05');
    expect(userStartDate({ status: 'planning' })).toBeNull();
  });

  it('the answer "Tomorrow" sent with the request it answers is read in IST', async () => {
    await world([flight('1', '2026-11-21T10:00:00+05:30', '2026-11-21T11:30:00+05:30', 4000)]);
    groqSays({ destination: 'Goa', startDate: null });
    const res = await planner('2026-11-20T09:00:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Plan a trip to Goa\n\nTavira asked: When do you want to go to Goa?\nMy answer: Tomorrow', ctx({ status: 'draft', startDate: '2026-11-20', datesSet: false }));
    expect(res.trip.events[0]).toMatchObject({ label: 'Arrive in Goa', placeText: 'Goa' });
    expect(res.trip.events[0].at.slice(0, 10)).toBe('2026-11-21');
  });
});

describe('2. a plain destination is a soft arrival goal', () => {
  it('picks the best option arriving 09:00–20:00 and places "Arrive in Goa" when the traveller arrives', async () => {
    await world([
      flight('early', '2026-12-05T03:00:00+05:30', '2026-12-05T04:30:00+05:30', 3000),
      flight('day', '2026-12-05T10:00:00+05:30', '2026-12-05T11:30:00+05:30', 4000),
      flight('late', '2026-12-05T21:00:00+05:30', '2026-12-05T22:30:00+05:30', 3500),
    ]);
    groqSays({ destination: 'Goa', startDate: '2026-12-05' });
    const res = await planner('2026-11-20T09:00:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Take me to Goa on 5 December', ctx());
    const journey = valid(res);
    expect(journey.stages.find((s) => s.kind === 'transport')!.title).toBe('IndiGo 6E day');
    const arrive = journey.stages.at(-1)!;
    const cab = journey.stages.at(-2)!;
    expect(arrive).toMatchObject({ kind: 'event', title: 'Arrive in Goa', locked: true, durationMin: 0 });
    // No made-up 14:00 deadline and no 30 min buffer: the goal is the arrival itself.
    expect(arrive.startAt).toBe(cab.endAt);
    expect(res.trip.events[0].at).toBe(arrive.startAt);
    expect(res.warnings.join(' ')).not.toMatch(/aim for at least/);
  });

  it('never fails because of a deadline: the only option arriving late at night is still planned', async () => {
    await world([flight('late', '2026-12-05T21:00:00+05:30', '2026-12-05T22:30:00+05:30', 3500)]);
    groqSays({ destination: 'Goa', startDate: '2026-12-05' });
    const res = await planner('2026-11-20T09:00:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Goa on 5 December', ctx());
    const journey = valid(res);
    expect(journey.stages.find((s) => s.kind === 'transport')!.title).toBe('IndiGo 6E late');
    expect(journey.stages.at(-1)!.startAt > '2026-12-05T22:30').toBe(true);
  });

  it('scoring: arriving outside the window costs, inside it is free', () => {
    const ctxW = scoreContext({}, { arriveWindow: { from: 9 * 60, to: 20 * 60 } });
    const facts = (arriveAt: string) => ({ mode: 'flight' as const, price: 4000, departAt: '2026-12-05T08:00:00+05:30', arriveAt, travelMin: 90, waitMin: null });
    expect(scoreOption(facts('2026-12-05T11:00:00+05:30'), ctxW).parts.arrival).toBe(0);
    expect(scoreOption(facts('2026-12-05T22:00:00+05:30'), ctxW).parts.arrival).toBeGreaterThan(0);
    expect(scoreOption(facts('2026-12-05T22:00:00+05:30'), scoreContext({})).parts.arrival).toBe(0);
  });
});

describe('3. never in the past', () => {
  it('nothing left today: planned for tomorrow, with a warning', async () => {
    await world([
      flight('today', '2026-12-05T21:00:00+05:30', '2026-12-05T22:30:00+05:30', 3500),
      flight('tmrw', '2026-12-06T10:00:00+05:30', '2026-12-06T11:30:00+05:30', 4000),
    ]);
    groqSays({ destination: 'Goa', startDate: '2026-12-05' });
    const res = await planner('2026-12-05T19:30:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Get me to Goa today', ctx());
    const journey = valid(res);
    expect(journey.stages.find((s) => s.kind === 'transport')!.title).toBe('IndiGo 6E tmrw');
    expect(res.warnings).toContain('Nothing left to Goa today, so I planned it for tomorrow (2026-12-06).');
  });

  it('no departure within 2 h of now', async () => {
    await world([
      flight('soon', '2026-12-05T10:00:00+05:30', '2026-12-05T11:30:00+05:30', 3000),
      flight('later', '2026-12-05T14:00:00+05:30', '2026-12-05T15:30:00+05:30', 4500),
    ]);
    groqSays({ destination: 'Goa', startDate: '2026-12-05' });
    const res = await planner('2026-12-05T08:30:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Goa today', ctx());
    const journey = valid(res);
    expect(journey.stages.find((s) => s.kind === 'transport')!.title).toBe('IndiGo 6E later');
    expect(journey.stages.every((s) => Date.parse(s.startAt) >= Date.parse('2026-12-05T10:30:00+05:30'))).toBe(true);
  });

  it('a date Groq read in the past is not used', async () => {
    await world([flight('1', '2026-12-06T10:00:00+05:30', '2026-12-06T11:30:00+05:30', 4000)]);
    groqSays({ destination: 'Goa', startDate: '2026-11-01' });
    const res = await planner('2026-12-05T09:00:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Goa tomorrow', ctx());
    expect(res.trip.events[0].at.slice(0, 10)).toBe('2026-12-06');
  });

  it('an appointment that has already passed is asked about, not planned', async () => {
    await world([]);
    vi.spyOn(groqClient, 'generateText').mockResolvedValue(
      JSON.stringify({ title: 'x', origin: 'Hyderabad', travellers: 1, isLeisure: false, events: [{ label: 'Interview', date: '2026-12-01', time: '10:00', placeText: 'Chennai' }], returnTrip: null, sideTrips: [] }) as never,
    );
    await expect(planner('2026-12-05T09:00:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Interview in Chennai on 1 Dec 10 am', ctx())).rejects.toMatchObject({
      kind: 'needs_input',
      message: 'Your interview on 2026-12-01 at 10:00 has already passed. When is it?',
    });
  });

  it('date phrases resolve in IST relative to now', () => {
    const wed = new Date('2026-11-18T10:00:00+05:30');
    expect(resolveDatePhrase('go tomorrow', wed)).toBe('2026-11-19');
    expect(resolveDatePhrase('day after tomorrow', wed)).toBe('2026-11-20');
    expect(resolveDatePhrase('in 3 days', wed)).toBe('2026-11-21');
    expect(resolveDatePhrase('this weekend', wed)).toBe('2026-11-21');
    expect(resolveDatePhrase('next weekend', wed)).toBe('2026-11-28');
    expect(resolveDatePhrase('on Friday', wed)).toBe('2026-11-20');
    expect(resolveDatePhrase('next Friday', wed)).toBe('2026-11-20');
    expect(resolveDatePhrase('next Wednesday', wed)).toBe('2026-11-25');
    expect(resolveDatePhrase('on the 20th', wed)).toBe('2026-11-20');
    expect(resolveDatePhrase('on the 10th', wed)).toBe('2026-12-10');
    expect(resolveDatePhrase('5th Dec', wed)).toBe('2026-12-05');
    expect(resolveDatePhrase('Jan 3', wed)).toBe('2027-01-03');
    expect(resolveDatePhrase('Goa please', wed)).toBeNull();
    // 23:30 IST is still the same IST day though it is 18:00 UTC.
    expect(resolveDatePhrase('today', new Date('2026-11-18T23:30:00+05:30'))).toBe('2026-11-18');
    // 00:30 IST is the next IST day though UTC is still on the previous one.
    expect(resolveDatePhrase('today', new Date('2026-11-19T00:30:00+05:30'))).toBe('2026-11-19');
    const sat = new Date('2026-11-21T10:00:00+05:30');
    expect(resolveDatePhrase('this weekend', sat)).toBe('2026-11-21');
    expect(resolveDatePhrase('this weekend', new Date('2026-11-22T10:00:00+05:30'))).toBe('2026-11-22');
    expect(resolveDatePhrase('next weekend', new Date('2026-11-22T10:00:00+05:30'))).toBe('2026-11-28');
    // A calendar date is only a fallback: relative phrases win, "month" is not Monday.
    expect(resolveRelativeDate('Goa on 20 Dec', wed)).toBeNull();
    expect(resolveCalendarDate('Goa on 20 Dec', wed)).toBe('2026-12-20');
    expect(resolveRelativeDate('for a month', wed)).toBeNull();
  });
});

describe('4. trips abroad', () => {
  it('Phuket & Krabi: flights only from India, the nights split, a cab between them, a visa warning', async () => {
    await world([
      flight('hkt', '2026-12-10T09:00:00+05:30', '2026-12-10T15:30:00+05:30', 12000, P.rgia, P.hkt),
      // A train would score better if it were searched: trains are India-only, so it must not be.
      card({ id: 'tr', mode: 'train', name: '99999 Fantasy Express', amount: 500, departAt: '2026-12-10T08:00:00+05:30', arriveAt: '2026-12-10T12:00:00+05:30', fromPoint: P.secunderabad, toPoint: P.phuket }),
    ]);
    groqSays({ destination: 'Phuket', destinations: ['Phuket', 'Krabi'], startDate: '2026-12-10', nights: 5 });
    const res = await planner('2026-11-20T09:00:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Phuket & Krabi for 5 nights from 10 Dec', ctx());
    const journey = valid(res);

    expect(gateway.calls.filter((c) => c.tool === 'search_transport').every((c) => c.body.mode === 'flight')).toBe(true);
    expect(journey.stages.find((s) => s.kind === 'transport')!.title).toBe('IndiGo 6E hkt');
    expect(res.trip.events.map((e) => [e.label, e.at.slice(0, 10)])).toEqual([
      ['Arrive in Phuket', '2026-12-10'],
      ['Arrive in Krabi', '2026-12-13'],
    ]);
    const nights = journey.stages.filter((s) => s.kind === 'stay');
    expect(nights.filter((s) => km(s.to!, P.phuket) < 40)).toHaveLength(3);
    expect(nights.filter((s) => km(s.to!, P.krabi) < 40)).toHaveLength(2);
    // No flight Phuket → Krabi: a cab, in ₹ like everything else.
    const toKrabi = journey.stages[journey.stages.findIndex((s) => s.title === 'Arrive in Krabi') - 1];
    expect(toKrabi).toMatchObject({ kind: 'commute', mode: 'cab', valueState: 'estimate' });
    expect(journey.currency).toBe('INR');
    expect(res.warnings).toContain('Check visa requirements for Thailand.');
    expect(res.warnings).toContain('Prices abroad are shown in ₹; local cab fares are ≈ estimates.');
  });

  it('nights split over destinations; no length given: 2 nights each, said in a warning', async () => {
    expect(splitNights(5, 2)).toEqual([3, 2]);
    expect(splitNights(4, 2)).toEqual([2, 2]);
    expect(splitNights(7, 3)).toEqual([3, 2, 2]);
    await world([flight('hkt', '2026-12-10T09:00:00+05:30', '2026-12-10T15:30:00+05:30', 12000, P.rgia, P.hkt)]);
    groqSays({ destination: 'Phuket', destinations: ['Phuket', 'Krabi'], startDate: '2026-12-10' });
    const res = await planner('2026-11-20T09:00:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Phuket and Krabi on 10 Dec', ctx());
    expect(res.trip.events.map((e) => e.at.slice(0, 10))).toEqual(['2026-12-10', '2026-12-12']);
    expect(res.warnings).toContain("You didn't say how long, so I planned 2 nights in each place.");
  });

  it('a domestic trip has no visa or ₹ warning', async () => {
    await world([flight('1', '2026-12-05T10:00:00+05:30', '2026-12-05T11:30:00+05:30', 4000)]);
    groqSays({ destination: 'Goa', startDate: '2026-12-05' });
    const res = await planner('2026-11-20T09:00:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Goa on 5 Dec', ctx());
    expect(res.warnings.join(' ')).not.toMatch(/visa|₹/);
  });
});

describe('6. a cloned trip keeps the source trip\'s mode per leg', () => {
  const source = (legs: Array<{ kind: string; from: MapPoint; to: MapPoint }>) => ({
    communityTripId: 'ct',
    version: 1,
    title: 'Chennai weekend',
    origin: 'Hyderabad',
    destination: 'Chennai',
    durationDays: 3,
    season: 'winter',
    legs: legs.map((l) => ({ ...l, title: `${l.from.name} to ${l.to.name}`, subtitle: '', amount: 0 })),
    costs: { planned: 0, actual: null, label: 'planned' },
    experience: null,
    tips: [],
  });
  const cloneCtx = (legs: Array<{ kind: string; from: MapPoint; to: MapPoint }>) => ({
    trip: { id: 'tc', title: 'Chennai weekend', origin: 'Hyderabad', destination: 'Chennai', travellers: 1, startDate: '2026-12-01', endDate: '2026-12-03', status: 'planning' },
    events: [],
    originPoint: P.hyderabad,
    destinationPoint: P.chennai,
    preferences: {},
    travellers: 1,
    sourceItinerary: source(legs),
    cloneRun: true,
  });
  const out = [
    card({ id: 'fo', mode: 'flight', name: 'IndiGo 6E 100', amount: 2500, departAt: '2026-12-01T10:00:00+05:30', arriveAt: '2026-12-01T11:15:00+05:30', fromPoint: P.rgia, toPoint: P.maa }),
    card({ id: 'to', mode: 'train', name: '12760 Charminar Express', amount: 3000, departAt: '2026-12-01T06:00:00+05:30', arriveAt: '2026-12-01T19:30:00+05:30', fromPoint: P.secunderabad, toPoint: P.central }),
  ];
  const back = [
    card({ id: 'fb', mode: 'flight', name: 'IndiGo 6E 200', amount: 5000, departAt: '2026-12-03T13:00:00+05:30', arriveAt: '2026-12-03T14:15:00+05:30', fromPoint: P.maa, toPoint: P.rgia }),
    card({ id: 'tb', mode: 'train', name: '12759 Charminar Express', amount: 900, departAt: '2026-12-03T10:00:00+05:30', arriveAt: '2026-12-03T18:00:00+05:30', fromPoint: P.central, toPoint: P.secunderabad }),
  ];
  const sourceLegs = [
    { kind: 'train', from: P.secunderabad, to: P.central },
    { kind: 'flight', from: P.maa, to: P.rgia },
  ];

  it('normal scoring alone picks the flight there and the train back', async () => {
    await world([...out, ...back]);
    groqSays({ destination: 'Chennai', startDate: '2026-12-01', returnTrip: { date: '2026-12-03', time: null } });
    const res = await planner('2026-11-20T09:00:00+05:30').planJourney(gateway.url, 'tok', 't1', 'Chennai 1 Dec, back 3 Dec', ctx());
    expect(res.journey.stages.filter((s) => s.kind === 'transport').map((s) => s.mode)).toEqual(['flight', 'train']);
  });

  it('the clone takes the train there and the flight back, as the source trip did', async () => {
    await world([...out, ...back]);
    const groq = vi.spyOn(groqClient, 'generateText');
    const res = await planner('2026-11-20T09:00:00+05:30').planJourney(gateway.url, 'tok', 'tc', '', cloneCtx(sourceLegs));
    expect(groq).not.toHaveBeenCalled();
    valid(res);
    const transport = res.journey.stages.filter((s) => s.kind === 'transport');
    expect(transport.map((s) => s.title)).toEqual(['12760 Charminar Express', 'IndiGo 6E 200']);
  });

  it('when the source mode has no option, the leg falls back to normal scoring', async () => {
    await world([out[0], ...back]);
    const res = await planner('2026-11-20T09:00:00+05:30').planJourney(gateway.url, 'tok', 'tc', '', cloneCtx(sourceLegs));
    const transport = res.journey.stages.filter((s) => s.kind === 'transport');
    expect(transport.map((s) => s.title)).toEqual(['IndiGo 6E 100', 'IndiGo 6E 200']);
    expect(res.warnings.some((w) => /Couldn't plan the train/.test(w))).toBe(true);
  });
});

afterAll(() => undefined);
