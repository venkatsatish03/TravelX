import { z } from 'zod';
import { config } from '../../shared/config.js';
import { AppError } from '../../shared/contracts/errors.js';
import { THIRTY_DAYS_SEC, cached } from './cache.js';
import { haversineKm } from './distance.js';
import { getJson } from './http.js';
import { istIso, minutesBetween } from './ist.js';
import type { Place } from './types.js';

export const RAILRADAR = 'railradar';
export const RAILRADAR_BASE = 'https://api.railradar.in/v1';
export const STATION_RADIUS_KM = 60;
export const TRAIN_CLASSES = ['1A', '2A', '3A', 'SL'] as const;
export type TrainClass = (typeof TRAIN_CLASSES)[number];

const SCHEDULE_TTL_SEC = 7 * 24 * 3600;
const FARE_TTL_SEC = 24 * 3600;

export interface StationMatch {
  code: string;
  name: string;
  km: number;
  lat: number;
  lng: number;
}

export interface LiveTrain {
  number: string;
  name: string;
  type: string | null;
  departAt: string;
  arriveAt: string;
  durationMin: number;
  classes: string[];
  fromCode: string;
  fromName: string;
  toCode: string;
  toName: string;
  distanceKm: number | null;
}

const Station = z.object({
  code: z.string(),
  name: z.string(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  isActive: z.boolean().optional(),
  haltCount: z.number().optional(),
  popularity: z.number().optional(),
});
type Station = z.infer<typeof Station>;

const StationSearch = z.object({ data: z.array(Station) });

const Between = z.object({
  data: z.object({
    trains: z.array(
      z.object({
        train: z.object({ number: z.string(), name: z.string(), type: z.string().optional() }),
        from: z.object({ code: z.string(), name: z.string(), departure: z.string(), day: z.number() }),
        to: z.object({ code: z.string(), name: z.string(), arrival: z.string(), day: z.number() }),
        distance: z.number().optional(),
      }),
    ),
  }),
});

const Fare = z.object({ data: z.object({ breakdown: z.object({ totalFare: z.number() }) }) });

function headers(): Record<string, string> {
  return { 'X-Api-Key': config.RAILRADAR_API_KEY };
}

function parse<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new AppError('PROVIDER_UNAVAILABLE', `${RAILRADAR} failed`, { provider: RAILRADAR, reason: `unexpected_${what}_shape` });
  return result.data;
}

export function providerErrorCode(err: unknown): string | undefined {
  const body = err instanceof AppError ? (err.details as { body?: { error?: { code?: unknown } } } | undefined)?.body : undefined;
  return typeof body?.error?.code === 'string' ? body.error.code : undefined;
}

function isMissing(err: unknown): boolean {
  const status = err instanceof AppError ? (err.details as { status?: number } | undefined)?.status : undefined;
  return status === 400 || status === 404;
}

async function searchStations(query: string): Promise<Station[]> {
  const result = await cached(
    RAILRADAR,
    ['stations', query.toLowerCase()],
    async () => {
      const body = await getJson<unknown>(RAILRADAR, `${RAILRADAR_BASE}/lookup/search/stations`, { headers: headers(), query: { q: query, limit: 20 } });
      return parse(StationSearch, body, 'stations').data;
    },
    { ttlSec: THIRTY_DAYS_SEC },
  );
  return result.value;
}

function rankStations(place: Place, stations: Station[]): StationMatch[] {
  const located = stations
    .filter((s) => s.isActive !== false && typeof s.lat === 'number' && typeof s.lng === 'number')
    .map((s) => ({ station: s, km: haversineKm(place, { lat: s.lat as number, lng: s.lng as number }) }))
    .filter((s) => s.km <= STATION_RADIUS_KM);
  const busiest = Math.max(0, ...located.map((s) => s.station.haltCount ?? 0));
  const major = located.filter((s) => (s.station.haltCount ?? 0) >= busiest * 0.25);
  return major
    .sort((a, b) => a.km - b.km)
    .slice(0, 2)
    .map((s) => ({ code: s.station.code, name: s.station.name, km: Math.round(s.km * 10) / 10, lat: s.station.lat as number, lng: s.station.lng as number }));
}

