/**
 * Replans and heals around a soft arrival goal ("Arrive at Goa", a plain destination) versus a fixed event (a wedding
 * at 13:30). A soft goal moves to the new arrival, any time up to 20:00 that day (or the original arrival, if that was
 * later); a fixed event keeps its deadline. Hints stay honest. Fake tool gateway only, no live calls.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JourneyHealService } from '../../src/agents/disruption-agent/heal/journey-heal.service.js';
import { GatewayJourneyPlannerService } from '../../src/runtime/journey/gateway-journey-planner.service.js';
import { PlannerError } from '../../src/runtime/journey/planner-error.js';
import { softGoalLatest } from '../../src/runtime/journey/soft-goal.js';
import { computeTotals, isFixedEvent, Journey, MapPoint, Stage } from '../../src/shared/contracts/journey.js';
import type { TransportOption } from '../../src/shared/contracts/tools.js';
import { card, FakeGateway, startFakeGateway } from '../helpers/fake-tool-gateway.js';

const P = {
  home: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  rgia: { name: 'Rajiv Gandhi International Airport', lat: 17.2403, lng: 78.4294 },
  goi: { name: 'Goa International Airport', lat: 15.3808, lng: 73.8314 },
  goa: { name: 'Goa', lat: 15.4, lng: 73.9 },
  hotel: { name: 'Seaside Inn', lat: 15.41, lng: 73.91 },
};
const DAY = '2026-12-05';
const at = (hhmm: string, day = DAY) => `${day}T${hhmm}:00+05:30`;
const mins = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);
const base = { extras: [], valueState: 'estimate' as const, locked: false };

const cab = (id: string, order: number, from: MapPoint, to: MapPoint, start: string, end: string): Stage => ({
  ...base, id, order, kind: 'commute', mode: 'cab', title: `Cab to ${to.name}`, subtitle: '', from, to, startAt: at(start), endAt: at(end), durationMin: mins(at(start), at(end)), amount: 300,
});

/** Home → Goa by the 10:00 flight (₹5000), then either "Arrive at Goa" (soft) or a 13:30 wedding (fixed), then a stay. */
function journey(goal: 'soft' | 'fixed', flight: { dep: string; arr: string; amount?: number } = { dep: '10:00', arr: '11:30' }): Journey {
  // Out of the airport 30 min after landing, a 23 min cab to the venue.
  const out = Date.parse(at(flight.arr)) + 30 * 60000;
  const ist = (iso: string) => new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(11, 16);
  const cabEnd = ist(new Date(out + 23 * 60000).toISOString());
  const arrive = at(cabEnd);
  const event: Stage =
    goal === 'soft'
      ? { ...base, id: 'e1-event', order: 4, kind: 'event', title: 'Arrive at Goa', subtitle: 'Goa', from: P.goa, to: P.goa, startAt: arrive, endAt: arrive, durationMin: 0, amount: null, valueState: 'unknown', locked: true, event: { label: 'Arrive at Goa', at: arrive, place: P.goa, kind: 'fixed' } }
      : { ...base, id: 'e1-event', order: 4, kind: 'event', title: 'Beach wedding', subtitle: 'Goa', from: P.goa, to: P.goa, startAt: at('13:30'), endAt: at('15:30'), durationMin: 120, amount: null, valueState: 'unknown', locked: true, event: { label: 'Beach wedding', at: at('13:30'), place: P.goa, kind: 'fixed' } };
  const afterEvent = event.endAt;
  const toStayEnd = new Date(Date.parse(afterEvent) + 20 * 60000).toISOString();
  const stages: Stage[] = [
    cab('e1-to-airport', 1, P.home, P.rgia, '07:30', '08:30'),
    { ...base, id: 'e1-flight', order: 2, kind: 'transport', mode: 'flight', title: 'IndiGo 6E 100', subtitle: 'Economy', from: P.rgia, to: P.goi, startAt: at(flight.dep), endAt: at(flight.arr), durationMin: mins(at(flight.dep), at(flight.arr)), amount: flight.amount ?? 5000, valueState: 'quote' },
    { ...cab('e1-to-venue', 3, P.goi, P.goa, '00:00', '00:00'), startAt: new Date(out).toISOString(), endAt: arrive, durationMin: 23 },
    event,
    { ...cab('sr-to-stay', 5, P.goa, P.hotel, '00:00', '00:00'), startAt: afterEvent, endAt: toStayEnd, durationMin: 20 },
    { ...base, id: 'sr-night1', order: 6, kind: 'stay', title: 'Seaside Inn', subtitle: 'Hotel', from: P.hotel, to: P.hotel, startAt: toStayEnd, endAt: at('09:30', '2026-12-06'), durationMin: mins(toStayEnd, at('09:30', '2026-12-06')), amount: 3000, valueState: 'quote' },
  ];
  // Normalise every time to +05:30 (some were built in UTC above).
  const fix = (iso: string) => {
    const d = new Date(Date.parse(iso) + 330 * 60000).toISOString();
    return `${d.slice(0, 19)}+05:30`;
  };
  const clean = stages.map((s) => ({ ...s, startAt: fix(s.startAt), endAt: fix(s.endAt), ...(s.event ? { event: { ...s.event, at: fix(s.event.at) } } : {}) }));
  return Journey.parse({ tripId: 'trip_goa', version: 1, title: 'Hyderabad → Goa', travellers: 1, currency: 'INR', totals: computeTotals(clean, 1), stages: clean, warnings: [] });
}

