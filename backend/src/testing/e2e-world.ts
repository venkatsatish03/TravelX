import type { FakeWorld } from './fake-apis.js';
import { syntheticWorld, type CitySpec } from './world.js';

export const E2E_CITIES: CitySpec[] = [
  { city: 'Navi Mumbai', state: 'Maharashtra', lat: 19.033, lng: 73.0297, station: 'TSNM', airport: { iata: 'TAN', km: 12, lat: 18.99, lng: 73.07 }, queries: ['Navi Mumbai'] },
];

export function e2eWorld(): FakeWorld {
  return syntheticWorld(E2E_CITIES);
}
