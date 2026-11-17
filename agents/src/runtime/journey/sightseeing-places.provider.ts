/**
 * Sightseeing places near a point, for free days in a journey and side trips.
 *
 * The tool gateway has no places tool, so this reads OpenStreetMap: the Overpass API first, and
 * Nominatim search when Overpass is down or busy (both free, no key). Calls go through osmFetch:
 * a proper User-Agent and at most one request per second per host. Answers are cached for an hour
 * (an empty answer for five minutes). It only returns places that exist in OSM with a name and
 * coordinates; if both lookups fail or find nothing, the caller leaves the day free and says so.
 *
 * The traveller's saved interests (preferences.interests) add the matching kinds of place to the
 * search (beaches, temples, waterfalls, markets...) and rank those first.
 */

import { logger } from '../../core/logger.js';
import { OsmCache, osmFetch } from '../../integrations/maps/osm-http.js';
import type { MapPoint } from '../../shared/contracts/journey.js';
import type { Preferences } from '../../shared/contracts/preferences.js';

export interface SightseeingPlace extends MapPoint {
  /** OSM tag that made it a sight, e.g. "tourism=museum". */
  kind: string;
}

export interface SightseeingPlacesResult {
  places: SightseeingPlace[];
  source: { name: string; retrievedAt: string };
}

export type Interest = NonNullable<Preferences['interests']>[number];

export interface FindNearOptions {
  radiusKm?: number;
  limit?: number;
  /** Saved interests: matching places are searched for too and come first. */
  interests?: Interest[];
}

export interface SightseeingPlacesProvider {
  findNear(point: MapPoint, opts?: FindNearOptions): Promise<SightseeingPlacesResult>;
}

interface OverpassElement {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface NominatimItem {
  name?: string;
  lat: string;
  lon: string;
  category?: string;
  type?: string;
  importance?: number;
}

const OVERPASS_URL = process.env.OVERPASS_URL?.trim() || 'https://overpass-api.de/api/interpreter';
const NOMINATIM_URL = process.env.NOMINATIM_URL?.trim() || 'https://nominatim.openstreetmap.org/search';
const CACHE_TTL_MS = 60 * 60 * 1000;
const EMPTY_TTL_MS = 5 * 60 * 1000;
/** Nominatim "importance" below this is mostly unnamed plaques and statues. */
const MIN_IMPORTANCE = 0.05;
/** Nominatim free-text queries per lookup (one call each, a second apart). */
const MAX_NOMINATIM_QUERIES = 5;

/** A kind of sight: its OSM tag values, and whether it must have a Wikidata entry to count. */
interface SightKind {
  key: string;
  values: string;
  notable?: boolean;
}

const BASE_KINDS: SightKind[] = [
  { key: 'tourism', values: 'attraction|museum|viewpoint|gallery|zoo|theme_park' },
  { key: 'historic', values: 'monument|fort|castle|palace|ruins|memorial|archaeological_site' },
  // Parks only count when they are notable enough to have a Wikidata entry.
  { key: 'leisure', values: 'park|garden|nature_reserve', notable: true },
];
const BASE_QUERIES = ['attraction', 'palace', 'museum', 'fort', 'viewpoint'];

/** What each saved interest adds to the search, and which kinds it ranks first. nightlife has no daytime stop. */
const INTEREST_KINDS: Record<Interest, { kinds: SightKind[]; queries: string[]; match: RegExp }> = {
  heritage: { kinds: [], queries: ['fort', 'palace', 'monument'], match: /^historic=|^tourism=museum/ },
  nature: { kinds: [{ key: 'natural', values: 'waterfall|peak|beach' }], queries: ['lake', 'waterfall', 'garden'], match: /^leisure=(park|garden|nature_reserve)|^natural=/ },
  mountains: { kinds: [{ key: 'natural', values: 'peak' }], queries: ['viewpoint', 'hill'], match: /^natural=peak|^tourism=viewpoint/ },
  beaches: { kinds: [{ key: 'natural', values: 'beach' }], queries: ['beach'], match: /^natural=beach/ },
  spiritual: { kinds: [{ key: 'amenity', values: 'place_of_worship', notable: true }], queries: ['temple'], match: /^amenity=place_of_worship/ },
  shopping: { kinds: [{ key: 'amenity', values: 'marketplace' }, { key: 'shop', values: 'mall', notable: true }], queries: ['market'], match: /^amenity=marketplace|^shop=/ },
  food: { kinds: [{ key: 'amenity', values: 'marketplace' }], queries: ['market'], match: /^amenity=marketplace/ },
  adventure: { kinds: [{ key: 'leisure', values: 'water_park' }], queries: ['theme park'], match: /^tourism=theme_park|^leisure=water_park/ },
  nightlife: { kinds: [], queries: [], match: /$^/ },
};

/** category -> types that count as sights in a Nominatim answer. */
const NOMINATIM_KEEP: Record<string, RegExp> = {
  tourism: /^(attraction|museum|viewpoint|gallery|zoo|theme_park)$/,
  historic: /^(fort|castle|palace|ruins|monument|archaeological_site)$/,
  natural: /^(beach|peak|waterfall)$/,
  leisure: /^(park|garden|nature_reserve|water_park)$/,
  amenity: /^(place_of_worship|marketplace)$/,
  shop: /^mall$/,
};

function kmBetween(a: MapPoint, b: MapPoint): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function interestMatch(kind: string, interests: Interest[]): boolean {
  return interests.some((i) => INTEREST_KINDS[i].match.test(kind));
}

export class OsmSightseeingProvider implements SightseeingPlacesProvider {
  private readonly cache = new OsmCache<SightseeingPlacesResult>(CACHE_TTL_MS);

