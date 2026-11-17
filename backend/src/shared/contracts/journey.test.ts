import { describe, expect, it } from 'vitest';
import { computeTotals, isArrivalAnchor, Journey, MAX_ROAD_KM, roadLegTooLong, Stage, validateJourney, type Extra, type MapPoint } from './journey.js';

const HOME: MapPoint = { name: 'Nizampet', lat: 17.5167, lng: 78.3833 };
const SECUNDERABAD: MapPoint = { name: 'Secunderabad Jn', lat: 17.4344, lng: 78.5013 };
const CHENNAI_CENTRAL: MapPoint = { name: 'Chennai Central', lat: 13.0827, lng: 80.2757 };
const CONSULATE: MapPoint = { name: 'US Consulate, Chennai', lat: 13.0524, lng: 80.2518 };
const HOTEL: MapPoint = { name: 'Hotel Ambassador, Egmore', lat: 13.0732, lng: 80.2609 };

type StageInput = Partial<Stage> & Pick<Stage, 'id' | 'kind' | 'startAt' | 'endAt'>;

let order = 0;
function stage(input: StageInput): Stage {
  order += 1;
  return Stage.parse({
    order,
    title: input.id,
    subtitle: '',
    durationMin: Math.round((Date.parse(input.endAt) - Date.parse(input.startAt)) / 60000),
    amount: null,
    valueState: 'unknown',
    locked: input.kind === 'event',
    extras: [],
    ...input,
  });
}

function extra(input: Partial<Extra> & Pick<Extra, 'id'>): Extra {
  return { kind: 'break', title: 'Chai', durationMin: 15, amount: null, valueState: 'estimate', ...input };
}

const INTERVIEW = { id: 'ev1', label: 'Visa interview', at: '2026-11-19T10:00:00+05:30', place: CONSULATE, placeText: 'US Consulate, Chennai' };

function chennaiStages(): Stage[] {
  order = 0;
  return [
    stage({ id: 'to-station', kind: 'commute', mode: 'cab', from: HOME, to: SECUNDERABAD, startAt: '2026-11-18T16:30:00+05:30', endAt: '2026-11-18T17:20:00+05:30', amount: 420, valueState: 'estimate', extras: [extra({ id: 'chai', amount: 40 })] }),
    stage({ id: 'train', kind: 'transport', mode: 'train', from: SECUNDERABAD, to: CHENNAI_CENTRAL, startAt: '2026-11-18T18:10:00+05:30', endAt: '2026-11-19T06:50:00+05:30', amount: 1675, valueState: 'quote', locked: true }),
    stage({ id: 'to-hotel', kind: 'commute', mode: 'auto', from: CHENNAI_CENTRAL, to: HOTEL, startAt: '2026-11-19T07:00:00+05:30', endAt: '2026-11-19T07:20:00+05:30', amount: 120, valueState: 'estimate' }),
    stage({ id: 'freshen-up', kind: 'stay', from: HOTEL, to: HOTEL, startAt: '2026-11-19T07:20:00+05:30', endAt: '2026-11-19T09:00:00+05:30', amount: 1800, valueState: 'quote' }),
    stage({ id: 'to-consulate', kind: 'commute', mode: 'cab', from: HOTEL, to: CONSULATE, startAt: '2026-11-19T09:00:00+05:30', endAt: '2026-11-19T09:20:00+05:30', amount: null, valueState: 'unknown' }),
    stage({ id: 'interview', kind: 'event', startAt: INTERVIEW.at, endAt: '2026-11-19T11:00:00+05:30', event: { label: INTERVIEW.label, at: INTERVIEW.at, place: CONSULATE, kind: 'fixed' } }),
  ];
}

