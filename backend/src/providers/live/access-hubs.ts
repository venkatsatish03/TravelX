import { haversineKm } from './distance.js';
import { HUBS, normaliseName } from './place-hubs.js';
import type { LatLng, Place } from './types.js';
import { WORLD_HUBS, countryOf } from './world-places.js';

/**
 * Towns with no airport or railway station of their own (hill stations, small towns): flights and trains go to the
 * nearest hub and the traveller goes on by road. search_transport swaps the town for the hub of the mode searched
 * (Kodaikanal → Madurai for flights, Kodai Road for trains), and the planner adds the road leg to the town.
 */
export interface AccessPoint extends LatLng {
  city: string;
  state: string;
  /** The name the rail lookup searches (the station is not named after the town). */
  stationQuery?: string;
}

export interface AccessHub extends LatLng {
  town: string;
  aliases: string[];
  airport?: AccessPoint;
  station?: AccessPoint;
}

const MADURAI: AccessPoint = { city: 'Madurai', state: 'Tamil Nadu', lat: 9.9252, lng: 78.1198 };
const COIMBATORE: AccessPoint = { city: 'Coimbatore', state: 'Tamil Nadu', lat: 11.0168, lng: 76.9558 };
const KOCHI: AccessPoint = { city: 'Kochi', state: 'Kerala', lat: 9.9312, lng: 76.2673 };
const BAGDOGRA: AccessPoint = { city: 'Bagdogra', state: 'West Bengal', lat: 26.6812, lng: 88.3286 };
const NJP: AccessPoint = { city: 'Siliguri', state: 'West Bengal', lat: 26.6835, lng: 88.4428, stationQuery: 'New Jalpaiguri' };
const DEHRADUN: AccessPoint = { city: 'Dehradun', state: 'Uttarakhand', lat: 30.3165, lng: 78.0322 };
const GUWAHATI: AccessPoint = { city: 'Guwahati', state: 'Assam', lat: 26.1445, lng: 91.7362 };
const PUNE: AccessPoint = { city: 'Pune', state: 'Maharashtra', lat: 18.5204, lng: 73.8567 };

export const ACCESS_HUBS: AccessHub[] = [
  {
    town: 'Kodaikanal', aliases: ['kodaikanal', 'kodai'], lat: 10.2381, lng: 77.4892,
    airport: MADURAI,
    station: { city: 'Kodai Road', state: 'Tamil Nadu', lat: 10.1768, lng: 77.8826, stationQuery: 'Kodai Road' },
  },
  { town: 'Ooty', aliases: ['ooty', 'udhagamandalam', 'ootacamund'], lat: 11.4102, lng: 76.695, airport: COIMBATORE, station: COIMBATORE },
  { town: 'Munnar', aliases: ['munnar'], lat: 10.0889, lng: 77.0595, airport: KOCHI, station: { city: 'Aluva', state: 'Kerala', lat: 10.1076, lng: 76.3516, stationQuery: 'Aluva' } },
  {
    town: 'Madikeri', aliases: ['coorg', 'kodagu', 'madikeri'], lat: 12.4244, lng: 75.7382,
    airport: { city: 'Mangaluru', state: 'Karnataka', lat: 12.9141, lng: 74.856 },
    station: { city: 'Mysuru', state: 'Karnataka', lat: 12.2958, lng: 76.6394 },
  },
  { town: 'Manali', aliases: ['manali'], lat: 32.2432, lng: 77.1892, airport: { city: 'Kullu', state: 'Himachal Pradesh', lat: 31.8767, lng: 77.1544 } },
  { town: 'Mussoorie', aliases: ['mussoorie'], lat: 30.4598, lng: 78.0664, airport: DEHRADUN, station: DEHRADUN },
  {
    town: 'Nainital', aliases: ['nainital'], lat: 29.3919, lng: 79.4542,
    airport: { city: 'Pantnagar', state: 'Uttarakhand', lat: 29.0333, lng: 79.4737 },
    station: { city: 'Kathgodam', state: 'Uttarakhand', lat: 29.2667, lng: 79.5446 },
  },
  { town: 'Darjeeling', aliases: ['darjeeling'], lat: 27.041, lng: 88.2663, airport: BAGDOGRA, station: NJP },
  { town: 'Gangtok', aliases: ['gangtok'], lat: 27.3389, lng: 88.6065, airport: BAGDOGRA, station: NJP },
  { town: 'Shillong', aliases: ['shillong'], lat: 25.5788, lng: 91.8933, airport: GUWAHATI, station: GUWAHATI },
  { town: 'Mahabaleshwar', aliases: ['mahabaleshwar'], lat: 17.9237, lng: 73.6586, airport: PUNE, station: PUNE },
  {
    town: 'Hampi', aliases: ['hampi'], lat: 15.335, lng: 76.46,
    airport: { city: 'Hubballi', state: 'Karnataka', lat: 15.3647, lng: 75.124 },
    station: { city: 'Hosapete', state: 'Karnataka', lat: 15.2689, lng: 76.3909 },
  },
  { town: 'Hoi An', aliases: ['hoi an', 'hội an'], lat: 15.8801, lng: 108.338, airport: { city: 'Da Nang', state: 'Da Nang', lat: 16.0544, lng: 108.2022 } },
];

