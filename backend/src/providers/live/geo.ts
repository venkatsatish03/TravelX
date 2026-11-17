import { z } from 'zod';
import { config } from '../../shared/config.js';
import { AppError } from '../../shared/contracts/errors.js';
import { THIRTY_DAYS_SEC, cached } from './cache.js';
import { getJson } from './http.js';
import { createThrottle } from './throttle.js';
import type { LatLng, Place } from './types.js';

export const NOMINATIM = 'osm-nominatim';
export const OSRM = 'osrm';
export const OSRM_TRAFFIC_FACTOR = 1.3;

const nominatimQueue = createThrottle(1100);
const osrmQueue = createThrottle(1100);

const NominatimReverse = z.object({
  osm_type: z.string(),
  osm_id: z.number(),
  lat: z.string(),
  lon: z.string(),
  name: z.string().optional(),
  display_name: z.string(),
  address: z.record(z.string(), z.string()).optional(),
});

const OsrmRoute = z.object({
  code: z.string(),
  routes: z.array(z.object({ distance: z.number(), duration: z.number() })).optional(),
});

const NominatimResult = z.array(
  z.object({
    osm_type: z.string(),
    osm_id: z.number(),
    lat: z.string(),
    lon: z.string(),
    name: z.string().optional(),
    display_name: z.string(),
    addresstype: z.string().optional(),
    category: z.string().optional(),
    type: z.string().optional(),
    address: z.record(z.string(), z.string()).optional(),
  }),
);

export const REGION_TYPES = new Set(['state', 'region', 'country']);
/** Admin areas that share a city's name ("Bangalore Urban"); when one comes back, ask again for the settlement. */
export const DISTRICT_TYPES = new Set(['state_district', 'district', 'county', 'division']);
export const MAX_TOWN_SUGGESTIONS = 5;

export interface PlaceLookup {
  place: Place;
  region: boolean;
}

function userAgent(): Record<string, string> {
  return { 'User-Agent': `Tavira/0.1 (${config.OSM_CONTACT_EMAIL})` };
}

function toPlace(item: z.infer<typeof NominatimResult>[number]): Place {
  const address = item.address ?? {};
  const name = item.name || item.display_name.split(',')[0]?.trim() || item.display_name;
  return {
    name,
    formatted: item.display_name,
    lat: Number(item.lat),
    lng: Number(item.lon),
    city: address.city ?? address.town ?? address.village ?? address.county ?? name,
    district: address.state_district ?? address.county,
    state: address.state ?? '',
    placeId: `osm:${item.osm_type}${item.osm_id}`,
  };
}

/**
 * Every Nominatim request goes through here: one 1 req/s limiter and one User-Agent for the whole process (the
 * India search below, reverse geocoding, and the worldwide lookup in world-places.ts).
 */
export function nominatimGet(path: '/search' | '/reverse', query: Record<string, string | number>): Promise<unknown> {
  return nominatimQueue(() =>
    getJson<unknown>(NOMINATIM, `${config.NOMINATIM_URL}${path}`, {
      headers: userAgent(),
      query: { format: 'jsonv2', 'accept-language': 'en', ...query },
    }),
  );
}

async function nominatimSearch(query: Record<string, string | number>): Promise<z.infer<typeof NominatimResult>> {
  const body = await nominatimGet('/search', { countrycodes: 'in', ...query });
  const parsed = NominatimResult.safeParse(body);
  if (!parsed.success) throw new AppError('PROVIDER_UNAVAILABLE', `${NOMINATIM} failed`, { provider: NOMINATIM, reason: 'unexpected_shape' });
  return parsed.data;
}

async function searchNominatim(text: string): Promise<Place | null> {
  const first = (await nominatimSearch({ q: text, addressdetails: 1, limit: 1 }))[0];
  return first ? toPlace(first) : null;
}

function isRegion(item: z.infer<typeof NominatimResult>[number]): boolean {
  return REGION_TYPES.has(item.addresstype ?? '') || (item.category === 'place' && REGION_TYPES.has(item.type ?? ''));
}

