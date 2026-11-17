import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApis } from '../testing/fake-apis.js';
import { clearMemoryDb, startMemoryDb, stopMemoryDb } from '../testing/memory-db.js';
import { syntheticWorld } from '../testing/world.js';
import { toolSchemas, type ToolContext } from '../shared/contracts/tools.js';

vi.mock('../shared/sockets.js', () => ({ attachSockets: vi.fn(), emitToTrip: vi.fn(), emitToUser: vi.fn() }));
vi.mock('./live/throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { User } = await import('../shared/models.js');
const { createTrip } = await import('../modules/trips/trips.service.js');
const { toolHandlers } = await import('./tools.js');

type World = ReturnType<typeof syntheticWorld>;

function inDays(n: number): string {
  return new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
}

let world: World;
let tripId: string;
let ctx: ToolContext;
let nominatimQueries: string[];

function useWorld(w: World, failNominatim: (q: string) => boolean = () => false): void {
  const apis = fakeApis(w);
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.host === 'nominatim.openstreetmap.org') {
      const q = url.searchParams.get('q') ?? '';
      nominatimQueries.push(q);
      if (failNominatim(q)) return new Response('{}', { status: 500 });
    }
    return apis.fetch(input, init);
  });
}

function rerouteHyderabadChennaiTrains(w: World, egmoreLatOffset: number): void {
  w.stations.push(
    { code: 'TSC3', name: 'Chennai Park', city: 'Chennai', lat: 13.1, lng: 80.28 },
    { code: 'TSC2', name: 'Chennai Egmore', city: 'Chennai', lat: 13.08 + egmoreLatOffset, lng: 80.27 },
  );
  w.trains = w.trains.map((t) => (t.from === 'TSHY' && t.to === 'TSCH' ? { ...t, to: 'TSC2' } : t));
}

beforeAll(startMemoryDb);
afterAll(async () => {
  await stopMemoryDb();
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  await clearMemoryDb();
  nominatimQueries = [];
  world = syntheticWorld();
  useWorld(world);
  const user = await User.create({ name: 'Aarav', phone: '+919900000001', locale: 'en-IN' });
  ({ id: tripId } = await createTrip(
    { origin: 'Hyderabad', destination: 'Chennai', startDate: inDays(3), endDate: inDays(5), deadline: null, deadlineLabel: null, travellers: 2, budgetPerPerson: 8000, purpose: 'leisure' },
    String(user._id),
  ));
  ctx = { userId: String(user._id), tripId, correlationId: 'test' };
});

describe('train map points', () => {
  it('come from RailRadar station coordinates, with no geocoding', async () => {
    const out = toolSchemas.search_transport.output.parse(await toolHandlers.search_transport({ tripId, from: 'Hyderabad', to: 'Chennai', date: inDays(3), mode: 'train' }, ctx));
    expect(out.cards.length).toBeGreaterThan(0);
    for (const card of out.cards) {
      expect(card.fromPoint).toEqual({ name: 'Hyderabad Central', lat: expect.closeTo(17.4), lng: expect.closeTo(78.5) });
      expect(card.toPoint).toEqual({ name: 'Chennai Central', lat: expect.closeTo(13.09), lng: expect.closeTo(80.28) });
    }
    expect(nominatimQueries.filter((q) => /railway station/i.test(q))).toEqual([]);
  });

  it('geocode the station name once when RailRadar search did not list it, and keep it within 60 km', async () => {
    rerouteHyderabadChennaiTrains(world, 0.3);
    const out = await toolHandlers.search_transport({ tripId, from: 'Hyderabad', to: 'Chennai', date: inDays(3), mode: 'train' }, ctx);
    expect(out.cards.length).toBeGreaterThan(1);
    for (const card of out.cards) expect(card.toPoint).toEqual({ name: 'Chennai Egmore', lat: expect.closeTo(13.38), lng: 80.27 });
    expect(nominatimQueries.filter((q) => q === 'Chennai Egmore railway station')).toHaveLength(1);
  });

  it('fall back to the nearest known station when the geocode lands more than 60 km from the trip place, so the train is kept', async () => {
    rerouteHyderabadChennaiTrains(world, 1);
    const out = await toolHandlers.search_transport({ tripId, from: 'Hyderabad', to: 'Chennai', date: inDays(3), mode: 'train' }, ctx);
    expect(out.cards.length).toBeGreaterThan(0);
    for (const card of out.cards) {
      expect(card.fromPoint).toBeDefined();
      expect(card.toPoint?.name).toBe('Chennai Egmore');
      expect(Math.abs(card.toPoint!.lat - 13.08)).toBeLessThan(0.5);
      expect(Math.abs(card.toPoint!.lng - 80.27)).toBeLessThan(0.5);
    }
  });
});

describe('flight map points', () => {
  it('geocode the airport names SerpApi returned', async () => {
    const out = toolSchemas.search_transport.output.parse(await toolHandlers.search_transport({ tripId, from: 'Hyderabad', to: 'Chennai', date: inDays(3), mode: 'flight' }, ctx));
    expect(out.cards.length).toBeGreaterThan(0);
    for (const card of out.cards) {
      expect(card.fromPoint).toEqual({ name: 'Hyderabad Test Airport', lat: 17.24, lng: 78.43 });
      expect(card.toPoint).toEqual({ name: 'Chennai Test Airport', lat: 12.99, lng: 80.17 });
    }
  });

  it('use the searched city\'s point when the geocode is far away or fails, and still return the flights', async () => {
    const chennai = world.airports.find((a) => a.city === 'Chennai')?.airports[0];
    if (chennai) chennai.lat = 20;
    useWorld(world, (q) => q === 'TAA airport');
    const out = await toolHandlers.search_transport({ tripId, from: 'Hyderabad', to: 'Chennai', date: inDays(3), mode: 'flight' }, ctx);
    expect(out.cards.length).toBeGreaterThan(0);
    for (const card of out.cards) {
      expect(card.fromPoint).toMatchObject({ lat: expect.closeTo(17.39), lng: expect.closeTo(78.49) });
      expect(card.toPoint).toMatchObject({ lat: expect.closeTo(13.08), lng: expect.closeTo(80.27) });
    }
  });
});

describe('stay coordinates', () => {
  it('come from SerpApi gps_coordinates and are left out when missing', async () => {
    world.hotelGps = world.hotelPrices.map((_, i) => (i === 2 ? null : { lat: 13.05 + i / 100, lng: 80.25 }));
    const out = toolSchemas.search_stays.output.parse(await toolHandlers.search_stays({ tripId, near: 'Chennai', checkIn: inDays(3), checkOut: inDays(5) }, ctx));
    expect(out.stays.length).toBeGreaterThan(0);
    for (const stay of out.stays) {
      const i = Number(/Test Hotel (\d+)/.exec(stay.name)?.[1]) - 1;
      if (i === 2) expect(stay).not.toHaveProperty('lat');
      else expect(stay).toMatchObject({ lat: 13.05 + i / 100, lng: 80.25 });
    }
    expect(out.stays.some((s) => s.lat !== undefined)).toBe(true);
    expect(out.stays.some((s) => s.lat === undefined)).toBe(true);
  });
});
