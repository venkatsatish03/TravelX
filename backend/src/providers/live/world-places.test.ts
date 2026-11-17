import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./cache.js', () => ({
  THIRTY_DAYS_SEC: 2592000,
  cached: vi.fn(async (_provider: string, _key: unknown, fn: () => Promise<unknown>) => ({ value: await fn(), retrievedAt: 'now', fromCache: false })),
}));
vi.mock('./throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { resolvePlace, searchTransport, estimateCommute, TRAINS_INDIA_ONLY, ABROAD_CAB_NOTE } = await import('../index.js');
const { countryOf, worldHubFor } = await import('./world-places.js');

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const hit = (name: string, display: string, addresstype: string, lat: string, lon: string, address: Record<string, string> = {}) => ({
  osm_type: 'relation',
  osm_id: name.length,
  lat,
  lon,
  name,
  display_name: display,
  addresstype,
  category: 'place',
  type: addresstype,
  address,
});

/** Fake Nominatim: `india` answers searches with countrycodes=in, `world` the ones without. Every URL is recorded. */
function nominatim(india: Record<string, unknown[]>, world: Record<string, unknown[]> = {}) {
  const urls: URL[] = [];
  const fetchMock = vi.fn(async (input: URL | string) => {
    const url = new URL(String(input));
    urls.push(url);
    if (url.pathname.includes('/route/')) return json({ code: 'Ok', routes: [{ distance: 45000, duration: 3600 }] });
    const q = url.searchParams.get('q')?.toLowerCase() ?? '';
    return json((url.searchParams.get('countrycodes') === 'in' ? india[q] : world[q]) ?? []);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, urls };
}

afterEach(() => vi.unstubAllGlobals());

describe('places outside India', () => {
  it('popular destinations abroad resolve to their arrival city without a geocoder call', async () => {
    const { fetchMock } = nominatim({});
    expect(await resolvePlace('Bali')).toMatchObject({ name: 'Denpasar', country: 'Indonesia', resolvedFrom: { input: 'Bali', city: 'Denpasar' } });
    expect(await resolvePlace('Phuket')).toMatchObject({ name: 'Phuket', country: 'Thailand' });
    expect(await resolvePlace('Krabi')).toMatchObject({ name: 'Krabi', country: 'Thailand' });
    expect(await resolvePlace('Maldives')).toMatchObject({ name: 'Malé', country: 'Maldives' });
    expect(await resolvePlace('dubai')).toMatchObject({ name: 'Dubai', country: 'United Arab Emirates' });
    expect(await resolvePlace('Singapore')).toMatchObject({ name: 'Singapore', country: 'Singapore' });
    expect(await resolvePlace('Bangkok')).toMatchObject({ name: 'Bangkok', country: 'Thailand' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(worldHubFor('Ao Nang')?.city).toBe('Krabi');
  });

  it('India first: a name that exists in India stays in India, and the world search is not asked', async () => {
    const { urls } = nominatim(
      { aurangabad: [hit('Aurangabad', 'Aurangabad, Maharashtra, India', 'city', '19.87', '75.34', { city: 'Aurangabad', state: 'Maharashtra' })] },
      { aurangabad: [hit('Aurangabad', 'Aurangabad, Bihar, India', 'city', '24.75', '84.37')] },
    );
    const place = await resolvePlace('Aurangabad');
    expect(place).toMatchObject({ name: 'Aurangabad', state: 'Maharashtra' });
    expect(place.country).toBeUndefined();
    expect(urls.every((u) => u.searchParams.get('countrycodes') === 'in')).toBe(true);
  });

  it('a town India does not have is looked up worldwide, with its country', async () => {
    const { urls } = nominatim({}, { kyoto: [hit('Kyoto', 'Kyoto, Kyoto Prefecture, Japan', 'city', '35.01', '135.76', { city: 'Kyoto', state: 'Kyoto Prefecture', country: 'Japan' })] });
    const place = await resolvePlace('Kyoto');
    expect(place).toMatchObject({ name: 'Kyoto', city: 'Kyoto', country: 'Japan', lat: 35.01, lng: 135.76 });
    expect(urls.map((u) => u.searchParams.get('countrycodes'))).toEqual(['in', null]);
  });

  it('a listed country resolves to its main arrival city; any other country name is not a town and fails as before', async () => {
    nominatim({}, { peru: [hit('Peru', 'Peru', 'country', '-9', '-75')] });
    expect(await resolvePlace('Japan')).toMatchObject({ city: 'Tokyo', resolvedFrom: { input: 'Japan', reason: 'country_hub' } });
    await expect(resolvePlace('Peru')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('countryOf: India is null, places abroad name their country', () => {
    expect(countryOf({ lat: 17.385, lng: 78.4867 })).toBeNull();
    expect(countryOf({ lat: 17.385, lng: 78.4867, formatted: 'Hyderabad, Telangana, India' })).toBeNull();
    expect(countryOf({ lat: 7.9, lng: 98.3 })).toBe('Thailand');
    expect(countryOf({ lat: 4.17, lng: 73.5 })).toBe('Maldives');
    expect(countryOf({ lat: 35.01, lng: 135.76, country: 'Japan' })).toBe('Japan');
    expect(countryOf({ lat: 48.85, lng: 2.35, formatted: 'Paris, Île-de-France, France' })).toBe('France');
    expect(countryOf({ lat: 48.85, lng: 2.35 })).toBe('abroad');
  });
});

describe('ambiguous names: abroad or India', () => {
  const india = (name: string, state: string, lat: string, lon: string) => hit(name, `${name}, ${state}, India`, 'town', lat, lon, { town: name, state });
  // India's geocoder has a Bali (Rajasthan), a Pali, a Puri and a Dehri; it offers a fuzzy Indian town for "Phukat".
  const indiaHits = {
    bali: [india('Bali', 'Rajasthan', '25.19', '73.29')],
    pali: [india('Pali', 'Rajasthan', '25.77', '73.32')],
    puri: [india('Puri', 'Odisha', '19.81', '85.83')],
    dehri: [india('Dehri', 'Bihar', '24.90', '84.18')],
    phukat: [india('Phulera', 'Rajasthan', '26.87', '75.24')],
    banglore: [india('Melpadi', 'Tamil Nadu', '12.99', '79.27')],
  };

  it('Bali (not Pali), Krabi, Phuket, Dubai, Singapore, Maldives resolve abroad', async () => {
    const { fetchMock } = nominatim(indiaHits);
    const got = await Promise.all(['Bali', 'Krabi', 'Phuket', 'Dubai', 'Singapore', 'Maldives'].map((t) => resolvePlace(t)));
    expect(got.map((p) => [p.name, p.country])).toEqual([
      ['Denpasar', 'Indonesia'],
      ['Krabi', 'Thailand'],
      ['Phuket', 'Thailand'],
      ['Dubai', 'United Arab Emirates'],
      ['Singapore', 'Singapore'],
      ['Malé', 'Maldives'],
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Puri, Dehri and Pali stay as themselves in India, with no worldwide lookup', async () => {
    const { urls } = nominatim(indiaHits);
    const got = await Promise.all(['Puri', 'Dehri', 'Pali'].map((t) => resolvePlace(t)));
    expect(got.map((p) => [p.name, p.state, p.country])).toEqual([
      ['Puri', 'Odisha', undefined],
      ['Dehri', 'Bihar', undefined],
      ['Pali', 'Rajasthan', undefined],
    ]);
    expect(urls.every((u) => u.searchParams.get('countrycodes') === 'in')).toBe(true);
  });

  it('Banglore is Bengaluru, not the Melpadi the geocoder offers', async () => {
    nominatim(indiaHits);
    await expect(resolvePlace('Banglore')).resolves.toMatchObject({ name: 'Bengaluru', resolvedFrom: { input: 'Banglore', city: 'Bengaluru' } });
  });

  it('Phukat is Phuket, never an Indian town', async () => {
    nominatim(indiaHits);
    const place = await resolvePlace('Phukat');
    expect(place).toMatchObject({ name: 'Phuket', country: 'Thailand', resolvedFrom: { input: 'Phukat', city: 'Phuket' } });
  });

  it('an unknown name fails with "Could not find" and suggestions from India and abroad', async () => {
    nominatim({});
    await expect(resolvePlace('Qwzxv Plkjhgf', 'to')).rejects.toMatchObject({ code: 'VALIDATION_FAILED', message: "Could not find 'Qwzxv Plkjhgf'", details: { field: 'to', suggestions: [] } });
    // Two words far from any hub: not corrected, just not found.
    await expect(resolvePlace('Dubay Marina', 'to')).rejects.toMatchObject({ message: "Could not find 'Dubay Marina'" });
    const { similarWorldHubs } = await import('./world-places.js');
    expect(similarWorldHubs('Phukett')).toEqual(['Phuket']);
    expect(similarWorldHubs('Pali')).toEqual(['Denpasar']);
  });
});

describe('transport and cabs abroad', () => {
  const hyderabad = { name: 'Hyderabad', formatted: 'Hyderabad, Telangana, India', city: 'Hyderabad', state: 'Telangana', placeId: 'hub:hyderabad', lat: 17.385, lng: 78.4867 };
  const phuket = { name: 'Phuket', formatted: 'Phuket, Thailand', city: 'Phuket', state: 'Phuket', country: 'Thailand', placeId: 'hub:phuket', lat: 7.8804, lng: 98.3923 };
  const query = { origin: hyderabad, destination: phuket, date: '2099-01-10', deadline: null, travellers: 1 };

  it('trains and buses are India-only: no rail search is made for a route abroad', async () => {
    const { fetchMock } = nominatim({});
    for (const mode of ['train', 'bus'] as const) {
      const res = await searchTransport(query, mode);
      expect(res.cards).toEqual([]);
      expect(res.warnings).toEqual([TRAINS_INDIA_ONLY]);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a cab abroad is a ₹ estimate and says so', async () => {
    nominatim({});
    const cab = await estimateCommute({ lat: 7.88, lng: 98.39 }, { lat: 8.09, lng: 98.91 }, 'cab');
    expect(cab).toMatchObject({ valueState: 'estimate', note: ABROAD_CAB_NOTE });
    expect(cab.amount).toBeGreaterThan(0);
  });
});
