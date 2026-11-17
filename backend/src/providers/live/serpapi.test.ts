import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Place } from './types.js';

vi.mock('./cache.js', () => ({
  cached: vi.fn(async (_p: string, _k: unknown, fn: () => Promise<unknown>) => ({ value: await fn(), retrievedAt: '2026-11-10T10:00:00.000Z', fromCache: false })),
}));

const { flights, hotels, pickTiers } = await import('./serpapi.js');

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function stub(body: unknown, status = 200) {
  const fetchMock = vi.fn(async (_url: URL) => json(body, status));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function segment(no: string, from: string, dep: string, to: string, arr: string, duration: number) {
  return {
    departure_airport: { name: `${from} Airport`, id: from, time: dep },
    arrival_airport: { name: `${to} Airport`, id: to, time: arr },
    duration,
    airplane: 'A320',
    airline: 'Test Air',
    airline_logo: 'x',
    travel_class: 'Economy',
    flight_number: no,
    legroom: '29 in',
    extensions: [],
  };
}

function itinerary(no: string, dep: string, arr: string, duration: number, price?: number) {
  return { flights: [segment(no, 'AAA', dep, 'BBB', arr, duration)], total_duration: duration, price, type: 'One way', booking_token: 't' };
}

describe('flights', () => {
  it('queries google_flights one-way in INR for one adult and maps itineraries', async () => {
    const fetchMock = stub({
      best_flights: [itinerary('TA 101', '2026-11-11 19:05', '2026-11-11 20:20', 75, 4321)],
      other_flights: [
        itinerary('TA 202', '2026-11-11 06:00', '2026-11-11 07:15', 75, 5100),
        itinerary('TA 303', '2026-11-11 09:00', '2026-11-11 10:15', 75),
        {
          flights: [segment('TA 1', 'AAA', '2026-11-11 08:00', 'CCC', '2026-11-11 09:00', 60), segment('TA 2', 'CCC', '2026-11-11 11:00', 'BBB', '2026-11-11 12:00', 60)],
          layovers: [{ name: 'CCC Airport', id: 'CCC', duration: 120 }],
          total_duration: 240,
          price: 3999,
        },
      ],
    });

    const options = await flights('AAA', 'BBB', '2026-11-11', 3);

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(`${url.origin}${url.pathname}`).toBe('https://serpapi.com/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      engine: 'google_flights',
      departure_id: 'AAA',
      arrival_id: 'BBB',
      outbound_date: '2026-11-11',
      type: '2',
      adults: '1',
      currency: 'INR',
      gl: 'in',
      hl: 'en',
      api_key: 'test-serpapi-key',
    });
    expect(options.map((o) => o.name)).toEqual(['Test Air TA 101', 'Test Air TA 202', 'Test Air TA 1 via Cayo Coco']);
    expect(options[0]).toMatchObject({
      mode: 'flight',
      amount: 4321,
      depart: '19:05',
      arrive: '20:20',
      duration: '1h 15m',
      durationMin: 75,
      from: 'AAA Airport',
      note: 'Non-stop',
      valueState: 'quote',
      departAt: '2026-11-11T19:05:00+05:30',
      arriveAt: '2026-11-11T20:20:00+05:30',
      toCode: 'BBB',
    });
    expect(options[2]?.note).toBe('1 stop via CCC');
  });

  it('keeps at most 5 flights', async () => {
    stub({ other_flights: Array.from({ length: 9 }, (_, i) => itinerary(`TA ${i}`, `2026-11-11 0${i}:00`, `2026-11-11 0${i}:50`, 50, 4000 + i * 100)) });
    expect(await flights('AAA', 'BBB', '2026-11-11', 1)).toHaveLength(5);
  });

  it('treats "no results" as an empty list, not a failure', async () => {
    stub({ error: "Google Flights hasn't returned any results for this query." });
    expect(await flights('AAA', 'BBB', '2026-11-11', 1)).toEqual([]);
  });

  it('turns other errors into PROVIDER_UNAVAILABLE without leaking the key', async () => {
    stub({ error: 'Your account has run out of searches.' }, 429);
    const err = await flights('AAA', 'BBB', '2026-11-11', 1).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'PROVIDER_UNAVAILABLE', details: { provider: 'serpapi', status: 429 } });
    expect(JSON.stringify(err)).not.toContain('test-serpapi-key');
  });
});

