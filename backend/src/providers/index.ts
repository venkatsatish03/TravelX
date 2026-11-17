import { config } from '../shared/config.js';
import { AppError } from '../shared/contracts/errors.js';
import type { MapPoint } from '../shared/contracts/journey.js';
import type { CommuteEstimate, CommuteMode, PlaceInput, TransportSearchResult } from '../shared/contracts/tools.js';
import { airportsFor, noAirportWarning, type AirportsForPlace } from './live/airport-lookup.js';
import { haversineKm } from './live/distance.js';
import { commuteCost } from './live/commute-rates.js';
import { NOMINATIM, OSRM, driveRoute, lookupPlace, reverseGeocode, townsIn } from './live/geo.js';
import { cityNames, hubFor, hubForState, hubPlace, hubReason, nearestHubs, normaliseName, similarHubs, type Hub } from './live/place-hubs.js';
import type { PlaceLookup } from './live/geo.js';
import { exactNameMatch, resultMatches, typoHub, type HubTypo } from './live/place-match.js';
import { istDate, istIso, todayIst } from './live/ist.js';
import { quotaUsage } from './live/quota.js';
import { countryHubPlace, countryHubsFor, isAbroad, similarWorldHubs, worldHubFor, worldHubPlace, worldLookup, worldTypoHub } from './live/world-places.js';
import { accessHubFor, accessPlace, countryAt, nearestAirportCity } from './live/access-hubs.js';
import { airportPoint } from './live/airports.js';
import { RAILRADAR } from './live/railradar.js';
import { SERPAPI, flights, hotels } from './live/serpapi.js';
import { searchTrains } from './live/trains.js';
import type { LatLng, LiveTransportOption, Place, StayOption } from './live/types.js';
import { now as clockNow } from '../shared/clock.js';

export type { LatLng, LiveTransportOption, Place, ResolvedFrom, StayOption } from './live/types.js';

export const MIN_FLIGHT_KM = 300;
export const BUS_NOTE = "Live bus fares aren't available yet. Check redBus or the state RTC.";
export const LIVE_PROVIDERS = [NOMINATIM, OSRM, RAILRADAR, SERPAPI];
export const ROAD_FACTOR = 1.3;
export const FALLBACK_KMH = 25;
export const ROUTING_DOWN_NOTE = 'Road routing is unavailable, so distance is the straight line × 1.3';
export const DATE_PASSED = 'Travel date has passed';
export const TRAINS_INDIA_ONLY = 'Trains and buses are searched only within India; this route needs a flight';
export const ABROAD_CAB_NOTE = 'Outside India: a rough ₹ estimate at Indian cab rates, local fares differ';

export function datePassed(date: string, now: Date = clockNow()): boolean {
  return date < todayIst(now);
}

export type TransportMode = 'train' | 'flight' | 'bus';

export interface TravelQuery {
  origin: Place;
  destination: Place;
  date: string;
  deadline: string | null;
  travellers: number;
}

export interface TimeWindow {
  departAfter?: string;
  arriveBy?: string;
}

export interface TransportSearch extends Omit<TransportSearchResult, 'cards'> {
  cards: LiveTransportOption[];
  warnings: string[];
}


export function warningFor(err: unknown, what: string): string {
  if (err instanceof AppError) {
    const details = err.details as { reason?: string; provider?: string } | undefined;
    if (details?.reason === 'quota') return `${what}: ${details.provider} monthly quota is used up`;
    if (details?.reason === 'demo_safe_cache_miss') return `${what}: not in the demo cache`;
    if (err.code === 'PROVIDER_UNAVAILABLE') return `${what}: ${details?.provider ?? 'provider'} is unavailable right now`;
  }
  return `${what}: could not be fetched`;
}

export const MAX_PLACE_SUGGESTIONS = 3;
/** Towns from the region's town search tried in turn before giving up. */
export const MAX_REGION_TOWN_TRIES = 2;

function sameName(a: string, b: string): boolean {
  return normaliseName(a) === normaliseName(b);
}

