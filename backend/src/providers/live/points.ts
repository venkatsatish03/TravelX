import type { MapPoint } from '../../shared/contracts/journey.js';
import { haversineKm } from './distance.js';
import { geocode } from './geo.js';
import type { LatLng } from './types.js';

export async function geocodedPoint(name: string, query: string, near: LatLng, maxKm: number): Promise<MapPoint | undefined> {
  try {
    const found = await geocode(query);
    if (!found || haversineKm(near, found) > maxKm) return undefined;
    return { name, lat: found.lat, lng: found.lng };
  } catch {
    return undefined;
  }
}

export function withPoint<K extends string>(key: K, point: MapPoint | undefined): Partial<Record<K, MapPoint>> {
  return point ? ({ [key]: point } as Record<K, MapPoint>) : {};
}
