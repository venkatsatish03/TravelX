import { config } from '../../shared/config.js';
import { AppError } from '../../shared/contracts/errors.js';
import { durationLabel, istClock } from './ist.js';
import { SEPARATE_TABLE_WARNING, isSuperfast, railFare, usesSeparateTable } from './rail-fares.js';
import type { MapPoint } from '../../shared/contracts/journey.js';
import { geocodedPoint, withPoint } from './points.js';
import { STATION_RADIUS_KM, fare, findStations, providerErrorCode, routeDistanceKm, schedule, trainsBetween, type LiveTrain, type StationMatch, type TrainClass } from './railradar.js';
import type { LiveTransportOption, Place } from './types.js';
import { now as clockNow } from '../../shared/clock.js';

export const MAX_FARE_CALLS = 6;
export const MAX_TRAINS = 3;
export const PRICED_CLASSES: TrainClass[] = ['SL', '3A', '2A', '1A'];
export const FARES_FROM_TABLE_WARNING = 'Live train fares need a paid RailRadar plan, so fares are from the IR table';

export interface TrainSearch {
  options: LiveTransportOption[];
  warnings: string[];
}

interface Priced {
  amount: number;
  fareComputedAt: string;
  live: boolean;
}

function pickTrains(all: LiveTrain[], deadline: string | null, departAfter?: string): LiveTrain[] {
  const trains = departAfter ? all.filter((t) => Date.parse(t.departAt) >= Date.parse(departAfter)) : all;
  const byDuration = [...trains].sort((a, b) => a.durationMin - b.durationMin || a.number.localeCompare(b.number));
  if (!deadline) return byDuration.slice(0, MAX_TRAINS);
  const fits = byDuration.filter((t) => Date.parse(t.arriveAt) <= Date.parse(deadline));
  return (fits.length ? fits : byDuration).slice(0, MAX_TRAINS);
}

function toOption(train: LiveTrain, cls: TrainClass, priced: Priced, listedAt: string): LiveTransportOption {
  return {
    id: `train-${train.number}-${cls}-${train.departAt.slice(0, 10)}`,
    mode: 'train',
    name: `${train.number} ${train.name}`,
    travelClass: cls,
    amount: priced.amount,
    depart: istClock(train.departAt),
    arrive: istClock(train.arriveAt),
    duration: durationLabel(train.durationMin),
    durationMin: Math.max(1, train.durationMin),
    from: `${train.fromName} (${train.fromCode})`,
    tag: priced.live ? 'Live fare' : 'Fare per IR table',
    tone: 'wait',
    note: 'Seats not checked',
    valueState: priced.live ? 'quote' : 'estimate',
    retrievedAt: listedAt,
    fareComputedAt: priced.fareComputedAt,
    departAt: train.departAt,
    arriveAt: train.arriveAt,
    fromCode: train.fromCode,
    fromName: train.fromName,
    toCode: train.toCode,
    toName: train.toName,
  };
}

async function findTrains(fromCode: string, toCodes: string[], date: string): Promise<{ trains: LiveTrain[]; retrievedAt: string }> {
  for (const toCode of toCodes) {
    if (toCode === fromCode) continue;
    const found = await trainsBetween(fromCode, toCode, date);
    if (found.trains.length) return found;
  }
  return { trains: [], retrievedAt: clockNow().toISOString() };
}

function reasonOf(err: unknown): string | undefined {
  return err instanceof AppError ? (err.details as { reason?: string } | undefined)?.reason : undefined;
}

function failureWarning(err: unknown, what: string): string {
  if (providerErrorCode(err) === 'PLAN_UPGRADE_REQUIRED') return `${what} needs a paid RailRadar plan`;
  if (reasonOf(err) === 'quota') return 'RailRadar monthly quota is used up, so some trains are not shown';
  return `${what} could not be fetched from RailRadar`;
}

class FareBudget {
  private calls = 0;
  blocked = false;
  take(): boolean {
    if (this.blocked || this.calls >= MAX_FARE_CALLS) return false;
    this.calls += 1;
    return true;
  }
}

async function priceClass(train: LiveTrain, cls: TrainClass, distanceKm: number, superfast: boolean, date: string, budget: FareBudget): Promise<Priced | null> {
  if (config.RAILRADAR_PLAN === 'paid' && budget.take()) {
    const live = await fare(train.number, train.fromCode, train.toCode, cls, date);
    if (live.amount !== null) return { amount: live.amount, fareComputedAt: live.retrievedAt, live: true };
  }
  const calculated = railFare({ cls, distanceKm, superfast });
  return calculated ? { amount: calculated.totalRupees, fareComputedAt: clockNow().toISOString(), live: false } : null;
}