const flight = (id: string, dep: string, arr: string, amount: number, day = DAY): TransportOption =>
  card({ id, mode: 'flight', name: `IndiGo 6E ${id}`, amount, departAt: at(dep, day), arriveAt: at(arr, day), fromPoint: P.rgia, toPoint: P.goi });

let gateway: FakeGateway;
const timetable: TransportOption[] = [];
beforeAll(async () => {
  gateway = await startFakeGateway({ places: { goa: P.goa, hyderabad: P.home }, timetable, stays: [] });
});
afterAll(async () => gateway.close());
beforeEach(() => timetable.splice(0, timetable.length));

const planner = new GatewayJourneyPlannerService();
const alternative = (j: Journey, hint?: string) => planner.replanJourney(gateway.url, 't', j.tripId, j, { stageId: 'e1-flight', action: 'alternative', ...(hint ? { hint } : {}) });
const rejected = (p: Promise<unknown>) => p.then(() => { throw new Error('expected a rejection'); }, (e: unknown) => e as PlannerError);
function valid(j: Journey) {
  const events = j.stages.filter((s) => isFixedEvent(s) && s.event).map((s) => ({ id: s.id, label: s.event!.label, at: s.event!.at }));
  expect(planner.checkJourney(j.stages, events, 1, j.tripId)).toEqual([]);
}

