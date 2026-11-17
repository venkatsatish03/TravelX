import { z } from 'zod';
import { config } from '../../shared/config.js';
import { AppError } from '../../shared/contracts/errors.js';
import { THIRTY_DAYS_SEC, cached } from './cache.js';
import { getJson } from './http.js';
import { SERPAPI, SERPAPI_TIMEOUT_MS, SERPAPI_URL } from './serpapi.js';
import type { Place } from './types.js';

export const MAX_AIRPORT_KM = 150;
const KM_PER_MILE = 1.609344;

export interface AirportOption {
  iata: string;
  name: string;
  km: number;
}

export interface AirportsForPlace {
  cityId: string | null;
  airports: AirportOption[];
}

const Suggestions = z.object({
  error: z.string().optional(),
  suggestions: z
    .array(
      z.object({
        type: z.string().optional(),
        id: z.string().optional(),
        name: z.string().optional(),
        airports: z.array(z.object({ id: z.string(), name: z.string(), distance: z.string().optional() })).optional(),
      }),
    )
    .optional(),
});
type Suggestion = NonNullable<z.infer<typeof Suggestions>['suggestions']>[number];

export function parseDistanceKm(text: string | undefined): number | null {
  const match = text?.trim().match(/^([\d.,]+)\s*(km|mi)\b/i);
  if (!match) return null;
  const value = Number(match[1]?.replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  const km = match[2]?.toLowerCase() === 'mi' ? value * KM_PER_MILE : value;
  return Math.round(km * 10) / 10;
}

async function suggest(q: string): Promise<Suggestion[]> {
  const result = await cached(
    SERPAPI,
    ['autocomplete', q.toLowerCase()],
    async () => {
      const body = await getJson<unknown>(SERPAPI, SERPAPI_URL, {
        timeoutMs: SERPAPI_TIMEOUT_MS,
        query: { engine: 'google_flights_autocomplete', q, gl: 'in', hl: 'en', exclude_regions: 'true', api_key: config.SERPAPI_KEY },
      });
      const parsed = Suggestions.safeParse(body);
      if (!parsed.success) throw new AppError('PROVIDER_UNAVAILABLE', `${SERPAPI} failed`, { provider: SERPAPI, reason: 'unexpected_autocomplete_shape' });
      return parsed.data.suggestions ?? [];
    },
    { ttlSec: THIRTY_DAYS_SEC },
  );
  return result.value;
}

function fromSuggestions(suggestions: Suggestion[]): AirportsForPlace | null {
  const city = suggestions.find((s) => s.type === 'city');
  if (!city) return null;
  const airports = (city.airports ?? [])
    .flatMap((a) => {
      const km = parseDistanceKm(a.distance);
      return /^[A-Z]{3}$/.test(a.id) && km !== null && km <= MAX_AIRPORT_KM ? [{ iata: a.id, name: a.name, km }] : [];
    })
    .sort((a, b) => a.km - b.km);
  return airports.length ? { cityId: city.id ?? null, airports } : null;
}

export async function airportsFor(place: Place): Promise<AirportsForPlace> {
  const first = fromSuggestions(await suggest(place.city));
  if (first) return first;
  const fallback = place.district?.trim();
  if (fallback && fallback.toLowerCase() !== place.city.toLowerCase()) {
    const second = fromSuggestions(await suggest(fallback));
    if (second) return second;
  }
  return { cityId: null, airports: [] };
}

export function noAirportWarning(place: Place): string {
  return `No airport found near ${place.city}`;
}
