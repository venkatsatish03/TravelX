import { haversineKm } from './distance.js';
import type { LatLng, Place } from './types.js';

/**
 * Travel hubs for names people use as destinations that are not a single town:
 * states, union territories, regions, and big cities that geocoders confuse with
 * the district of the same name (Bangalore → "Bangalore Urban").
 *
 * Each hub is the city a traveller actually arrives at: the capital, or the
 * largest city with an airport or railhead. `stationQuery` is the name the rail
 * lookup should search when the main station is not named after the city.
 */
export interface Hub extends LatLng {
  city: string;
  state: string;
  stationQuery?: string;
  aliases: string[];
}

export type HubReason = 'region_hub' | 'city' | 'region_town';

export const HUBS: Hub[] = [
  // City-states and union territories → their city
  { city: 'New Delhi', state: 'Delhi', lat: 28.6139, lng: 77.209, aliases: ['delhi', 'new delhi', 'delhi ncr', 'ncr', 'nct of delhi', 'national capital territory of delhi'] },
  { city: 'Chandigarh', state: 'Chandigarh', lat: 30.7333, lng: 76.7794, aliases: ['chandigarh'] },
  { city: 'Puducherry', state: 'Puducherry', lat: 11.9416, lng: 79.8083, aliases: ['puducherry', 'pondicherry', 'pondy'] },

  // States and regions commonly used as destinations → main arrival city
  { city: 'Goa', state: 'Goa', lat: 15.4, lng: 73.9, stationQuery: 'Madgaon', aliases: ['goa', 'north goa', 'south goa'] },
  { city: 'Kochi', state: 'Kerala', lat: 9.9312, lng: 76.2673, stationQuery: 'Ernakulam', aliases: ['kerala', 'kochi', 'cochin'] },
  { city: 'Srinagar', state: 'Jammu and Kashmir', lat: 34.0837, lng: 74.7973, aliases: ['kashmir', 'jammu and kashmir', 'jammu & kashmir', 'j&k'] },
  { city: 'Leh', state: 'Ladakh', lat: 34.1526, lng: 77.5771, aliases: ['ladakh'] },
  { city: 'Gangtok', state: 'Sikkim', lat: 27.3389, lng: 88.6065, aliases: ['sikkim'] },
  { city: 'Port Blair', state: 'Andaman and Nicobar Islands', lat: 11.6234, lng: 92.7265, aliases: ['andaman', 'andamans', 'andaman islands', 'andaman and nicobar', 'andaman and nicobar islands', 'andaman & nicobar'] },
  { city: 'Shimla', state: 'Himachal Pradesh', lat: 31.1048, lng: 77.1734, aliases: ['himachal', 'himachal pradesh'] },
  { city: 'Jaipur', state: 'Rajasthan', lat: 26.9124, lng: 75.7873, aliases: ['rajasthan'] },
  { city: 'Dehradun', state: 'Uttarakhand', lat: 30.3165, lng: 78.0322, aliases: ['uttarakhand', 'uttaranchal'] },

  // Big cities: always the city, never the district or division of the same name
  { city: 'Bengaluru', state: 'Karnataka', lat: 12.9716, lng: 77.5946, aliases: ['bengaluru', 'bangalore', 'bangalore urban', 'bengaluru urban', 'karnataka'] },
  { city: 'Mumbai', state: 'Maharashtra', lat: 19.076, lng: 72.8777, aliases: ['mumbai', 'bombay', 'mumbai city', 'mumbai suburban', 'maharashtra'] },
  { city: 'Hyderabad', state: 'Telangana', lat: 17.385, lng: 78.4867, aliases: ['hyderabad', 'telangana'] },
  { city: 'Chennai', state: 'Tamil Nadu', lat: 13.0827, lng: 80.2707, aliases: ['chennai', 'madras', 'tamil nadu'] },
  { city: 'Kolkata', state: 'West Bengal', lat: 22.5726, lng: 88.3639, stationQuery: 'Howrah', aliases: ['kolkata', 'calcutta', 'west bengal'] },
  { city: 'Pune', state: 'Maharashtra', lat: 18.5204, lng: 73.8567, aliases: ['pune', 'poona'] },
  { city: 'Ahmedabad', state: 'Gujarat', lat: 23.0225, lng: 72.5714, aliases: ['ahmedabad', 'amdavad', 'gujarat'] },

  // Generic fallback: every other state/UT → its capital, or its largest city with an airport or railhead
  { city: 'Visakhapatnam', state: 'Andhra Pradesh', lat: 17.6868, lng: 83.2185, aliases: ['andhra pradesh', 'andhra'] },
  { city: 'Itanagar', state: 'Arunachal Pradesh', lat: 27.0844, lng: 93.6053, aliases: ['arunachal pradesh', 'arunachal'] },
  { city: 'Guwahati', state: 'Assam', lat: 26.1445, lng: 91.7362, aliases: ['assam'] },
  { city: 'Patna', state: 'Bihar', lat: 25.5941, lng: 85.1376, aliases: ['bihar'] },
  { city: 'Raipur', state: 'Chhattisgarh', lat: 21.2514, lng: 81.6296, aliases: ['chhattisgarh'] },
  { city: 'Chandigarh', state: 'Haryana', lat: 30.7333, lng: 76.7794, aliases: ['haryana'] },
  { city: 'Ranchi', state: 'Jharkhand', lat: 23.3441, lng: 85.3096, aliases: ['jharkhand'] },
  { city: 'Bhopal', state: 'Madhya Pradesh', lat: 23.2599, lng: 77.4126, aliases: ['madhya pradesh', 'mp'] },
  { city: 'Imphal', state: 'Manipur', lat: 24.817, lng: 93.9368, aliases: ['manipur'] },
  { city: 'Shillong', state: 'Meghalaya', lat: 25.5788, lng: 91.8933, aliases: ['meghalaya'] },
  { city: 'Aizawl', state: 'Mizoram', lat: 23.7271, lng: 92.7176, aliases: ['mizoram'] },
  { city: 'Dimapur', state: 'Nagaland', lat: 25.9063, lng: 93.7276, aliases: ['nagaland'] },
  { city: 'Bhubaneswar', state: 'Odisha', lat: 20.2961, lng: 85.8245, aliases: ['odisha', 'orissa'] },
  { city: 'Amritsar', state: 'Punjab', lat: 31.634, lng: 74.8723, aliases: ['punjab'] },
  { city: 'Agartala', state: 'Tripura', lat: 23.8315, lng: 91.2868, aliases: ['tripura'] },
  { city: 'Lucknow', state: 'Uttar Pradesh', lat: 26.8467, lng: 80.9462, aliases: ['uttar pradesh', 'up'] },
  { city: 'Agatti', state: 'Lakshadweep', lat: 10.8575, lng: 72.1903, aliases: ['lakshadweep'] },
  { city: 'Daman', state: 'Dadra and Nagar Haveli and Daman and Diu', lat: 20.3974, lng: 72.8328, aliases: ['daman and diu', 'dadra and nagar haveli', 'dadra and nagar haveli and daman and diu'] },
];