export async function findStations(place: Place): Promise<StationMatch[]> {
  const query = place.stationQuery ?? place.city;
  const ranked = rankStations(place, await searchStations(query));
  if (ranked.length || !query.includes(' ')) return ranked;
  const firstWord = query.split(' ')[0] ?? query;
  return rankStations(place, await searchStations(firstWord));
}

export async function trainsBetween(fromCode: string, toCode: string, date: string): Promise<{ trains: LiveTrain[]; retrievedAt: string }> {
  const result = await cached(
    RAILRADAR,
    ['between', fromCode, toCode, date],
    async () => {
      try {
        const body = await getJson<unknown>(RAILRADAR, `${RAILRADAR_BASE}/trains/between/${encodeURIComponent(fromCode)}/${encodeURIComponent(toCode)}`, {
          headers: headers(),
          query: { date, byCity: true },
        });
        return parse(Between, body, 'between').data.trains;
      } catch (err) {
        if (isMissing(err)) return [];
        throw err;
      }
    },
    { ttlSec: SCHEDULE_TTL_SEC },
  );
  const trains = result.value.map((t) => {
    const departAt = istIso(date, t.from.departure);
    const arriveAt = istIso(date, t.to.arrival, t.to.day - t.from.day);
    return {
      number: t.train.number,
      name: t.train.name,
      type: t.train.type ?? null,
      departAt,
      arriveAt,
      durationMin: minutesBetween(departAt, arriveAt),
      classes: [],
      fromCode: t.from.code,
      fromName: t.from.name,
      toCode: t.to.code,
      toName: t.to.name,
      distanceKm: t.distance ?? null,
    };
  });
  return { trains, retrievedAt: result.retrievedAt };
}

