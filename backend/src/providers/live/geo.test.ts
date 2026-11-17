import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./cache.js', () => ({
  THIRTY_DAYS_SEC: 2592000,
  cached: vi.fn(async (_provider: string, _key: unknown, fn: () => Promise<unknown>) => ({ value: await fn(), retrievedAt: 'now', fromCache: false })),
}));

vi.mock('./throttle.js', () => ({ createThrottle: () => <T>(task: () => Promise<T>) => task() }));

const { geocode } = await import('./geo.js');
const { cached } = await import('./cache.js');
const { createThrottle } = await vi.importActual<typeof import('./throttle.js')>('./throttle.js');

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(cached).mockClear();
});

const nominatimItem = {
  place_id: 1,
  osm_type: 'relation',
  osm_id: 1234,
  lat: '17.5000',
  lon: '78.4000',
  name: 'Sample Place',
  display_name: 'Sample Place, Sample District, Telangana, India',
  address: { town: 'Sample Town', county: 'Sample County', state: 'Telangana', country_code: 'in' },
};

describe('geocode', () => {
  it('calls Nominatim search with the required params and User-Agent, and maps the result', async () => {
    const fetchMock = vi.fn(async (_url: URL, _init: RequestInit) => json([nominatimItem]));
    vi.stubGlobal('fetch', fetchMock);

    const place = await geocode('  Sample   Place ');

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    const target = new URL(String(url));
    expect(`${target.origin}${target.pathname}`).toBe('https://nominatim.openstreetmap.org/search');
    expect(Object.fromEntries(target.searchParams)).toEqual({
      q: 'Sample Place',
      format: 'jsonv2',
      countrycodes: 'in',
      addressdetails: '1',
      limit: '1',
      'accept-language': 'en',
    });
    expect(init?.headers).toMatchObject({ 'User-Agent': 'Tavira/0.1 (tests@tavira.invalid)' });
    expect(place).toEqual({
      name: 'Sample Place',
      formatted: 'Sample Place, Sample District, Telangana, India',
      lat: 17.5,
      lng: 78.4,
      city: 'Sample Town',
      district: 'Sample County',
      state: 'Telangana',
      placeId: 'osm:relation1234',
    });
    expect(vi.mocked(cached).mock.calls[0]?.slice(0, 2)).toEqual(['osm-nominatim', ['geocode', 'sample place']]);
    expect(vi.mocked(cached).mock.calls[0]?.[3]).toEqual({ ttlSec: 2592000 });
  });

  it('prefers address.city over town and village', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json([{ ...nominatimItem, address: { city: 'Big City', town: 'T', village: 'V' } }])));
    expect((await geocode('x'))?.city).toBe('Big City');
  });

  it('returns null when nothing is found', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json([])));
    expect(await geocode('asdfgh')).toBeNull();
  });

  it('fails as PROVIDER_UNAVAILABLE on an unexpected body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'nope' })));
    await expect(geocode('x')).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });
});

describe('throttle', () => {
  it('spaces task starts by the minimum interval', async () => {
    const throttle = createThrottle(60);
    const starts: number[] = [];
    await Promise.all([1, 2, 3].map(() => throttle(async () => starts.push(Date.now()))));
    expect(starts).toHaveLength(3);
    expect((starts[1] ?? 0) - (starts[0] ?? 0)).toBeGreaterThanOrEqual(55);
    expect((starts[2] ?? 0) - (starts[1] ?? 0)).toBeGreaterThanOrEqual(55);
  });

  it('keeps going after a task fails', async () => {
    const throttle = createThrottle(1);
    await expect(throttle(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(await throttle(async () => 'ok')).toBe('ok');
  });
});
