import { describe, expect, it } from 'vitest';
import { isFixedEvent, isSightseeing, Journey, Stage, StageEvent, computeTotals, validateJourney, type MapPoint } from '../../shared/contracts/journey.js';
import { assessImpact, cascade } from '../autoheal/autoheal.impact.js';
import { parseAgentJourney, replanErrors } from './journey.agent.js';

const VENUE: MapPoint = { name: 'Convention Centre', lat: 19.03, lng: 73.03 };
const STATION: MapPoint = { name: 'Bengaluru City', lat: 12.97, lng: 77.57 };
const MUMBAI: MapPoint = { name: 'Mumbai CSMT', lat: 18.94, lng: 72.83 };
const at = (time: string, day = '2026-11-20') => `${day}T${time}:00+05:30`;

type Input = Partial<Stage> & Pick<Stage, 'id' | 'kind' | 'startAt' | 'endAt'>;

function stage(input: Input, order: number): Stage {
  return Stage.parse({
    order,
    title: input.id,
    subtitle: '',
    durationMin: Math.round((Date.parse(input.endAt) - Date.parse(input.startAt)) / 60000),
    amount: null,
    valueState: 'unknown',
    locked: false,
    extras: [],
    ...input,
  });
}

function fixed(id: string, label: string, start: string, end: string, place = VENUE): Input {
  return { id, kind: 'event', startAt: start, endAt: end, locked: true, event: { label, at: start, place, kind: 'fixed' } };
}

function sights(id: string, start: string, end: string, place = STATION): Input {
  return { id, kind: 'event', title: `Sightseeing: ${id}`, startAt: start, endAt: end, locked: false, from: place, to: place, event: { label: `Sightseeing: ${id}`, at: start, place, kind: 'sightseeing' } };
}

/** interview (fixed) → sightseeing stop → cab → train → cab → conference (fixed). */
function journey(): Journey {
  const inputs: Input[] = [
    fixed('interview', 'Interview', at('10:00'), at('11:00'), STATION),
    sights('palace', at('12:00'), at('14:00')),
    { id: 'to-station', kind: 'commute', mode: 'cab', from: STATION, to: STATION, startAt: at('14:30'), endAt: at('15:00'), amount: 200, valueState: 'estimate' },
    { id: 'train', kind: 'transport', mode: 'train', title: '11302 Udyan Exp', from: STATION, to: MUMBAI, startAt: at('16:00'), endAt: at('06:00', '2026-11-21'), amount: 900, valueState: 'quote' },
    { id: 'to-venue', kind: 'commute', mode: 'cab', from: MUMBAI, to: VENUE, startAt: at('06:30', '2026-11-21'), endAt: at('07:30', '2026-11-21'), amount: 600, valueState: 'estimate' },
    fixed('conference', 'Conference', at('10:00', '2026-11-21'), at('11:00', '2026-11-21')),
  ];
  const stages = inputs.map((s, i) => stage(s, i + 1));
  return Journey.parse({ tripId: 't1', version: 1, title: 'x', travellers: 1, currency: 'INR', totals: computeTotals(stages, 1), stages, warnings: [] });
}

const TRIP_EVENTS = [
  { id: 'ev1', label: 'Interview', at: at('10:00') },
  { id: 'ev2', label: 'Conference', at: at('10:00', '2026-11-21') },
];

describe('StageEvent.kind', () => {
  it("defaults to 'fixed', so stored journeys without it read as before", () => {
    expect(StageEvent.parse({ label: 'Interview', at: at('10:00'), place: VENUE }).kind).toBe('fixed');
    const old = stage({ id: 'ev', kind: 'event', startAt: at('10:00'), endAt: at('11:00'), locked: true, event: { label: 'Interview', at: at('10:00'), place: VENUE } as StageEvent }, 1);
    expect([isFixedEvent(old), isSightseeing(old)]).toEqual([true, false]);
  });

  it('a fixed event must be locked and a sightseeing stop must not be', () => {
    expect(Stage.safeParse({ ...stage(fixed('ev', 'Interview', at('10:00'), at('11:00')), 1), locked: false }).success).toBe(false);
    expect(Stage.safeParse({ ...stage(sights('fort', at('12:00'), at('13:00')), 1), locked: true }).success).toBe(false);
    expect(Stage.safeParse(stage(sights('fort', at('12:00'), at('13:00')), 1)).success).toBe(true);
  });

  it('a sightseeing stop is not one of the trip events: validateJourney matches trip events to fixed events only', () => {
    const j = journey();
    expect(validateJourney(j, { events: TRIP_EVENTS }).errors).toEqual([]);
    // A sightseeing stop at the interview's time does not stand in for the missing interview.
    const swapped = j.stages.map((s) => (s.id === 'interview' ? { ...stage(sights('market', at('10:00'), at('11:00')), 1) } : s));
    expect(validateJourney({ stages: swapped }, { events: TRIP_EVENTS }).errors).toEqual([expect.stringMatching(/^Trip event 'ev1' .* is missing/)]);
  });
});

