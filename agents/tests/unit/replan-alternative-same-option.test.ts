/**
 * Replan 'alternative' never offers the current option again (module 7 live test: the "alternative" was the same
 * train under a new id). Fake tool gateway, no network.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GatewayJourneyPlannerService } from '../../src/runtime/journey/gateway-journey-planner.service.js';
import { isSameService, serviceKey } from '../../src/runtime/journey/gateway-leg-planner.service.js';
import { PlannerError } from '../../src/runtime/journey/planner-error.js';
import { computeTotals, Journey, MapPoint, Stage } from '../../src/shared/contracts/journey.js';
import type { TransportOption } from '../../src/shared/contracts/tools.js';
import { card, FakeGateway, startFakeGateway } from '../helpers/fake-tool-gateway.js';

const P = {
  hotel: { name: 'Hotel Central', lat: 12.9768, lng: 77.5901 },
  ksr: { name: 'KSR Bengaluru', lat: 12.9776, lng: 77.5684 },
  mysuruJn: { name: 'Mysuru Junction', lat: 12.3157, lng: 76.6457 },
  venue: { name: 'Infosys Mysuru Campus', lat: 12.3375, lng: 76.6194 },
};
const at = (hhmm: string) => `2026-11-20T${hhmm}:00+05:30`;
const base = { extras: [], valueState: 'estimate' as const, locked: false };
const cab = (id: string, order: number, from: MapPoint, to: MapPoint, s: string, e: string): Stage => ({ ...base, id, order, kind: 'commute', mode: 'cab', title: `Cab to ${to.name}`, subtitle: '', from, to, startAt: at(s), endAt: at(e), durationMin: 20, amount: 200 });

function current(): Journey {
  const stages: Stage[] = [
    cab('e1-to-station', 1, P.hotel, P.ksr, '06:00', '06:20'),
    { ...base, id: 'e1-train', order: 2, kind: 'transport', mode: 'train', title: '12007 Mysuru Shatabdi', subtitle: 'CC', from: P.ksr, to: P.mysuruJn, startAt: at('06:40'), endAt: at('09:10'), durationMin: 150, amount: 600, valueState: 'quote' },
    cab('e1-to-venue', 3, P.mysuruJn, P.venue, '09:20', '09:40'),
    { ...base, id: 'e1-event', order: 4, kind: 'event', title: 'Conference', subtitle: 'Mysuru', from: P.venue, to: P.venue, startAt: at('13:30'), endAt: at('15:00'), durationMin: 90, amount: null, valueState: 'unknown', locked: true, event: { label: 'Conference', at: at('13:30'), place: P.venue, kind: 'fixed' } },
  ];
  return Journey.parse({ tripId: 'trip_alt', version: 2, title: 'Bengaluru → Mysuru', travellers: 1, currency: 'INR', totals: computeTotals(stages, 1), stages, warnings: [] });
}

// The same train as the stage, as another provider lists it: new id, name in another format.
const sameTrain = card({ id: 'rr-99', mode: 'train', name: 'Mysuru Shatabdi (12007)', amount: 600, departAt: at('06:40'), arriveAt: at('09:10'), fromPoint: P.ksr, toPoint: P.mysuruJn, travelClass: 'CC' });
const other = card({ id: 'm2', mode: 'train', name: '16231 Mysuru Express', amount: 200, departAt: at('08:50'), arriveAt: at('11:20'), fromPoint: P.ksr, toPoint: P.mysuruJn, travelClass: '2S' });

let gateway: FakeGateway;
const live: TransportOption[] = [];
beforeAll(async () => {
  gateway = await startFakeGateway({ places: {}, timetable: live, stays: [] });
});
afterAll(async () => gateway.close());
beforeEach(() => live.splice(0, live.length));

const planner = new GatewayJourneyPlannerService();
const alternative = (hint?: string) => planner.replanJourney(gateway.url, 't', 'trip_alt', current(), { stageId: 'e1-train', action: 'alternative', ...(hint ? { hint } : {}) });

describe('replan alternative: never the current option', () => {
  it('only the same train under a new id and name: fails with "no other option", never returns it', async () => {
    live.push(sameTrain);
    const err = await alternative().then(() => null, (e) => e);
    expect(err).toBeInstanceOf(PlannerError);
    expect(err.message).toBe('No other train than 12007 Mysuru Shatabdi on 2026-11-20: the search found only that one');
    expect(err.alert).toBe("There's no other train for this leg on that day, so 12007 Mysuru Shatabdi stays in your plan.");
  });

  it('picks a different train when there is one, even if the same train comes first and is cheaper', async () => {
    live.push({ ...sameTrain, amount: 100 }, other);
    const res = await alternative('cheaper');
    const t = res.journey.stages.find((s) => s.kind === 'transport')!;
    expect(t.title).toBe('16231 Mysuru Express');
    expect(t.id).toBe('e1-train-alt');
  });

  it('identifies trains by number and flights by airline code and number', () => {
    expect(serviceKey('12007 Mysuru Shatabdi')).toBe(serviceKey('Mysuru Shatabdi (12007)'));
    expect(serviceKey('IndiGo 6E 6112')).toBe(serviceKey('6E-6112'));
    expect(serviceKey('IndiGo 6E 6112')).not.toBe(serviceKey('IndiGo 6E 6113'));
    expect(isSameService({ mode: 'flight', name: 'IndiGo 6E 6112', departAt: at('10:00') }, { mode: 'flight', title: '6E 6112', startAt: at('11:00') })).toBe(true);
    // Same name, different mode: not the same.
    expect(isSameService({ mode: 'bus', name: '12007 Mysuru Shatabdi', departAt: at('06:40') }, { mode: 'train', title: '12007 Mysuru Shatabdi', startAt: at('06:40') })).toBe(false);
    // No number (a bus operator): the same only at the same time.
    expect(isSameService({ mode: 'bus', name: 'KSRTC Airavat', departAt: at('07:00') }, { mode: 'bus', title: 'KSRTC Airavat', startAt: at('09:00') })).toBe(false);
    expect(isSameService({ mode: 'bus', name: 'KSRTC Airavat', departAt: at('07:00') }, { mode: 'bus', title: 'KSRTC Airavat', startAt: at('07:00') })).toBe(true);
  });
});
