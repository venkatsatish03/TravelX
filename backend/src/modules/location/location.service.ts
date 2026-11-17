import { OFFLINE, presenceFor, type PresenceView } from '../presence/presence.service.js';
import { AppError } from '../../shared/contracts/errors.js';
import { insertNew, type BatchAck, type Rejected } from '../../shared/batch.js';
import { User } from '../../shared/models.js';
import { emitToUser } from '../../shared/sockets.js';
import { CircleMember } from '../circle/circle.model.js';
import { assertConsent, hasConsent } from '../consent/consent.service.js';
import type { ITrip } from '../trips/trips.model.js';
import { assertTraveller, assertTripMember, travellerIdsOf } from '../trips/trips.service.js';
import { LocationPoint, type ILocationPoint } from './location.model.js';
import { LocationPointInput, MAX_TRAIL_POINTS } from './location.schemas.js';
import { now as clockNow, nowMs } from '../../shared/clock.js';

export const MAX_POINT_AGE_MS = 7 * 86400000;
export const MAX_FUTURE_SKEW_MS = 5 * 60000;
export const STALE_AFTER_SEC = 900;
const DEFAULT_TRAIL_WINDOW_MS = 86400000;

export interface PointView {
  lat: number;
  lng: number;
  accuracyM: number;
  speed: number | null;
  heading: number | null;
  battery: number | null;
  capturedAt: string;
  receivedAt: string;
  via: ILocationPoint['via'];
}

export type HiddenReason = 'not_shared' | 'not_allowed';

export interface SharedLocation {
  userId: string;
  name: string;
  shared: true;
  point: PointView | null;
  ageSec: number | null;
  stale: boolean;
  presence: PresenceView;
}

export interface HiddenLocation {
  userId: string;
  name: string;
  shared: false;
  reason: HiddenReason;
  presence: PresenceView;
}

export type LastLocation = SharedLocation | HiddenLocation;

type Access = 'visible' | HiddenReason;

function pointView(p: Pick<ILocationPoint, 'lat' | 'lng' | 'accuracyM' | 'speed' | 'heading' | 'battery' | 'capturedAt' | 'receivedAt' | 'via'>): PointView {
  return {
    lat: p.lat,
    lng: p.lng,
    accuracyM: p.accuracyM,
    speed: p.speed ?? null,
    heading: p.heading ?? null,
    battery: p.battery ?? null,
    capturedAt: p.capturedAt.toISOString(),
    receivedAt: p.receivedAt.toISOString(),
    via: p.via,
  };
}

function timeProblem(capturedAt: Date, now: number): string | null {
  if (capturedAt.getTime() < now - MAX_POINT_AGE_MS) return 'too_old';
  if (capturedAt.getTime() > now + MAX_FUTURE_SKEW_MS) return 'in_future';
  return null;
}

