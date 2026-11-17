/**
 * Sightseeing stops are optional when a journey changes: heal (disruption agent) and replan
 * ('alternative') shorten or drop them before they give up on a fixed event. Against the fake tool
 * gateway only; nothing reaches a live provider.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JourneyHealService } from '../../src/agents/disruption-agent/heal/journey-heal.service.js';
import { computeTotals, isFixedEvent, isSightseeing, Journey, MapPoint, MIN_EVENT_BUFFER_MIN, Stage, validateJourney } from '../../src/shared/contracts/journey.js';
import { GatewayJourneyPlannerService } from '../../src/runtime/journey/gateway-journey-planner.service.js';
import { card, FakeGateway, startFakeGateway } from '../helpers/fake-tool-gateway.js';

const P = {
  hotel: { name: 'Hotel Central', lat: 12.9768, lng: 77.5901 },
  ksr: { name: 'KSR Bengaluru', lat: 12.9776, lng: 77.5684 },
  mysuruJn: { name: 'Mysuru Junction', lat: 12.3157, lng: 76.6457 },
  palace: { name: 'Mysore Palace', lat: 12.3052, lng: 76.6552 },
  zoo: { name: 'Mysuru Zoo', lat: 12.3024, lng: 76.6644 },
  venue: { name: 'Infosys Mysuru Campus', lat: 12.3375, lng: 76.6194 },
};

const at = (hhmm: string) => `2026-11-20T${hhmm}:00+05:30`;
const mins = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);
const base = { extras: [], valueState: 'estimate' as const, locked: false };

function cab(id: string, order: number, from: MapPoint, to: MapPoint, start: string, end: string): Stage {
  return { ...base, id, order, kind: 'commute', mode: 'cab', title: `Cab to ${to.name}`, subtitle: '', from, to, startAt: at(start), endAt: at(end), durationMin: mins(at(start), at(end)), amount: 200 };
}
function visit(id: string, order: number, place: MapPoint, start: string, end: string): Stage {
  return { ...base, id, order, kind: 'event', title: place.name, subtitle: 'Sightseeing · about 90 min', from: place, to: place, startAt: at(start), endAt: at(end), durationMin: mins(at(start), at(end)), amount: null, valueState: 'unknown', event: { label: `Sightseeing: ${place.name}`, at: at(start), place, kind: 'sightseeing' } };
}
const train: Stage = { ...base, id: 'e1-train', order: 2, kind: 'transport', mode: 'train', title: '12007 Mysuru Shatabdi', subtitle: 'CC', from: P.ksr, to: P.mysuruJn, startAt: at('06:40'), endAt: at('09:10'), durationMin: 150, amount: 600, valueState: 'quote' };
const conference: Stage = { ...base, id: 'e1-event', order: 7, kind: 'event', title: 'Conference', subtitle: 'Mysuru', from: P.venue, to: P.venue, startAt: at('13:30'), endAt: at('15:00'), durationMin: 90, amount: null, valueState: 'unknown', locked: true, event: { label: 'Conference', at: at('13:30'), place: P.venue, kind: 'fixed' } };

/** Hotel -> train -> palace (90 min) -> conference at 13:30. */
function oneStop(): Journey {
  const stages = [
    cab('e1-to-station', 1, P.hotel, P.ksr, '06:00', '06:20'),
    train,
    cab('d1-to-visit1', 3, P.mysuruJn, P.palace, '09:20', '09:35'),
    visit('d1-visit1', 4, P.palace, '09:35', '11:05'),
    cab('e1-to-venue', 5, P.palace, P.venue, '11:05', '11:21'),
    { ...conference, order: 6 },
  ];
  return journey(stages);
}

/** As oneStop, with the zoo after the palace. */
function twoStops(): Journey {
  const stages = [
    cab('e1-to-station', 1, P.hotel, P.ksr, '06:00', '06:20'),
    train,
    cab('d1-to-visit1', 3, P.mysuruJn, P.palace, '09:20', '09:35'),
    visit('d1-visit1', 4, P.palace, '09:35', '11:05'),
    cab('d1-to-visit2', 5, P.palace, P.zoo, '11:05', '11:15'),
    visit('d1-visit2', 6, P.zoo, '11:15', '12:15'),
    cab('e1-to-venue', 7, P.zoo, P.venue, '12:15', '12:35'),
    { ...conference, order: 8 },
  ];
  return journey(stages);
}

function journey(stages: Stage[]): Journey {
  return Journey.parse({ tripId: 'trip_mys', version: 3, title: 'Bengaluru → Mysuru', travellers: 1, currency: 'INR', totals: computeTotals(stages, 1), stages, warnings: [] });
}

