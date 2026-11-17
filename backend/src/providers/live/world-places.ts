import { z } from 'zod';
import { AppError } from '../../shared/contracts/errors.js';
import { THIRTY_DAYS_SEC, cached } from './cache.js';
import { haversineKm } from './distance.js';
import { NOMINATIM, nominatimGet } from './geo.js';
import { editDistance } from './place-hubs.js';
import { typoTolerance } from './place-match.js';
import type { LatLng, Place } from './types.js';

/**
 * Places outside India. The India geocoder (geo.ts) is tried first, so an ambiguous name stays in India; these are
 * used when it finds nothing. Popular destinations abroad resolve to their arrival city without a geocoder call
 * (Bali → Denpasar, Maldives → Malé). Trains are India-only, so a trip abroad flies; stays and cabs work abroad.
 */
export interface WorldHub extends LatLng {
  city: string;
  state: string;
  country: string;
  aliases: string[];
}

export const WORLD_HUBS: WorldHub[] = [
  { city: 'Denpasar', state: 'Bali', country: 'Indonesia', lat: -8.6705, lng: 115.2126, aliases: ['bali', 'denpasar', 'ubud', 'kuta', 'seminyak'] },
  { city: 'Phuket', state: 'Phuket', country: 'Thailand', lat: 7.8804, lng: 98.3923, aliases: ['phuket', 'patong'] },
  { city: 'Krabi', state: 'Krabi', country: 'Thailand', lat: 8.0863, lng: 98.9063, aliases: ['krabi', 'ao nang'] },
  { city: 'Bangkok', state: 'Bangkok', country: 'Thailand', lat: 13.7563, lng: 100.5018, aliases: ['bangkok'] },
  { city: 'Malé', state: 'Kaafu', country: 'Maldives', lat: 4.1755, lng: 73.5093, aliases: ['maldives', 'male', 'malé'] },
  { city: 'Dubai', state: 'Dubai', country: 'United Arab Emirates', lat: 25.2048, lng: 55.2708, aliases: ['dubai'] },
  { city: 'Singapore', state: 'Singapore', country: 'Singapore', lat: 1.3521, lng: 103.8198, aliases: ['singapore'] },
  { city: 'Hanoi', state: 'Hanoi', country: 'Vietnam', lat: 21.0285, lng: 105.8542, aliases: ['hanoi', 'ha noi'] },
  { city: 'Ho Chi Minh City', state: 'Ho Chi Minh City', country: 'Vietnam', lat: 10.8231, lng: 106.6297, aliases: ['ho chi minh city', 'ho chi minh', 'saigon', 'hcmc'] },
  { city: 'Da Nang', state: 'Da Nang', country: 'Vietnam', lat: 16.0544, lng: 108.2022, aliases: ['da nang', 'danang'] },
  { city: 'Kuala Lumpur', state: 'Kuala Lumpur', country: 'Malaysia', lat: 3.139, lng: 101.6869, aliases: ['kuala lumpur'] },
  { city: 'Colombo', state: 'Western Province', country: 'Sri Lanka', lat: 6.9271, lng: 79.8612, aliases: ['colombo'] },
  { city: 'Kathmandu', state: 'Bagmati', country: 'Nepal', lat: 27.7172, lng: 85.324, aliases: ['kathmandu'] },
  { city: 'Paro', state: 'Paro', country: 'Bhutan', lat: 27.4305, lng: 89.4167, aliases: ['paro'] },
  { city: 'Siem Reap', state: 'Siem Reap', country: 'Cambodia', lat: 13.3633, lng: 103.856, aliases: ['siem reap', 'angkor wat'] },
  { city: 'Tokyo', state: 'Tokyo', country: 'Japan', lat: 35.6762, lng: 139.6503, aliases: ['tokyo'] },
];

/**
 * A country typed as a destination resolves to its main arrival city (the first), never the country's centroid. The
 * others are offered when the traveller is asked which city ("Which city in Vietnam?").
 */
