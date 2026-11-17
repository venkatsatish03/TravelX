/**
 * Heal (disruption agent) for two cases from the module 7 live test, against the fake tool gateway only:
 * - a leg with no fixed event after it (the trip home) is planned towards where the trip ends, on the same day if
 *   anything still runs, else the day after;
 * - a late cab before a fixed event gets a new cab or a later train, or fails with a clear "you'll be about N min
 *   late" alert for the traveller. Never a bare failure.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JourneyHealService } from '../../src/agents/disruption-agent/heal/journey-heal.service.js';
import { PlannerError } from '../../src/runtime/journey/planner-error.js';
import { computeTotals, isFixedEvent, Journey, MapPoint, MIN_EVENT_BUFFER_MIN, Stage, validateJourney } from '../../src/shared/contracts/journey.js';
import type { TransportOption } from '../../src/shared/contracts/tools.js';
import { card, FakeGateway, startFakeGateway } from '../helpers/fake-tool-gateway.js';

const P = {
  home: { name: 'Indiranagar', lat: 12.9784, lng: 77.6408 },
  hotel: { name: 'Hotel Central', lat: 12.9768, lng: 77.5901 },
  office: { name: 'Koramangala Office', lat: 12.9352, lng: 77.6245 },
  ksr: { name: 'KSR Bengaluru', lat: 12.9776, lng: 77.5684 },
  mysuruJn: { name: 'Mysuru Junction', lat: 12.3157, lng: 76.6457 },
  palace: { name: 'Mysore Palace', lat: 12.3052, lng: 76.6552 },
  venue: { name: 'Infosys Mysuru Campus', lat: 12.3375, lng: 76.6194 },
};

const at = (hhmm: string, day = '2026-11-20') => `${day}T${hhmm}:00+05:30`;
const mins = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);
const base = { extras: [], valueState: 'estimate' as const, locked: false };

function cab(id: string, order: number, from: MapPoint, to: MapPoint, start: string, end: string): Stage {
  return { ...base, id, order, kind: 'commute', mode: 'cab', title: `Cab to ${to.name}`, subtitle: '', from, to, startAt: at(start), endAt: at(end), durationMin: mins(at(start), at(end)), amount: 200 };
}
function train(id: string, order: number, title: string, from: MapPoint, to: MapPoint, start: string, end: string, amount: number): Stage {
  return { ...base, id, order, kind: 'transport', mode: 'train', title, subtitle: 'CC', from, to, startAt: at(start), endAt: at(end), durationMin: mins(at(start), at(end)), amount, valueState: 'quote' };
}
function event(id: string, order: number, label: string, place: MapPoint, start: string, end: string): Stage {
  return { ...base, id, order, kind: 'event', title: label, subtitle: place.name, from: place, to: place, startAt: at(start), endAt: at(end), durationMin: mins(at(start), at(end)), amount: null, valueState: 'unknown', locked: true, event: { label, at: at(start), place, kind: 'fixed' } };
}
function visit(id: string, order: number, place: MapPoint, start: string, end: string): Stage {
  return { ...base, id, order, kind: 'event', title: place.name, subtitle: 'Sightseeing · about 90 min', from: place, to: place, startAt: at(start), endAt: at(end), durationMin: mins(at(start), at(end)), amount: null, valueState: 'unknown', event: { label: `Sightseeing: ${place.name}`, at: at(start), place, kind: 'sightseeing' } };
}
function journey(stages: Stage[], tripId = 'trip_m7'): Journey {
  return Journey.parse({ tripId, version: 3, title: 'Bengaluru → Mysuru', travellers: 1, currency: 'INR', totals: computeTotals(stages, 1), stages, warnings: [] });
}

/** Home -> 12007 -> conference 13:30 -> 12008 home at 17:15 -> cab home. */
function withReturn(): Journey {
  return journey([
    cab('e1-to-station', 1, P.home, P.ksr, '05:50', '06:20'),
    train('e1-train', 2, '12007 Mysuru Shatabdi', P.ksr, P.mysuruJn, '06:40', '09:10', 600),
    cab('e1-to-venue', 3, P.mysuruJn, P.venue, '09:20', '09:40'),
    event('e1-event', 4, 'Conference', P.venue, '13:30', '15:00'),
    cab('ret-to-station', 5, P.venue, P.mysuruJn, '15:15', '15:30'),
    train('ret-train', 6, '12008 Mysuru Shatabdi', P.mysuruJn, P.ksr, '17:15', '19:45', 600),
    cab('ret-home', 7, P.ksr, P.home, '19:55', '20:25'),
  ]);
}