let gateway: FakeGateway;
beforeAll(async () => {
  gateway = await startFakeGateway({
    places: {},
    timetable: [
      card({ id: 'm1', mode: 'train', name: '12007 Mysuru Shatabdi', amount: 600, departAt: at('06:40'), arriveAt: at('09:10'), fromPoint: P.ksr, toPoint: P.mysuruJn, travelClass: 'CC' }),
      card({ id: 'm2', mode: 'train', name: '16231 Mysuru Express', amount: 200, departAt: at('08:50'), arriveAt: at('11:20'), fromPoint: P.ksr, toPoint: P.mysuruJn, travelClass: '2S' }),
    ],
    stays: [],
  });
});
afterAll(async () => gateway.close());

/** The Journey rules with the trip's fixed events, and 30 min to spare before each. */
function expectValid(j: Journey) {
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
const delay = (minutes: number) => ({ stageId: 'e1-train', action: 'heal', signal: { kind: 'delay', minutes, source: 'railradar' }, reason: 'Train running late' });

describe('heal: sightseeing stops are optional', () => {
  it('a 3-hour delay on the morning train drops the sightseeing stop and still reaches the conference', async () => {
    gateway.calls.length = 0;
    const res = await heal.heal({ toolBaseUrl: gateway.url, authToken: 't', tripId: 'trip_mys', currentJourney: oneStop(), change: delay(180) });
    const j = expectValid(res.journey as unknown as Journey);
    const s = j.stages;

    expect(s.some(isSightseeing)).toBe(false);
    // The delayed train is kept (no new search); the cabs to and from the palace became one cab to the venue.
    expect(gateway.calls.filter((c) => c.tool === 'search_transport')).toHaveLength(0);
    expect(s.find((x) => x.id === 'e1-train')!.endAt).toBe(at('12:10'));
    const toVenue = s[s.length - 2];
    expect(toVenue.kind).toBe('commute');
    expect(toVenue.from!.name).toBe('Mysuru Junction');
    expect(toVenue.to!.name).toBe('Infosys Mysuru Campus');
    expect(s.at(-1)!.startAt).toBe(at('13:30'));
    expect(res.summary).toBe(
      'Train 12007 Mysuru Shatabdi is 180 min late. You still make your 13:30 conference; later stages were re-timed. Dropped your stop at Mysore Palace to make it in time.',
    );
    expect(res.warnings[0]).toBe(res.summary);
  });

  it('a 2-hour delay shortens the stop instead of dropping it', async () => {
    const res = await heal.heal({ toolBaseUrl: gateway.url, authToken: 't', tripId: 'trip_mys', currentJourney: oneStop(), change: delay(120) });
    const s = expectValid(res.journey as unknown as Journey).stages;
    const stop = s.find(isSightseeing)!;
    expect(stop.durationMin).toBe(45);
    expect(stop.startAt).toBe(at('11:35'));
    expect(stop.event!.at).toBe(stop.startAt);
    expect(stop.locked).toBe(false);
    expect(res.summary).toContain('Shortened your stop at Mysore Palace to 45 min.');
  });

  it('drops the latest stop first and keeps the earlier one', async () => {
    const res = await heal.heal({ toolBaseUrl: gateway.url, authToken: 't', tripId: 'trip_mys', currentJourney: twoStops(), change: delay(90) });
    const s = expectValid(res.journey as unknown as Journey).stages;
    expect(s.filter(isSightseeing).map((x) => x.title)).toEqual(['Mysore Palace']);
    expect(res.summary).toContain('Dropped your stop at Mysuru Zoo');
  });

  it('a journey with sightseeing stops and no delay comes back unchanged', async () => {
    const res = await heal.heal({ toolBaseUrl: gateway.url, authToken: 't', tripId: 'trip_mys', currentJourney: oneStop(), change: delay(0) });
    expect((res.journey as unknown as Journey).stages).toEqual(oneStop().stages);
    expect(res.summary).toBe('Train 12007 Mysuru Shatabdi is 0 min late. You still make your 13:30 conference; no changes needed.');
  });
});

describe('replan: alternative drops a sightseeing stop it no longer leaves time for', () => {
  it('takes the cheaper later train, drops the palace and its cab, and still reaches the conference', async () => {
    const planner = new GatewayJourneyPlannerService();
    gateway.calls.length = 0;
    const res = await planner.replanJourney(gateway.url, 't', 'trip_mys', oneStop(), { stageId: 'e1-train', action: 'alternative', hint: 'cheaper' });
    const s = expectValid(res.journey).stages;

    expect(s.find((x) => x.kind === 'transport')!.title).toBe('16231 Mysuru Express');
    expect(s.some(isSightseeing)).toBe(false);
    expect(s.some((x) => x.to?.name === 'Mysore Palace')).toBe(false);
    // Straight from the station to the venue.
    const toVenue = s[s.length - 2];
    expect(toVenue.from!.name).toBe('Mysuru Junction');
    expect(toVenue.to!.name).toBe('Infosys Mysuru Campus');
    expect(res.warnings).toEqual(['Dropped the stop at Mysore Palace: the new option arrives after it starts.']);
    expect(s.map((x) => x.order)).toEqual(s.map((_, i) => i + 1));
  });
});