export async function fare(trainNo: string, fromCode: string, toCode: string, cls: TrainClass, date: string): Promise<{ amount: number | null; retrievedAt: string }> {
  const result = await cached(
    RAILRADAR,
    ['fare', trainNo, fromCode, toCode, cls, date],
    async () => {
      try {
        const body = await getJson<unknown>(RAILRADAR, `${RAILRADAR_BASE}/trains/${encodeURIComponent(trainNo)}/fare`, {
          headers: headers(),
          query: { source: fromCode, destination: toCode, journeyDate: date, classCode: cls, quotaCode: 'GN' },
        });
        const rupees = parse(Fare, body, 'fare').data.breakdown.totalFare;
        return rupees > 0 ? Math.round(rupees) : null;
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },
    { ttlSec: FARE_TTL_SEC },
  );
  return { amount: result.value, retrievedAt: result.retrievedAt };
}

export interface TrainSchedule {
  number: string;
  type: string | null;
  classes: string[];
  routeKm: Record<string, number>;
}

const StationRef = z.union([z.string(), z.object({ code: z.string() }).loose()]);

const Schedule = z.object({
  data: z.object({
    train: z.object({
      number: z.string(),
      type: z.string().optional(),
      classes: z.array(z.string()).optional(),
      availableClasses: z.array(z.string()).optional(),
    }),
    route: z.array(z.object({ station: StationRef, distance: z.number().optional() }).loose()).optional(),
  }),
});

function stationCode(ref: z.infer<typeof StationRef>): string {
  return typeof ref === 'string' ? ref : ref.code;
}

export async function schedule(trainNo: string): Promise<TrainSchedule | null> {
  const result = await cached(
    RAILRADAR,
    ['schedule', trainNo],
    async () => {
      try {
        const body = await getJson<unknown>(RAILRADAR, `${RAILRADAR_BASE}/trains/${encodeURIComponent(trainNo)}`, { headers: headers() });
        const { train, route } = parse(Schedule, body, 'schedule').data;
        const routeKm: Record<string, number> = {};
        for (const stop of route ?? []) if (typeof stop.distance === 'number') routeKm[stationCode(stop.station).toUpperCase()] = stop.distance;
        const classes = train.availableClasses?.length ? train.availableClasses : (train.classes ?? []);
        return { number: train.number, type: train.type ?? null, classes, routeKm };
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    },
    { ttlSec: THIRTY_DAYS_SEC },
  );
  return result.value;
}

export function routeDistanceKm(sched: TrainSchedule, fromCode: string, toCode: string): number | null {
  const from = sched.routeKm[fromCode.toUpperCase()];
  const to = sched.routeKm[toCode.toUpperCase()];
  return typeof from === 'number' && typeof to === 'number' && to > from ? to - from : null;
}

/** Live status answers are reused for 10 minutes, so the watcher's 2-minute ticks spend one call per train per 10 min. */
export const LIVE_STATUS_TTL_SEC = 600;

export interface LiveTrainStatus {
  number: string;
  /** data.delayMinutes (else currentLocation.delayMinutes): minutes behind schedule; 0 when on time; null when RailRadar did not say. */
  delayMin: number | null;
  /** An exceptions[] entry of type CANCELLED (a partial cancellation or diversion does not count). */
  cancelled: boolean;
  /** RailRadar's status, e.g. 'running' or 'not-started'. */
  status: string | null;
  /** data.lastUpdatedAt, when RailRadar last had a position for the train. */
  lastUpdatedAt: string | null;
  retrievedAt: string;
}

const Exception = z.object({ type: z.string(), message: z.string().optional() }).loose();

/** GET /v1/trains/{number}/live, as documented at https://railradar.in/docs/live-train-status. Only the fields used here. */
const LiveStatus = z.object({
  data: z
    .object({
      trainNumber: z.string().optional(),
      status: z.string().nullable().optional(),
      lastUpdatedAt: z.string().nullable().optional(),
      isLive: z.boolean().optional(),
      delayMinutes: z.number().nullable().optional(),
      currentLocation: z.object({ delayMinutes: z.number().nullable().optional() }).loose().nullable().optional(),
      exceptions: z.array(Exception.extend({ multipleExceptions: z.array(Exception).optional() })).optional(),
    })
    .loose(),
});

/** Not running on that date (422 TRAIN_NOT_RUNNING) or unknown (404 TRAIN_NOT_FOUND): no status, not an error. */
function noRun(err: unknown): boolean {
  const status = err instanceof AppError ? (err.details as { status?: number } | undefined)?.status : undefined;
  return status === 404 || status === 422;
}

export function liveStatusOf(trainNo: string, body: unknown): Omit<LiveTrainStatus, 'retrievedAt'> {
  const { data } = parse(LiveStatus, body, 'live_status');
  const delay = data.delayMinutes ?? data.currentLocation?.delayMinutes ?? null;
  const entries = (data.exceptions ?? []).flatMap((e) => [e, ...(e.multipleExceptions ?? [])]);
  return {
    number: data.trainNumber ?? trainNo,
    delayMin: typeof delay === 'number' && Number.isFinite(delay) ? Math.max(0, Math.round(delay)) : null,
    cancelled: entries.some((e) => e.type.toUpperCase() === 'CANCELLED') || (data.status ?? '').toLowerCase() === 'cancelled',
    status: data.status ?? null,
    lastUpdatedAt: data.lastUpdatedAt ?? null,
  };
}

/**
 * RailRadar live running status for a train on the day it leaves its source (YYYY-MM-DD, IST). Only called when
 * RAILRADAR_LIVE_STATUS=1. Goes through the cache (10 min) and the monthly quota guard like every RailRadar call.
 * Built from the docs only; not yet tried against the live API.
 */
export async function liveStatus(trainNo: string, date: string): Promise<LiveTrainStatus | null> {
  const result = await cached(
    RAILRADAR,
    ['live', trainNo, date],
    async () => {
      try {
        const body = await getJson<unknown>(RAILRADAR, `${RAILRADAR_BASE}/trains/${encodeURIComponent(trainNo)}/live`, { headers: headers(), query: { date } });
        return liveStatusOf(trainNo, body);
      } catch (err) {
        if (noRun(err)) return null;
        throw err;
      }
    },
    { ttlSec: LIVE_STATUS_TTL_SEC },
  );
  return result.value ? { ...result.value, retrievedAt: result.retrievedAt } : null;
}