export interface CountryHubs {
  country: string;
  aliases: string[];
  cities: string[];
}

export const COUNTRY_HUBS: CountryHubs[] = [
  { country: 'Vietnam', aliases: ['vietnam', 'viet nam'], cities: ['Hanoi', 'Ho Chi Minh City', 'Da Nang'] },
  { country: 'Thailand', aliases: ['thailand'], cities: ['Bangkok', 'Phuket', 'Krabi'] },
  { country: 'Indonesia', aliases: ['indonesia'], cities: ['Denpasar'] },
  { country: 'Malaysia', aliases: ['malaysia'], cities: ['Kuala Lumpur'] },
  { country: 'Sri Lanka', aliases: ['sri lanka', 'srilanka'], cities: ['Colombo'] },
  { country: 'Nepal', aliases: ['nepal'], cities: ['Kathmandu'] },
  { country: 'Bhutan', aliases: ['bhutan'], cities: ['Paro'] },
  { country: 'Cambodia', aliases: ['cambodia'], cities: ['Siem Reap'] },
  { country: 'Japan', aliases: ['japan'], cities: ['Tokyo'] },
  { country: 'United Arab Emirates', aliases: ['uae', 'united arab emirates', 'emirates'], cities: ['Dubai'] },
];

/** A point within this distance of a world hub is in that hub's country. */
const HUB_COUNTRY_KM = 300;
/** India, roughly. A point outside it is abroad; a point inside is India unless it is near a world hub. */
const INDIA_BOX = { south: 6.5, north: 35.7, west: 68.0, east: 97.5 };

function norm(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
}

const byAlias = new Map<string, WorldHub>();
for (const hub of WORLD_HUBS) for (const alias of hub.aliases) byAlias.set(norm(alias), hub);

const byCountry = new Map<string, CountryHubs>();
for (const c of COUNTRY_HUBS) for (const alias of c.aliases) byCountry.set(norm(alias), c);

/** The country a typed name is ("Vietnam"), with its arrival cities, or null. */
export function countryHubsFor(text: string): CountryHubs | null {
  return byCountry.get(norm(text)) ?? null;
}

/** A world hub by its city name. */
export function worldHubNamed(city: string): WorldHub | null {
  return WORLD_HUBS.find((h) => h.city === city) ?? null;
}

/**
 * "Vietnam" → Hanoi, with `resolvedFrom: { input, city, reason: 'country_hub', options }`. `options` are the
 * country's arrival cities, to offer when nothing else narrows the trip down.
 */
export function countryHubPlace(country: CountryHubs, typed: string): Place {
  const hub = worldHubNamed(country.cities[0]!)!;
  const place = worldHubPlace(hub);
  return { ...place, resolvedFrom: { input: typed.trim(), city: hub.city, reason: 'country_hub', options: country.cities } };
}

/** The hub abroad for a name the user typed ("Bali", "Maldives"), or null. */
export function worldHubFor(text: string): WorldHub | null {
  return byAlias.get(norm(text)) ?? null;
}

/**
 * The hub abroad this text is a typo of ("Phukat" → Phuket), with the same slack as the India hubs: none under 5
 * letters (so "Pali" is never Bali), 1 edit for 5–6, 2 for 7 or more. Null when nothing is close or two hubs tie.
 */
export function worldTypoHub(text: string): WorldHub | null {
  const typed = norm(text);
  const tolerance = typoTolerance(typed);
  if (!tolerance) return null;
  let best: { hub: WorldHub; distance: number } | null = null;
  let tied = false;
  for (const hub of WORLD_HUBS) {
    for (const alias of hub.aliases.map(norm)) {
      const distance = editDistance(typed, alias);
      if (distance > tolerance) continue;
      if (!best || distance < best.distance) {
        best = { hub, distance };
        tied = false;
      } else if (distance === best.distance && best.hub.city !== hub.city) tied = true;
    }
  }
  return best && !tied ? best.hub : null;
}

