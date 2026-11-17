import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./cache.js', () => ({
  THIRTY_DAYS_SEC: 2592000,
  cached: vi.fn(async (_provider: string, _key: unknown, fn: () => Promise<unknown>) => ({ value: await fn(), retrievedAt: 'now', fromCache: false })),
}));
vi.mock('./throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { airportPointFor, searchTransport } = await import('../index.js');
const { airportByIata, airportCity } = await import('./airports.js');
const { worldHubPlace, worldHubFor } = await import('./world-places.js');

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  vi.unstubAllGlobals();
});

const hyderabad = { name: 'Hyderabad', formatted: 'Hyderabad, Telangana, India', city: 'Hyderabad', state: 'Telangana', lat: 17.385, lng: 78.4867, placeId: 'hub:hyderabad' };
const phuket = worldHubPlace(worldHubFor('Phuket')!);

const seg = (from: [string, string], to: [string, string], dep: string, arr: string, airline: string, number: string) => ({
  departure_airport: { id: from[0], name: from[1], time: `2027-02-01 ${dep}` },
  arrival_airport: { id: to[0], name: to[1], time: `2027-02-01 ${arr}` },
  duration: 120,
  airline,
  flight_number: number,
  travel_class: 'Economy',
});
const HYD: [string, string] = ['HYD', 'Rajiv Gandhi International Airport'];
const HKT: [string, string] = ['HKT', 'Phuket International Airport'];
const KUL: [string, string] = ['KUL', 'Kuala Lumpur International Airport'];
const BKK: [string, string] = ['BKK', 'Suvarnabhumi Airport'];

/** SerpApi as the phone test saw it: four flights to Phuket, two of them connecting. */
function serp(url: URL): Response {
  const engine = url.searchParams.get('engine');
  if (engine === 'google_flights_autocomplete') {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const code = q === 'hyderabad' ? HYD : q === 'phuket' ? HKT : null;
    if (!code) return json({ suggestions: [] });
    return json({ suggestions: [{ type: 'city', id: `/m/${q}`, name: q, airports: [{ id: code[0], name: code[1], distance: '20 km' }] }] });
  }
  return json({
    best_flights: [
      { flights: [seg(HYD, HKT, '06:00', '11:30', 'IndiGo', '6E 285')], total_duration: 240, price: 14500 },
      { flights: [seg(HYD, BKK, '01:00', '06:00', 'Thai AirAsia', 'FD 119'), seg(BKK, HKT, '08:00', '09:30', 'Thai AirAsia', 'FD 3021')], total_duration: 360, price: 12100 },
      { flights: [seg(HYD, KUL, '00:30', '07:00', 'AirAsia', 'AK 68'), seg(KUL, HKT, '09:00', '10:00', 'AirAsia', 'AK 822')], total_duration: 420, price: 11800 },
    ],
    other_flights: [{ flights: [seg(HYD, ['QQQ', 'Nowhere Field'], '07:00', '12:00', 'IndiGo', '6E 6783')], total_duration: 330, price: 15200 }],
  });
}

describe('every flight has airport coordinates, for any IATA code', () => {
  it('the bundled table knows HKT, KUL, BKK, DPS and DXB', () => {
    for (const [code, city, country] of [['HKT', 'Phuket', 'Thailand'], ['KUL', 'Kuala Lumpur', 'Malaysia'], ['BKK', 'Bangkok', 'Thailand'], ['DPS', 'Denpasar', 'Indonesia'], ['DXB', 'Dubai', 'United Arab Emirates']] as const) {
      expect(airportByIata(code)).toMatchObject({ iata: code, city, country, lat: expect.any(Number), lng: expect.any(Number) });
    }
    expect(airportByIata('hkt')!.lat).toBeCloseTo(8.11, 1);
    expect(airportCity('KUL')).toBe('Kuala Lumpur');
    expect(airportByIata('XX1')).toBeNull();
  });

  it('Hyderabad → Phuket: all four flights kept with both airports placed; connecting ones are one stage titled "via …"', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.host === 'serpapi.com') return serp(url);
      return json([]); // the geocoder knows no "QQQ airport"
    }));
    const res = await searchTransport({ origin: hyderabad, destination: phuket, date: '2027-02-01', deadline: null, travellers: 1 }, 'flight');
    expect(res.cards.map((c) => c.name).sort()).toEqual(['AirAsia AK 68 via Kuala Lumpur', 'IndiGo 6E 285', 'IndiGo 6E 6783', 'Thai AirAsia FD 119 via Bangkok']);
    for (const c of res.cards) {
      expect(c.fromPoint, c.name).toMatchObject({ lat: expect.any(Number), lng: expect.any(Number) });
      expect(c.toPoint, c.name).toMatchObject({ lat: expect.any(Number), lng: expect.any(Number) });
    }
    const viaKul = res.cards.find((c) => c.name.includes('AK 68'))!;
    // The final arrival airport, not the stop.
    expect(viaKul.toPoint).toMatchObject({ name: 'Phuket International Airport', lat: 8.1133, lng: 98.3174 });
    expect(viaKul.fromPoint!.lat).toBeCloseTo(17.23, 1);
    // An airport in no table and unknown to the geocoder: the destination city's point.
    expect(res.cards.find((c) => c.name === 'IndiGo 6E 6783')!.toPoint).toMatchObject({ name: 'Nowhere Field', lat: phuket.lat, lng: phuket.lng });
  });

  it('a code missing from the table is geocoded as "<IATA> airport" when that lands near the city', async () => {
    const fetchMock = vi.fn(async () => json([{ osm_type: 'way', osm_id: 7, lat: '8.2', lon: '98.3', name: 'New Phuket Field', display_name: 'New Phuket Field, Phuket, Thailand', addresstype: 'aeroway', address: { city: 'Phuket', country: 'Thailand' } }]));
    vi.stubGlobal('fetch', fetchMock);
    expect(await airportPointFor('QQQ', 'QQQ Field', phuket)).toEqual({ name: 'QQQ Field', lat: 8.2, lng: 98.3 });
    expect(String((fetchMock.mock.calls[0] as unknown as [string])[0])).toContain('q=QQQ+airport');
    // In the table: no geocoder call at all.
    fetchMock.mockClear();
    expect(await airportPointFor('HKT', '', phuket)).toMatchObject({ name: 'Phuket International Airport', lat: 8.1133 });
    expect(fetchMock).not.toHaveBeenCalled();
    // A table airport far from the searched city is a mismatched code: geocoded instead.
    expect(await airportPointFor('DPS', 'Odd Field', phuket)).toEqual({ name: 'Odd Field', lat: 8.2, lng: 98.3 });
  });
});