describe('computeTotals', () => {
  it('solo: the headline is per person, and both totals are equal', () => {
    const totals = computeTotals(chennaiStages(), 1);
    expect(totals).toEqual({
      perPerson: 420 + 40 + 1675 + 120 + 1800,
      group: 420 + 40 + 1675 + 120 + 1800,
      headline: 'person',
      approxPortionPerPerson: 420 + 40 + 120,
      travelMin: 50 + 760 + 20 + 20,
      startAt: '2026-11-18T16:30:00+05:30',
      endAt: '2026-11-19T11:00:00+05:30',
    });
  });

  it('2 people in 1 room: each pays half the room; the group pays the room once', () => {
    const totals = computeTotals(chennaiStages(), 2);
    expect(totals.headline).toBe('group');
    expect(totals.perPerson).toBe(420 + 40 + 1675 + 120 + 900);
    expect(totals.group).toBe((420 + 40 + 1675 + 120) * 2 + 1800);
    expect(totals.group).toBe(totals.perPerson! * 2);
  });

  it('3 people in 2 rooms: each pays two rooms ÷ 3, rounded to the rupee', () => {
    order = 0;
    const stay = stage({ id: 'stay', kind: 'stay', startAt: '2026-11-19T14:00:00+05:30', endAt: '2026-11-20T11:00:00+05:30', amount: 2999, valueState: 'quote' });
    const bus = stage({ id: 'bus', kind: 'transport', mode: 'bus', startAt: '2026-11-20T12:00:00+05:30', endAt: '2026-11-20T15:00:00+05:30', amount: 500, valueState: 'quote' });
    const totals = computeTotals([stay, bus], 3);
    expect(totals.perPerson).toBe(Math.round((2999 * 2) / 3) + 500);
    expect(totals.perPerson).toBe(2499);
    expect(totals.group).toBe(2999 * 2 + 500 * 3);
    expect(totals.group! - totals.perPerson! * 3).toBe(1);
  });

  it.each([
    [1, 1],
    [2, 1],
    [3, 2],
    [4, 2],
    [5, 3],
  ])('stays are per room, two people a room rounded up: %i travellers → %i rooms', (travellers, rooms) => {
    order = 0;
    const stay = stage({ id: 'stay', kind: 'stay', startAt: '2026-11-19T14:00:00+05:30', endAt: '2026-11-20T11:00:00+05:30', amount: 3000, valueState: 'quote' });
    const bus = stage({ id: 'bus', kind: 'transport', mode: 'bus', startAt: '2026-11-20T12:00:00+05:30', endAt: '2026-11-20T15:00:00+05:30', amount: 500, valueState: 'quote' });
    const totals = computeTotals([stay, bus], travellers);
    expect(totals.group).toBe(3000 * rooms + 500 * travellers);
    expect(totals.perPerson).toBe(Math.round((3000 * rooms) / travellers) + 500);
  });

  it('an estimated stay counts in the approximate portion as each person\'s share', () => {
    order = 0;
    const stay = stage({ id: 'homestay', kind: 'stay', startAt: '2026-11-19T14:00:00+05:30', endAt: '2026-11-20T11:00:00+05:30', amount: 2500, valueState: 'estimate' });
    const auto = stage({ id: 'auto', kind: 'commute', mode: 'auto', startAt: '2026-11-20T11:00:00+05:30', endAt: '2026-11-20T11:20:00+05:30', amount: 100, valueState: 'estimate' });
    expect(computeTotals([stay, auto], 3)).toMatchObject({ perPerson: 1667 + 100, approxPortionPerPerson: 1667 + 100, group: 5000 + 300 });
  });

  it('null amounts are skipped, and all-null totals are null with no estimate portion', () => {
    order = 0;
    const known = stage({ id: 'walk', kind: 'commute', mode: 'walk', startAt: '2026-11-19T09:00:00+05:30', endAt: '2026-11-19T09:10:00+05:30', amount: 0, valueState: 'estimate' });
    const unknown = stage({ id: 'cab', kind: 'commute', mode: 'cab', startAt: '2026-11-19T09:10:00+05:30', endAt: '2026-11-19T09:40:00+05:30', extras: [extra({ id: 'wait', kind: 'wait', amount: null, valueState: 'unknown' })] });
    expect(computeTotals([known, unknown], 3)).toMatchObject({ perPerson: 0, group: 0, approxPortionPerPerson: 0, travelMin: 40 });
    expect(computeTotals([unknown], 3)).toMatchObject({ perPerson: null, group: null, approxPortionPerPerson: 0, headline: 'group' });
    const unpricedStay = stage({ id: 'stay', kind: 'stay', startAt: '2026-11-19T09:40:00+05:30', endAt: '2026-11-19T18:00:00+05:30' });
    expect(computeTotals([unknown, unpricedStay], 3)).toMatchObject({ perPerson: null, group: null });
    expect(computeTotals([known, unpricedStay], 3)).toMatchObject({ perPerson: 0, group: 0 });
  });

  it('estimates from stages and extras make up the approximate portion; quotes do not', () => {
    order = 0;
    const train = stage({ id: 'train', kind: 'transport', mode: 'train', startAt: '2026-11-18T18:10:00+05:30', endAt: '2026-11-19T06:50:00+05:30', amount: 1675, valueState: 'quote', extras: [extra({ id: 'dinner', amount: 150 })] });
    const auto = stage({ id: 'auto', kind: 'commute', mode: 'auto', startAt: '2026-11-19T07:00:00+05:30', endAt: '2026-11-19T07:20:00+05:30', amount: 120, valueState: 'estimate', extras: [extra({ id: 'detour', kind: 'detour', amount: 60 })] });
    const totals = computeTotals([train, auto], 1);
    expect(totals.perPerson).toBe(1675 + 150 + 120 + 60);
    expect(totals.approxPortionPerPerson).toBe(150 + 120 + 60);
  });

  it('extras on a stay are per person, not per room', () => {
    order = 0;
    const stay = stage({ id: 'stay', kind: 'stay', startAt: '2026-11-19T14:00:00+05:30', endAt: '2026-11-20T11:00:00+05:30', amount: 2000, valueState: 'quote', extras: [extra({ id: 'breakfast', amount: 200 })] });
    expect(computeTotals([stay], 4)).toMatchObject({ perPerson: 1000 + 200, group: 2000 * 2 + 200 * 4 });
  });

  it('travel time counts transport and commute stages only', () => {
    const totals = computeTotals(chennaiStages(), 1);
    expect(totals.travelMin).toBe(850);
  });

  it('startAt and endAt follow stage order, not array order', () => {
    const stages = chennaiStages();
    const totals = computeTotals([...stages].reverse(), 1);
    expect([totals.startAt, totals.endAt]).toEqual(['2026-11-18T16:30:00+05:30', '2026-11-19T11:00:00+05:30']);
  });

  it('needs at least one stage', () => {
    expect(() => computeTotals([], 1)).toThrow();
  });
});

