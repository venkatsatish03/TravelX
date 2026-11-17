import { FALLBACK_KMH, ROAD_FACTOR } from '../../providers/index.js';
import { haversineKm } from '../../providers/live/distance.js';
import { driveRoute } from '../../providers/live/geo.js';
import { istDate } from '../../providers/live/ist.js';
import { liveStatus } from '../../providers/live/railradar.js';
import { config } from '../../shared/config.js';
import { isFixedEvent, type Journey, type Stage } from '../../shared/contracts/journey.js';
import { logger } from '../../shared/logger.js';
import { LocationPoint, Trip, type ITrip } from '../../shared/models.js';
import type { StageStatus } from '../journey/journey.model.js';
import { currentJourneyWithStatus } from '../journey/journey.service.js';
import { travellerIdsOf } from '../trips/trips.service.js';
import { isFixedDeparture } from './autoheal.impact.js';
import { processPendingSignals, recordSignal } from './autoheal.service.js';
import { now as clockNow } from '../../shared/clock.js';

const MIN = 60000;
/** Time to get from the kerb to the platform or gate, added to the drive time. */
export const STATION_BUFFER_MIN = 15;
/** Points older than this say nothing about where the traveller is now. */
export const LOCATION_FRESH_MS = 30 * MIN;
export const ACTIVE_WINDOW_MS = 24 * 3600000;

export interface ActiveTrip {
  trip: ITrip;
  journey: Journey;
  statuses: Map<string, StageStatus>;
}

function ordered(journey: Pick<Journey, 'stages'>): Stage[] {
  return [...journey.stages].sort((a, b) => a.order - b.order);
}

/** Active: the journey starts within 24 h (or already has), and its last event hasn't passed. */
export function isActive(journey: Pick<Journey, 'stages' | 'totals'>, now: Date): boolean {
  const events = journey.stages.filter(isFixedEvent);
  const lastEvent = events.length ? Math.max(...events.map((s) => Date.parse(s.event?.at ?? s.startAt))) : Date.parse(journey.totals.endAt);
  return Date.parse(journey.totals.startAt) <= now.getTime() + ACTIVE_WINDOW_MS && lastEvent > now.getTime();
}

export async function activeTrips(now: Date = clockNow()): Promise<ActiveTrip[]> {
  const trips = await Trip.find({
    currentJourneyVersion: { $gt: 0 },
    status: { $nin: ['cancelled', 'completed', 'archived'] },
    startDate: { $lte: new Date(now.getTime() + 2 * ACTIVE_WINDOW_MS) },
    endDate: { $gte: new Date(now.getTime() - ACTIVE_WINDOW_MS) },
  }).exec();
  const active: ActiveTrip[] = [];
  for (const trip of trips) {
    try {
      const { journey, statuses } = await currentJourneyWithStatus(trip);
      if (isActive(journey, now)) active.push({ trip, journey, statuses });
    } catch {
      // No readable journey yet.
    }
  }
  return active;
}

/** The next train, flight or bus the traveller still has to catch: not started, not marked on board, done or taken another way. */
export function nextTransport(journey: Pick<Journey, 'stages'>, statuses: ReadonlyMap<string, StageStatus>, now: Date): Stage | undefined {
  const stages = ordered(journey);
  if (stages.some((s) => statuses.get(s.id) === 'on_board' && Date.parse(s.endAt) > now.getTime())) return undefined;
  return stages.find((s) => isFixedDeparture(s) && (statuses.get(s.id) ?? 'planned') === 'planned' && Date.parse(s.startAt) > now.getTime() && s.from);
}

async function driveMinutes(from: { lat: number; lng: number }, to: { lat: number; lng: number }): Promise<number> {
  try {
    return (await driveRoute(from, to)).minutes;
  } catch {
    return ((haversineKm(from, to) * ROAD_FACTOR) / FALLBACK_KMH) * 60;
  }
}

/**
 * Location source: from each traveller's newest point, OSRM drive time to the next transport stage's start plus a
 * 15 min buffer. Arriving after departure raises running_late with how many minutes late.
 */
export async function detectFromLocation(active: ActiveTrip, now: Date = clockNow()): Promise<number> {
  const stage = nextTransport(active.journey, active.statuses, now);
  if (!stage?.from) return 0;
  const departAt = Date.parse(stage.startAt);
  let raised = 0;
  for (const userId of travellerIdsOf(active.trip)) {
    const point = await LocationPoint.findOne({ tripId: active.trip._id, userId, capturedAt: { $gte: new Date(now.getTime() - LOCATION_FRESH_MS) } }).sort({ capturedAt: -1 }).lean().exec();
    if (!point) continue;
    const minutes = await driveMinutes({ lat: point.lat, lng: point.lng }, stage.from);
    const arriveAt = now.getTime() + (minutes + STATION_BUFFER_MIN) * MIN;
    if (arriveAt <= departAt) continue;
    const late = Math.ceil((arriveAt - departAt) / MIN);
    if (await recordSignal(active.trip, { stageId: stage.id, kind: 'running_late', minutes: late, source: 'location', userId, detectedAt: now })) raised += 1;
  }
  return raised;
}

function trainNumberOf(stage: Stage): string | null {
  return stage.mode === 'train' ? (/^(\d{4,5})\b/.exec(stage.title.trim())?.[1] ?? null) : null;
}

/** Live status source (RAILRADAR_LIVE_STATUS=1 only): the on-board train and the next train. Cached 10 min, quota-capped. */
export async function detectFromLiveStatus(active: ActiveTrip, now: Date = clockNow()): Promise<number> {
  const stages = ordered(active.journey);
  const onBoard = stages.filter((s) => active.statuses.get(s.id) === 'on_board' && Date.parse(s.endAt) > now.getTime());
  const next = stages.find((s) => s.mode === 'train' && (active.statuses.get(s.id) ?? 'planned') === 'planned' && Date.parse(s.startAt) > now.getTime());
  let raised = 0;
  for (const stage of [...onBoard, ...(next ? [next] : [])].filter((s) => s.mode === 'train')) {
    const number = trainNumberOf(stage);
    if (!number) continue;
    try {
      const status = await liveStatus(number, istDate(stage.startAt));
      if (!status) continue;
      const signal = status.cancelled
        ? await recordSignal(active.trip, { stageId: stage.id, kind: 'cancel', source: 'live_status', detectedAt: now })
        : status.delayMin && status.delayMin > 0
          ? await recordSignal(active.trip, { stageId: stage.id, kind: 'delay', minutes: status.delayMin, source: 'live_status', detectedAt: now })
          : null;
      if (signal) raised += 1;
    } catch (err) {
      logger.warn({ err: err instanceof Error ? err.message : String(err), train: number }, 'live train status unavailable');
    }
  }
  return raised;
}

export interface TickResult {
  trips: number;
  raised: number;
  handled: number;
}

/** One watcher pass: new signals from location (and live status when on) for every active trip, then every unhandled signal. */
export async function watchTick(now: Date = clockNow()): Promise<TickResult> {
  const trips = await activeTrips(now);
  let raised = 0;
  for (const active of trips) {
    try {
      raised += await detectFromLocation(active, now);
      if (config.RAILRADAR_LIVE_STATUS) raised += await detectFromLiveStatus(active, now);
    } catch (err) {
      logger.error({ err, tripId: String(active.trip._id) }, 'auto-heal detection failed');
    }
  }
  const handled = await processPendingSignals();
  return { trips: trips.length, raised, handled };
}
