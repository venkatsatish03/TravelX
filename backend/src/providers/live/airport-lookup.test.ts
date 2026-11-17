import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Place } from './types.js';

vi.mock('./cache.js', () => ({
  THIRTY_DAYS_SEC: 2592000,
  cached: vi.fn(async (_p: string, _k: unknown, fn: () => Promise<unknown>) => ({ value: await fn(), retrievedAt: 'now', fromCache: false })),
}));

const { airportsFor, parseDistanceKm } = await import('./airport-lookup.js');
const { cached } = await import('./cache.js');

const place: Place = { name: 'Sample Valley', formatted: 'x', lat: 18.3, lng: 82.9, city: 'Sample Valley', district: 'Sample District', state: 'S', placeId: 'osm:n1' };

function json(body: unknown): Response {
  return new Response(JSON.stringify(body));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(cached).mockClear();
});

describe('parseDistanceKm', () => {
  it('reads km and converts miles', () => {
    expect(parseDistanceKm('24 km')).toBe(24);
    expect(parseDistanceKm('12 mi')).toBe(19.3);
    expect(parseDistanceKm('1,050 km')).toBe(1050);
    expect(parseDistanceKm(undefined)).toBeNull();
    expect(parseDistanceKm('near')).toBeNull();
  });
});

describe('airportsFor', () => {
  it('calls google_flights_autocomplete and keeps city airports within 150 km, nearest first', async () => {
    const fetchMock = vi.fn(async (_url: URL) =>
      json({
        suggestions: [
          { position: 1, name: 'Sample Region', type: 'region', id: '/m/region' },
          {
            position: 2,
            name: 'Sample City',
            type: 'city',
            id: '/m/0city',
            airports: [
              { name: 'Far Airport', id: 'FAR', city: 'x', city_id: '/m/0city', distance: '180 km' },
              { name: 'Second Airport', id: 'SEC', city: 'x', city_id: '/m/0city', distance: '60 km' },
              { name: 'Main Airport', id: 'MAI', city: 'x', city_id: '/m/0city', distance: '25 km' },
            ],
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    expect(await airportsFor(place)).toEqual({
      cityId: '/m/0city',
      airports: [
        { iata: 'MAI', name: 'Main Airport', km: 25 },
        { iata: 'SEC', name: 'Second Airport', km: 60 },
      ],
    });
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      engine: 'google_flights_autocomplete',
      q: 'Sample Valley',
      gl: 'in',
      hl: 'en',
      exclude_regions: 'true',
      api_key: 'test-serpapi-key',
    });
    expect(vi.mocked(cached).mock.calls[0]?.slice(0, 2)).toEqual(['serpapi', ['autocomplete', 'sample valley']]);
    expect(vi.mocked(cached).mock.calls[0]?.[3]).toEqual({ ttlSec: 2592000 });
  });

  it('retries once with the district when the city has no airports', async () => {
    const fetchMock = vi.fn(async (url: URL) =>
      json(
        new URL(String(url)).searchParams.get('q') === 'Sample District'
          ? { suggestions: [{ type: 'city', id: '/m/0dist', airports: [{ name: 'District Airport', id: 'DIS', distance: '90 km' }] }] }
          : { suggestions: [] },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    expect(await airportsFor(place)).toEqual({ cityId: '/m/0dist', airports: [{ iata: 'DIS', name: 'District Airport', km: 90 }] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns no airports after the retry also comes back empty', async () => {
    const fetchMock = vi.fn(async () => json({ suggestions: [] }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await airportsFor(place)).toEqual({ cityId: null, airports: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
