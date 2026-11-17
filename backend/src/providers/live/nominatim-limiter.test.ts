import { afterEach, describe, expect, it, vi } from 'vitest';

// Real throttle (not mocked here); the cache passes straight through so every lookup reaches the fake fetch.
vi.mock('./cache.js', () => ({
  THIRTY_DAYS_SEC: 2592000,
  cached: vi.fn(async (provider: string, key: unknown, fn: () => Promise<unknown>) => ({ value: await fn(), retrievedAt: 'now', fromCache: false, provider, key })),
}));

const { lookupPlace, reverseGeocode } = await import('./geo.js');
const { worldLookup } = await import('./world-places.js');
const { cached } = await import('./cache.js');

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('one Nominatim limiter for India, reverse and worldwide lookups', () => {
  it('concurrent lookups are spaced at least 1 s apart, with the same User-Agent and the Nominatim cache', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-20T10:00:00Z') });
    const sent: Array<{ at: number; url: URL; agent: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: URL | string, init?: RequestInit) => {
        sent.push({ at: Date.now(), url: new URL(String(input)), agent: new Headers(init?.headers).get('user-agent') ?? '' });
        const reverse = String(input).includes('/reverse');
        return new Response(JSON.stringify(reverse ? { error: 'Unable to geocode' } : []), { status: 200 });
      }),
    );

    const all = Promise.all([lookupPlace('Puri'), worldLookup('Kyoto'), reverseGeocode({ lat: 17.38, lng: 78.48 }), worldLookup('Lisbon')]);
    await vi.advanceTimersByTimeAsync(10_000);
    await all;

    expect(sent).toHaveLength(4);
    const gaps = sent.slice(1).map((s, i) => s.at - sent[i]!.at);
    expect(gaps.every((g) => g >= 1000)).toBe(true);
    // India search filters to India; the worldwide one does not; both go through the same queue.
    expect(sent.map((s) => s.url.searchParams.get('countrycodes'))).toEqual(['in', null, null, null]);
    expect(new Set(sent.map((s) => s.agent)).size).toBe(1);
    expect(sent[0]!.agent).toMatch(/^Tavira\/0\.1 \(/);
    // Every lookup is cached under the Nominatim provider.
    expect(vi.mocked(cached).mock.calls.map(([provider]) => provider)).toEqual(['osm-nominatim', 'osm-nominatim', 'osm-nominatim', 'osm-nominatim']);
  });
});
