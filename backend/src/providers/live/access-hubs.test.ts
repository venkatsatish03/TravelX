import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./cache.js', () => ({
  THIRTY_DAYS_SEC: 2592000,
  cached: vi.fn(async (_provider: string, _key: unknown, fn: () => Promise<unknown>) => ({ value: await fn(), retrievedAt: 'now', fromCache: false })),
}));
vi.mock('./throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { accessFor, accessNote, resolvePlace } = await import('../index.js');
const { accessHubFor, nearestAirportCity } = await import('./access-hubs.js');
const { countryHubsFor } = await import('./world-places.js');

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  vi.unstubAllGlobals();
});

const place = (city: string, lat: number, lng: number, extra: Record<string, unknown> = {}) => ({
  name: city,
  formatted: `${city}, India`,
  city,
  state: '',
  lat,
  lng,
  placeId: `osm:${city}`,
  ...extra,
});

describe('a country resolves to its main arrival city, never its centroid', () => {
  it('Vietnam → Hanoi with resolvedFrom country_hub and the cities to offer; no geocoder call', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const vn = await resolvePlace('Vietnam', 'to');
    expect(vn).toMatchObject({ name: 'Hanoi', city: 'Hanoi', country: 'Vietnam', resolvedFrom: { input: 'Vietnam', city: 'Hanoi', reason: 'country_hub', options: ['Hanoi', 'Ho Chi Minh City', 'Da Nang'] } });
    expect(vn.lat).toBeCloseTo(21.03, 1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Thailand → Bangkok; the cities of a country are its own hubs', async () => {
    vi.stubGlobal('fetch', vi.fn());
    expect(await resolvePlace('thailand', 'to')).toMatchObject({ city: 'Bangkok', resolvedFrom: { reason: 'country_hub', options: ['Bangkok', 'Phuket', 'Krabi'] } });
    expect(countryHubsFor('Viet Nam')?.country).toBe('Vietnam');
    expect(countryHubsFor('Goa')).toBeNull();
  });

  it('Da Nang and Saigon resolve as cities abroad', async () => {
    vi.stubGlobal('fetch', vi.fn());
    expect(await resolvePlace('Saigon', 'to')).toMatchObject({ city: 'Ho Chi Minh City', country: 'Vietnam' });
    expect(await resolvePlace('Da Nang', 'to')).toMatchObject({ city: 'Da Nang', country: 'Vietnam' });
  });
});

describe('a hub city is named after the city, never a landmark the geocoder returns', () => {
  it('Hyderabad whose top hit is the Charminar (in Hyderabad) is named Hyderabad', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json([{ osm_type: 'way', osm_id: 1, lat: '17.3616', lon: '78.4747', name: 'Charminar', display_name: 'Charminar, Hyderabad, Telangana, India', addresstype: 'tourism', category: 'tourism', type: 'attraction', address: { city: 'Hyderabad', state: 'Telangana' } }]),
      ),
    );
    const hyd = await resolvePlace('Hyderabad', 'origin');
    expect(hyd.name).toBe('Hyderabad');
    expect(hyd.city).toBe('Hyderabad');
  });
});

describe('towns with no airport or station go through the nearest hub', () => {
  it('Kodaikanal: flights to Madurai, trains to Kodai Road (by name or by point)', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const kodai = place('Kodaikanal', 10.2381, 77.4892);
    const byAir = await accessFor(kodai, 'flight');
    expect(byAir).toMatchObject({ city: 'Madurai', resolvedFrom: { input: 'Kodaikanal', city: 'Madurai', reason: 'access_hub' } });
    const byRail = await accessFor(kodai, 'train');
    expect(byRail).toMatchObject({ city: 'Kodai Road', stationQuery: 'Kodai Road', resolvedFrom: { reason: 'access_hub' } });
    // A map point near the lake (reverse-geocoded to a suburb) is still Kodaikanal.
    expect(accessHubFor(place('Anna Salai', 10.235, 77.49))?.town).toBe('Kodaikanal');
    expect(accessNote([byAir], 'flight')).toBe('Kodaikanal has no airport: flights go to Madurai, then on by road');
  });

  it('Hoi An: flights to Da Nang, no trains abroad', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const hoian = { ...place('Hội An', 15.8801, 108.338), country: 'Vietnam' };
    expect(await accessFor(hoian, 'flight')).toMatchObject({ city: 'Da Nang', country: 'Vietnam', resolvedFrom: { input: 'Hội An', reason: 'access_hub' } });
    expect(await accessFor(hoian, 'train')).toBe(hoian);
  });

  it('a city with its own airport is searched as it is', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ suggestions: [{ type: 'city', id: '/m/hyd', name: 'Hyderabad', airports: [{ id: 'HYD', name: 'Rajiv Gandhi International Airport', distance: '24 km' }] }] })));
    const hyd = place('Hyderabad', 17.385, 78.4867);
    expect(await accessFor(hyd, 'flight')).toBe(hyd);
  });

  it('any other town the airport lookup finds no airport near flies to the nearest hub city within 250 km', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ suggestions: [] })));
    const town = place('Yercaud', 11.7753, 78.2093);
    const swapped = await accessFor(town, 'flight');
    expect(swapped.resolvedFrom).toMatchObject({ input: 'Yercaud', reason: 'access_hub' });
    expect(nearestAirportCity(town)?.city).toBe(swapped.city);
    // Nothing within 250 km: searched as it is (the search then says there is no airport).
    expect(nearestAirportCity({ city: 'Mid-ocean', lat: -30, lng: 70 })).toBeNull();
  });
});

describe('home city', () => {
  it('a country is not a home city: VALIDATION_FAILED "Which city in Vietnam?" with its cities', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const { geocodeHomeCity } = await import('../../modules/profile/profile.service.js');
    await expect(geocodeHomeCity('Vietnam')).rejects.toMatchObject({ code: 'VALIDATION_FAILED', message: 'Which city in Vietnam?', details: { field: 'homeCity', reason: 'country', suggestions: ['Hanoi', 'Ho Chi Minh City', 'Da Nang'] } });
  });
});