function fromHub(text: string, hub: Hub, reason = hubReason(text, hub)): Place {
  const place = hubPlace(hub);
  return sameName(text, hub.city) ? place : { ...place, resolvedFrom: { input: text.trim(), city: hub.city, reason } };
}

/** A geocoded result is the hub city itself (not a district, division or region of the same name). */
function isHubCity(found: PlaceLookup | null, hub: Hub): found is PlaceLookup {
  return Boolean(found && !found.region && cityNames(hub).includes(normaliseName(found.place.city)));
}

async function lookupHubCity(text: string, hub: Hub): Promise<Place> {
  try {
    const found = await lookupPlace(text);
    if (isHubCity(found, hub)) {
      // The city's own name, never the landmark or suburb the geocoder's top hit is named after ("Charminar").
      const place = { ...found.place, name: found.place.city };
      return sameName(text, found.place.city) ? place : { ...place, resolvedFrom: { input: text.trim(), city: found.place.city, reason: 'city' } };
    }
  } catch (err) {
    if (!(err instanceof AppError && err.code === 'PROVIDER_UNAVAILABLE')) throw err;
  }
  return fromHub(text, hub);
}

/** A big-city or region typo ("Banglore") resolves to its hub, recorded in `resolvedFrom`. */
async function fromTypo(text: string, typo: HubTypo): Promise<Place> {
  const place = typo.isCity ? await lookupHubCity(typo.hub.city, typo.hub) : hubPlace(typo.hub);
  return { ...place, resolvedFrom: { input: text.trim(), city: typo.hub.city, reason: typo.isCity ? 'city' : 'region_hub' } };
}

/**
 * Resolve what a user typed to one town. States, UTs and regions resolve to their main
 * travel hub (Delhi → New Delhi, Kerala → Kochi) without a geocoder call. Big-city names are
 * geocoded as usual, but if the geocoder returns the district or region of the same name
 * (Bangalore → "Bangalore Urban") or is down, the hub city is used. Any swap is recorded in
 * `place.resolvedFrom`. Anything else is geocoded as typed; if the geocoder has no hit named exactly
 * that and the text is a near-miss of a hub (Banglore, Hyderbad), the hub is used instead. A hit that
 * has nothing in common with the input is not accepted. Fails only when no town can be picked, with
 * 2–3 `details.suggestions`.
 */
export async function resolvePlace(text: string, field = 'place'): Promise<Place> {
  const hub = hubFor(text);
  if (hub) return hubReason(text, hub) === 'region_hub' ? fromHub(text, hub) : lookupHubCity(text, hub);
  const abroad = worldHubFor(text);
  if (abroad) return worldHubPlace(abroad, text);
  // A country is its main arrival city (Vietnam → Hanoi), never its centroid; the others are in resolvedFrom.options.
  const country = countryHubsFor(text);
  if (country) return countryHubPlace(country, text);

  // As typed first, so a real town that looks like a big-city typo ("Dehri") stays itself.
  const asTyped = await lookupPlace(text);
  if (!asTyped || !exactNameMatch(text, asTyped.place)) {
    const typo = typoHub(text);
    if (typo) return fromTypo(text, typo);
    // A typo of a destination abroad ("Phukat") is that destination, never a fuzzy hit in India.
    const abroadTypo = worldTypoHub(text);
    if (abroadTypo) return worldHubPlace(abroadTypo, text);
  }
  // A hit with nothing in common with the input (a "Melpadi" for "Banglore") is not found. India first, so an
  // ambiguous name stays in India; then anywhere in the world, held to the same name check.
  const inIndia = asTyped && resultMatches(text, asTyped.place) ? asTyped : null;
  const abroadHit = inIndia ? null : await worldPlace(text);
  const found = inIndia ?? (abroadHit && resultMatches(text, abroadHit.place) ? abroadHit : null);
  if (!found) {
    const suggestions = [...new Set([...similarHubs(text, MAX_PLACE_SUGGESTIONS), ...similarWorldHubs(text, MAX_PLACE_SUGGESTIONS)])].slice(0, MAX_PLACE_SUGGESTIONS);
    throw new AppError('VALIDATION_FAILED', `Could not find '${text}'`, { field, value: text, suggestions });
  }
  if (!found.region) return found.place;

  const stateHub = hubForState(found.place.state) ?? hubForState(found.place.name);
  if (stateHub) return fromHub(text, stateHub, 'region_hub');

  const towns = await townsIn(found.place.state || found.place.name);
  for (const town of towns.slice(0, MAX_REGION_TOWN_TRIES)) {
    const picked = await lookupPlace(town);
    if (picked && !picked.region) return { ...picked.place, resolvedFrom: { input: text.trim(), city: picked.place.city, reason: 'region_town' } };
  }
  const suggestions = towns.length ? towns.slice(0, MAX_PLACE_SUGGESTIONS) : nearestHubs(found.place, MAX_PLACE_SUGGESTIONS);
  throw new AppError('VALIDATION_FAILED', `'${text}' is a state or region and no town in it could be picked. Try ${suggestions.join(', ')}.`, {
    field,
    value: text,
    reason: 'region',
    suggestions,
  });
}

