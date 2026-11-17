import { z } from 'zod';
import { config } from '../../shared/config.js';
import { AppError } from '../../shared/contracts/errors.js';
import { cached } from './cache.js';
import { getJson } from './http.js';
import { durationLabel, istClock, minutesBetween } from './ist.js';
import type { LiveTransportOption, Place, StayOption } from './types.js';
import { webUrl } from '../registry.js';
import { airportCity } from './airports.js';

export const SERPAPI = 'serpapi';
export const SERPAPI_URL = 'https://serpapi.com/search';
export const MAX_FLIGHTS = 5;
export const ADULTS_PER_ROOM = 2;
export const SERPAPI_TIMEOUT_MS = 20000;

const NO_RESULTS = /hasn't returned any results/i;

const Segment = z.object({
  departure_airport: z.object({ name: z.string(), id: z.string(), time: z.string() }),
  arrival_airport: z.object({ name: z.string(), id: z.string(), time: z.string() }),
  duration: z.number().optional(),
  airline: z.string(),
  flight_number: z.string(),
  travel_class: z.string().optional(),
});

const Itinerary = z.object({
  flights: z.array(Segment).min(1),
  layovers: z.array(z.object({ name: z.string().optional(), id: z.string().optional() })).optional(),
  total_duration: z.number().optional(),
  price: z.number().optional(),
});
type Itinerary = z.infer<typeof Itinerary>;

const FlightsBody = z.object({
  error: z.string().optional(),
  best_flights: z.array(z.unknown()).optional(),
  other_flights: z.array(z.unknown()).optional(),
});

const Property = z.object({
  type: z.string().optional(),
  name: z.string(),
  property_token: z.string().optional(),
  overall_rating: z.number().optional(),
  reviews: z.number().optional(),
  hotel_class: z.union([z.number(), z.string()]).optional(),
  rate_per_night: z.object({ extracted_lowest: z.number().optional() }).optional(),
  link: z.string().optional(),
  gps_coordinates: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).optional(),
});
type Property = z.infer<typeof Property>;

const HotelsBody = z.object({ error: z.string().optional(), properties: z.array(z.unknown()).optional() });

export interface FlightResult {
  options: LiveTransportOption[];
  retrievedAt: string;
}

function serpQuery(params: Record<string, string | number>): Record<string, string | number> {
  return { ...params, currency: 'INR', gl: 'in', hl: 'en', api_key: config.SERPAPI_KEY };
}

function failure(reason: string): AppError {
  return new AppError('PROVIDER_UNAVAILABLE', `${SERPAPI} failed`, { provider: SERPAPI, reason });
}

function checkError(error: string | undefined): 'empty' | undefined {
  if (!error) return undefined;
  if (NO_RESULTS.test(error)) return 'empty';
  throw failure(error.slice(0, 200));
}

function localIso(time: string): string {
  const [date = '', clock = '00:00'] = time.split(' ');
  return `${date}T${clock.padStart(5, '0')}:00+05:30`;
}

function parseItineraries(raw: unknown[]): Itinerary[] {
  return raw.flatMap((item) => {
    const parsed = Itinerary.safeParse(item);
    return parsed.success && typeof parsed.data.price === 'number' ? [parsed.data] : [];
  });
}

function stopsNote(itinerary: Itinerary): string {
  const stops = itinerary.flights.length - 1;
  if (stops === 0) return 'Non-stop';
  const via = itinerary.flights.slice(0, -1).map((s) => s.arrival_airport.id).join(', ');
  return `${stops} stop${stops > 1 ? 's' : ''} via ${via}`;
}

/** " via Kuala Lumpur" for a connecting itinerary (one stage, the final airport), "" for a non-stop one. */
export function viaText(itinerary: Pick<Itinerary, 'flights'>): string {
  const stops = itinerary.flights.slice(0, -1).map((s) => airportCity(s.arrival_airport.id));
  return stops.length ? ` via ${[...new Set(stops)].join(' and ')}` : '';
}

function toFlightOption(itinerary: Itinerary, retrievedAt: string): LiveTransportOption {
  const first = itinerary.flights[0] as z.infer<typeof Segment>;
  const last = itinerary.flights[itinerary.flights.length - 1] as z.infer<typeof Segment>;
  const departAt = localIso(first.departure_airport.time);
  const arriveAt = localIso(last.arrival_airport.time);
  const durationMin = itinerary.total_duration ?? minutesBetween(departAt, arriveAt);
  return {
    id: `flight-${itinerary.flights.map((s) => s.flight_number.replace(/\s+/g, '')).join('-')}-${departAt.slice(0, 10)}`,
    mode: 'flight',
    name: `${first.airline} ${first.flight_number}${viaText(itinerary)}`,
    travelClass: first.travel_class ?? 'Economy',
    amount: Math.round(itinerary.price as number),
    depart: istClock(departAt),
    arrive: istClock(arriveAt),
    duration: durationLabel(durationMin),
    durationMin: Math.max(1, durationMin),
    from: first.departure_airport.name,
    tag: 'Live fare',
    tone: 'ok',
    note: stopsNote(itinerary),
    valueState: 'quote',
    retrievedAt,
    departAt,
    arriveAt,
    fromCode: first.departure_airport.id,
    fromName: first.departure_airport.name,
    toCode: last.arrival_airport.id,
    toName: last.arrival_airport.name,
  };
}

