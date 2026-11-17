import { config } from '../../shared/config.js';
import type { CommuteMode } from '../../shared/contracts/tools.js';
import { haversineKm } from './distance.js';
import type { LatLng } from './types.js';

export interface MeterRate {
  baseFare: number;
  baseKm: number;
  perKm: number;
}

export const AUTO_MAX_KM = 15;
export const CAB_CITY_MAX_KM = 60;
export const ROUND_TO_RUPEES = 10;
export const CITY_RADIUS_KM = 40;
export const WALK_KMH = 4.5;
export const METRO_KMH = 32;
export const METRO_ACCESS_MIN = 10;

export const COMMUTE_RATES = {
  cab: {
    city: { baseFare: 100, baseKm: 0, perKm: 18 } satisfies MeterRate,
    outstationPerKm: 14,
    outstationMinimum: 1500,
    note: 'No Indian city publishes app-cab fares. Sedan rates approximated from aggregator ranges; outstation is per km one way.',
  },
  autoDefault: { baseFare: 30, baseKm: 1.5, perKm: 15 } satisfies MeterRate,
  autoByCity: [
    { city: 'Bengaluru', lat: 12.9716, lng: 77.5946, rate: { baseFare: 36, baseKm: 2, perKm: 18 } },
    { city: 'Mumbai', lat: 19.076, lng: 72.8777, rate: { baseFare: 26, baseKm: 1.5, perKm: 17.14 } },
    { city: 'Hyderabad', lat: 17.385, lng: 78.4867, rate: { baseFare: 40, baseKm: 1.6, perKm: 15 } },
    { city: 'Chennai', lat: 13.0827, lng: 80.2707, rate: { baseFare: 50, baseKm: 1.8, perKm: 18 } },
  ] satisfies { city: string; lat: number; lng: number; rate: MeterRate }[],
};

function rounded(rupees: number): number {
  return Math.max(ROUND_TO_RUPEES, Math.round(rupees / ROUND_TO_RUPEES) * ROUND_TO_RUPEES);
}

function metered(rate: MeterRate, km: number): number {
  return rate.baseFare + Math.max(0, km - rate.baseKm) * rate.perKm;
}

export function autoRateNear(point: LatLng): MeterRate {
  const near = COMMUTE_RATES.autoByCity.find((c) => haversineKm(c, point) <= CITY_RADIUS_KM);
  return near?.rate ?? COMMUTE_RATES.autoDefault;
}

export function cabFare(km: number): number {
  const { cab } = COMMUTE_RATES;
  if (km <= CAB_CITY_MAX_KM) return rounded(metered(cab.city, km));
  return rounded(Math.max(cab.outstationMinimum, km * cab.outstationPerKm));
}

export interface CommuteCost {
  minutes: number;
  amount: number | null;
  note?: string;
}

export function commuteCost(mode: CommuteMode, km: number, driveMinutes: number, from: LatLng): CommuteCost {
  const drive = Math.max(1, Math.round(driveMinutes));
  if (mode === 'cab') return { minutes: drive, amount: cabFare(km) };
  if (mode === 'auto') {
    if (km > AUTO_MAX_KM) return { minutes: drive, amount: null, note: `Autos rarely go ${Math.round(km)} km; take a cab` };
    return { minutes: drive, amount: rounded(metered(autoRateNear(from), km)) };
  }
  if (mode === 'walk') return { minutes: Math.max(1, Math.round((km / WALK_KMH) * 60)), amount: null };
  return { minutes: Math.round((km / METRO_KMH) * 60) + METRO_ACCESS_MIN, amount: config.METRO_FLAT_FARE ?? null };
}