describe('validateJourney', () => {
  const trip = { events: [INTERVIEW] };

  it('a connected journey with a locked event and a 40 min buffer is clean', () => {
    expect(validateJourney({ stages: chennaiStages() }, trip)).toEqual({ errors: [], warnings: [] });
  });

  it('the Journey schema accepts it with computed totals', () => {
    const stages = chennaiStages();
    const journey = Journey.parse({ tripId: 'chennai', version: 1, title: 'Hyderabad → Chennai', travellers: 1, currency: 'INR', totals: computeTotals(stages, 1), stages, warnings: [] });
    expect(journey.stages).toHaveLength(6);
  });

  it('an overlap is an error', () => {
    const stages = chennaiStages();
    stages[2] = { ...stages[2]!, startAt: '2026-11-19T06:30:00+05:30' };
    expect(validateJourney({ stages }, trip).errors).toEqual(["Stage 'to-hotel' overlaps 'train'"]);
  });

  it('an overlap with a long earlier stage, not just the one before, is an error', () => {
    order = 0;
    const stay = stage({ id: 'stay', kind: 'stay', from: HOTEL, to: HOTEL, startAt: '2026-11-19T07:00:00+05:30', endAt: '2026-11-19T12:00:00+05:30' });
    const walk = stage({ id: 'walk', kind: 'commute', mode: 'walk', from: HOTEL, to: HOTEL, startAt: '2026-11-19T08:00:00+05:30', endAt: '2026-11-19T08:10:00+05:30' });
    const cab = stage({ id: 'cab', kind: 'commute', mode: 'cab', from: HOTEL, to: HOTEL, startAt: '2026-11-19T08:10:00+05:30', endAt: '2026-11-19T08:30:00+05:30' });
    expect(validateJourney({ stages: [stay, walk, cab] }, { events: [] }).errors).toEqual(["Stage 'walk' overlaps 'stay'", "Stage 'cab' overlaps 'stay'"]);
  });

  it('stages out of startAt order, or with order going backwards, are errors', () => {
    const stages = chennaiStages();
    const swapped = [stages[0]!, stages[2]!, stages[1]!, ...stages.slice(3)];
    const { errors } = validateJourney({ stages: swapped }, trip);
    expect(errors).toContain("Stage 'train' starts before 'to-hotel'; stages must be ordered by startAt");
    expect(errors).toContain("Stage 'train' has order 2, not after 'to-hotel' (3)");
  });

  it('a stage that ends before it starts is an error', () => {
    const stages = chennaiStages();
    stages[0] = { ...stages[0]!, endAt: '2026-11-18T16:00:00+05:30' };
    expect(validateJourney({ stages }, trip).errors).toEqual(["Stage 'to-station' ends before it starts"]);
  });

  it('a missing event is an error', () => {
    const stages = chennaiStages().slice(0, 5);
    expect(validateJourney({ stages }, trip).errors).toEqual(["Trip event 'ev1' (Visa interview at 2026-11-19T10:00:00+05:30) is missing from the journey"]);
  });

  it('an event stage at the wrong time does not count as the event', () => {
    const stages = chennaiStages();
    const last = stages[5]!;
    stages[5] = { ...last, startAt: '2026-11-19T10:30:00+05:30', event: { ...last.event!, at: '2026-11-19T10:30:00+05:30' } };
    expect(validateJourney({ stages }, trip).errors).toEqual(["Trip event 'ev1' (Visa interview at 2026-11-19T10:00:00+05:30) is missing from the journey"]);
  });

  it('an event stage whose startAt differs from the event time is an error', () => {
    const stages = chennaiStages();
    stages[5] = { ...stages[5]!, startAt: '2026-11-19T09:45:00+05:30' };
    expect(validateJourney({ stages }, trip).errors).toEqual(["Event stage 'interview' starts at 2026-11-19T09:45:00+05:30, not at the event time 2026-11-19T10:00:00+05:30"]);
  });

  it('the same instant written in UTC matches the event', () => {
    const stages = chennaiStages();
    const last = stages[5]!;
    stages[5] = { ...last, startAt: '2026-11-19T04:30:00Z', event: { ...last.event!, at: '2026-11-19T04:30:00.000Z' } };
    expect(validateJourney({ stages }, trip).errors).toEqual([]);
  });

  it('an unlocked event stage is rejected by the schema and by validateJourney', () => {
    const stages = chennaiStages();
    expect(Stage.safeParse({ ...stages[5]!, locked: false }).success).toBe(false);
    stages[5] = { ...stages[5]!, locked: false };
    expect(validateJourney({ stages }, trip).errors).toEqual(["Event stage 'interview' must be locked"]);
  });

  it('a late arrival (under 30 min before the event) is a warning, not an error', () => {
    const stages = chennaiStages();
    stages[4] = { ...stages[4]!, startAt: '2026-11-19T09:00:00+05:30', endAt: '2026-11-19T09:45:00+05:30', durationMin: 45 };
    const check = validateJourney({ stages }, trip);
    expect(check.errors).toEqual([]);
    expect(check.warnings).toEqual(["Stage 'to-consulate' ends 15 min before Visa interview; aim for at least 30 min"]);
  });

  it('an "Arrive at" anchor is when the traveller arrives: the cab ending right at it is no warning', () => {
    const stages = chennaiStages();
    const arrive = { ...stages[5]!, title: 'Arrive at Chennai', startAt: '2026-11-19T09:45:00+05:30', endAt: '2026-11-19T09:45:00+05:30', durationMin: 0 };
    stages[4] = { ...stages[4]!, startAt: '2026-11-19T09:00:00+05:30', endAt: '2026-11-19T09:45:00+05:30', durationMin: 45 };
    stages[5] = { ...arrive, event: { ...arrive.event!, label: 'Arrive at Chennai', at: '2026-11-19T09:45:00+05:30' } };
    const check = validateJourney({ stages }, { events: [{ id: 'ev1', label: 'Arrive at Chennai', at: '2026-11-19T09:45:00+05:30' }] });
    expect(check).toEqual({ errors: [], warnings: [] });
  });

  it('exactly 30 min before the event is fine', () => {
    const stages = chennaiStages();
    stages[4] = { ...stages[4]!, endAt: '2026-11-19T09:30:00+05:30' };
    expect(validateJourney({ stages }, trip).warnings).toEqual([]);
  });

  it('arriving after the event started is an overlap error, not a buffer warning', () => {
    const stages = chennaiStages();
    stages[4] = { ...stages[4]!, endAt: '2026-11-19T10:10:00+05:30' };
    expect(validateJourney({ stages }, trip)).toEqual({ errors: ["Stage 'interview' overlaps 'to-consulate'"], warnings: [] });
  });

  it('a gap of more than 2 km between consecutive stages is a warning; under 2 km is fine', () => {
    const stages = chennaiStages();
    stages[2] = { ...stages[2]!, from: { name: 'Chennai Egmore', lat: 13.0784, lng: 80.2617 } };
    expect(validateJourney({ stages }, trip)).toEqual({ errors: [], warnings: [] });
    stages[2] = { ...stages[2]!, from: { name: 'Guindy', lat: 13.0067, lng: 80.2206 } };
    expect(validateJourney({ stages }, trip).warnings).toEqual(["'train' ends at Chennai Central, 10.3 km from where 'to-hotel' starts (Guindy)"]);
  });

  it('an event stage connects through its place', () => {
    const stages = chennaiStages();
    stages[4] = { ...stages[4]!, to: HOTEL };
    expect(validateJourney({ stages }, trip).warnings).toEqual(["'to-consulate' ends at Hotel Ambassador, Egmore, 2.5 km from where 'interview' starts (US Consulate, Chennai)"]);
  });

  it('stages without points are not checked for gaps', () => {
    const stages = chennaiStages().map(({ from: _from, to: _to, ...rest }) => rest as Stage);
    expect(validateJourney({ stages }, trip).warnings).toEqual([]);
  });
});

