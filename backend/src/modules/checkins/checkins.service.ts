import { isValidObjectId } from 'mongoose';
import { AppError } from '../../shared/contracts/errors.js';
import { isDuplicateKeyError } from '../../shared/batch.js';
import { logger } from '../../shared/logger.js';
import { emitToTrip, emitToUser } from '../../shared/sockets.js';
import { CircleMember } from '../circle/circle.model.js';
import { MAX_FUTURE_SKEW_MS, MAX_POINT_AGE_MS, visibleTravellers } from '../location/location.service.js';
import type { ITrip } from '../trips/trips.model.js';
import { assertTraveller, assertTripMember, travellerIdsOf, tripKey } from '../trips/trips.service.js';
import { CheckIn, type ICheckIn } from './checkins.model.js';
import { ALERT_KINDS, type CheckInBody } from './checkins.schemas.js';
import { alertCircle } from '../notify/notify.service.js';
import { raiseSignal } from '../autoheal/autoheal.service.js';
import { currentJourneyWithStatus } from '../journey/journey.service.js';
import { now as clockNow, nowMs } from '../../shared/clock.js';

/** The stage a "delayed" check-in is about: the first one not done or taken another way that hasn't ended yet. */
async function nextOpenStage(trip: ITrip, at: Date): Promise<string | null> {
  if (!trip.currentJourneyVersion) return null;
  const { journey, statuses } = await currentJourneyWithStatus(trip);
  const open = [...journey.stages]
    .sort((a, b) => a.order - b.order)
    .find((s) => !['done', 'took_other'].includes(statuses.get(s.id) ?? 'planned') && Date.parse(s.endAt) > at.getTime());
  return open?.id ?? null;
}

async function delayedSignal(trip: ITrip, checkIn: ICheckIn, minutes: number | undefined): Promise<void> {
  const stageId = await nextOpenStage(trip, clockNow());
  if (!stageId) return;
  await raiseSignal(trip, { stageId, kind: 'running_late', minutes, source: 'checkin', userId: String(checkIn.userId) });
}

export interface CheckInView {
  id: string;
  tripId: string;
  userId: string;
  clientId: string;
  kind: ICheckIn['kind'];
  note: string | null;
  lat: number | null;
  lng: number | null;
  hasLocation: boolean;
  capturedAt: string;
  receivedAt: string;
  via: ICheckIn['via'];
  seenBy: SeenView[];
}

export interface SeenView {
  userId: string;
  name: string;
  seenAt: string;
}

function view(c: ICheckIn, tripId: string, showLocation: boolean): CheckInView {
  const hasLocation = typeof c.lat === 'number' && typeof c.lng === 'number';
  return {
    id: String(c._id),
    tripId,
    userId: String(c.userId),
    clientId: c.clientId,
    kind: c.kind,
    note: c.note ?? null,
    lat: showLocation && hasLocation ? (c.lat as number) : null,
    lng: showLocation && hasLocation ? (c.lng as number) : null,
    hasLocation,
    capturedAt: c.capturedAt.toISOString(),
    receivedAt: c.receivedAt.toISOString(),
    via: c.via,
    seenBy: (c.seenBy ?? []).map((s) => ({ userId: String(s.userId), name: s.name, seenAt: s.seenAt.toISOString() })),
  };
}

function sameContent(c: ICheckIn, body: CheckInBody): boolean {
  return c.kind === body.kind && c.capturedAt.getTime() === new Date(body.capturedAt).getTime();
}

function replay(existing: ICheckIn, body: CheckInBody, key: string): { checkIn: CheckInView; created: false } {
  if (!sameContent(existing, body)) throw new AppError('IDEMPOTENCY_KEY_REUSED', `clientId '${body.clientId}' was already used for a different check-in`);
  return { checkIn: view(existing, key, true), created: false };
}

function assertTime(capturedAt: Date): void {
  const now = nowMs();
  if (capturedAt.getTime() < now - MAX_POINT_AGE_MS) throw new AppError('VALIDATION_FAILED', 'capturedAt is more than 7 days old', { reason: 'too_old' });
  if (capturedAt.getTime() > now + MAX_FUTURE_SKEW_MS) throw new AppError('VALIDATION_FAILED', 'capturedAt is in the future', { reason: 'in_future' });
}

export async function createCheckIn(trip: ITrip, userId: string, body: CheckInBody): Promise<{ checkIn: CheckInView; created: boolean }> {
  await assertTraveller(trip, userId);
  const key = tripKey(trip);
  const existing = await CheckIn.findOne({ userId, clientId: body.clientId }).exec();
  if (existing) return replay(existing, body, key);

  const capturedAt = new Date(body.capturedAt);
  assertTime(capturedAt);
  let created: ICheckIn;
  try {
    created = await CheckIn.create({
      tripId: trip._id,
      userId,
      clientId: body.clientId,
      kind: body.kind,
      note: body.note ?? null,
      lat: body.lat ?? null,
      lng: body.lng ?? null,
      capturedAt,
      receivedAt: clockNow(),
      via: body.via,
    });
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
    const raced = await CheckIn.findOne({ userId, clientId: body.clientId }).exec();
    if (!raced) throw err;
    return replay(raced, body, key);
  }

  emitToTrip(key, 'checkin.created', view(created, key, false));
  if ((ALERT_KINDS as readonly string[]).includes(created.kind)) {
    await alertCircle(trip, created).catch((err: unknown) => logger.error({ err, checkInId: String(created._id) }, 'Could not queue circle SMS alerts'));
  }
  if (created.kind === 'delayed') {
    await delayedSignal(trip, created, body.minutes).catch((err: unknown) => logger.error({ err, checkInId: String(created._id) }, 'Could not raise a running-late signal'));
  }
  return { checkIn: view(created, key, true), created: true };
}

export async function listCheckIns(trip: ITrip, viewerId: string, limit: number): Promise<CheckInView[]> {
  const canSee = new Set(await visibleTravellers(trip, viewerId));
  const key = tripKey(trip);
  const rows = await CheckIn.find({ tripId: trip._id }).sort({ capturedAt: -1, _id: -1 }).limit(limit).exec();
  return rows.map((c) => view(c, key, canSee.has(String(c.userId))));
}

export async function markSeen(trip: ITrip, viewerId: string, checkInId: string): Promise<CheckInView> {
  const role = await assertTripMember(trip, viewerId);
  const key = tripKey(trip);
  const existing = isValidObjectId(checkInId) ? await CheckIn.findOne({ _id: checkInId, tripId: trip._id }).exec() : null;
  if (!existing) throw new AppError('NOT_FOUND', `No check-in '${checkInId}' on this trip`);
  const canSee = new Set(await visibleTravellers(trip, viewerId));
  if (role === 'traveller') return view(existing, key, canSee.has(String(existing.userId)));

  const member = await CircleMember.findOne({ tripId: trip._id, userId: viewerId, inviteStatus: 'accepted' }).orFail().exec();
  const seen = { userId: viewerId, name: member.name, seenAt: clockNow() };
  const updated = await CheckIn.findOneAndUpdate({ _id: existing._id, 'seenBy.userId': { $ne: viewerId } }, { $push: { seenBy: seen } }, { new: true }).exec();
  if (updated) {
    const payload = { checkinId: String(updated._id), userId: viewerId, name: seen.name, seenAt: seen.seenAt.toISOString() };
    for (const travellerId of travellerIdsOf(trip)) emitToUser(travellerId, 'checkin.seen', payload);
  }
  const current = updated ?? (await CheckIn.findById(existing._id).orFail().exec());
  return view(current, key, canSee.has(String(current.userId)));
}