describe('parseAgentJourney', () => {
  const raw = (event: Record<string, unknown>, locked: boolean) => {
    const j = journey();
    return { ...j, stages: j.stages.map((s) => (s.id === 'palace' ? { ...s, locked, event: { ...event, at: s.startAt, place: STATION } } : s)) };
  };

  it("an old \"Sightseeing:\" label with no kind is read as a sightseeing stop and unlocked", () => {
    const stop = parseAgentJourney(raw({ label: 'Sightseeing: Palace' }, true)).stages.find((s) => s.id === 'palace')!;
    expect([stop.locked, stop.event?.kind]).toEqual([false, 'sightseeing']);
  });

  it('an explicit kind wins over the label; fixed events are always saved locked', () => {
    const asFixed = parseAgentJourney(raw({ label: 'Sightseeing: Palace', kind: 'fixed' }, false)).stages.find((s) => s.id === 'palace')!;
    expect([asFixed.locked, asFixed.event?.kind]).toEqual([true, 'fixed']);
    const asSights = parseAgentJourney(raw({ label: 'Palace walk', kind: 'sightseeing' }, true)).stages.find((s) => s.id === 'palace')!;
    expect([asSights.locked, asSights.event?.kind]).toEqual([false, 'sightseeing']);
  });
});

describe('replanErrors with sightseeing stops', () => {
  it('freezing stops at the last fixed event: stages after a sightseeing stop may change', () => {
    const base = journey();
    const next = { stages: base.stages.map((s) => (s.id === 'palace' ? { ...s, startAt: at('11:30'), endAt: at('13:30') } : s.id === 'to-station' ? { ...s, amount: 250 } : s)) };
    // The interview (stage 1) is the last fixed event before the cab: only it is frozen, so moving the stop is fine.
    expect(replanErrors(base, { stages: next.stages.map((s) => (s.id === 'to-station' ? { ...s, title: 'Auto to the station', mode: 'auto' } : s)) }, { stageId: 'to-station', action: 'alternative' })).toEqual([]);
  });

  it('a sightseeing stop can be removed, and the fixed events must stay', () => {
    const base = journey();
    const without = base.stages.filter((s) => s.id !== 'palace').map((s, i) => ({ ...s, order: i + 1 }));
    expect(replanErrors(base, { stages: without }, { stageId: 'palace', action: 'remove' })).toEqual([]);
    const movedConference = without.map((s) => (s.id === 'conference' ? { ...s, startAt: at('10:30', '2026-11-21'), event: { ...s.event!, at: at('10:30', '2026-11-21') } } : s));
    expect(replanErrors(base, { stages: movedConference }, { stageId: 'palace', action: 'remove' })).toEqual([expect.stringMatching(/^Event stage 'conference' \(Conference at .*\) is missing or moved$/)]);
  });

  it('a booked stage still comes back unchanged', () => {
    const base = journey();
    const next = { stages: base.stages.map((s) => (s.id === 'train' ? { ...s, title: 'Another train' } : s)) };
    expect(replanErrors(base, next, { stageId: 'palace', action: 'remove' }, new Set(['train']))).toContainEqual(expect.stringMatching(/'train' .* is booked and must come back unchanged$/));
  });
});

describe('auto-heal with sightseeing stops and booked stages', () => {
  const stages = () => [...journey().stages];

  it('a sightseeing stop is pushed later like a commute, not treated as an event the delay must reach', () => {
    const list = stages();
    const { broken, shifted } = cascade(list, 0, 0, 90);
    expect(broken).toBeNull();
    expect(shifted.find((s) => s.id === 'palace')!.startAt).toBe('2026-11-20T12:30:00+05:30');
  });

  it('a delay on a booked train heals from the stage after it, with the train shifted, like an on-board one', () => {
    const j = journey();
    const impact = assessImpact(j, new Map(), { stageId: 'train', kind: 'delay', minutes: 240 }, new Set(['train']));
    expect(impact).toMatchObject({ verdict: 'heal', fromStageId: 'to-venue', shift: { stageId: 'train', minutes: 240 } });
    expect(assessImpact(j, new Map(), { stageId: 'train', kind: 'delay', minutes: 240 })).toMatchObject({ verdict: 'heal', fromStageId: 'train', shift: null });
  });

  it('a cancelled or missed booked train is a warning, not a heal that would replace it', () => {
    const j = journey();
    const booked = new Set(['train']);
    expect(assessImpact(j, new Map(), { stageId: 'train', kind: 'cancel' }, booked)).toEqual({ verdict: 'minor', warning: "Train 11302 was cancelled. It's booked, so your plan keeps it: check with the operator" });
    expect(assessImpact(j, new Map(), { stageId: 'train', kind: 'running_late', minutes: 20 }, booked)).toMatchObject({ verdict: 'minor' });
    expect(assessImpact(j, new Map(), { stageId: 'train', kind: 'cancel' })).toMatchObject({ verdict: 'heal', fromStageId: 'train' });
  });

  it('being late for a sightseeing stop is not "late for your event"', () => {
    const impact = assessImpact(journey(), new Map(), { stageId: 'palace', kind: 'running_late', minutes: 20 });
    expect(impact).toMatchObject({ verdict: 'minor', warning: expect.stringMatching(/you'll still make your 10:00 conference$/) });
  });
});
