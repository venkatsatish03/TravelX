/**
 * Plan mode from real sentences, against a fake tool gateway and a fake places provider
 * (no Groq, no paid providers). Every journey must pass the backend's Journey rules.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { groqClient } from '../../src/integrations/groq/groq.client.js';
import { Journey, MIN_EVENT_BUFFER_MIN, Stage, validateJourney } from '../../src/shared/contracts/journey.js';
import { GatewayJourneyPlannerService, PlanTripResult } from '../../src/runtime/journey/gateway-journey-planner.service.js';
import { isSightseeingStage, JourneyPlanBuilder } from '../../src/runtime/journey/journey-plan-builder.js';
import { toIstIso } from '../../src/runtime/journey/ist-time.js';
import type { SightseeingPlacesProvider } from '../../src/runtime/journey/sightseeing-places.provider.js';
import { card, FakeGateway, startFakeGateway, stay } from '../helpers/fake-tool-gateway.js';

const P = {
  hyderabad: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  kacheguda: { name: 'Kacheguda', lat: 17.3893, lng: 78.4992 },
  rgia: { name: 'Rajiv Gandhi International Airport', lat: 17.2403, lng: 78.4294 },
  bengaluru: { name: 'Bengaluru', lat: 12.9768, lng: 77.5901 },
  ksr: { name: 'KSR Bengaluru', lat: 12.9776, lng: 77.5684 },
  kial: { name: 'Kempegowda International Airport', lat: 13.1976, lng: 77.7075 },
  naviMumbai: { name: 'Navi Mumbai', lat: 19.0308, lng: 73.0199 },
  bom: { name: 'Chhatrapati Shivaji Maharaj International Airport', lat: 19.0901, lng: 72.8638 },
  chennai: { name: 'Chennai', lat: 13.0827, lng: 80.2707 },
  maa: { name: 'Chennai International Airport', lat: 12.9941, lng: 80.1709 },
  pune: { name: 'Pune', lat: 18.5204, lng: 73.8567 },
  pnq: { name: 'Pune Airport', lat: 18.5821, lng: 73.9197 },
};

const timetable = [
  // Hyderabad -> Bengaluru
  card({ id: 't1', mode: 'train', name: '12785 Kacheguda Bengaluru Express', amount: 395, departAt: '2026-11-14T19:05:00+05:30', arriveAt: '2026-11-15T06:10:00+05:30', fromPoint: P.kacheguda, toPoint: P.ksr }),
  card({ id: 't2', mode: 'train', name: '12785 Kacheguda Bengaluru Express', amount: 395, departAt: '2026-11-15T19:05:00+05:30', arriveAt: '2026-11-16T06:10:00+05:30', fromPoint: P.kacheguda, toPoint: P.ksr }),
  card({ id: 'f1', mode: 'flight', name: 'IndiGo 6E 101', amount: 4200, departAt: '2026-11-15T06:00:00+05:30', arriveAt: '2026-11-15T07:15:00+05:30', fromPoint: P.rgia, toPoint: P.kial }),
  card({ id: 'f2', mode: 'flight', name: 'Air India AI 503', amount: 3100, departAt: '2026-11-15T09:30:00+05:30', arriveAt: '2026-11-15T10:45:00+05:30', fromPoint: P.rgia, toPoint: P.kial }),
  card({ id: 'f3', mode: 'flight', name: 'IndiGo 6E 101', amount: 4400, departAt: '2026-11-16T06:00:00+05:30', arriveAt: '2026-11-16T07:15:00+05:30', fromPoint: P.rgia, toPoint: P.kial }),
  // The phone failure: the cheapest flight lands at 12:45, too late for a 14:00 interview once the 30 min exit and the airport cab are counted.
  card({ id: 'f4', mode: 'flight', name: 'Akasa QP 1402', amount: 2900, departAt: '2026-11-16T11:30:00+05:30', arriveAt: '2026-11-16T12:45:00+05:30', fromPoint: P.rgia, toPoint: P.kial }),
  // Bengaluru -> Mumbai (for Navi Mumbai)
  card({ id: 'f5', mode: 'flight', name: 'Akasa QP 1331', amount: 19935, departAt: '2026-11-16T05:35:00+05:30', arriveAt: '2026-11-16T07:35:00+05:30', fromPoint: P.kial, toPoint: P.bom }),
  card({ id: 'f6', mode: 'flight', name: 'IndiGo 6E 241', amount: 8400, departAt: '2026-11-16T06:00:00+05:30', arriveAt: '2026-11-16T07:50:00+05:30', fromPoint: P.kial, toPoint: P.bom }),
  card({ id: 'f7', mode: 'flight', name: 'IndiGo 6E 5310', amount: 5200, departAt: '2026-11-15T19:00:00+05:30', arriveAt: '2026-11-15T21:00:00+05:30', fromPoint: P.kial, toPoint: P.bom }),
  // Bengaluru -> Hyderabad (return)
  card({ id: 'f8', mode: 'flight', name: 'IndiGo 6E 6011', amount: 3500, departAt: '2026-11-18T11:00:00+05:30', arriveAt: '2026-11-18T12:15:00+05:30', fromPoint: P.kial, toPoint: P.rgia }),
  card({ id: 't3', mode: 'train', name: '12786 Bengaluru Kacheguda Express', amount: 410, departAt: '2026-11-18T18:20:00+05:30', arriveAt: '2026-11-19T05:30:00+05:30', fromPoint: P.ksr, toPoint: P.kacheguda }),
  // Hyderabad -> Chennai: flights only
  card({ id: 'f9', mode: 'flight', name: 'IndiGo 6E 452', amount: 4150, departAt: '2026-11-20T06:15:00+05:30', arriveAt: '2026-11-20T07:25:00+05:30', fromPoint: P.rgia, toPoint: P.maa }),
  card({ id: 'f10', mode: 'flight', name: 'IndiGo 6E 6204', amount: 3800, departAt: '2026-11-19T20:00:00+05:30', arriveAt: '2026-11-19T21:10:00+05:30', fromPoint: P.rgia, toPoint: P.maa }),
  // Hyderabad <-> Pune, same-day return
  card({ id: 'f11', mode: 'flight', name: 'IndiGo 6E 711', amount: 3600, departAt: '2026-11-21T06:30:00+05:30', arriveAt: '2026-11-21T07:45:00+05:30', fromPoint: P.rgia, toPoint: P.pnq }),
  card({ id: 'f12', mode: 'flight', name: 'IndiGo 6E 712', amount: 3300, departAt: '2026-11-21T16:00:00+05:30', arriveAt: '2026-11-21T17:15:00+05:30', fromPoint: P.pnq, toPoint: P.rgia }),
  card({ id: 'f13', mode: 'flight', name: 'IndiGo 6E 714', amount: 3900, departAt: '2026-11-21T18:30:00+05:30', arriveAt: '2026-11-21T19:45:00+05:30', fromPoint: P.pnq, toPoint: P.rgia }),
];

const places: Record<string, (typeof P)[keyof typeof P]> = {
  hyderabad: P.hyderabad,
  bangalore: P.bengaluru,
  bengaluru: P.bengaluru,
  'navi mumbai': P.naviMumbai,
  chennai: P.chennai,
  pune: P.pune,
};

const sights: SightseeingPlacesProvider = {
  findNear: vi.fn(async (point) => ({
    source: { name: 'openstreetmap_overpass', retrievedAt: '2026-11-14T10:00:00.000Z' },
    places: [
      { name: 'Botanical Garden', lat: point.lat - 0.02, lng: point.lng + 0.01, kind: 'leisure=garden' },
      { name: 'City Museum', lat: point.lat + 0.01, lng: point.lng + 0.005, kind: 'tourism=museum' },
      { name: 'Old Fort', lat: point.lat + 0.03, lng: point.lng - 0.02, kind: 'historic=fort' },
      { name: 'Lake Viewpoint', lat: point.lat + 0.05, lng: point.lng + 0.03, kind: 'tourism=viewpoint' },
    ],
  })),
};

let gateway: FakeGateway;
// A fixed clock before every date these sentences use, so the "never in the past" rules do not age the tests.
const planner = new GatewayJourneyPlannerService(sights, () => new Date("2026-11-10T09:00:00+05:30"));

beforeAll(async () => {
  gateway = await startFakeGateway({
    places,
    timetable,
    // No coordinates: the planner puts the stay at the point it searched near.
    stays: [stay('s1', 'Hotel Central', 3200, { lat: 0, lng: 0 })].map(({ lat: _lat, lng: _lng, ...s }) => s),
  });
});
afterAll(async () => gateway.close());
afterEach(() => vi.restoreAllMocks());

function groqSays(json: unknown) {
  vi.spyOn(groqClient, 'generateText').mockResolvedValueOnce(JSON.stringify(json) as never);
}

async function plan(message: string, origin = 'Hyderabad'): Promise<PlanTripResult> {
  gateway.calls.length = 0;
  return planner.planJourney(gateway.url, 'tok', 'trip_1', message, { trip: { origin, travellers: 1 } });
}

const ms = (iso: string) => Date.parse(iso);

/** Journey rules plus the backward-timing rules this planner promises. */
function expectValid(result: PlanTripResult) {
  const journey = Journey.parse(result.journey);
  if (process.env.DUMP) console.info(journey.stages.map((s) => `${s.startAt.slice(5, 16)} → ${s.endAt.slice(5, 16)}  ${s.kind.padEnd(9)} ${s.id.padEnd(18)} ${s.title} ${s.amount ?? ''}`).join('\n') + '\nwarnings: ' + result.warnings.join(' | '));
  const events = result.trip.events.map((e, i) => ({ id: `ev_${i + 1}`, label: e.label, at: e.at }));
  expect(validateJourney(journey, { events }).errors).toEqual([]);
  for (const s of journey.stages) expect(s.startAt).toMatch(/\+05:30$/);

  const stages = journey.stages;
  stages.forEach((s, i) => {
    const prev = stages[i - 1];
    if (prev) expect(ms(s.startAt)).toBeGreaterThanOrEqual(ms(prev.endAt));
    if (s.kind === 'event' && !isSightseeingStage(s) && prev) {
      // cab to the venue ends at least 30 min before the event
      expect(prev.kind).toBe('commute');
      expect(ms(s.startAt) - ms(prev.endAt)).toBeGreaterThanOrEqual(MIN_EVENT_BUFFER_MIN * 60000);
      const before = stages[i - 2];
      // the train or flight lands at least 30 min before that cab leaves
      if (before?.kind === 'transport') expect(ms(prev.startAt) - ms(before.endAt)).toBeGreaterThanOrEqual(30 * 60000);
    }
  });
  expect(stages.map((s) => s.order)).toEqual(stages.map((_, i) => i + 1));
  expect(new Set(stages.map((s) => s.id)).size).toBe(stages.length);
  return journey;
}