async function worldPlace(text: string): Promise<PlaceLookup | null> {
  const place = await worldLookup(text);
  return place ? { place, region: false } : null;
}

function isMapPoint(input: PlaceInput): input is MapPoint {
  return typeof input !== 'string';
}

export async function placeFor(input: PlaceInput, field: string): Promise<Place> {
  if (!isMapPoint(input)) return resolvePlace(input, field);
  let found: Place | null = null;
  try {
    found = await reverseGeocode(input);
  } catch (err) {
    if (!(err instanceof AppError && err.code === 'PROVIDER_UNAVAILABLE')) throw err;
  }
  if (!found) throw new AppError('VALIDATION_FAILED', `Could not find a town at ${input.name}`, { field, value: input });
  return { ...found, name: input.name, lat: input.lat, lng: input.lng };
}

/**
 * The place to search `mode` to or from: a town with no airport or station of its own goes to the nearest hub that has
 * one (Kodaikanal → Madurai for flights, Kodai Road for trains; Hoi An → Da Nang), recorded in `resolvedFrom` with
 * reason 'access_hub'. For flights, a town the airport lookup finds no airport near also goes to the nearest hub
 * city with an airport within 250 km. Anything else is returned as it is.
 */
export async function accessFor(place: Place, mode: TransportMode): Promise<Place> {
  const entry = accessHubFor(place);
  const point = mode === 'flight' ? entry?.airport : mode === 'train' ? entry?.station : undefined;
  if (point) return accessPlace(point, place, countryAt(point) ?? undefined);
  if (mode !== 'flight' || entry) return place;
  try {
    if ((await airportsFor(place)).airports.length) return place;
  } catch (err) {
    if (err instanceof AppError && err.code === 'PROVIDER_UNAVAILABLE') return place;
    throw err;
  }
  const near = nearestAirportCity(place);
  return near ? accessPlace(near, place, countryAt(near) ?? undefined) : place;
}

/** The note for a swapped search: "Kodaikanal has no airport: flights go to Madurai, then on by road." */
export function accessNote(places: Place[], mode: TransportMode): string | undefined {
  const swapped = places.filter((p) => p.resolvedFrom?.reason === 'access_hub');
  if (!swapped.length) return undefined;
  const what = mode === 'flight' ? 'airport' : 'railway station';
  return swapped.map((p) => `${p.resolvedFrom!.input} has no ${what}: ${mode === 'flight' ? 'flights' : 'trains'} go to ${p.city}, then on by road`).join('. ');
}

function inWindow(card: LiveTransportOption, window: TimeWindow): boolean {
  if (window.departAfter && Date.parse(card.departAt) < Date.parse(window.departAfter)) return false;
  if (window.arriveBy && Date.parse(card.arriveAt) > Date.parse(window.arriveBy)) return false;
  return true;
}

