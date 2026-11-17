import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./cache.js', () => ({
  THIRTY_DAYS_SEC: 2592000,
  cached: vi.fn(async (_provider: string, _key: unknown, fn: () => Promise<unknown>) => ({ value: await fn(), retrievedAt: 'now', fromCache: false })),
}));
vi.mock('./throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { resolvePlace } = await import('../index.js');

const recorded = (name: string): unknown[] => JSON.parse(readFileSync(new URL(`../../testing/recorded/${name}`, import.meta.url), 'utf8'));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

interface Item {
  name: string;
  addresstype: string;
  lat?: string;
  lon?: string;
  address?: Record<string, string>;
}

const item = ({ name, addresstype, lat = '20', lon = '78', address = {} }: Item) => ({
  osm_type: 'relation',
  osm_id: name.length,
  lat,
  lon,
  name,
  display_name: `${name}, India`,
  addresstype,
  category: addresstype === 'city' || addresstype === 'town' ? 'place' : 'boundary',
  type: addresstype === 'city' || addresstype === 'town' ? addresstype : 'administrative',
  address,
});

/** Fake Nominatim: `byQuery` answers free-text searches (keyed `q` or `q|featureType`), `towns` answers structured state searches. */
function nominatim(byQuery: Record<string, unknown[]>, towns: unknown[] = []) {
  return vi.fn(async (url: URL | string, _init?: RequestInit) => {
    const params = new URL(String(url)).searchParams;
    if (params.has('state')) return json(towns);
    const key = [params.get('q')?.toLowerCase(), params.get('featureType')].filter(Boolean).join('|');
    return json(byQuery[key] ?? []);
  });
}

function stub<T extends (...args: never[]) => unknown>(fetchMock: T): T {
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('resolvePlace: states and regions resolve to their travel hub', () => {
  it('Delhi → New Delhi, with resolvedFrom, and no geocoder call', async () => {
    const fetchMock = stub(nominatim({}));
    const place = await resolvePlace('Delhi', 'to');
    expect(place).toMatchObject({ city: 'New Delhi', name: 'New Delhi', state: 'Delhi', resolvedFrom: { input: 'Delhi', city: 'New Delhi', reason: 'region_hub' } });
    expect(place.lat).toBeCloseTo(28.61, 1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Goa (recorded state response, 11 Nov 2026) → Goa, searching trains at Madgaon, with no towns search', async () => {
    const fetchMock = stub(nominatim({ goa: recorded('nominatim-goa.json') }, recorded('nominatim-goa-towns.json')));
    const place = await resolvePlace('Goa', 'destination');
    expect(place).toMatchObject({ city: 'Goa', state: 'Goa', stationQuery: 'Madgaon' });
    expect(place.resolvedFrom).toBeUndefined();
    expect(fetchMock.mock.calls.some(([u]) => new URL(String(u)).searchParams.has('state'))).toBe(false);
  });

  it('Kerala → Kochi, searching trains at Ernakulam', async () => {
    const fetchMock = stub(nominatim({}));
    await expect(resolvePlace('Kerala')).resolves.toMatchObject({
      city: 'Kochi',
      state: 'Kerala',
      stationQuery: 'Ernakulam',
      resolvedFrom: { input: 'Kerala', city: 'Kochi', reason: 'region_hub' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a region missing from the table uses the hub of the state the geocoder puts it in (Konkan → Mumbai)', async () => {
    stub(nominatim({ konkan: [item({ name: 'Konkan', addresstype: 'region', address: { state: 'Maharashtra' } })] }));
    await expect(resolvePlace('Konkan')).resolves.toMatchObject({ city: 'Mumbai', resolvedFrom: { input: 'Konkan', city: 'Mumbai', reason: 'region_hub' } });
  });

  it('a region with no hub at all falls back to the first town the state search finds', async () => {
    const town = item({ name: 'Town A', addresstype: 'town', lat: '21', lon: '79', address: { town: 'Town A', state: 'Sample State' } });
    stub(nominatim({ 'sample region': [item({ name: 'Sample Region', addresstype: 'state', address: { state: 'Sample State' } })], 'town a': [town] }, [town]));
    await expect(resolvePlace('Sample Region')).resolves.toMatchObject({ city: 'Town A', resolvedFrom: { input: 'Sample Region', city: 'Town A', reason: 'region_town' } });
  });

  it('fails only when no town can be picked, with 2–3 nearby hubs as suggestions', async () => {
    stub(nominatim({ 'empty region': [item({ name: 'Empty Region', addresstype: 'state', lat: '28.5', lon: '77.1', address: { state: 'Empty Region' } })] }));
    const err = await resolvePlace('Empty Region', 'to').catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'VALIDATION_FAILED', details: { field: 'to', value: 'Empty Region', reason: 'region' } });
    const suggestions = (err as { details: { suggestions: string[] } }).details.suggestions;
    expect(suggestions.length).toBeGreaterThanOrEqual(2);
    expect(suggestions.length).toBeLessThanOrEqual(3);
    expect(suggestions[0]).toBe('New Delhi');
  });
});

describe('resolvePlace: big cities resolve to the city, never the district of the same name', () => {
  const bangaloreUrban = item({ name: 'Bangalore Urban', addresstype: 'state_district', lat: '13.0', lon: '77.5', address: { state_district: 'Bangalore Urban', state: 'Karnataka' } });
  const bengaluruCity = item({ name: 'Bengaluru', addresstype: 'city', lat: '12.97', lon: '77.59', address: { city: 'Bengaluru', state_district: 'Bangalore Urban', state: 'Karnataka' } });

  it('Bangalore: the geocoder gives the district, the settlement retry gives Bengaluru', async () => {
    const fetchMock = stub(nominatim({ bangalore: [bangaloreUrban], 'bangalore|settlement': [bengaluruCity] }));
    await expect(resolvePlace('Bangalore')).resolves.toMatchObject({ city: 'Bengaluru', name: 'Bengaluru', resolvedFrom: { input: 'Bangalore', city: 'Bengaluru', reason: 'city' } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('Bangalore: if only the district comes back, the hub city is used', async () => {
    stub(nominatim({ bangalore: [bangaloreUrban] }));
    await expect(resolvePlace('Bangalore')).resolves.toMatchObject({ city: 'Bengaluru', state: 'Karnataka', resolvedFrom: { input: 'Bangalore', city: 'Bengaluru', reason: 'city' } });
  });

  it('Bengaluru resolves to the city as geocoded, with nothing swapped', async () => {
    stub(nominatim({ bengaluru: [bengaluruCity] }));
    const place = await resolvePlace('Bengaluru');
    expect(place).toMatchObject({ city: 'Bengaluru', lat: 12.97, lng: 77.59 });
    expect(place.resolvedFrom).toBeUndefined();
  });

  it('Bengaluru still resolves when the geocoder is down', async () => {
    stub(vi.fn(async () => json({ error: 'blocked' }, 403)));
    await expect(resolvePlace('Bengaluru')).resolves.toMatchObject({ city: 'Bengaluru', placeId: 'hub:bengaluru' });
  });

  it('Mumbai resolves to the city as geocoded', async () => {
    const mumbai = item({ name: 'Mumbai', addresstype: 'city', lat: '19.07', lon: '72.88', address: { city: 'Mumbai', state: 'Maharashtra' } });
    stub(nominatim({ mumbai: [mumbai] }));
    const place = await resolvePlace('Mumbai');
    expect(place).toMatchObject({ city: 'Mumbai', state: 'Maharashtra', lat: 19.07 });
    expect(place.resolvedFrom).toBeUndefined();
  });

  it('Mumbai: a district result (Mumbai Suburban) becomes the hub city', async () => {
    stub(nominatim({ mumbai: [item({ name: 'Mumbai Suburban', addresstype: 'state_district', address: { state_district: 'Mumbai Suburban', state: 'Maharashtra' } })] }));
    await expect(resolvePlace('Mumbai')).resolves.toMatchObject({ city: 'Mumbai', placeId: 'hub:mumbai' });
  });

  it('any other town returned as a district is retried as a settlement', async () => {
    const district = item({ name: 'Nagpur', addresstype: 'state_district', address: { state_district: 'Nagpur', state: 'Maharashtra' } });
    const city = item({ name: 'Nagpur', addresstype: 'city', lat: '21.15', lon: '79.09', address: { city: 'Nagpur', state: 'Maharashtra' } });
    stub(nominatim({ nagpur: [district], 'nagpur|settlement': [city] }));
    await expect(resolvePlace('Nagpur')).resolves.toMatchObject({ city: 'Nagpur', lat: 21.15 });
  });
});

describe('resolvePlace: ordinary and unknown places', () => {
  it('a town is resolved unchanged with one geocoder call', async () => {
    const town = item({ name: 'Sample Town', addresstype: 'town', lat: '15.49', lon: '73.82', address: { town: 'Sample Town', state: 'Goa' } });
    const fetchMock = stub(nominatim({ 'sample town': [town] }));
    const place = await resolvePlace('Sample Town');
    expect(place).toMatchObject({ city: 'Sample Town', state: 'Goa', lat: 15.49, lng: 73.82 });
    expect(place.resolvedFrom).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('an unknown place fails with VALIDATION_FAILED', async () => {
    stub(nominatim({}));
    await expect(resolvePlace('Xyzzyplace', 'to')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: "Could not find 'Xyzzyplace'",
      details: { field: 'to', value: 'Xyzzyplace', suggestions: [] },
    });
  });

  it('a near-miss of a hub name resolves to the hub; a tied one suggests both', async () => {
    stub(nominatim({}));
    await expect(resolvePlace('Banglore')).resolves.toMatchObject({ city: 'Bengaluru', resolvedFrom: { input: 'Banglore', city: 'Bengaluru', reason: 'city' } });
    await expect(resolvePlace('Haipur')).rejects.toMatchObject({ details: { suggestions: ['Jaipur', 'Raipur'] } });
  });
});