  constructor(private readonly timeoutMs = 6000) {}

  public async findNear(point: MapPoint, opts: FindNearOptions = {}): Promise<SightseeingPlacesResult> {
    const retrievedAt = new Date().toISOString();
    // Unit and integration tests never reach the network unless they ask to.
    if (process.env.NODE_ENV === 'test' && process.env.LIVE_API_TEST !== 'true') {
      return { places: [], source: { name: 'openstreetmap_overpass', retrievedAt } };
    }
    const radiusKm = opts.radiusKm ?? 25;
    const limit = opts.limit ?? 12;
    const interests = [...new Set(opts.interests ?? [])].sort();
    const key = `${point.lat.toFixed(2)},${point.lng.toFixed(2)},${radiusKm},${limit},${interests.join('+')}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    let places: SightseeingPlace[] = [];
    let name = 'openstreetmap_overpass';
    try {
      places = await this.overpass(point, radiusKm, limit, interests);
    } catch (err) {
      logger.warn({ err: (err as Error).message, near: point.name }, 'Overpass sightseeing lookup failed; trying Nominatim');
    }
    if (!places.length) {
      name = 'openstreetmap_nominatim';
      try {
        places = await this.nominatim(point, radiusKm, limit, interests);
      } catch (err) {
        logger.warn({ err: (err as Error).message, near: point.name }, 'Nominatim sightseeing lookup failed');
      }
    }
    const result = { places, source: { name, retrievedAt } };
    this.cache.set(key, result, places.length ? CACHE_TTL_MS : EMPTY_TTL_MS);
    return result;
  }

  private async fetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
    const res = await osmFetch(url, init, this.timeoutMs);
    if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
    return (await res.json()) as T;
  }

  private async overpass(point: MapPoint, radiusKm: number, limit: number, interests: Interest[]): Promise<SightseeingPlace[]> {
    const around = `(around:${Math.round(radiusKm * 1000)},${point.lat},${point.lng})`;
    const kinds = [...BASE_KINDS, ...interests.flatMap((i) => INTEREST_KINDS[i].kinds)];
    const clauses = [...new Set(kinds.map((k) => `nwr["${k.key}"~"^(${k.values})$"]["name"]${k.notable ? '["wikidata"]' : ''}${around};`))].join('');
    const query = `[out:json][timeout:20];(${clauses});out center tags 120;`;
    const body = await this.fetchJson<{ elements?: OverpassElement[] }>(OVERPASS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
    });
    const ranked = (body.elements ?? []).flatMap((el) => {
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      const name = el.tags?.['name:en'] || el.tags?.name;
      if (lat === undefined || lng === undefined || !name) return [];
      const hit = kinds.find((k) => el.tags?.[k.key] && new RegExp(`^(${k.values})$`).test(el.tags[k.key]));
      const kind = hit ? `${hit.key}=${el.tags?.[hit.key]}` : 'tourism=attraction';
      const score = (el.tags?.wikidata || el.tags?.wikipedia ? 1 : 0) + (interestMatch(kind, interests) ? 2 : 0);
      return [{ place: { name, lat, lng, kind }, score }];
    });
    return pick(point, ranked, limit);
  }

  private async nominatim(point: MapPoint, radiusKm: number, limit: number, interests: Interest[]): Promise<SightseeingPlace[]> {
    const dLat = radiusKm / 111;
    const dLng = radiusKm / (111 * Math.cos((point.lat * Math.PI) / 180));
    const viewbox = [point.lng - dLng, point.lat + dLat, point.lng + dLng, point.lat - dLat].map((n) => n.toFixed(4)).join(',');
    // Interest queries first, so they survive the cap.
    const queries = [...new Set([...interests.flatMap((i) => INTEREST_KINDS[i].queries), ...BASE_QUERIES])].slice(0, MAX_NOMINATIM_QUERIES);
    const ranked: Array<{ place: SightseeingPlace; score: number }> = [];
    for (const q of queries) {
      const url = `${NOMINATIM_URL}?q=${encodeURIComponent(q)}&viewbox=${viewbox}&bounded=1&format=jsonv2&limit=10&accept-language=en`;
      const items = await this.fetchJson<NominatimItem[]>(url);
      for (const it of items) {
        const keep = it.category ? NOMINATIM_KEEP[it.category] : undefined;
        const importance = it.importance ?? 0;
        if (!it.name || !keep || !keep.test(it.type ?? '') || importance < MIN_IMPORTANCE) continue;
        const kind = `${it.category}=${it.type}`;
        ranked.push({ place: { name: it.name, lat: Number(it.lat), lng: Number(it.lon), kind }, score: importance + (interestMatch(kind, interests) ? 2 : 0) });
      }
    }
    return pick(point, ranked, limit);
  }
}

/** Distinct names, best score first, then nearest. */
function pick(point: MapPoint, ranked: Array<{ place: SightseeingPlace; score: number }>, limit: number): SightseeingPlace[] {
  const seen = new Set<string>();
  return ranked
    .sort((a, b) => b.score - a.score || kmBetween(point, a.place) - kmBetween(point, b.place))
    .filter(({ place }) => {
      const key = place.name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit)
    .map(({ place }) => place);
}

/** Saved interests first: places whose kind matches one keep their order ahead of the rest. */
export function rankByInterests<T extends { kind: string }>(places: T[], interests: Interest[] | undefined): T[] {
  if (!interests?.length) return places;
  return [...places.filter((p) => interestMatch(p.kind, interests)), ...places.filter((p) => !interestMatch(p.kind, interests))];
}

export const osmSightseeingProvider = new OsmSightseeingProvider();
