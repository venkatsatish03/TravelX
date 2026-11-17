import { describe, expect, it } from 'vitest';
import { computeTotals, isSoftGoal, Journey, Stage, type MapPoint } from '../../shared/contracts/journey.js';
import type { ITrip } from '../../shared/models.js';
import { moveSoftGoals, replanErrors } from './journey.agent.js';

const GOI: MapPoint = { name: 'Goa International Airport', lat: 15.38, lng: 73.83 };
const RGIA: MapPoint = { name: 'Rajiv Gandhi International Airport', lat: 17.24, lng: 78.43 };
const GOA: MapPoint = { name: 'Goa', lat: 15.4, lng: 73.9 };
const at = (time: string, day = '2026-12-05') => `${day}T${time}:00+05:30`;

type Input = Partial<Stage> & Pick<Stage, 'id' | 'kind' | 'startAt' | 'endAt'>;
const stage = (input: Input, order: number): Stage =>
  Stage.parse({ order, title: input.id, subtitle: '', durationMin: Math.round((Date.parse(input.endAt) - Date.parse(input.startAt)) / 60000), amount: null, valueState: 'unknown', locked: false, extras: [], ...input });

/** flight → cab → the goal (an "Arrive at Goa" anchor, or a wedding at the same time). */
function journey(label: string, arrive: string, flightId = 'flight'): Journey {
  const inputs: Input[] = [
    { id: flightId, kind: 'transport', mode: 'flight', title: flightId, from: RGIA, to: GOI, startAt: at('10:00'), endAt: at('11:30'), amount: 5000, valueState: 'quote' },
    { id: 'to-venue', kind: 'commute', mode: 'cab', from: GOI, to: GOA, startAt: at('12:00'), endAt: arrive, amount: 300, valueState: 'estimate' },
    { id: 'goal', kind: 'event', title: label, startAt: arrive, endAt: arrive, locked: true, event: { label, at: arrive, place: GOA, kind: 'fixed' } },
  ];
  const stages = inputs.map((s, i) => stage(s, i + 1));
  return Journey.parse({ tripId: 't1', version: 1, title: 'x', travellers: 1, currency: 'INR', totals: computeTotals(stages, 1), stages, warnings: [] });
}

/** The same journey with another flight and the goal at a new arrival time. */
function moved(base: Journey, arrive: string, day?: string): Journey {
  const arriveAt = day ? at(arrive, day) : at(arrive);
  const stages = base.stages.map((s) =>
    s.kind === 'transport'
      ? { ...s, id: `${s.id}-alt`, title: 'IndiGo 6E 300', startAt: at('13:00'), endAt: at('14:30') }
      : s.kind === 'commute'
        ? { ...s, startAt: at('15:00'), endAt: arriveAt }
        : { ...s, startAt: arriveAt, endAt: arriveAt, event: { ...s.event!, at: arriveAt } },
  );
  return { ...base, version: 2, stages };
}

describe('soft arrival goals in replans', () => {
  it('isSoftGoal: an "Arrive at" anchor, not a trip event or a sightseeing stop', () => {
    const j = journey('Arrive at Goa', at('12:40'));
    expect(isSoftGoal(j.stages[2]!)).toBe(true);
    expect(isSoftGoal(journey('Beach wedding', at('12:40')).stages[2]!)).toBe(false);
  });

  it('a soft goal may move to the new arrival on its day', () => {
    const base = journey('Arrive at Goa', at('12:40'));
    expect(replanErrors(base, moved(base, '15:25'), { stageId: 'flight', action: 'alternative' })).toEqual([]);
  });

  it('a soft goal may not move to another day', () => {
    const base = journey('Arrive at Goa', at('12:40'));
    expect(replanErrors(base, moved(base, '01:10', '2026-12-06'), { stageId: 'flight', action: 'alternative' })).toEqual([
      "Event stage 'goal' (Arrive at Goa) must stay on 2026-12-05",
    ]);
  });

  it('a fixed event still may not move', () => {
    const base = journey('Beach wedding', at('12:40'));
    expect(replanErrors(base, moved(base, '15:25'), { stageId: 'flight', action: 'alternative' })[0]).toMatch(/Beach wedding at .* is missing or moved/);
  });

  it("moveSoftGoals: the trip's \"Arrive at\" event follows the goal; other events stay", () => {
    const base = journey('Arrive at Goa', at('12:40'));
    const trip = {
      events: [
        { id: 'ev1', label: 'Arrive at Goa', at: new Date(at('12:40')), place: { name: 'Goa', lat: 15.49, lng: 73.82 }, placeText: 'Goa' },
        { id: 'ev2', label: 'Beach wedding', at: new Date(at('18:00')), place: GOA, placeText: 'Goa' },
      ],
    } as unknown as ITrip;
    moveSoftGoals(trip, moved(base, '15:25').stages);
    expect(trip.events.map((e) => [e.label, e.at.toISOString()])).toEqual([
      ['Arrive at Goa', new Date(at('15:25')).toISOString()],
      ['Beach wedding', new Date(at('18:00')).toISOString()],
    ]);
  });
});