describe('arrival anchors', () => {
  const ARRIVE = { id: 'ev_arrive', label: 'Arrive in Chennai', at: '2026-11-19T14:00:00+05:30', place: HOTEL, placeText: 'Chennai' };

  it('labels starting with "Arrive " are anchors', () => {
    expect(['Arrive in Chennai', 'Arrive at Goa', ' Arrive in Pune'].map(isArrivalAnchor)).toEqual([true, true, true]);
    expect(['Arrival party', 'Visa interview', 'Arrive'].map(isArrivalAnchor)).toEqual([false, false, false]);
  });

  it('an anchor can be the last stage with no duration, and is checked like any event', () => {
    order = 0;
    const train = stage({ id: 'train', kind: 'transport', mode: 'train', from: SECUNDERABAD, to: CHENNAI_CENTRAL, startAt: '2026-11-18T18:10:00+05:30', endAt: '2026-11-19T06:50:00+05:30', amount: 1675, valueState: 'quote', locked: true });
    const cab = stage({ id: 'to-hotel', kind: 'commute', mode: 'cab', from: CHENNAI_CENTRAL, to: HOTEL, startAt: '2026-11-19T07:00:00+05:30', endAt: '2026-11-19T07:20:00+05:30', amount: 200, valueState: 'estimate' });
    const anchor = stage({ id: 'arrive', kind: 'event', startAt: ARRIVE.at, endAt: ARRIVE.at, event: { label: ARRIVE.label, at: ARRIVE.at, place: HOTEL, kind: 'fixed' } });
    expect(anchor.durationMin).toBe(0);
    expect(validateJourney({ stages: [train, cab, anchor] }, { events: [ARRIVE] })).toEqual({ errors: [], warnings: [] });
    expect(computeTotals([train, cab, anchor], 1).endAt).toBe(ARRIVE.at);
    expect(validateJourney({ stages: [train, cab] }, { events: [ARRIVE] }).errors).toEqual(["Trip event 'ev_arrive' (Arrive in Chennai at 2026-11-19T14:00:00+05:30) is missing from the journey"]);
  });
});