async function trainOptions(train: LiveTrain, date: string, budget: FareBudget, listedAt: string, warnings: string[]): Promise<LiveTransportOption[]> {
  let sched;
  try {
    sched = await schedule(train.number);
  } catch (err) {
    warnings.push(failureWarning(err, `Classes for ${train.number} ${train.name}`));
    return [];
  }
  if (!sched) {
    warnings.push(`Classes for ${train.number} ${train.name} are not listed, so it is not shown`);
    return [];
  }
  const distanceKm = train.distanceKm ?? routeDistanceKm(sched, train.fromCode, train.toCode);
  if (!distanceKm) {
    warnings.push(`Rail distance for ${train.number} ${train.name} is unknown, so it is not shown`);
    return [];
  }
  const superfast = isSuperfast(train.type ?? sched.type ?? undefined);
  const options: LiveTransportOption[] = [];
  for (const cls of PRICED_CLASSES.filter((c) => sched.classes.includes(c))) {
    try {
      const priced = await priceClass(train, cls, distanceKm, superfast, date, budget);
      if (priced) options.push(toOption(train, cls, priced, listedAt));
    } catch (err) {
      if (providerErrorCode(err) === 'PLAN_UPGRADE_REQUIRED') budget.blocked = true;
      const calculated = railFare({ cls, distanceKm, superfast });
      if (calculated) options.push(toOption(train, cls, { amount: calculated.totalRupees, fareComputedAt: clockNow().toISOString(), live: false }, listedAt));
    }
  }
  return options;
}

/**
 * The station's point: the matching station near the searched place, else the geocoded station name. A station
 * the geocoder can't place still gets a point (the nearest known station, else the searched place), since the
 * by-city search only returns stations in that city; without it the option would be dropped.
 */
export async function stationPoint(code: string, name: string, known: StationMatch[], near: Place): Promise<MapPoint> {
  const match = known.find((s) => s.code.toUpperCase() === code.toUpperCase());
  if (match) return { name: match.name, lat: match.lat, lng: match.lng };
  const geocoded = await geocodedPoint(name, `${name} railway station`, near, STATION_RADIUS_KM);
  if (geocoded) return geocoded;
  const nearest = [...known].sort((a, b) => a.km - b.km)[0];
  return nearest ? { name, lat: nearest.lat, lng: nearest.lng } : { name, lat: near.lat, lng: near.lng };
}

async function withStationPoints(options: LiveTransportOption[], from: Place, to: Place, fromStations: StationMatch[], toStations: StationMatch[]): Promise<LiveTransportOption[]> {
  const points = new Map<string, Promise<MapPoint>>();
  const pointFor = (code: string, name: string, known: StationMatch[], near: Place) => {
    const key = `${code}|${near.placeId}`;
    if (!points.has(key)) points.set(key, stationPoint(code, name, known, near));
    return points.get(key) as Promise<MapPoint>;
  };
  return Promise.all(
    options.map(async (o) => {
      const [fromPoint, toPoint] = await Promise.all([pointFor(o.fromCode, o.fromName, fromStations, from), pointFor(o.toCode, o.toName, toStations, to)]);
      return { ...o, ...withPoint('fromPoint', fromPoint), ...withPoint('toPoint', toPoint) };
    }),
  );
}

export async function searchTrains(from: Place, to: Place, date: string, deadline: string | null, departAfter?: string): Promise<TrainSearch> {
  const [fromStations, toStations] = await Promise.all([findStations(from), findStations(to)]);
  const origin = fromStations[0];
  if (!origin) return { options: [], warnings: [`No railway station found near ${from.city}`] };
  if (!toStations.length) return { options: [], warnings: [`No railway station found near ${to.city}`] };

  const { trains, retrievedAt } = await findTrains(origin.code, toStations.map((s) => s.code), date);
  if (!trains.length) return { options: [], warnings: [`No direct trains from ${from.city} to ${to.city} on ${date}`] };

  const warnings: string[] = [];
  const priceable = trains.filter((t) => {
    if (!usesSeparateTable(t.type ?? undefined, t.name)) return true;
    warnings.push(`${t.number} ${t.name}: ${SEPARATE_TABLE_WARNING}`);
    return false;
  });

  const budget = new FareBudget();
  const options: LiveTransportOption[] = [];
  for (const train of pickTrains(priceable, deadline, departAfter)) options.push(...(await trainOptions(train, date, budget, retrievedAt, warnings)));
  if (budget.blocked) warnings.push(FARES_FROM_TABLE_WARNING);
  if (!options.length && !warnings.length) warnings.push(`Train fares are unavailable for ${from.city} to ${to.city}`);
  return { options: await withStationPoints(options, from, to, fromStations, toStations), warnings };
}