/** Hotel -> cab -> client meeting at 10:30 in the same city (45 min to spare). */
function localMeeting(): Journey {
  return journey([cab('m1-to-venue', 1, P.hotel, P.office, '09:25', '09:45'), event('m1-event', 2, 'Client meeting', P.office, '10:30', '11:30')], 'trip_blr');
}

/** Hotel -> cab -> 12007 -> palace -> conference at 13:30. */
function morningTrain(): Journey {
  return journey([
    cab('e1-to-station', 1, P.hotel, P.ksr, '06:00', '06:20'),
    train('e1-train', 2, '12007 Mysuru Shatabdi', P.ksr, P.mysuruJn, '06:40', '09:10', 600),
    cab('d1-to-visit1', 3, P.mysuruJn, P.palace, '09:20', '09:35'),
    visit('d1-visit1', 4, P.palace, '09:35', '11:05'),
    cab('e1-to-venue', 5, P.palace, P.venue, '11:05', '11:21'),
    event('e1-event', 6, 'Conference', P.venue, '13:30', '15:00'),
  ]);
}

const timetable: TransportOption[] = [
  card({ id: 'm1', mode: 'train', name: '12007 Mysuru Shatabdi', amount: 600, departAt: at('06:40'), arriveAt: at('09:10'), fromPoint: P.ksr, toPoint: P.mysuruJn, travelClass: 'CC' }),
  card({ id: 'm2', mode: 'train', name: '16231 Mysuru Express', amount: 200, departAt: at('08:50'), arriveAt: at('11:20'), fromPoint: P.ksr, toPoint: P.mysuruJn, travelClass: '2S' }),
  card({ id: 'r1', mode: 'train', name: '12008 Mysuru Shatabdi', amount: 600, departAt: at('17:15'), arriveAt: at('19:45'), fromPoint: P.mysuruJn, toPoint: P.ksr, travelClass: 'CC' }),
  card({ id: 'r2', mode: 'train', name: '16218 Chamundi Express', amount: 180, departAt: at('18:00'), arriveAt: at('21:00'), fromPoint: P.mysuruJn, toPoint: P.ksr, travelClass: '2S' }),
  card({ id: 'r3', mode: 'train', name: '12614 Tippu Express', amount: 250, departAt: at('11:15', '2026-11-21'), arriveAt: at('14:00', '2026-11-21'), fromPoint: P.mysuruJn, toPoint: P.ksr, travelClass: '2S' }),
];

let gateway: FakeGateway;
const live: TransportOption[] = [];
beforeAll(async () => {
  gateway = await startFakeGateway({ places: {}, timetable: live, stays: [] });
});
afterAll(async () => gateway.close());
beforeEach(() => {
  live.splice(0, live.length, ...timetable);
  gateway.calls.length = 0;
});

function expectValid(j: unknown) {
  const parsed = Journey.parse(j);
  const events = parsed.stages.filter(isFixedEvent).map((s) => ({ id: s.id, label: s.event!.label, at: s.event!.at }));
  expect(validateJourney(parsed, { events }).errors).toEqual([]);
  parsed.stages.forEach((s, i) => {
    const prev = parsed.stages[i - 1];
    if (prev) expect(Date.parse(s.startAt)).toBeGreaterThanOrEqual(Date.parse(prev.endAt));
    if (isFixedEvent(s) && prev) expect(mins(prev.endAt, s.startAt)).toBeGreaterThanOrEqual(MIN_EVENT_BUFFER_MIN);
  });
  return parsed;
}

const heal = new JourneyHealService();
const run = (current: Journey, stageId: string, signal: { kind: string; minutes?: number }) =>
  heal.heal({ toolBaseUrl: gateway.url, authToken: 't', tripId: current.tripId, currentJourney: current, change: { stageId, action: 'heal', signal } });

async function failure(p: Promise<unknown>): Promise<PlannerError> {
  const err = await p.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(PlannerError);
  return err as PlannerError;
}

