/**
 * Other ways to do a commute stage (the "Find alternative" button on a cab).
 *
 * Only options that really exist are offered: an auto for a short ride (the backend prices autos up to 15 km), the
 * metro when both ends are in a city with a metro (and, for an airport, only where the metro reaches it), and a cab
 * when the stage is not one already. A stage with none of these gets `alternativesAvailable: false`, so the app hides
 * the button and the backend answers NO_ALTERNATIVE without a run.
 */
import type { MapPoint, Stage } from '../../shared/contracts/journey.js';
import { kmBetween } from './gateway-leg-planner.service.js';

export type CommuteMode = 'cab' | 'auto' | 'metro';

/** Roads are about this much longer than the straight line (the backend's fallback factor). */
const ROAD_FACTOR = 1.3;
/** The backend prices autos up to 15 km by road. */
const AUTO_MAX_KM = 15;
/** A metro ride shorter than this is not worth the walk to the station. */
const METRO_MIN_KM = 3;

interface MetroCity {
  city: string;
  lat: number;
  lng: number;
  radiusKm: number;
  /** The metro reaches the airport. */
  airport: boolean;
}

/** Cities with a working metro, and how far from the centre it reaches (roughly). */
export const METRO_CITIES: MetroCity[] = [
  { city: 'Delhi', lat: 28.6139, lng: 77.209, radiusKm: 35, airport: true },
  { city: 'Mumbai', lat: 19.076, lng: 72.8777, radiusKm: 25, airport: false },
  { city: 'Bengaluru', lat: 12.9716, lng: 77.5946, radiusKm: 22, airport: false },
  { city: 'Hyderabad', lat: 17.385, lng: 78.4867, radiusKm: 22, airport: false },
  { city: 'Chennai', lat: 13.0827, lng: 80.2707, radiusKm: 25, airport: true },
  { city: 'Kolkata', lat: 22.5726, lng: 88.3639, radiusKm: 20, airport: false },
  { city: 'Kochi', lat: 9.9312, lng: 76.2673, radiusKm: 15, airport: false },
  { city: 'Pune', lat: 18.5204, lng: 73.8567, radiusKm: 15, airport: false },
  { city: 'Ahmedabad', lat: 23.0225, lng: 72.5714, radiusKm: 15, airport: false },
  { city: 'Jaipur', lat: 26.9124, lng: 75.7873, radiusKm: 10, airport: false },
  { city: 'Lucknow', lat: 26.8467, lng: 80.9462, radiusKm: 12, airport: false },
  { city: 'Nagpur', lat: 21.1458, lng: 79.0882, radiusKm: 12, airport: false },
];

const isAirport = (p: MapPoint) => /airport/i.test(p.name);

function metroCityOf(p: MapPoint): MetroCity | null {
  return METRO_CITIES.find((c) => kmBetween({ name: c.city, lat: c.lat, lng: c.lng }, p) <= c.radiusKm) ?? null;
}

/** The modes that could replace this commute stage, other than its own. */
export function commuteAlternatives(stage: Pick<Stage, 'kind' | 'mode' | 'from' | 'to' | 'ownWay'>): CommuteMode[] {
  if (stage.kind !== 'commute' || !stage.from || !stage.to) return [];
  const roadKm = kmBetween(stage.from, stage.to) * ROAD_FACTOR;
  const modes: CommuteMode[] = [];
  if (roadKm <= AUTO_MAX_KM) modes.push('auto');
  const city = metroCityOf(stage.from);
  const sameCity = city && metroCityOf(stage.to) === city;
  const airportOk = !(isAirport(stage.from) || isAirport(stage.to)) || Boolean(city?.airport);
  if (sameCity && airportOk && roadKm >= METRO_MIN_KM) modes.push('metro');
  // An own-way leg can always get a cab back.
  if (stage.ownWay) return ['cab', ...modes.filter((m) => m !== 'cab')];
  if (stage.mode && stage.mode !== 'cab') modes.push('cab');
  return modes.filter((m) => m !== stage.mode);
}

/** Every commute stage says whether "Find alternative" can offer anything. Other stages are left as they are. */
export function withCommuteFlags<T extends Pick<Stage, 'kind' | 'mode' | 'from' | 'to' | 'ownWay'> & { alternativesAvailable?: boolean }>(stages: T[]): T[] {
  return stages.map((s) => (s.kind === 'commute' ? { ...s, alternativesAvailable: commuteAlternatives(s).length > 0 } : s));
}

export const MODE_TITLE: Record<CommuteMode, string> = { cab: 'Cab', auto: 'Auto', metro: 'Metro' };