export function normaliseName(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,]/g, ' ')
    .replace(/\b(state|union territory|ut|india)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const byAlias = new Map<string, Hub>();
for (const hub of HUBS) for (const alias of hub.aliases) if (!byAlias.has(alias)) byAlias.set(alias, hub);

/** The hub for a name the user typed (an alias of a state, region or big city). */
export function hubFor(text: string): Hub | null {
  return byAlias.get(normaliseName(text)) ?? null;
}

/** The hub for a state name as a geocoder returns it ("Kerala", "Jammu and Kashmir"). */
export function hubForState(state: string): Hub | null {
  const key = normaliseName(state);
  if (!key) return null;
  const named = byAlias.get(key);
  if (named && normaliseName(named.state) === key) return named;
  return HUBS.find((h) => normaliseName(h.state) === key) ?? null;
}

export function hubPlace(hub: Hub): Place {
  return {
    name: hub.city,
    formatted: hub.city === hub.state ? `${hub.city}, India` : `${hub.city}, ${hub.state}, India`,
    lat: hub.lat,
    lng: hub.lng,
    city: hub.city,
    state: hub.state,
    placeId: `hub:${normaliseName(hub.city).replace(/ /g, '-')}`,
    ...(hub.stationQuery ? { stationQuery: hub.stationQuery } : {}),
  };
}

/** Other names for the hub city itself. District names ("Bangalore Urban") are not here: they are regions. */
const CITY_ALIASES: Record<string, string[]> = {
  Bengaluru: ['bangalore'],
  Mumbai: ['bombay'],
  Chennai: ['madras'],
  Kolkata: ['calcutta'],
  Pune: ['poona'],
  Ahmedabad: ['amdavad'],
  Kochi: ['cochin'],
  Puducherry: ['pondicherry', 'pondy'],
};

/** The names the hub city itself goes by, normalised. */
export function cityNames(hub: Hub): string[] {
  return [normaliseName(hub.city), ...(CITY_ALIASES[hub.city] ?? [])];
}

/** Why a typed name maps to this hub: it names the city itself (or an old/alternate name), or a region the hub stands in for. */
export function hubReason(text: string, hub: Hub): HubReason {
  const typed = normaliseName(text);
  return cityNames(hub).includes(typed) ? 'city' : 'region_hub';
}

/** The hubs nearest a point, for suggestions when nothing else fits. */
export function nearestHubs(point: LatLng, count = 3): string[] {
  const seen = new Set<string>();
  return HUBS.map((h) => ({ city: h.city, km: haversineKm(point, h) }))
    .sort((a, b) => a.km - b.km)
    .filter((h) => (seen.has(h.city) ? false : (seen.add(h.city), true)))
    .slice(0, count)
    .map((h) => h.city);
}

export function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0] as number;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const next = row[j] as number;
      row[j] = Math.min(next + 1, (row[j - 1] as number) + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = next;
    }
  }
  return row[b.length] as number;
}

/** Hub cities whose name or alias is a near-miss of the typed text ("Banglore" → Bengaluru). */
export function similarHubs(text: string, count = 3): string[] {
  const typed = normaliseName(text);
  if (typed.length < 4) return [];
  const scored = HUBS.flatMap((h) => [h.city.toLowerCase(), ...h.aliases].map((a) => ({ city: h.city, d: editDistance(typed, a) })))
    .filter((s) => s.d <= Math.max(1, Math.floor(typed.length / 4)))
    .sort((a, b) => a.d - b.d);
  return [...new Set(scored.map((s) => s.city))].slice(0, count);
}