describe('heal: the trip home has no event after it', () => {
  it('a cancelled train home is replaced by another train that day, towards home', async () => {
    const current = withReturn();
    const res = await run(current, 'ret-train', { kind: 'cancel' });
    const s = expectValid(res.journey).stages;

    expect(s.slice(0, 5)).toEqual(current.stages.slice(0, 5));
    const trains = s.filter((x) => x.kind === 'transport');
    expect(trains.map((x) => x.title)).toEqual(['12007 Mysuru Shatabdi', '16218 Chamundi Express']);
    // Already at Mysuru Junction: no cab to the station; the last cab ends at home.
    expect(s[5].title).toBe('16218 Chamundi Express');
    expect(s.at(-1)!.kind).toBe('commute');
    expect(s.at(-1)!.to!.name).toBe('Indiranagar');
    expect(s.at(-1)!.startAt.slice(0, 10)).toBe('2026-11-20');
    expect(res.summary).toBe('Train 12008 Mysuru Shatabdi is cancelled. Moved you to 16218 Chamundi Express to get you to Indiranagar.');
    // Same day only: trains and flights on 20 Nov, and the cancelled train is never offered again.
    expect(gateway.calls.filter((c) => c.tool === 'search_transport').map((c) => `${c.body.mode} ${c.body.date}`)).toEqual(['train 2026-11-20', 'flight 2026-11-20']);
  });

  it('a missed train home (running late) is replaced the same way', async () => {
    const res = await run(withReturn(), 'ret-train', { kind: 'running_late', minutes: 120 });
    const s = expectValid(res.journey).stages;
    expect(s.filter((x) => x.kind === 'transport').at(-1)!.title).toBe('16218 Chamundi Express');
    expect(s.at(-1)!.to!.name).toBe('Indiranagar');
  });

  it('moves to the next day only when nothing runs that day, and says so', async () => {
    live.splice(live.findIndex((c) => c.id === 'r2'), 1);
    const res = await run(withReturn(), 'ret-train', { kind: 'cancel' });
    const s = expectValid(res.journey).stages;
    expect(s.filter((x) => x.kind === 'transport').at(-1)!.title).toBe('12614 Tippu Express');
    expect(res.summary).toContain('Moved you to 12614 Tippu Express to get you to Indiranagar.');
    expect(res.summary).toContain('so the new plan leaves on 2026-11-21');
    expect(gateway.calls.filter((c) => c.tool === 'search_transport').map((c) => c.body.date)).toEqual(['2026-11-20', '2026-11-20', '2026-11-21', '2026-11-21']);
  });

  it('nothing either day: fails with an alert for the traveller, not "no event to plan towards"', async () => {
    live.splice(0, live.length, timetable[0], timetable[1]);
    const err = await failure(run(withReturn(), 'ret-train', { kind: 'cancel' }));
    expect(err.message).not.toContain('no event to plan towards');
    expect(err.alert).toBe('Train 12008 Mysuru Shatabdi is cancelled, and we found no other way to Indiranagar that day or the next.');
  });
});

describe('heal: a late cab before a fixed event', () => {
  it('a cab 30 min late is replaced by a new cab that still makes the meeting', async () => {
    const res = await run(localMeeting(), 'm1-to-venue', { kind: 'delay', minutes: 30 });
    const s = expectValid(res.journey).stages;
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({ id: 'm1-to-venue-h4', kind: 'commute', startAt: at('09:35') });
    expect(mins(s[0].endAt, at('10:30'))).toBeGreaterThanOrEqual(MIN_EVENT_BUFFER_MIN);
    expect(res.summary).toBe('Your cab to Koramangala Office is 30 min late. Booked a new cab to reach your 10:30 client meeting.');
  });

  it('a late cab to the station that would miss the train: a new cab still catches it', async () => {
    const res = await run(morningTrain(), 'e1-to-station', { kind: 'delay', minutes: 30 });
    const s = expectValid(res.journey).stages;
    expect(s[0].id).toBe('e1-to-station-h4');
    expect(s[1].title).toBe('12007 Mysuru Shatabdi');
    expect(res.summary).toBe('Your cab to KSR Bengaluru is 30 min late. Booked a new cab to reach your 13:30 conference.');
  });

  it('running 40 min late for the station cab: a later train, from the tools', async () => {
    const res = await run(morningTrain(), 'e1-to-station', { kind: 'running_late', minutes: 40 });
    const s = expectValid(res.journey).stages;
    expect(s.find((x) => x.kind === 'transport')!.title).toBe('16231 Mysuru Express');
    expect(s[0].startAt >= at('06:40')).toBe(true);
    expect(res.summary).toBe(
      'You are running 40 min late for your cab to KSR Bengaluru. Moved you to 16231 Mysuru Express to reach your 13:30 conference. Dropped your stop at Mysore Palace to make it in time.',
    );
  });

  it('too late for any cab: a clear "about N min late" alert', async () => {
    const err = await failure(run(localMeeting(), 'm1-to-venue', { kind: 'running_late', minutes: 60 }));
    expect(err.alert).toMatch(
      /^You are running 60 min late for your cab to Koramangala Office\. You'll be about \d+ min late for your 10:30 client meeting: the earliest you can get there is 10:\d\d\. Let them know you're running late\.$/,
    );
  });

  it('on time but under 30 min to spare: says how little time there is', async () => {
    const err = await failure(run(localMeeting(), 'm1-to-venue', { kind: 'running_late', minutes: 35 }));
    expect(err.alert).toMatch(/^You are running 35 min late for your cab to Koramangala Office\. You'll reach your 10:30 client meeting at 10:\d\d, only \d+ min before it starts, and no faster way was found\.$/);
  });
});