const kinds = (stages: Stage[]) => stages.map((s) => (isSightseeingStage(s) ? 'visit' : s.kind));

describe('journey planner: real sentences', () => {
  it('Bangalore visa interview at 2 PM, sightseeing in between, return on the 18th (the phone failure)', async () => {
    groqSays({
      title: 'Hyderabad → Bangalore',
      origin: 'Hyderabad',
      travellers: 1,
      isLeisure: false,
      events: [{ label: 'Visa interview', date: '2026-11-16', time: '14:00', placeText: 'Bangalore' }],
      returnTrip: { date: '2026-11-18', time: null },
    });
    const result = await plan(
      'I want to go to Bangalore for a visa interview on 16th of November at 2pm and return back to Hyderabad on 18th. In between I can also see some places nearby Bangalore.',
    );
    const journey = expectValid(result);
    const s = journey.stages;

    // Same-day option first: the 06:00 flight, not the cheaper 11:30 one that lands too late.
    const outbound = s.find((x) => x.kind === 'transport')!;
    expect(outbound.title).toBe('IndiGo 6E 101');
    expect(outbound.startAt).toBe('2026-11-16T06:00:00+05:30');
    expect(s.some((x) => x.title === 'Akasa QP 1402')).toBe(false);

    const interview = s.find((x) => x.id === 'e1-event')!;
    expect(interview.startAt).toBe('2026-11-16T14:00:00+05:30');

    // Two nights, sightseeing on the free day (17th), then the trip home on the 18th.
    const nights = s.filter((x) => x.kind === 'stay');
    expect(nights).toHaveLength(2);
    expect(nights.every((n) => n.amount === 3200)).toBe(true);
    const visits = s.filter(isSightseeingStage);
    expect(visits.length).toBeGreaterThanOrEqual(1);
    expect(visits.length).toBeLessThanOrEqual(3);
    expect(visits.every((v) => v.startAt.startsWith('2026-11-17'))).toBe(true);

    const back = s.filter((x) => x.kind === 'transport').at(-1)!;
    expect(back.startAt.startsWith('2026-11-18')).toBe(true);
    expect(back.to!.name).toMatch(/Kacheguda|Rajiv Gandhi/);
    expect(s.at(-1)!.id).toBe('ret-home');
    expect(result.trip.events).toEqual([{ label: 'Visa interview', at: '2026-11-16T14:00:00+05:30', placeText: 'Bangalore' }]);
  });

  it('visa interview 12 PM 15 Nov in Bangalore, then a conference in Navi Mumbai 16th 10 AM', async () => {
    groqSays({
      title: 'Hyderabad → Bangalore → Navi Mumbai',
      origin: 'Hyderabad',
      travellers: 1,
      events: [
        { label: 'Visa interview', date: '2026-11-15', time: '12:00', placeText: 'Bangalore' },
        { label: 'Conference', date: '2026-11-16', time: '10:00', placeText: 'Navi Mumbai' },
      ],
      returnTrip: null,
    });
    const result = await plan('visa interview 12 PM 15 Nov Bangalore, then a conference in Navi Mumbai 16th 10 AM');
    const journey = expectValid(result);
    const s = journey.stages;
    expect(kinds(s)).toEqual(['commute', 'transport', 'commute', 'event', 'commute', 'stay', 'commute', 'transport', 'commute', 'event']);
    // 15th: the 09:30 flight is cheaper but lands too late for noon; the 06:00 one works.
    expect(s[1].title).toBe('IndiGo 6E 101');
    // 16th morning flight (the cheaper of the two that make 10 AM), a night in Bengaluru before it.
    expect(s[7].title).toBe('IndiGo 6E 241');
    expect(s[5].startAt.startsWith('2026-11-15')).toBe(true);
    expect(s[5].endAt).toBe(s[6].startAt);
    expect(s.at(-1)!.startAt).toBe('2026-11-16T10:00:00+05:30');
    // No return asked for: the journey ends at the conference.
    expect(s.filter((x) => x.kind === 'transport')).toHaveLength(2);
  });

  it('one event, too early for a same-day flight: flies the evening before and stays the night', async () => {
    groqSays({
      title: 'Hyderabad → Chennai',
      origin: 'Hyderabad',
      travellers: 1,
      events: [{ label: 'Visa interview', date: '2026-11-20', time: '08:30', placeText: 'Chennai' }],
      returnTrip: null,
    });
    const result = await plan('Visa interview in Chennai on 20 Nov at 8:30 AM');
    const journey = expectValid(result);
    const s = journey.stages;
    expect(kinds(s)).toEqual(['commute', 'transport', 'commute', 'stay', 'commute', 'event']);
    expect(s[1].title).toBe('IndiGo 6E 6204');
    expect(s[1].startAt).toBe('2026-11-19T20:00:00+05:30');
    expect(s[3].title).toBe('Hotel Central');
  });

  it('a trip with a return: Pune meeting at 11 AM, back home the same day after 5 PM', async () => {
    groqSays({
      title: 'Hyderabad → Pune',
      origin: 'Hyderabad',
      travellers: 2,
      events: [{ label: 'Client meeting', date: '2026-11-21', time: '11:00', placeText: 'Pune', durationMin: 120 }],
      returnTrip: { date: '2026-11-21', time: '17:00' },
    });
    const result = await plan('Client meeting in Pune on 21 Nov 11 AM for two hours, fly back home the same day after 5 PM');
    const journey = expectValid(result);
    const s = journey.stages;
    expect(kinds(s)).toEqual(['commute', 'transport', 'commute', 'event', 'commute', 'transport', 'commute']);
    expect(s[3].endAt).toBe('2026-11-21T13:00:00+05:30');
    // 16:00 leaves before 17:00, so the 18:30 flight home.
    expect(s[5].title).toBe('IndiGo 6E 714');
    expect(journey.travellers).toBe(2);
    expect(journey.totals.group).toBe(2 * journey.totals.perPerson!);
  });

  it('a 3-day trip with a free day: workshop and meeting in Chennai, sightseeing in between', async () => {
    groqSays({
      title: 'Hyderabad → Chennai',
      origin: 'Hyderabad',
      travellers: 1,
      events: [
        { label: 'Workshop', date: '2026-11-20', time: '10:00', placeText: 'Chennai' },
        { label: 'Client meeting', date: '2026-11-22', time: '11:00', placeText: 'Chennai' },
      ],
      returnTrip: null,
    });
    const result = await plan('Workshop in Chennai on 20 Nov 10 AM and a client meeting there on 22 Nov 11 AM');
    const journey = expectValid(result);
    const s = journey.stages;
    expect(s[1].title).toBe('IndiGo 6E 452'); // same-day flight works for 10 AM
    const nights = s.filter((x) => x.kind === 'stay');
    expect(nights.map((n) => n.startAt.slice(0, 10))).toEqual(['2026-11-20', '2026-11-21']);
    const visits = s.filter(isSightseeingStage);
    expect(visits.length).toBeGreaterThanOrEqual(1);
    expect(visits.length).toBeLessThanOrEqual(3);
    expect(visits.every((v) => v.startAt.startsWith('2026-11-21'))).toBe(true);
    // The meeting day is a cab from the hotel, no train or flight.
    expect(s.filter((x) => x.kind === 'transport')).toHaveLength(1);
    expect(result.trip.events).toHaveLength(2);
  });
});