describe('replan alternatives: soft goal vs fixed event', () => {
  it('soft goal: a cheaper flight arriving 3 h later is accepted and "Arrive at Goa" moves with it', async () => {
    timetable.push(flight('300', '13:00', '14:30', 3000));
    const current = journey('soft');
    const res = await alternative(current, 'cheaper');
    const t = res.journey.stages.find((s) => s.kind === 'transport')!;
    expect([t.title, t.amount]).toEqual(['IndiGo 6E 300', 3000]);
    const goal = res.journey.stages.find((s) => s.title === 'Arrive at Goa')!;
    const cabIn = res.journey.stages[res.journey.stages.indexOf(goal) - 1];
    expect(goal.startAt).toBe(cabIn.endAt);
    expect(goal.event!.at).toBe(goal.startAt);
    expect(Date.parse(goal.startAt)).toBeGreaterThan(Date.parse(current.stages[3].startAt) + 2.5 * 3600000);
    expect(res.warnings.some((w) => /^You now arrive in Goa at \d\d:\d\d \(was \d\d:\d\d\)\.$/.test(w))).toBe(true);
    valid(res.journey);
  });

  it('fixed event: the same cheaper flight, which misses the 13:30 wedding, is rejected with the reason', async () => {
    timetable.push(flight('300', '13:00', '14:30', 3000));
    const err = await rejected(alternative(journey('fixed'), 'cheaper'));
    expect(err).toBeInstanceOf(PlannerError);
    expect(err.message).toBe('No other flight than IndiGo 6E 100 on 2026-12-05 arrives by 13:00 for Beach wedding');
    expect(err.alert).toBe('No other flight gets you to Beach wedding in time, so IndiGo 6E 100 stays in your plan.');
  });

  it('soft goal: an option arriving after 20:00 is not offered', async () => {
    timetable.push(flight('900', '19:30', '21:00', 2000));
    const err = await rejected(alternative(journey('soft')));
    expect(err.message).toBe('No other flight than IndiGo 6E 100 on 2026-12-05 arrives by 20:00 for Arrive at Goa');
  });

  it('soft goal arriving late at night: up to the original arrival is fine, later is not', async () => {
    const late = journey('soft', { dep: '21:00', arr: '22:30' });
    expect(softGoalLatest(late.stages[3])).toBe(late.stages[3].startAt);
    timetable.push(flight('800', '20:30', '22:00', 4000));
    const res = await alternative(late, 'cheaper');
    expect(res.journey.stages.find((s) => s.kind === 'transport')!.title).toBe('IndiGo 6E 800');
    valid(res.journey);

    timetable.splice(0, timetable.length, flight('950', '22:45', '23:55', 3000));
    await expect(rejected(alternative(late, 'cheaper'))).resolves.toMatchObject({ message: expect.stringMatching(/arrives by 23:\d\d for Arrive at Goa$/) });
  });

  it('hints stay honest: "cheaper" never offers a dearer option, "faster" never a slower one', async () => {
    timetable.push(flight('700', '12:00', '13:45', 7000));
    const cheaper = await rejected(alternative(journey('soft'), 'cheaper'));
    expect(cheaper.message).toBe('No cheaper flight than IndiGo 6E 100 (₹5000) on 2026-12-05 that reaches Arrive at Goa in time');
    expect(cheaper.alert).toBe("There's no cheaper flight for this leg, so IndiGo 6E 100 stays in your plan.");
    const faster = await rejected(alternative(journey('soft'), 'faster'));
    expect(faster.message).toBe('No faster flight than IndiGo 6E 100 (90 min) on 2026-12-05 that reaches Arrive at Goa in time');
    // No hint ("Best"): the other option is fine.
    const best = await alternative(journey('soft'));
    expect(best.journey.stages.find((s) => s.kind === 'transport')!.title).toBe('IndiGo 6E 700');
  });

  it('soft goal: an option inside 09:00–20:00 comes before a cheaper one outside it', async () => {
    const early = journey('soft', { dep: '05:00', arr: '06:30', amount: 6000 });
    timetable.push(flight('050', '05:30', '07:00', 2000), flight('600', '12:00', '13:30', 4500));
    const res = await alternative(early, 'cheaper');
    expect(res.journey.stages.find((s) => s.kind === 'transport')!.title).toBe('IndiGo 6E 600');
  });
});

describe('heal: soft goal vs fixed event', () => {
  const heal = new JourneyHealService();
  const run = (j: Journey) => heal.heal({ toolBaseUrl: gateway.url, authToken: 't', tripId: j.tripId, currentJourney: j, change: { stageId: 'e1-flight', action: 'heal', signal: { kind: 'delay', minutes: 180 } } });

  it('soft goal: a 3 h flight delay moves "Arrive at Goa" instead of failing', async () => {
    const current = journey('soft');
    const res = await run(current);
    const j = Journey.parse(res.journey);
    const goal = j.stages.find((s) => s.title === 'Arrive at Goa')!;
    expect(Date.parse(goal.startAt)).toBe(Date.parse(current.stages[3].startAt) + 180 * 60000);
    expect(goal.event!.at).toBe(goal.startAt);
    expect(res.warnings.some((w) => /^You now arrive in Goa at /.test(w))).toBe(true);
    valid(j);
  });

  it('fixed event: the same delay with no other way in time fails with an alert for the traveller', async () => {
    const err = await rejected(run(journey('fixed')));
    expect(err).toBeInstanceOf(PlannerError);
    expect(err.alert).toBeTruthy();
  });
});