/** A place counts as the town when it is named like it or lies within this distance of it. */
export const ACCESS_TOWN_KM = 20;
/** The generic fallback for a town with no airport: the nearest hub city within this distance. */
export const MAX_ACCESS_KM = 250;

function norm(text: string): string {
  return normaliseName(text.normalize('NFD').replace(/[̀-ͯ]/g, ''));
}

/** The access hub entry for a place: by name (city or typed text), else by distance to the town. */
export function accessHubFor(place: Pick<Place, 'city' | 'name' | 'lat' | 'lng' | 'resolvedFrom'>): AccessHub | null {
  const names = [place.city, place.name, place.resolvedFrom?.input].filter((n): n is string => Boolean(n)).map(norm);
  return ACCESS_HUBS.find((h) => h.aliases.some((a) => names.includes(norm(a)))) ?? ACCESS_HUBS.find((h) => haversineKm(h, place) <= ACCESS_TOWN_KM) ?? null;
}

export function accessPlace(point: AccessPoint, from: Pick<Place, 'city' | 'name' | 'resolvedFrom'>, country?: string): Place {
  const input = from.resolvedFrom?.input ?? from.city ?? from.name;
  return {
    name: point.city,
    formatted: `${point.city}, ${point.state}${country ? `, ${country}` : ', India'}`,
    lat: point.lat,
    lng: point.lng,
    city: point.city,
    state: point.state,
    placeId: `access:${norm(point.city).replace(/ /g, '-')}`,
    ...(point.stationQuery ? { stationQuery: point.stationQuery } : {}),
    ...(country ? { country } : {}),
    resolvedFrom: { input, city: point.city, reason: 'access_hub' },
  };
}

/** Hubs with no usable airport of their own (they are reached through another hub). */
const NO_AIRPORT = new Set(['Gangtok', 'Shillong']);

/**
 * The nearest city with an airport within MAX_ACCESS_KM, for a place the airport lookup found none near: the India
 * hubs, the hubs abroad and the access hubs' airports. Null when none is that close.
 */
export function nearestAirportCity(place: LatLng & { city: string }): AccessPoint | null {
  const cities: AccessPoint[] = [
    ...HUBS.filter((h) => !NO_AIRPORT.has(h.city)).map((h) => ({ city: h.city, state: h.state, lat: h.lat, lng: h.lng })),
    ...WORLD_HUBS.map((h) => ({ city: h.city, state: h.state, lat: h.lat, lng: h.lng })),
    ...ACCESS_HUBS.flatMap((h) => (h.airport ? [h.airport] : [])),
  ];
  const best = cities
    .filter((c) => norm(c.city) !== norm(place.city))
    .map((c) => ({ c, km: haversineKm(c, place) }))
    .filter((x) => x.km <= MAX_ACCESS_KM)
    .sort((a, b) => a.km - b.km)[0];
  return best?.c ?? null;
}

/** The country of an access point abroad (for the swapped Place), else undefined. */
export function countryAt(point: LatLng): string | undefined {
  return countryOf(point) ?? undefined;
}