describe('Stage.status', () => {
  const base = { id: 's', order: 1, kind: 'commute', title: 'Cab', subtitle: '', startAt: '2026-11-18T16:30:00+05:30', endAt: '2026-11-18T17:00:00+05:30', durationMin: 30, amount: null, valueState: 'unknown', locked: false, extras: [] };

  it('is optional, and planned, on_board, done and took_other are the only values', () => {
    expect(Stage.parse(base).status).toBeUndefined();
    for (const status of ['planned', 'on_board', 'done', 'took_other'] as const) expect(Stage.parse({ ...base, status }).status).toBe(status);
    expect(Stage.safeParse({ ...base, status: 'boarding' }).success).toBe(false);
  });
});

describe('road legs are never longer than 300 km or 6 h', () => {
  const check = validateJourney;
  const leg = (to: { name: string; lat: number; lng: number }, durationMin: number) => ({
    id: 'cab',
    order: 1,
    kind: 'commute' as const,
    mode: 'cab' as const,
    title: `Cab to ${to.name}`,
    subtitle: '',
    from: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
    to,
    startAt: '2026-12-05T08:00:00+05:30',
    endAt: new Date(Date.parse('2026-12-05T08:00:00+05:30') + durationMin * 60000).toISOString(),
    durationMin,
    amount: 1000,
    valueState: 'estimate' as const,
    locked: false,
    extras: [],
  });

  it('a 5905 km "Cab to Vietnam" is an error, not a warning', () => {
    const res = check({ stages: [leg({ name: 'Vietnam', lat: 14.06, lng: 108.28 }, 6000)] }, { events: [] });
    expect(res.errors).toEqual([expect.stringMatching(/^Stage 'cab': 'Cab to Vietnam' is over 300 km \(\d+ km in a straight line\); a hop that long needs a train or flight$/)]);
  });

  it('a 7 h ride is an error; a 2 h airport transfer is fine', () => {
    expect(roadLegTooLong(leg({ name: 'Nearby', lat: 17.5, lng: 78.5 }, 420))).toMatch(/takes 7 h by road/);
    expect(roadLegTooLong(leg({ name: 'Madurai Airport', lat: 17.9, lng: 78.9 }, 120))).toBeNull();
    expect(MAX_ROAD_KM).toBe(300);
  });
});
