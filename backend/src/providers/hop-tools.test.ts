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
const { cabFare } = await import('./live/commute-rates.js');

function inDays(n: number): string {
  return new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
}

const DAY = inDays(3);
const at = (time: string, day = DAY) => `${day}T${time}:00+05:30`;
const HOME = { name: 'Nizampet', lat: 17.39, lng: 78.49 };
const STATION = { name: 'Hyderabad Central', lat: 17.4, lng: 78.5 };
const MID_SEA = { name: 'Bay of Bengal', lat: 15, lng: 88 };

let tripId: string;
let ctx: ToolContext;
let apis: ReturnType<typeof fakeApis>;
let urls: URL[];

function useApis(fail: (url: URL) => boolean = () => false, world = syntheticWorld()): void {
  apis = fakeApis(world);
  urls = [];
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    urls.push(url);
    if (fail(url)) return new Response('{}', { status: 503 });
    return apis.fetch(input, init);
  });
}

beforeAll(startMemoryDb);
afterAll(async () => {
  await stopMemoryDb();
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  await clearMemoryDb();
  useApis();
  const user = await User.create({ name: 'Aarav', phone: '+919900000001', locale: 'en-IN' });
  ({ id: tripId } = await createTrip(
    { origin: 'Hyderabad', destination: 'Chennai', startDate: DAY, endDate: inDays(5), deadline: null, deadlineLabel: null, travellers: 3, budgetPerPerson: null, purpose: 'leisure' },
    String(user._id),
  ));
  ctx = { userId: String(user._id), tripId, correlationId: 'test' };
});

const hop = (extra: Record<string, unknown> = {}) => ({ tripId, from: 'Hyderabad', to: 'Chennai', date: DAY, ...extra });

describe('search_transport per hop', () => {
  it('searches the hop it is given, not the trip, and cards carry ISO departAt and arriveAt', async () => {
    const out = toolSchemas.search_transport.output.parse(await toolHandlers.search_transport({ ...hop(), from: 'Bengaluru', to: 'Goa', mode: 'flight' }, ctx));
    expect(out.title).toBe('Flights to Goa');
    expect(out.cards.length).toBe(3);
    for (const card of out.cards) {
      expect(card.departAt.startsWith(DAY)).toBe(true);
      expect(card.departAt.slice(11, 16)).toBe(card.depart);
      expect(Date.parse(card.arriveAt) - Date.parse(card.departAt)).toBe(card.durationMin * 60000);
    }
  });

  it('departAfter drops flights that leave earlier', async () => {
    const all = await toolHandlers.search_transport({ ...hop(), mode: 'flight' }, ctx);
    const late = await toolHandlers.search_transport({ ...hop({ departAfter: at('12:00') }), mode: 'flight' }, ctx);
    expect(all.cards.map((c) => c.depart)).toEqual(['06:30', '13:00', '19:30']);
    expect(late.cards.map((c) => c.depart)).toEqual(['13:00', '19:30']);
    expect(late.note).toBeUndefined();
  });

  it('arriveBy drops flights that land later', async () => {
    const early = await toolHandlers.search_transport({ ...hop({ arriveBy: at('10:00') }), mode: 'flight' }, ctx);
    expect(early.cards.map((c) => c.depart)).toEqual(['06:30']);
    expect(early.cards.every((c) => Date.parse(c.arriveAt) <= Date.parse(at('10:00')))).toBe(true);
  });

  it('departAfter and arriveBy filter trains, overnight arrivals included', async () => {
    const all = await toolHandlers.search_transport({ ...hop(), mode: 'train' }, ctx);
    expect([...new Set(all.cards.map((c) => c.depart))].sort()).toEqual(['18:30', '21:15']);
    expect(all.cards.every((c) => c.arriveAt.startsWith(inDays(4)))).toBe(true);

    const late = await toolHandlers.search_transport({ ...hop({ departAfter: at('20:00') }), mode: 'train' }, ctx);
    expect(new Set(late.cards.map((c) => c.depart))).toEqual(new Set(['21:15']));

    const firstArrival = all.cards.find((c) => c.depart === '18:30')!.arriveAt;
    const byFirst = await toolHandlers.search_transport({ ...hop({ arriveBy: firstArrival }), mode: 'train' }, ctx);
    expect(new Set(byFirst.cards.map((c) => c.depart))).toEqual(new Set(['18:30']));
  });

  it('an empty window gives no cards and says why', async () => {
    const none = await toolHandlers.search_transport({ ...hop({ departAfter: at('20:00'), arriveBy: at('21:00') }), mode: 'flight' }, ctx);
    expect(none).toMatchObject({ cards: [], filters: [], note: `No flights from Hyderabad to Chennai on ${DAY} fit the time window` });
  });

  it('the window applies before the best-five cut, so a late flight outside the cheapest five is still found', async () => {
    const world = syntheticWorld();
    const base = world.flights.find((f) => f.from === 'TAA' && f.to === 'TAB')!;
    const mornings = ['05:00', '05:30', '06:00', '06:45', '07:15', '07:45'].map((depart, i) => ({ ...base, number: `TA M${i}`, depart, arrive: `0${8 + (i % 2)}:00`, price: 3000 + i }));
    world.flights = [...world.flights.filter((f) => !(f.from === 'TAA' && f.to === 'TAB')), ...mornings, { ...base, number: 'TA E9', depart: '20:30', arrive: '22:00', price: 9000 }];
    useApis(() => false, world);
    const all = await toolHandlers.search_transport({ ...hop(), mode: 'flight' }, ctx);
    expect(all.cards.map((c) => c.name)).not.toContain('Test Air TA E9');
    const late = await toolHandlers.search_transport({ ...hop({ departAfter: at('18:00') }), mode: 'flight' }, ctx);
    expect(late.cards.map((c) => c.name)).toEqual(['Test Air TA E9']);
  });

  it('from and to can be map points: they are reverse-geocoded to a town, and the cards match the text search', async () => {
    const byText = await toolHandlers.search_transport({ ...hop(), mode: 'flight' }, ctx);
    const byPoint = await toolHandlers.search_transport({ ...hop(), from: HOME, to: { name: 'Marina', lat: 13.05, lng: 80.28 }, mode: 'flight' }, ctx);
    expect(byPoint.cards.map((c) => [c.name, c.amount])).toEqual(byText.cards.map((c) => [c.name, c.amount]));
    expect(urls.some((u) => u.pathname.endsWith('/reverse'))).toBe(true);
  });

  it('a map point with no town is VALIDATION_FAILED on that field; unknown text too', async () => {
    await expect(toolHandlers.search_transport({ ...hop(), from: MID_SEA, mode: 'train' }, ctx)).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: { field: 'from' } });
    await expect(toolHandlers.search_transport({ ...hop(), to: 'Atlantis', mode: 'train' }, ctx)).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: { field: 'to', value: 'Atlantis' } });
  });

  it('the input schema needs from, to and a YYYY-MM-DD date, and arriveBy after departAfter', () => {
    const input = toolSchemas.search_transport.input;
    expect(input.safeParse({ tripId, mode: 'train' }).success).toBe(false);
    expect(input.safeParse({ ...hop({ date: '15 Nov' }), mode: 'train' }).success).toBe(false);
    expect(input.safeParse({ ...hop({ departAfter: at('12:00'), arriveBy: at('11:00') }), mode: 'train' }).success).toBe(false);
    expect(input.safeParse({ ...hop({ from: HOME, departAfter: at('12:00') }), mode: 'train' }).success).toBe(true);
  });
});