describe('hotels', () => {
  const chennai: Place = { name: 'Chennai', formatted: 'Chennai', lat: 13.08, lng: 80.27, city: 'Chennai', state: 'TN', placeId: 'osm:1' };

  function property(name: string, price: number | undefined, rating: number) {
    return { type: 'hotel', name, property_token: `tok-${name}`, overall_rating: rating, reviews: 1200, rate_per_night: price === undefined ? undefined : { lowest: `₹${price}`, extracted_lowest: price } };
  }

  it('queries google_hotels and keeps cheapest 3.5+, median and best 4.3+', async () => {
    const fetchMock = stub({
      properties: [
        property('Cheap Low Rated', 900, 3.1),
        property('Cheap Good', 1500, 3.8),
        property('Middle', 3200, 4.0),
        property('Upper', 4800, 4.2),
        property('Top', 7000, 4.7),
        property('No Price', undefined, 4.9),
      ],
    });

    const stays = await hotels(chennai, '2026-11-11', '2026-11-12', 1);

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      engine: 'google_hotels',
      q: 'hotels in Chennai',
      check_in_date: '2026-11-11',
      check_out_date: '2026-11-12',
      adults: '2',
      currency: 'INR',
      gl: 'in',
      hl: 'en',
    });
    expect(stays.map((s) => [s.tier, s.name, s.amount])).toEqual([
      ['budget', 'Cheap Good', 1500],
      ['mid', 'Middle', 3200],
      ['comfort', 'Top', 7000],
    ]);
    expect(stays[0]).toMatchObject({ valueState: 'quote', rating: 3.8, subtitle: '3.8★ · 1,200 reviews · per room per night' });
  });

  it("uses the property's own link as handoffUrl when it is a web URL, otherwise null", async () => {
    stub({
      properties: [
        { ...property('Cheap Good', 1500, 3.8), link: 'https://www.cheapgood.example/chennai/' },
        { ...property('Middle', 3200, 4.0), link: 'javascript:alert(1)' },
        property('Top', 7000, 4.7),
      ],
    });
    const stays = await hotels(chennai, '2026-11-20', '2026-11-21', 1);
    expect(stays.map((s) => [s.name, s.handoffUrl])).toEqual([
      ['Cheap Good', 'https://www.cheapgood.example/chennai/'],
      ['Middle', null],
      ['Top', null],
    ]);
  });

  it('searches near a named place that is not the city itself', async () => {
    const fetchMock = stub({ properties: [] });
    await hotels({ ...chennai, name: 'Anna Nagar' }, '2026-11-11', '2026-11-12', 1);
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.get('q')).toBe('hotels near Anna Nagar, Chennai');
  });

  it('never returns the same hotel twice', () => {
    const one = [{ name: 'Only', price: 2000, overall_rating: 4.5 }];
    expect(pickTiers(one).map((h) => h.tier)).toEqual(['budget']);
  });
});

describe('pickTiers with real-world noise', () => {
  it('ignores barely-reviewed listings and returns three distinct hotels', () => {
    const list = [
      { name: 'Rental 5.0', price: 5279, overall_rating: 5, reviews: 8 },
      { name: 'Budget', price: 1389, overall_rating: 4.0, reviews: 5117 },
      { name: 'Cheap Bad', price: 1000, overall_rating: 3.2, reviews: 900 },
      { name: 'Median', price: 5064, overall_rating: 4.3, reviews: 903 },
      { name: 'Same Rating Fewer Reviews', price: 2515, overall_rating: 4.7, reviews: 2052 },
      { name: 'Best', price: 7623, overall_rating: 4.7, reviews: 12111 },
      { name: 'Other', price: 6000, overall_rating: 4.2, reviews: 20000 },
    ];
    expect(pickTiers(list).map((h) => [h.tier, h.name])).toEqual([
      ['budget', 'Budget'],
      ['mid', 'Same Rating Fewer Reviews'],
      ['comfort', 'Best'],
    ]);
  });
});