function isDistrict(item: z.infer<typeof NominatimResult>[number]): boolean {
  return DISTRICT_TYPES.has(item.addresstype ?? '');
}

export async function lookupPlace(text: string): Promise<PlaceLookup | null> {
  const query = text.trim().replace(/\s+/g, ' ');
  if (!query) return null;
  const result = await cached(
    NOMINATIM,
    ['place', query.toLowerCase()],
    async () => {
      const first = (await nominatimSearch({ q: query, addressdetails: 1, limit: 1 }))[0];
      if (first && isDistrict(first)) {
        const town = (await nominatimSearch({ q: query, featureType: 'settlement', addressdetails: 1, limit: 1 }))[0];
        if (town) return { place: toPlace(town), region: false };
      }
      return first ? { place: toPlace(first), region: isRegion(first) } : null;
    },
    { ttlSec: THIRTY_DAYS_SEC },
  );
  return result.value;
}

export async function townsIn(state: string): Promise<string[]> {
  const name = state.trim();
  if (!name) return [];
  const result = await cached(
    NOMINATIM,
    ['towns', name.toLowerCase()],
    async () => {
      const items = await nominatimSearch({ state: name, featureType: 'city', limit: MAX_TOWN_SUGGESTIONS });
      const names = items.map((i) => i.name || i.display_name.split(',')[0]?.trim() || '').filter(Boolean);
      return [...new Set(names)].slice(0, MAX_TOWN_SUGGESTIONS);
    },
    { ttlSec: THIRTY_DAYS_SEC },
  );
  return result.value;
}

export async function geocode(text: string): Promise<Place | null> {
  const query = text.trim().replace(/\s+/g, ' ');
  if (!query) return null;
  const result = await cached(NOMINATIM, ['geocode', query.toLowerCase()], () => searchNominatim(query), { ttlSec: THIRTY_DAYS_SEC });
  return result.value;
}


async function fetchReverse(point: LatLng): Promise<Place | null> {
  const body = await nominatimGet('/reverse', { lat: point.lat.toFixed(5), lon: point.lng.toFixed(5), zoom: 14, addressdetails: 1 });
  if (typeof body === 'object' && body !== null && 'error' in body) return null;
  const parsed = NominatimReverse.safeParse(body);
  if (!parsed.success) throw new AppError('PROVIDER_UNAVAILABLE', `${NOMINATIM} failed`, { provider: NOMINATIM, reason: 'unexpected_shape' });
  return toPlace(parsed.data);
}

export async function reverseGeocode(point: LatLng): Promise<Place | null> {
  const key = `${point.lat.toFixed(4)},${point.lng.toFixed(4)}`;
  const result = await cached(NOMINATIM, ['reverse', key], () => fetchReverse(point), { ttlSec: THIRTY_DAYS_SEC });
  return result.value;
}

function coord(point: LatLng): string {
  return `${point.lng.toFixed(5)},${point.lat.toFixed(5)}`;
}

async function fetchRoute(from: LatLng, to: LatLng): Promise<{ km: number; minutes: number }> {
  const body = await osrmQueue(() =>
    getJson<unknown>(OSRM, `${config.OSRM_URL}/route/v1/driving/${coord(from)};${coord(to)}`, {
      headers: userAgent(),
      query: { overview: 'false' },
    }),
  );
  const parsed = OsrmRoute.safeParse(body);
  const route = parsed.success && parsed.data.code === 'Ok' ? parsed.data.routes?.[0] : undefined;
  if (!route) {
    throw new AppError('PROVIDER_UNAVAILABLE', `${OSRM} failed`, { provider: OSRM, reason: parsed.success ? parsed.data.code : 'unexpected_shape' });
  }
  return {
    km: Math.round(route.distance / 100) / 10,
    minutes: Math.round((route.duration / 60) * OSRM_TRAFFIC_FACTOR),
  };
}

export async function driveRoute(from: LatLng, to: LatLng): Promise<{ km: number; minutes: number }> {
  const result = await cached(OSRM, ['route', coord(from), coord(to)], () => fetchRoute(from, to), { ttlSec: THIRTY_DAYS_SEC });
  return result.value;
}
