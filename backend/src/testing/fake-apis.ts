export interface FakePlace {
  query: string;
  name: string;
  city: string;
  state: string;
  lat: number;
  lng: number;
}

export interface FakeStation {
  code: string;
  name: string;
  city: string;
  lat: number;
  lng: number;
}

export interface FakeTrain {
  number: string;
  name: string;
  type: string;
  from: string;
  to: string;
  departure: string;
  arrival: string;
  arrivalDay: number;
  distance: number;
  classes: string[];
}

export interface FakeAirport {
  city: string;
  cityId: string;
  airports: { iata: string; name: string; km: number; lat: number; lng: number }[];
}

export interface FakeFlight {
  from: string;
  to: string;
  airline: string;
  number: string;
  depart: string;
  arrive: string;
  durationMin: number;
  price: number;
}

export interface FakeWorld {
  places: FakePlace[];
  stations: FakeStation[];
  trains: FakeTrain[];
  airports: FakeAirport[];
  flights: FakeFlight[];
  hotelPrices: number[];
  hotelGps?: ({ lat: number; lng: number } | null)[];
}

export interface FakeApis {
  fetch: (input: string | URL, init?: RequestInit) => Promise<Response>;
  calls: Record<string, number>;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function reverse(world: FakeWorld, url: URL): Response {
  const lat = Number(url.searchParams.get('lat'));
  const lng = Number(url.searchParams.get('lon'));
  const near = world.places
    .map((p) => ({ p, d: Math.hypot((p.lat - lat) * 111, (p.lng - lng) * 105) }))
    .filter(({ d }) => d <= 60)
    .sort((a, b) => a.d - b.d)[0]?.p;
  if (!near) return json({ error: 'Unable to geocode' });
  return json({ osm_type: 'way', osm_id: 7, lat: String(lat), lon: String(lng), name: '', display_name: `${near.city}, ${near.state}, India`, address: { city: near.city, state: near.state, state_district: `${near.city} District` } });
}

function osrm(url: URL): Response {
  const coords = url.pathname.split('/').pop()?.split(';').map((pair) => pair.split(',').map(Number)) ?? [];
  const [[lng1 = 0, lat1 = 0] = [], [lng2 = 0, lat2 = 0] = []] = coords;
  const km = Math.hypot((lat2 - lat1) * 111, (lng2 - lng1) * 105) * 1.3 + 1;
  return json({ code: 'Ok', routes: [{ distance: km * 1000, duration: (km / 30) * 3600 }], waypoints: [] });
}

function nominatim(world: FakeWorld, url: URL): Response {
  if (url.pathname.endsWith('/reverse')) return reverse(world, url);
  const q = (url.searchParams.get('q') ?? '').toLowerCase();
  const station = world.stations.find((s) => q.startsWith(`${s.name.toLowerCase()} railway station`));
  if (station) return json([{ osm_type: 'node', osm_id: 1, lat: String(station.lat), lon: String(station.lng), name: station.name, display_name: station.name, address: { city: station.city } }]);
  const airport = world.airports.flatMap((a) => a.airports).find((a) => q === a.name.toLowerCase() || q === `${a.iata.toLowerCase()} airport`);
  if (airport) return json([{ osm_type: 'way', osm_id: 2, lat: String(airport.lat), lon: String(airport.lng), name: airport.name, display_name: airport.name, address: {} }]);
  const place = world.places.find((p) => p.query.toLowerCase() === q);
  if (!place) return json([]);
  return json([
    {
      osm_type: 'relation',
      osm_id: Math.abs([...place.query].reduce((h, c) => h * 31 + c.charCodeAt(0), 7)) % 100000,
      lat: String(place.lat),
      lon: String(place.lng),
      name: place.name,
      display_name: `${place.name}, ${place.state}, India`,
      address: { city: place.city, state: place.state, state_district: `${place.city} District` },
    },
  ]);
}

function cityOf(world: FakeWorld, code: string): string | undefined {
  return world.stations.find((s) => s.code === code.toUpperCase())?.city;
}

function railradar(world: FakeWorld, url: URL): Response {
  const path = url.pathname;
  if (path.endsWith('/lookup/search/stations')) {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const data = world.stations
      .filter((s) => s.city.toLowerCase() === q || s.code.toLowerCase() === q)
      .map((s) => ({ code: s.code, name: s.name, city: s.city, popularity: 10, isActive: true, lat: s.lat, lng: s.lng, haltCount: 100 }));
    return json({ success: true, data, meta: {} });
  }
  const between = path.match(/^\/v1\/trains\/between\/([^/]+)\/([^/]+)$/);
  if (between) {
    const fromCity = cityOf(world, between[1] ?? '');
    const toCity = cityOf(world, between[2] ?? '');
    if (!fromCity || !toCity) return json({ success: false, error: { code: 'STATION_NOT_FOUND', message: 'x' } }, 404);
    const trains = world.trains
      .filter((t) => cityOf(world, t.from) === fromCity && cityOf(world, t.to) === toCity)
      .map((t) => ({
        train: { number: t.number, name: t.name, type: t.type, runDays: [], runningDaysBitmap: 127 },
        from: { code: t.from, name: world.stations.find((s) => s.code === t.from)?.name, city: fromCity, departure: t.departure, day: 1, sequence: 1 },
        to: { code: t.to, name: world.stations.find((s) => s.code === t.to)?.name, city: toCity, arrival: t.arrival, day: t.arrivalDay, sequence: 9 },
        distance: t.distance,
        duration: 0,
        totalHaltsBetween: 5,
      }));
    return json({ success: true, data: { trains, count: trains.length }, meta: {} });
  }
  const schedule = path.match(/^\/v1\/trains\/(\w+)$/);
  if (schedule) {
    const train = world.trains.find((t) => t.number === schedule[1]);
    if (!train) return json({ success: false, error: { code: 'TRAIN_NOT_FOUND' } }, 404);
    return json({
      success: true,
      data: {
        train: { number: train.number, name: train.name, type: train.type, classes: train.classes, availableClasses: train.classes },
        route: [
          { sequence: 1, station: { code: train.from }, distance: 0 },
          { sequence: 9, station: { code: train.to }, distance: train.distance },
        ],
      },
    });
  }
  return json({ success: false, error: { code: 'PLAN_UPGRADE_REQUIRED', message: 'paid only' } }, 403);
}

function serpapi(world: FakeWorld, url: URL): Response {
  const engine = url.searchParams.get('engine');
  if (engine === 'google_flights_autocomplete') {
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const match = world.airports.find((a) => a.city.toLowerCase() === q);
    if (!match) return json({ suggestions: [] });
    return json({
      suggestions: [
        {
          position: 1,
          name: match.city,
          type: 'city',
          id: match.cityId,
          airports: match.airports.map((a) => ({ name: a.name, id: a.iata, city: match.city, city_id: match.cityId, distance: `${a.km} km` })),
        },
      ],
    });
  }
  if (engine === 'google_flights') {
    const dep = url.searchParams.get('departure_id');
    const arr = url.searchParams.get('arrival_id');
    const date = url.searchParams.get('outbound_date');
    const ids = (id: string | null) => world.airports.find((a) => a.cityId === id || a.airports.some((x) => x.iata === id));
    const from = ids(dep);
    const to = ids(arr);
    const flights = world.flights.filter((f) => from?.airports.some((a) => a.iata === f.from) && to?.airports.some((a) => a.iata === f.to));
    if (!flights.length) return json({ error: "Google Flights hasn't returned any results for this query." });
    return json({
      other_flights: flights.map((f) => ({
        flights: [
          {
            departure_airport: { name: from?.airports.find((a) => a.iata === f.from)?.name, id: f.from, time: `${date} ${f.depart}` },
            arrival_airport: { name: to?.airports.find((a) => a.iata === f.to)?.name, id: f.to, time: `${date} ${f.arrive}` },
            duration: f.durationMin,
            airline: f.airline,
            flight_number: f.number,
            travel_class: 'Economy',
          },
        ],
        total_duration: f.durationMin,
        price: f.price,
        type: 'One way',
      })),
    });
  }
  if (engine === 'google_hotels') {
    const q = url.searchParams.get('q') ?? '';
    const city = q.replace(/^hotels (in|near) /, '').split(',').pop()?.trim() ?? 'Town';
    return json({
      properties: world.hotelPrices.map((price, i) => ({
        type: 'hotel',
        name: `Test Hotel ${i + 1} ${city}`,
        property_token: `tok-${city}-${i}`,
        overall_rating: [3.6, 4.0, 4.1, 4.4, 4.6][i % 5],
        reviews: 500 + i * 100,
        rate_per_night: { extracted_lowest: price },
        ...(world.hotelGps?.[i] ? { gps_coordinates: { latitude: world.hotelGps[i]?.lat, longitude: world.hotelGps[i]?.lng } } : {}),
      })),
    });
  }
  return json({ error: 'unknown engine' }, 400);
}

export function fakeApis(world: FakeWorld): FakeApis {
  const calls: Record<string, number> = {};
  const count = (key: string) => {
    calls[key] = (calls[key] ?? 0) + 1;
  };
  return {
    calls,
    fetch: async (input) => {
      const url = new URL(String(input));
      const handlers: Record<string, [string, () => Response]> = {
        'nominatim.openstreetmap.org': ['nominatim', () => nominatim(world, url)],
        'api.railradar.in': ['railradar', () => railradar(world, url)],
        'serpapi.com': ['serpapi', () => serpapi(world, url)],
        'router.project-osrm.org': ['osrm', () => osrm(url)],
      };
      const handler = handlers[url.host];
      if (!handler) throw new TypeError(`fake-apis: unexpected request to ${url.host}`);
      count(handler[0]);
      return handler[1]();
    },
  };
}
