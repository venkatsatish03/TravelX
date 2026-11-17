/**
 * A transport card without station or airport coordinates (the backend couldn't place the station) is still an
 * option: the from and to cities' points stand in for the missing ones, and nothing is said to the traveller.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { groqClient } from '../../src/integrations/groq/groq.client.js';
import { Journey } from '../../src/shared/contracts/journey.js';
import type { TransportOption } from '../../src/shared/contracts/tools.js';
import { GatewayJourneyPlannerService } from '../../src/runtime/journey/gateway-journey-planner.service.js';
import type { SightseeingPlacesProvider } from '../../src/runtime/journey/sightseeing-places.provider.js';
import { card, FakeGateway, startFakeGateway, stay } from '../helpers/fake-tool-gateway.js';

const P = {
  bengaluru: { name: 'Bengaluru', lat: 12.9768, lng: 77.5901 },
  ksr: { name: 'KSR Bengaluru', lat: 12.9776, lng: 77.5684 },
  mysuru: { name: 'Mysuru', lat: 12.2958, lng: 76.6394 },
  mysuruJn: { name: 'Mysuru Junction', lat: 12.3164, lng: 76.6457 },
};

const pointless = (c: TransportOption): TransportOption => {
  const { fromPoint: _from, toPoint: _to, ...rest } = c;
  return rest as TransportOption;
};

const talguppa = pointless(
  card({ id: 'x1', mode: 'train', name: '16228 Talguppa - Mysuru Express', amount: 120, departAt: '2026-11-20T09:00:00+05:30', arriveAt: '2026-11-20T11:30:00+05:30', fromPoint: P.ksr, toPoint: P.mysuruJn }),
);
const tippu = card({ id: 't1', mode: 'train', name: '12614 Tippu Express', amount: 180, departAt: '2026-11-20T10:00:00+05:30', arriveAt: '2026-11-20T12:30:00+05:30', fromPoint: P.ksr, toPoint: P.mysuruJn });

const sights: SightseeingPlacesProvider = { findNear: vi.fn(async () => ({ source: { name: 'openstreetmap_overpass', retrievedAt: '2026-11-14T10:00:00.000Z' }, places: [] })) };
const planner = new GatewayJourneyPlannerService(sights);
const places = { bengaluru: P.bengaluru, bangalore: P.bengaluru, mysuru: P.mysuru, mysore: P.mysuru };

const groqSays = () =>
  vi.spyOn(groqClient, 'generateText').mockResolvedValueOnce(
    JSON.stringify({
      title: 'Bengaluru → Mysuru',
      origin: 'Bengaluru',
      travellers: 1,
      isLeisure: false,
      events: [{ label: 'Meeting', date: '2026-11-20', time: '16:00', placeText: 'Mysuru' }],
      returnTrip: null,
      sideTrips: [],
      nightTravel: false,
    }) as never,
  );

const sentence = 'Meeting in Mysuru on 20 November at 4 PM. Going by train from Bengaluru, travelling alone.';

describe('planner: options without coordinates', () => {
  let gateway: FakeGateway;
  afterEach(async () => {
    vi.restoreAllMocks();
    await gateway?.close();
  });

  it('keeps a train with no station coordinates, using the cities\' points (no traveller warning)', async () => {
    gateway = await startFakeGateway({ places, timetable: [talguppa, tippu], stays: [stay('s1', 'Hotel Central', 2000, P.mysuru)] });
    groqSays();
    const result = await planner.planJourney(gateway.url, 'tok', 'trip_1', sentence, { trip: { origin: 'Bengaluru', travellers: 1 }, preferences: {} });
    Journey.parse(result.journey);
    expect(result.warnings.some((w) => /coordinates/.test(w))).toBe(false);
  });

  it('plans with the only option even when it has no coordinates: its stage runs city to city', async () => {
    gateway = await startFakeGateway({ places, timetable: [talguppa, { ...talguppa, id: 'x2', travelClass: '2S' }], stays: [] });
    groqSays();
    const result = await planner.planJourney(gateway.url, 'tok', 'trip_1', sentence, { trip: { origin: 'Bengaluru', travellers: 1 }, preferences: {} });
    const journey = Journey.parse(result.journey);
    const train = journey.stages.find((s) => s.kind === 'transport')!;
    expect(train.title).toBe('16228 Talguppa - Mysuru Express');
    expect(train.from).toEqual(P.bengaluru);
    expect(train.to).toEqual(P.mysuru);
  });
});