export function bestFlights(options: LiveTransportOption[]): LiveTransportOption[] {
  if (!options.length) return [];
  const unique = [...new Map(options.map((o) => [o.id, o])).values()];
  const minPrice = Math.max(1, Math.min(...unique.map((o) => o.amount)));
  const minDuration = Math.max(1, Math.min(...unique.map((o) => o.durationMin)));
  const score = (o: LiveTransportOption) => o.amount / minPrice + o.durationMin / minDuration;
  return unique.sort((a, b) => score(a) - score(b) || a.departAt.localeCompare(b.departAt)).slice(0, MAX_FLIGHTS);
}

export async function flights(fromIata: string, toIata: string, date: string, _adults: number, keep: (option: LiveTransportOption) => boolean = () => true): Promise<LiveTransportOption[]> {
  const result = await cached(SERPAPI, ['flights', fromIata, toIata, date], async () => {
    const body = await getJson<unknown>(SERPAPI, SERPAPI_URL, {
      timeoutMs: SERPAPI_TIMEOUT_MS,
      query: serpQuery({ engine: 'google_flights', departure_id: fromIata, arrival_id: toIata, outbound_date: date, type: 2, adults: 1 }),
    });
    const parsed = FlightsBody.safeParse(body);
    if (!parsed.success) throw failure('unexpected_flights_shape');
    if (checkError(parsed.data.error) === 'empty') return [];
    return parseItineraries([...(parsed.data.best_flights ?? []), ...(parsed.data.other_flights ?? [])]);
  });
  return bestFlights(result.value.map((itinerary) => toFlightOption(itinerary, result.retrievedAt)).filter(keep));
}

function hotelQuery(place: Place): string {
  return place.name.toLowerCase() === place.city.toLowerCase() ? `hotels in ${place.city}` : `hotels near ${place.name}, ${place.city}`;
}

function priced(raw: unknown[]): Array<Property & { price: number }> {
  return raw.flatMap((item) => {
    const parsed = Property.safeParse(item);
    const price = parsed.success ? parsed.data.rate_per_night?.extracted_lowest : undefined;
    return parsed.success && typeof price === 'number' && price > 0 ? [{ ...parsed.data, price }] : [];
  });
}

export const MIN_REVIEWS = 100;

type Pickable = { name: string; price: number; overall_rating?: number; reviews?: number };

function trusted<T extends Pickable>(hotels: T[]): T[] {
  const reviewed = hotels.filter((h) => (h.reviews ?? 0) >= MIN_REVIEWS);
  return reviewed.length >= 3 ? reviewed : hotels;
}

export function pickTiers<T extends Pickable>(hotels: T[]): Array<T & { tier: StayOption['tier'] }> {
  const pool = [...trusted(hotels)].sort((a, b) => a.price - b.price || a.name.localeCompare(b.name));
  const rating = (h: T) => h.overall_rating ?? 0;
  const taken = new Set<string>();
  const free = () => pool.filter((h) => !taken.has(h.name));
  const take = (hotel: T | undefined, tier: StayOption['tier']) => {
    if (!hotel) return [];
    taken.add(hotel.name);
    return [{ ...hotel, tier }];
  };

  const budget = take(free().find((h) => rating(h) >= 3.5) ?? free()[0], 'budget');
  const median = pool[Math.floor((pool.length - 1) / 2)]?.price ?? 0;
  const mid = take([...free()].sort((a, b) => Math.abs(a.price - median) - Math.abs(b.price - median))[0], 'mid');
  const byRating = [...free()].sort((a, b) => rating(b) - rating(a) || (b.reviews ?? 0) - (a.reviews ?? 0) || a.price - b.price);
  const comfort = take(byRating.find((h) => rating(h) >= 4.3) ?? byRating[0], 'comfort');
  const budget2 = take(free()[0], 'budget');
  const comfort2 = take(free()[free().length - 1], 'comfort');
  return [...budget, ...budget2, ...mid, ...comfort, ...comfort2].slice(0, 5);
}

function subtitle(hotel: Property): string {
  const parts = [
    typeof hotel.overall_rating === 'number' ? `${hotel.overall_rating.toFixed(1)}★` : null,
    typeof hotel.reviews === 'number' ? `${hotel.reviews.toLocaleString('en-IN')} reviews` : null,
    'per room per night',
  ];
  return parts.filter(Boolean).join(' · ');
}

export async function hotels(place: Place, checkIn: string, checkOut: string, _adults: number): Promise<StayOption[]> {
  const q = hotelQuery(place);
  const result = await cached(SERPAPI, ['hotels', q, checkIn, checkOut, ADULTS_PER_ROOM], async () => {
    const body = await getJson<unknown>(SERPAPI, SERPAPI_URL, {
      timeoutMs: SERPAPI_TIMEOUT_MS,
      query: serpQuery({ engine: 'google_hotels', q, check_in_date: checkIn, check_out_date: checkOut, adults: ADULTS_PER_ROOM }),
    });
    const parsed = HotelsBody.safeParse(body);
    if (!parsed.success) throw failure('unexpected_hotels_shape');
    if (checkError(parsed.data.error) === 'empty') return [];
    return priced(parsed.data.properties ?? []);
  });
  return pickTiers(result.value).map((hotel) => ({
    id: `stay-${(hotel.property_token ?? hotel.name).replace(/[^A-Za-z0-9]+/g, '').slice(0, 40)}`,
    name: hotel.name,
    subtitle: subtitle(hotel),
    amount: Math.round(hotel.price),
    valueState: 'quote',
    rating: hotel.overall_rating ?? null,
    tier: hotel.tier,
    handoffUrl: webUrl(hotel.link),
    ...(hotel.gps_coordinates ? { lat: hotel.gps_coordinates.latitude, lng: hotel.gps_coordinates.longitude } : {}),
    retrievedAt: result.retrievedAt,
  }));
}