describe('journey planner: times and rules', () => {
  it('reads times as IST whatever the server time zone', () => {
    expect(toIstIso('2026-11-16T14:00:00')).toBe('2026-11-16T14:00:00+05:30');
    expect(toIstIso('2026-11-16T14:00')).toBe('2026-11-16T14:00:00+05:30');
    expect(toIstIso('2026-11-16T08:30:00Z')).toBe('2026-11-16T14:00:00+05:30');
    expect(toIstIso('2026-11-16T14:00:00.000+05:30')).toBe('2026-11-16T14:00:00+05:30');
    expect(toIstIso('2pm')).toBeNull();
  });

  it('checkJourney reports the overlap the phone hit', () => {
    const venue = { name: 'Bengaluru', lat: 12.9768, lng: 77.5901 };
    const base = { from: venue, to: venue, amount: null, valueState: 'unknown' as const, extras: [], subtitle: '' };
    const stages: Stage[] = [
      { ...base, id: 'e1-to-venue', order: 1, kind: 'commute', title: 'Cab', startAt: '2026-11-16T13:15:00+05:30', endAt: '2026-11-16T14:01:00+05:30', durationMin: 46, mode: 'cab', locked: false, valueState: 'estimate', amount: 900 },
      { ...base, id: 'e1-event', order: 2, kind: 'event', title: 'Visa interview', startAt: '2026-11-16T14:00:00+05:30', endAt: '2026-11-16T15:00:00+05:30', durationMin: 60, locked: true, event: { label: 'Visa interview', at: '2026-11-16T14:00:00+05:30', place: venue } },
    ];
    expect(planner.checkJourney(stages, [{ id: 'ev_1', label: 'Visa interview', at: '2026-11-16T14:00:00+05:30' }], 1, 't')).toEqual([
      "Stage 'e1-event' overlaps 'e1-to-venue'",
    ]);
  });

  const venue = { name: 'Bengaluru', lat: 12.9768, lng: 77.5901 };
  const overlapping = (): Stage[] => [
    { id: 'e1-to-venue', order: 1, kind: 'commute', title: 'Cab', subtitle: '', from: venue, to: venue, startAt: '2026-11-16T13:15:00+05:30', endAt: '2026-11-16T14:01:00+05:30', durationMin: 46, mode: 'cab', amount: 900, valueState: 'estimate', locked: false, extras: [] },
    { id: 'e1-event', order: 2, kind: 'event', title: 'Visa interview', subtitle: 'Bangalore', from: venue, to: venue, startAt: '2026-11-16T14:00:00+05:30', endAt: '2026-11-16T15:00:00+05:30', durationMin: 60, amount: null, valueState: 'unknown', locked: true, extras: [], event: { label: 'Visa interview', at: '2026-11-16T14:00:00+05:30', place: venue } },
  ];
  const interviewSays = () =>
    groqSays({ origin: 'Hyderabad', events: [{ label: 'Visa interview', date: '2026-11-16', time: '14:00', placeText: 'Bangalore' }] });

  it('re-picks once when the first plan breaks the rules, then returns the valid one', async () => {
    interviewSays();
    const fixed = overlapping();
    fixed[0] = { ...fixed[0], startAt: '2026-11-16T12:30:00+05:30', endAt: '2026-11-16T13:16:00+05:30' };
    const build = vi
      .spyOn(JourneyPlanBuilder.prototype, 'build')
      .mockResolvedValueOnce({ stages: overlapping(), sources: [], warnings: [] })
      .mockResolvedValueOnce({ stages: fixed, sources: [], warnings: [] });
    const result = await plan('visa interview');
    expect(build).toHaveBeenCalledTimes(2);
    expect(build.mock.calls[1][1]).toEqual({ sightseeing: false, eveningBeforeFirst: true });
    expectValid(result);
  });

  it('never returns an overlapping journey: fails with the rule it broke', async () => {
    interviewSays();
    vi.spyOn(JourneyPlanBuilder.prototype, 'build').mockResolvedValue({ stages: overlapping(), sources: [], warnings: [] });
    await expect(plan('visa interview')).rejects.toMatchObject({
      kind: 'failed',
      message: "Could not build a journey that follows the Journey rules: Stage 'e1-event' overlaps 'e1-to-venue'",
    });
  });

  it('asks for a time instead of guessing one', async () => {
    groqSays({ origin: 'Hyderabad', events: [{ label: 'Visa interview', date: '2026-11-16', time: null, placeText: 'Bangalore' }] });
    await expect(plan('Visa interview in Bangalore on 16 Nov')).rejects.toMatchObject({ kind: 'needs_input' });
  });

  it('asks where to start when there is no home city', async () => {
    groqSays({ origin: null, events: [{ label: 'Exam', date: '2026-11-21', time: '09:00', placeText: 'Pune' }] });
    await expect(plan('Exam in Pune on 21 Nov at 9 AM', '')).rejects.toMatchObject({ kind: 'needs_input', message: 'Where are you starting your journey from?' });
  });
});
