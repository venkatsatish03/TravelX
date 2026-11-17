import type { FakeFlight, FakeTrain, FakeWorld } from './fake-apis.js';

export interface CitySpec {
  city: string;
  state: string;
  lat: number;
  lng: number;
  station?: string;
  airport?: { iata: string; km: number; lat: number; lng: number };
  queries: string[];
}

const BASE_CITIES: CitySpec[] = [
  { city: 'Hyderabad', state: 'Telangana', lat: 17.39, lng: 78.49, station: 'TSHY', airport: { iata: 'TAA', km: 20, lat: 17.24, lng: 78.43 }, queries: ['Hyderabad', 'Nizampet, Hyderabad'] },
  { city: 'Chennai', state: 'Tamil Nadu', lat: 13.08, lng: 80.27, station: 'TSCH', airport: { iata: 'TAB', km: 8, lat: 12.99, lng: 80.17 }, queries: ['Chennai'] },
  { city: 'Araku Valley', state: 'Andhra Pradesh', lat: 18.32, lng: 82.88, airport: { iata: 'TAC', km: 79, lat: 17.72, lng: 83.22 }, queries: ['Araku Valley', 'Araku'] },
  { city: 'Bengaluru', state: 'Karnataka', lat: 12.97, lng: 77.59, station: 'TSBL', airport: { iata: 'TAD', km: 33, lat: 13.2, lng: 77.71 }, queries: ['Bengaluru', 'Bangalore'] },
  { city: 'Goa', state: 'Goa', lat: 15.49, lng: 73.83, station: 'TSGO', airport: { iata: 'TAE', km: 25, lat: 15.38, lng: 73.83 }, queries: ['Goa'] },
  { city: 'Delhi', state: 'Delhi', lat: 28.61, lng: 77.21, station: 'TSDL', airport: { iata: 'TAF', km: 15, lat: 28.56, lng: 77.1 }, queries: ['Delhi'] },
  { city: 'Jaipur', state: 'Rajasthan', lat: 26.91, lng: 75.79, station: 'TSJP', airport: { iata: 'TAG', km: 12, lat: 26.82, lng: 75.81 }, queries: ['Jaipur'] },
  { city: 'Mumbai', state: 'Maharashtra', lat: 19.08, lng: 72.88, station: 'TSMB', airport: { iata: 'TAH', km: 15, lat: 19.09, lng: 72.87 }, queries: ['Mumbai'] },
  { city: 'Pune', state: 'Maharashtra', lat: 18.52, lng: 73.86, station: 'TSPU', airport: { iata: 'TAI', km: 10, lat: 18.58, lng: 73.92 }, queries: ['Pune'] },
  { city: 'Visakhapatnam', state: 'Andhra Pradesh', lat: 17.69, lng: 83.22, station: 'TSVZ', airport: { iata: 'TAJ', km: 12, lat: 17.72, lng: 83.22 }, queries: ['Visakhapatnam', 'Vizag'] },
  { city: 'Kolkata', state: 'West Bengal', lat: 22.57, lng: 88.36, station: 'TSKO', airport: { iata: 'TAK', km: 16, lat: 22.65, lng: 88.45 }, queries: ['Kolkata'] },
  { city: 'Darjeeling', state: 'West Bengal', lat: 27.04, lng: 88.26, airport: { iata: 'TAL', km: 68, lat: 26.68, lng: 88.33 }, queries: ['Darjeeling'] },
  { city: 'Puducherry', state: 'Puducherry', lat: 11.94, lng: 79.81, station: 'TSPY', queries: ['Puducherry', 'Pondicherry'] },
  { city: 'Tirupati', state: 'Andhra Pradesh', lat: 13.63, lng: 79.42, station: 'TSTP', airport: { iata: 'TAM', km: 15, lat: 13.63, lng: 79.54 }, queries: ['Tirupati'] },
];

function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function clock(minutes: number): { time: string; day: number } {
  const day = Math.floor(minutes / 1440) + 1;
  const m = minutes % 1440;
  return { time: `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, day };
}

function trainsBetween(from: CitySpec, to: CitySpec, index: number): FakeTrain[] {
  if (!from.station || !to.station) return [];
  const distance = Math.round(km(from, to) * 1.2);
  const runMin = Math.round((distance / 55) * 60) + 20;
  const departures = runMin > 8 * 60 ? [18 * 60 + 30, 21 * 60 + 15] : [5 * 60 + 30, 14 * 60];
  return departures.map((dep, i) => {
    const arrival = clock(dep + runMin);
    return {
      number: String(90000 + index * 10 + i),
      name: `Test ${i ? 'Mail' : 'Superfast'} Express`,
      type: i ? 'Mail/Express' : 'Superfast Express',
      from: from.station as string,
      to: to.station as string,
      departure: clock(dep).time,
      arrival: arrival.time,
      arrivalDay: arrival.day,
      distance,
      classes: ['SL', '3A', '2A', '1A'],
    };
  });
}

function flightsBetween(from: CitySpec, to: CitySpec): FakeFlight[] {
  if (!from.airport || !to.airport || km(from, to) < 300) return [];
  const durationMin = Math.round(45 + km(from, to) / 12);
  return [6 * 60 + 30, 13 * 60, 19 * 60 + 30].map((dep, i) => ({
    from: from.airport!.iata,
    to: to.airport!.iata,
    airline: 'Test Air',
    number: `TA ${from.airport!.iata.slice(1)}${to.airport!.iata.slice(1)}${i}`,
    depart: clock(dep).time,
    arrive: clock(dep + durationMin).time,
    durationMin,
    price: Math.round(3000 + 4 * km(from, to) + i * 450),
  }));
}

export function syntheticWorld(extra: CitySpec[] = []): FakeWorld {
  const CITIES = [...BASE_CITIES, ...extra];
  const trains: FakeTrain[] = [];
  const flights: FakeFlight[] = [];
  CITIES.forEach((from, i) =>
    CITIES.forEach((to, j) => {
      if (i === j) return;
      trains.push(...trainsBetween(from, to, i * CITIES.length + j));
      flights.push(...flightsBetween(from, to));
    }),
  );
  return {
    places: CITIES.flatMap((c) => c.queries.map((query) => ({ query, name: query.split(',')[0] as string, city: c.city, state: c.state, lat: c.lat, lng: c.lng }))),
    stations: CITIES.flatMap((c) => (c.station ? [{ code: c.station, name: `${c.city} Central`, city: c.city, lat: c.lat + 0.01, lng: c.lng + 0.01 }] : [])),
    trains,
    airports: CITIES.flatMap((c) =>
      c.airport ? [{ city: c.city, cityId: `/m/test-${c.city.toLowerCase().replace(/\s+/g, '-')}`, airports: [{ iata: c.airport.iata, name: `${c.city} Test Airport`, km: c.airport.km, lat: c.airport.lat, lng: c.airport.lng }] }] : [],
    ),
    flights,
    hotelPrices: [1500, 2800, 4200, 6000, 9000],
  };
}