function idOf(raw: unknown): string | null {
  const id = (raw as { clientPointId?: unknown } | null)?.clientPointId;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

async function canFamilySee(travellerId: string): Promise<boolean> {
  return hasConsent(travellerId, 'family_sharing');
}

export async function locationViewers(trip: ITrip, travellerId: string): Promise<string[]> {
  const travellers = travellerIdsOf(trip);
  if (!(await canFamilySee(travellerId))) return travellers;
  const family = await CircleMember.find({ tripId: trip._id, inviteStatus: 'accepted', canSeeLocation: true, userId: { $ne: null } }, { userId: 1 }).exec();
  return [...new Set([...travellers, ...family.map((m) => String(m.userId))])];
}

async function travellerAccess(trip: ITrip, viewerId: string): Promise<{ id: string; access: Access }[]> {
  const role = await assertTripMember(trip, viewerId);
  const travellers = travellerIdsOf(trip);
  if (role === 'traveller') return travellers.map((id) => ({ id, access: 'visible' }));
  const member = await CircleMember.findOne({ tripId: trip._id, userId: viewerId, inviteStatus: 'accepted' }).exec();
  if (!member?.canSeeLocation) return travellers.map((id) => ({ id, access: 'not_allowed' }));
  return familyAccess(trip);
}

function familyAccess(trip: ITrip): Promise<{ id: string; access: Access }[]> {
  return Promise.all(travellerIdsOf(trip).map(async (id) => ({ id, access: (await canFamilySee(id)) ? 'visible' : 'not_shared' }) as const));
}

export async function visibleTravellers(trip: ITrip, viewerId: string): Promise<string[]> {
  return (await travellerAccess(trip, viewerId)).filter((t) => t.access === 'visible').map((t) => t.id);
}

export async function syncLocations(trip: ITrip, userId: string, rawPoints: unknown[]): Promise<BatchAck> {
  await assertTraveller(trip, userId);
  await assertConsent(userId, 'location_tracking');
  const now = nowMs();
  const receivedAt = new Date(now);
  const rejected: Rejected[] = [];
  const duplicates: string[] = [];
  const seen = new Set<string>();
  const fresh: { id: string; doc: Record<string, unknown>; capturedAt: Date }[] = [];

  rawPoints.forEach((raw, index) => {
    const parsed = LocationPointInput.safeParse(raw);
    if (!parsed.success) {
      rejected.push({ id: idOf(raw), index, reason: 'invalid' });
      return;
    }
    const point = parsed.data;
    const capturedAt = new Date(point.capturedAt);
    const problem = timeProblem(capturedAt, now);
    if (problem) {
      rejected.push({ id: point.clientPointId, index, reason: problem });
      return;
    }
    if (seen.has(point.clientPointId)) {
      duplicates.push(point.clientPointId);
      return;
    }
    seen.add(point.clientPointId);
    fresh.push({
      id: point.clientPointId,
      capturedAt,
      doc: {
        tripId: trip._id,
        userId,
        clientPointId: point.clientPointId,
        lat: point.lat,
        lng: point.lng,
        position: { type: 'Point', coordinates: [point.lng, point.lat] },
        accuracyM: point.accuracyM,
        speed: point.speed ?? null,
        heading: point.heading ?? null,
        battery: point.battery ?? null,
        capturedAt,
        receivedAt,
        via: point.via,
      },
    });
  });

  const dupIndexes = await insertNew(LocationPoint, fresh.map((f) => f.doc));
  const accepted: string[] = [];
  fresh.forEach((f, i) => (dupIndexes.has(i) ? duplicates : accepted).push(f.id));

  if (accepted.length) await announceNewest(trip, userId, new Set(accepted));
  return { accepted, duplicates, rejected };
}

async function announceNewest(trip: ITrip, userId: string, accepted: Set<string>): Promise<void> {
  const newest = await LocationPoint.findOne({ tripId: trip._id, userId }).sort({ capturedAt: -1 }).exec();
  if (!newest || !accepted.has(newest.clientPointId)) return;
  const payload = { tripId: trip.slug ?? String(trip._id), userId, lat: newest.lat, lng: newest.lng, capturedAt: newest.capturedAt.toISOString() };
  for (const viewer of await locationViewers(trip, userId)) emitToUser(viewer, 'location.updated', payload);
}

export async function lastLocations(trip: ITrip, viewerId: string): Promise<LastLocation[]> {
  return renderLast(trip, await travellerAccess(trip, viewerId));
}

export async function lastLocationsForFamily(trip: ITrip): Promise<LastLocation[]> {
  return renderLast(trip, await familyAccess(trip));
}

async function renderLast(trip: ITrip, access: { id: string; access: Access }[]): Promise<LastLocation[]> {
  const visible = access.filter((t) => t.access === 'visible').map((t) => t.id);
  const [users, points, presence] = await Promise.all([
    User.find({ _id: { $in: access.map((t) => t.id) } }, { name: 1 }).exec(),
    Promise.all(visible.map((id) => LocationPoint.findOne({ tripId: trip._id, userId: id }).sort({ capturedAt: -1 }).exec())),
    presenceFor(access.map((t) => t.id)),
  ]);
  const names = new Map(users.map((u) => [String(u._id), u.name]));
  const newest = new Map(visible.map((id, i) => [id, points[i] ?? null]));
  const now = nowMs();
  return access.map(({ id, access: a }): LastLocation => {
    const name = names.get(id) ?? '';
    const p = presence.get(id) ?? OFFLINE;
    if (a !== 'visible') return { userId: id, name, shared: false, reason: a, presence: p };
    const point = newest.get(id) ?? null;
    const ageSec = point ? Math.max(0, Math.floor((now - point.capturedAt.getTime()) / 1000)) : null;
    return { userId: id, name, shared: true, point: point ? pointView(point) : null, ageSec, stale: ageSec === null || ageSec > STALE_AFTER_SEC, presence: p };
  });
}

export function thinEvenly<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  if (max <= 1) return items.slice(0, max);
  const step = (items.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => items[Math.round(i * step)] as T);
}

export async function trail(trip: ITrip, viewerId: string, query: { userId?: string | undefined; from?: string | undefined; to?: string | undefined }): Promise<{ userId: string; from: string; to: string; total: number; points: PointView[] }> {
  const userId = query.userId ?? viewerId;
  const target = (await travellerAccess(trip, viewerId)).find((t) => t.id === userId);
  if (!target) throw new AppError('NOT_FOUND', 'No trail for this traveller');
  if (target.access === 'not_allowed') throw new AppError('LOCATION_NOT_ALLOWED', 'This circle member cannot see locations', { reason: 'not_allowed' });
  if (target.access === 'not_shared') throw new AppError('CONSENT_REQUIRED', 'This traveller has not shared their location with family', { reason: 'not_shared' });
  const to = query.to ? new Date(query.to) : clockNow();
  const from = query.from ? new Date(query.from) : new Date(to.getTime() - DEFAULT_TRAIL_WINDOW_MS);
  if (from > to) throw new AppError('VALIDATION_FAILED', "'from' must be before 'to'");
  const points = await LocationPoint.find({ tripId: trip._id, userId, capturedAt: { $gte: from, $lte: to } })
    .sort({ capturedAt: 1 })
    .select({ lat: 1, lng: 1, accuracyM: 1, speed: 1, heading: 1, battery: 1, capturedAt: 1, receivedAt: 1, via: 1 })
    .lean()
    .exec();
  return { userId, from: from.toISOString(), to: to.toISOString(), total: points.length, points: thinEvenly(points, MAX_TRAIL_POINTS).map(pointView) };
}