/** Hub cities abroad whose name is close to the typed text, for suggestions. */
export function similarWorldHubs(text: string, count = 3): string[] {
  const typed = norm(text);
  if (typed.length < 4) return [];
  const close = WORLD_HUBS.flatMap((h) => h.aliases.map((a) => ({ city: h.city, d: editDistance(typed, norm(a)) })))
    .filter((x) => x.d <= Math.max(1, Math.floor(typed.length / 4)))
    .sort((a, b) => a.d - b.d);
  return [...new Set(close.map((x) => x.city))].slice(0, count);
}

export function worldHubPlace(hub: WorldHub, typed?: string): Place {
  const place: Place = {
    name: hub.city,
    formatted: hub.city === hub.country ? hub.country : `${hub.city}, ${hub.state === hub.city ? '' : `${hub.state}, `}${hub.country}`,
    lat: hub.lat,
    lng: hub.lng,
    city: hub.city,
    state: hub.state,
    country: hub.country,
    placeId: `hub:${norm(hub.city).replace(/ /g, '-')}`,
  };
  const input = typed?.trim();
  return input && norm(input) !== norm(hub.city) ? { ...place, resolvedFrom: { input, city: hub.city, reason: 'city' } } : place;
}

/** The country a place is in when it is outside India, else null. */
export function countryOf(place: LatLng & { country?: string; formatted?: string }): string | null {
  if (place.country) return place.country === 'India' ? null : place.country;
  const near = WORLD_HUBS.find((h) => haversineKm(h, place) <= HUB_COUNTRY_KM);
  if (near) return near.country;
  const last = place.formatted?.split(',').at(-1)?.trim();
  if (last && place.formatted?.includes(',')) return last === 'India' ? null : last;
  const inBox = place.lat >= INDIA_BOX.south && place.lat <= INDIA_BOX.north && place.lng >= INDIA_BOX.west && place.lng <= INDIA_BOX.east;
  return inBox ? null : 'abroad';
}

export function isAbroad(place: LatLng & { country?: string; formatted?: string }): boolean {
  return countryOf(place) !== null;
}

const WorldResult = z.array(
  z.object({
    osm_type: z.string(),
    osm_id: z.number(),
    lat: z.string(),
    lon: z.string(),
    name: z.string().optional(),
    display_name: z.string(),
    addresstype: z.string().optional(),
    address: z.record(z.string(), z.string()).optional(),
  }),
);

/** Settlements only: a country or region name abroad is not a place to travel to. */
const AREA_TYPES = new Set(['country', 'state', 'region', 'province', 'continent']);

/** A town or city anywhere in the world (Nominatim without the India filter), or null. */
export async function worldLookup(text: string): Promise<Place | null> {
  const query = text.trim().replace(/\s+/g, ' ');
  if (!query) return null;
  const result = await cached(
    NOMINATIM,
    ['world-place', query.toLowerCase()],
    async () => {
      // geo.ts's limiter and User-Agent: one 1 req/s queue for every Nominatim call.
      const body = await nominatimGet('/search', { q: query, addressdetails: 1, limit: 1 });
      const parsed = WorldResult.safeParse(body);
      if (!parsed.success) throw new AppError('PROVIDER_UNAVAILABLE', `${NOMINATIM} failed`, { provider: NOMINATIM, reason: 'unexpected_shape' });
      const first = parsed.data[0];
      if (!first || AREA_TYPES.has(first.addresstype ?? '')) return null;
      const address = first.address ?? {};
      const name = first.name || first.display_name.split(',')[0]?.trim() || first.display_name;
      const place: Place = {
        name,
        formatted: first.display_name,
        lat: Number(first.lat),
        lng: Number(first.lon),
        city: address.city ?? address.town ?? address.village ?? address.county ?? name,
        state: address.state ?? address.province ?? '',
        country: address.country ?? first.display_name.split(',').at(-1)?.trim() ?? '',
        placeId: `osm:${first.osm_type}${first.osm_id}`,
      };
      return place;
    },
    { ttlSec: THIRTY_DAYS_SEC },
  );
  return result.value;
}