function windowed(search: TransportSearch, mode: TransportMode, query: TravelQuery, window: TimeWindow): TransportSearch {
  if (!window.departAfter && !window.arriveBy) return search;
  const cards = search.cards.filter((c) => inWindow(c, window));
  if (cards.length === search.cards.length) return search;
  const dropped = search.cards.length - cards.length;
  const warnings = [...search.warnings, `${dropped} option${dropped === 1 ? '' : 's'} outside the time window left out`];
  return result(mode, query, cards, warnings, search.note);
}

function filtersFor(mode: TransportMode, cards: LiveTransportOption[]): string[] {
  if (!cards.length) return [];
  if (mode === 'train') return ['All', ...['SL', '3A', '2A', '1A'].filter((c) => cards.some((o) => o.travelClass === c))];
  return ['All', ...(cards.some((o) => o.note === 'Non-stop') ? ['Non-stop'] : [])];
}

function result(mode: TransportMode, query: TravelQuery, cards: LiveTransportOption[], warnings: string[], note?: string): TransportSearch {
  const label = { train: 'Trains', flight: 'Flights', bus: 'Buses' }[mode];
  return {
    title: `${label} to ${query.destination.city}`,
    subtitle: `${query.origin.city} → ${query.destination.city} · ${query.date} · ${cards.length} option${cards.length === 1 ? '' : 's'}`,
    ...(note ?? warnings[0] ? { note: note ?? warnings[0] } : {}),
    filters: filtersFor(mode, cards),
    cards,
    warnings,
  };
}

async function airportsOrWarning(place: Place, warnings: string[]): Promise<AirportsForPlace | null> {
  const found = await airportsFor(place);
  if (found.airports.length) return found;
  warnings.push(noAirportWarning(place));
  return null;
}

/** An airport (from the table or geocoded) this far from the searched city is not that city's airport. */
export const MAX_GEOCODED_AIRPORT_KM = 300;

/**
 * An airport's point: the bundled IATA table first (any airport in the world), then "<IATA> airport" geocoded
 * worldwide (cached), then the searched city's own point. A point far from the searched city is skipped. A flight is never dropped for missing coordinates.
 */
export async function airportPointFor(code: string, name: string, near: Place): Promise<MapPoint> {
  const known = airportPoint(code, name);
  if (known && haversineKm(near, known) <= MAX_GEOCODED_AIRPORT_KM) return known;
  try {
    const found = await worldLookup(`${code} airport`);
    if (found && haversineKm(near, found) <= MAX_GEOCODED_AIRPORT_KM) return { name: name || found.name, lat: found.lat, lng: found.lng };
  } catch (err) {
    if (!(err instanceof AppError && err.code === 'PROVIDER_UNAVAILABLE')) throw err;
  }
  return { name: name || near.city, lat: near.lat, lng: near.lng };
}

async function withAirportPoints(cards: LiveTransportOption[], query: TravelQuery): Promise<LiveTransportOption[]> {
  const points = new Map<string, Promise<MapPoint>>();
  const pointFor = (code: string, name: string, near: Place) => {
    const key = `${code}|${name}|${near.placeId}`;
    if (!points.has(key)) points.set(key, airportPointFor(code, name, near));
    return points.get(key) as Promise<MapPoint>;
  };
  return Promise.all(
    cards.map(async (c) => {
      const [fromPoint, toPoint] = await Promise.all([pointFor(c.fromCode, c.fromName, query.origin), pointFor(c.toCode, c.toName, query.destination)]);
      return { ...c, fromPoint, toPoint };
    }),
  );
}