describe('search_stays per hop', () => {
  it('takes checkIn and checkOut, and gives nights and the total per room', async () => {
    const out = toolSchemas.search_stays.output.parse(await toolHandlers.search_stays({ tripId, near: 'Chennai', checkIn: DAY, checkOut: inDays(5) }, ctx));
    expect(out.stays.length).toBe(3);
    for (const stay of out.stays) expect(stay).toMatchObject({ nights: 2, totalAmount: stay.amount * 2 });
    const checkOut = urls.find((u) => u.searchParams.get('engine') === 'google_hotels')?.searchParams.get('check_out_date');
    expect(checkOut).toBe(inDays(5));
  });

  it('near can be a map point', async () => {
    const out = await toolHandlers.search_stays({ tripId, near: { name: 'Egmore', lat: 13.08, lng: 80.26 }, checkIn: DAY, checkOut: inDays(4) }, ctx);
    expect(out.stays.length).toBe(3);
    expect(out.stays[0]?.nights).toBe(1);
  });

  it('checkOut must be after checkIn', () => {
    expect(toolSchemas.search_stays.input.safeParse({ tripId, near: 'Chennai', checkIn: DAY, checkOut: DAY }).success).toBe(false);
  });
});

describe('estimate_commute', () => {
  const commute = (mode: 'cab' | 'auto' | 'metro' | 'walk', from: unknown = HOME, to: unknown = STATION) =>
    toolHandlers.estimate_commute(toolSchemas.estimate_commute.input.parse({ tripId, from, to, mode, departAt: at('16:00') }), ctx);

  it('cab: OSRM distance on the cab rate, always an estimate', async () => {
    const out = toolSchemas.estimate_commute.output.parse(await commute('cab'));
    expect(out.valueState).toBe('estimate');
    expect(out.km).toBeGreaterThan(1);
    expect(out.amount).toBe(cabFare(out.km));
    expect(out.amount! % 10).toBe(0);
    expect(urls.some((u) => u.host === 'router.project-osrm.org' && u.pathname.includes('78.49000,17.39000;78.50000,17.40000'))).toBe(true);
  });

  it('auto: the Hyderabad meter near Hyderabad; no fare beyond 15 km', async () => {
    const near = await commute('auto');
    expect(near.amount).toBe(Math.max(10, Math.round((40 + Math.max(0, near.km - 1.6) * 15) / 10) * 10));
    const far = await commute('auto', HOME, { name: 'Airport', lat: 17.24, lng: 78.43 });
    expect(far).toMatchObject({ amount: null, valueState: 'estimate' });
    expect(far.note).toMatch(/take a cab/);
  });

  it('walk and metro give minutes and no amount', async () => {
    const walk = await commute('walk');
    const metro = await commute('metro');
    expect(walk).toMatchObject({ amount: null, valueState: 'estimate' });
    expect(walk.minutes).toBe(Math.round((walk.km / 4.5) * 60));
    expect(metro).toMatchObject({ amount: null, minutes: Math.round((metro.km / 32) * 60) + 10 });
  });

  it('text places are geocoded first, and the resolved points come back', async () => {
    const out = await commute('cab', 'Nizampet, Hyderabad', 'Chennai');
    expect(out.amount).toBe(cabFare(out.km));
    expect([out.fromPoint, out.toPoint]).toEqual([{ name: 'Nizampet', lat: 17.39, lng: 78.49 }, { name: 'Chennai', lat: 13.08, lng: 80.27 }]);
    expect((await commute('walk')).toPoint).toEqual(STATION);
  });

  it('when OSRM is down it falls back to the straight line × 1.3 and says so', async () => {
    useApis((u) => u.host === 'router.project-osrm.org');
    const out = await commute('cab');
    expect(out.note).toBe('Road routing is unavailable, so distance is the straight line × 1.3');
    expect(out.amount).toBe(cabFare(out.km));
  });
});
