import { describe, expect, it } from 'vitest';
import type { Journey, MapPoint } from '../../shared/contracts/journey.js';
import type { TransportOption } from '../../shared/contracts/tools.js';
import { buildJourneyFromTools, CannotPlan, NO_BETTER, replanJourneyFromTools, type CallTool } from '../../testing/journey-builder.js';

// The fake AI's replan with hand-picked options, so each hint can be tested both ways.

const NOW = new Date('2030-03-01T00:00:00+05:30');
const DAY = '2030-03-04';
const HOME: MapPoint = { name: 'Home', lat: 17.39, lng: 78.49 };
const VENUE: MapPoint = { name: 'Venue', lat: 12.97, lng: 77.59 };
const STATION_A: MapPoint = { name: 'Station A', lat: 17.4, lng: 78.5 };
const STATION_B: MapPoint = { name: 'Station B', lat: 12.98, lng: 77.6 };
const AIRPORT_A: MapPoint = { name: 'Airport A', lat: 17.24, lng: 78.43 };
const AIRPORT_B: MapPoint = { name: 'Airport B', lat: 13.2, lng: 77.71 };
const EVENT = { label: 'Interview', at: `${DAY}T18:00:00+05:30`, placeText: 'Venue' };

function card(name: string, mode: 'train' | 'flight', depart: string, arrive: string, amount: number): TransportOption {
  const departAt = `${DAY}T${depart}:00+05:30`;
  const arriveAt = `${DAY}T${arrive}:00+05:30`;
  const durationMin = (Date.parse(arriveAt) - Date.parse(departAt)) / 60000;
  const [fromPoint, toPoint] = mode === 'train' ? [STATION_A, STATION_B] : [AIRPORT_A, AIRPORT_B];
  return { id: name, mode, name, travelClass: '3A', amount, depart, arrive, departAt, arriveAt, duration: `${durationMin} min`, durationMin, from: fromPoint.name, tag: '', tone: 'ok', note: '', valueState: 'quote', retrievedAt: NOW.toISOString(), fromPoint, toPoint };
}

const CURRENT = card('Current Express', 'train', '06:00', '12:00', 500);
const LATER_CHEAPER_TRAIN = card('Slow Passenger', 'train', '05:00', '12:30', 400);
const QUICK_DEAR_FLIGHT = card('Quick Air', 'flight', '09:00', '10:30', 3000);

function tools(cards: TransportOption[]): CallTool {
  return async <T,>(name: string, input: Record<string, unknown>): Promise<T> => {
    if (name === 'estimate_commute') {
      const to = typeof input['to'] === 'string' ? VENUE : (input['to'] as MapPoint);
      const far = typeof input['to'] === 'string';
      return { fromPoint: input['from'] as MapPoint, toPoint: to, km: far ? 600 : 5, minutes: 30, amount: 200, valueState: 'estimate' } as T;
    }
    if (name === 'search_transport') return { title: '', subtitle: '', filters: [], cards: cards.filter((c) => c.mode === input['mode'] && c.departAt.startsWith(String(input['date']))) } as T;
    throw new Error(`unexpected tool ${name}`);
  };
}

async function current(): Promise<Journey> {
  const { journey } = await buildJourneyFromTools(tools([CURRENT]), { tripId: 't', title: 'Test', travellers: 1, origin: HOME, events: [EVENT], now: NOW });
  expect(journey.stages.find((s) => s.kind === 'transport')?.title).toBe('Current Express');
  return journey;
}

async function replan(cards: TransportOption[], hint?: string) {
  const journey = await current();
  const change = { stageId: 'e1-train', action: 'alternative' as const, ...(hint ? { hint } : {}) };
  const next = await replanJourneyFromTools(tools([CURRENT, ...cards]), { current: journey, change, events: [EVENT], now: NOW });
  return next.stages.find((s) => s.kind === 'transport')!;
}

describe('fake AI replan hints are honest', () => {
  it('"cheaper" takes an option whose stage costs less', async () => {
    expect(await replan([LATER_CHEAPER_TRAIN, QUICK_DEAR_FLIGHT], 'cheaper')).toMatchObject({ title: 'Slow Passenger', amount: 400 });
  });

  it('"cheaper" with nothing cheaper fails with "No cheaper option found"', async () => {
    await expect(replan([QUICK_DEAR_FLIGHT], 'cheaper')).rejects.toEqual(new CannotPlan(NO_BETTER.cheaper));
    expect(NO_BETTER.cheaper).toBe('No cheaper option found');
  });

  it('"faster" takes an option that arrives earlier or is shorter door to door', async () => {
    expect(await replan([LATER_CHEAPER_TRAIN, QUICK_DEAR_FLIGHT], 'faster')).toMatchObject({ title: 'Quick Air', amount: 3000 });
  });

  it('"faster" with nothing faster fails with "No faster option found", even when a cheaper one exists', async () => {
    await expect(replan([LATER_CHEAPER_TRAIN], 'faster')).rejects.toEqual(new CannotPlan(NO_BETTER.faster));
    expect(NO_BETTER.faster).toBe('No faster option found');
  });

  it('with no hint, any different option that fits is taken, whatever it costs', async () => {
    expect(await replan([QUICK_DEAR_FLIGHT])).toMatchObject({ title: 'Quick Air' });
    expect(await replan([LATER_CHEAPER_TRAIN])).toMatchObject({ title: 'Slow Passenger' });
  });
});