async function searchFlights(query: TravelQuery, window: TimeWindow = {}): Promise<TransportSearch> {
  const warnings: string[] = [];
  if (haversineKm(query.origin, query.destination) < MIN_FLIGHT_KM) {
    return result('flight', query, [], [`${query.origin.city} to ${query.destination.city} is too short for flights`]);
  }
  const [from, to] = await Promise.all([airportsOrWarning(query.origin, warnings), airportsOrWarning(query.destination, warnings)]);
  if (!from || !to) return result('flight', query, [], warnings);
  const fromId = from.cityId ?? from.airports[0]?.iata ?? '';
  const toId = to.cityId ?? to.airports[0]?.iata ?? '';
  const all = await flights(fromId, toId, query.date, query.travellers);
  const cards = window.departAfter || window.arriveBy ? await flights(fromId, toId, query.date, query.travellers, (c) => inWindow(c, window)) : all;
  if (!all.length) warnings.push(`No flights found from ${query.origin.city} to ${query.destination.city} on ${query.date}`);
  else if (!cards.length) warnings.push(`No flights from ${query.origin.city} to ${query.destination.city} on ${query.date} fit the time window`);
  return result('flight', query, await withAirportPoints(cards, query), warnings);
}

export async function searchTransport(query: TravelQuery, mode: TransportMode, window: TimeWindow = {}): Promise<TransportSearch> {
  if (datePassed(query.date)) return result(mode, query, [], [DATE_PASSED]);
  if (mode !== 'flight' && (isAbroad(query.origin) || isAbroad(query.destination))) return result(mode, query, [], [TRAINS_INDIA_ONLY]);
  if (mode === 'bus') return result('bus', query, [], [], BUS_NOTE);
  try {
    if (mode === 'flight') return await searchFlights(query, window);
    const trains = await searchTrains(query.origin, query.destination, query.date, window.arriveBy ?? query.deadline, window.departAfter);
    return windowed(result('train', query, trains.options, trains.warnings), mode, query, window);
  } catch (err) {
    return result(mode, query, [], [warningFor(err, mode === 'train' ? 'Trains' : 'Flights')]);
  }
}

export async function searchStays(place: Place, checkIn: string, nights: number, travellers: number): Promise<{ stays: StayOption[]; warnings: string[] }> {
  if (datePassed(checkIn)) return { stays: [], warnings: [DATE_PASSED] };
  const checkOut = istIso(checkIn, '12:00', Math.max(1, nights)).slice(0, 10);
  try {
    const stays = await hotels(place, checkIn, checkOut, travellers);
    return { stays, warnings: stays.length ? [] : [`No hotels with prices found in ${place.city}`] };
  } catch (err) {
    return { stays: [], warnings: [warningFor(err, 'Hotels')] };
  }
}

export async function estimateCommute(from: LatLng, to: LatLng, mode: CommuteMode, departAt?: string): Promise<Omit<CommuteEstimate, 'fromPoint' | 'toPoint'>> {
  if (departAt && datePassed(istDate(departAt))) return { km: 0, minutes: 0, amount: null, valueState: 'estimate', note: DATE_PASSED };
  let km: number;
  let driveMinutes: number;
  let note: string | undefined;
  try {
    ({ km, minutes: driveMinutes } = await driveRoute(from, to));
  } catch (err) {
    if (!(err instanceof AppError && err.code === 'PROVIDER_UNAVAILABLE')) throw err;
    km = Math.round(haversineKm(from, to) * ROAD_FACTOR * 10) / 10;
    driveMinutes = (km / FALLBACK_KMH) * 60;
    note = ROUTING_DOWN_NOTE;
  }
  const cost = commuteCost(mode, km, driveMinutes, from);
  const abroad = isAbroad(from) || isAbroad(to) ? ABROAD_CAB_NOTE : undefined;
  const notes = [note, abroad ?? cost.note].filter(Boolean).join('. ');
  return { km, minutes: cost.minutes, amount: cost.amount, valueState: 'estimate', ...(notes ? { note: notes } : {}) };
}

export async function providerStatus(): Promise<{
  live: string[];
  demoSafe: boolean;
  railradarPlan: 'free' | 'paid';
  quota: Record<string, { used: number; limit: number }>;
}> {
  return { live: LIVE_PROVIDERS, demoSafe: config.DEMO_SAFE, railradarPlan: config.RAILRADAR_PLAN, quota: await quotaUsage() };
}
