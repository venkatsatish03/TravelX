import { isValidObjectId } from 'mongoose';
import { resolvePlace } from '../../providers/index.js';
import { haversineKm } from '../../providers/live/distance.js';
import { AppError } from '../../shared/contracts/errors.js';
import { isFixedEvent, isSightseeing, type Journey, type MapPoint, type Stage } from '../../shared/contracts/journey.js';
import { now as clockNow, nowMs } from '../../shared/clock.js';
import { logger } from '../../shared/logger.js';
import {
  AgentExecution,
  Booking,
  CheckIn,
  CircleMember,
  CommunityTrip,
  JourneyVersion,
  LocationPoint,
  LocationShare,
  Message,
  Trip,
  TripSignal,
  TripVersion,
  User,
  type ITrip,
} from '../../shared/models.js';
import { emitToTrip, emitToUser } from '../../shared/sockets.js';
import { assertTripOwner } from '../circle/circle.service.js';
import { currentJourney } from '../journey/journey.service.js';
import { activeRunFor } from '../planning/planning.service.js';
import type { ICompletedDestination, TripStatus } from './trips.model.js';
import { assertTraveller, assertTripMember, findTrip, isTraveller, tripKey } from './trips.service.js';

export const UNDO_COMPLETE_MS = 24 * 3600000;
export const RESTORE_WINDOW_MS = 30 * 24 * 3600000;
/** A place this close to home is home, never a destination. */
const HOME_KM = 30;
/** A stay or fixed event this close to a trip destination is in that destination. */
const SAME_CITY_KM = 40;
/** A sightseeing stop this close to a destination already on the list is part of it, not a side trip. */
const SIDE_TRIP_KM = 30;
/** Two resolved cities this close are the same place. */
const DUPLICATE_KM = 5;

export interface CompletionView {
  tripId: string;
  status: TripStatus;
  completedAt: string | null;
  undoUntil: string | null;
  destinations: ICompletedDestination[];
}

export interface TravelMapTrip {
  tripId: string;
  title: string;
  completedAt: string;
  destinations: ICompletedDestination[];
}

// ---- Main destinations -------------------------------------------------------------

interface Candidate {
  point: MapPoint;
  text: string;
  sightseeing: boolean;
}

function candidatesOf(trip: ITrip, journey: Journey | null): Candidate[] {
  if (!journey) return [];
  const typed = new Map(trip.events.map((e) => [e.label, e.placeText]));
  const out: Candidate[] = [];
  for (const stage of [...journey.stages].sort((a, b) => a.order - b.order)) {
    if (isFixedEvent(stage) && stage.event) out.push({ point: stage.event.place, text: typed.get(stage.event.label) ?? stage.event.place.name, sightseeing: false });
    else if (isSightseeing(stage) && stage.event) out.push({ point: stage.event.place, text: stage.event.place.name, sightseeing: true });
    else if (stage.kind === 'stay') {
      const point = stayPoint(stage);
      if (point) out.push({ point, text: point.name, sightseeing: false });
    }
  }
  return out;
}

function stayPoint(stage: Stage): MapPoint | undefined {
  return stage.to ?? stage.from;
}

function nearest<T extends { lat: number; lng: number }>(point: { lat: number; lng: number }, list: T[], withinKm: number): T | undefined {
  let best: T | undefined;
  let bestKm = withinKm;
  for (const item of list) {
    const km = haversineKm(point, item);
    if (km <= bestKm) {
      best = item;
      bestKm = km;
    }
  }
  return best;
}

async function resolvedCity(text: string): Promise<ICompletedDestination | null> {
  try {
    const place = await resolvePlace(text, 'destination');
    const name = place.resolvedFrom?.city ?? place.city ?? place.name;
    return name ? { name, lat: place.lat, lng: place.lng } : null;
  } catch {
    return null;
  }
}

/**
 * The trip's main destination cities: where its fixed events and stays are, plus the towns of side trips
 * (sightseeing stops far from every other destination). Never home, and never a transit-only stop: transport
 * and commute stages are not looked at, so airports, stations and cab stops can't appear.
 */
export async function mainDestinations(trip: ITrip, journey: Journey | null): Promise<ICompletedDestination[]> {
  const home = { lat: trip.origin.lat, lng: trip.origin.lng };
  const homeCity = (trip.origin.city ?? '').toLowerCase();
  const known = trip.destinations.filter((d) => Number.isFinite(d.lat) && Number.isFinite(d.lng)).map((d) => ({ name: d.city || d.name, lat: d.lat, lng: d.lng }));
  const picked: ICompletedDestination[] = [];

  const isHome = (d: ICompletedDestination) => d.name.toLowerCase() === homeCity || haversineKm(home, d) <= HOME_KM;
  const add = (d: ICompletedDestination | null | undefined) => {
    if (!d || isHome(d)) return;
    if (picked.some((p) => p.name.toLowerCase() === d.name.toLowerCase() || haversineKm(p, d) <= DUPLICATE_KM)) return;
    picked.push(d);
  };

  for (const c of candidatesOf(trip, journey)) {
    if (haversineKm(home, c.point) <= HOME_KM) continue;
    if (c.sightseeing) {
      if (nearest(c.point, [...picked, ...known], SIDE_TRIP_KM)) continue;
      add(await resolvedCity(c.text));
      continue;
    }
    const inKnown = nearest(c.point, known, SAME_CITY_KM);
    add(inKnown ?? (await resolvedCity(c.text)) ?? undefined);
  }
  if (!picked.length) known.forEach(add);
  return picked;
}

async function journeyOf(trip: ITrip): Promise<Journey | null> {
  if (!trip.currentJourneyVersion) return null;
  try {
    return await currentJourney(trip);
  } catch {
    return null;
  }
}

// ---- Side effects shared by complete and delete ------------------------------------

async function stopLocationSharing(trip: ITrip): Promise<void> {
  const share = await LocationShare.findOneAndUpdate({ tripId: trip._id, enabled: true }, { $set: { enabled: false, point: null } }).exec();
  if (share) emitToTrip(tripKey(trip), 'location.updated', { tripId: tripKey(trip), userId: String(share.userId), source: 'sharing', enabled: false });
}

/** The heal watcher only looks at trips that are neither completed nor deleted; this drops its queued signals too. */
async function stopHealWatcher(trip: ITrip): Promise<void> {
  await TripSignal.deleteMany({ tripId: trip._id, handledAt: null, claimedAt: null }).exec().catch(() => undefined);
}

// ---- Finish a trip -------------------------------------------------------------------

function completionView(trip: ITrip): CompletionView {
  const completedAt = trip.status === 'completed' ? trip.completedAt ?? null : null;
  return {
    tripId: tripKey(trip),
    status: trip.status,
    completedAt: completedAt?.toISOString() ?? null,
    undoUntil: completedAt ? new Date(completedAt.getTime() + UNDO_COMPLETE_MS).toISOString() : null,
    destinations: completedAt ? (trip.completedDestinations ?? []).map(({ name, lat, lng }) => ({ name, lat, lng })) : [],
  };
}

export async function completeTrip(idOrSlug: string, userId: string): Promise<CompletionView> {
  const trip = await findTrip(idOrSlug);
  await assertTraveller(trip, userId);
  if (trip.status === 'completed') return completionView(trip);
  if (trip.status === 'draft') throw new AppError('VALIDATION_FAILED', 'A draft trip cannot be finished', { field: 'status', reason: 'draft' });

  const destinations = await mainDestinations(trip, await journeyOf(trip));
  const completedAt = clockNow();
  const updated = await Trip.findOneAndUpdate(
    { _id: trip._id, status: { $ne: 'completed' } },
    { $set: { status: 'completed', completedAt, completedBy: userId, statusBeforeComplete: trip.status, completedDestinations: destinations } },
    { returnDocument: 'after' },
  ).exec();
  const done = updated ?? (await findTrip(idOrSlug));
  if (updated) {
    await Promise.all([stopLocationSharing(done), stopHealWatcher(done)]);
    emitToTrip(tripKey(done), 'trip.completed', completionView(done));
  }
  return completionView(done);
}

export async function undoCompleteTrip(idOrSlug: string, userId: string): Promise<CompletionView> {
  const trip = await findTrip(idOrSlug);
  await assertTraveller(trip, userId);
  if (trip.status !== 'completed' || !trip.completedAt) throw new AppError('NOTHING_TO_UNDO', 'This trip is not finished', { reason: 'not_completed' });
  if (nowMs() - trip.completedAt.getTime() > UNDO_COMPLETE_MS) throw new AppError('NOTHING_TO_UNDO', 'A finished trip can only be reopened within 24 hours', { reason: 'undo_expired' });
  const previous: TripStatus = trip.statusBeforeComplete && trip.statusBeforeComplete !== 'completed' ? trip.statusBeforeComplete : 'confirmed';
  trip.status = previous;
  trip.completedAt = null;
  trip.completedBy = null;
  trip.statusBeforeComplete = null;
  trip.completedDestinations = [];
  await trip.save();
  const view = completionView(trip);
  emitToTrip(tripKey(trip), 'trip.reopened', view);
  return view;
}

export async function travelMap(userId: string): Promise<TravelMapTrip[]> {
  if (!isValidObjectId(userId)) return [];
  const trips = await Trip.find({ status: 'completed', $or: [{ ownerId: userId }, { 'participants.userId': userId }] })
    .sort({ completedAt: -1 })
    .exec();
  return trips.map((t) => ({
    tripId: tripKey(t),
    title: t.title,
    completedAt: (t.completedAt ?? t.updatedAt).toISOString(),
    destinations: (t.completedDestinations ?? []).map(({ name, lat, lng }) => ({ name, lat, lng })),
  }));
}

// ---- Delete, restore, leave ----------------------------------------------------------

async function assertIdle(trip: ITrip): Promise<void> {
  const run = await activeRunFor(trip);
  if (run) throw new AppError('TRIP_BUSY', 'This trip is still being planned; wait for it to finish, then delete it', { executionId: String(run._id) });
}

async function ownerName(trip: ITrip): Promise<string> {
  const owner = await User.findById(trip.ownerId, { name: 1 }).lean<{ name?: string }>().exec();
  return owner?.name ?? 'The traveller';
}

export interface DeleteView {
  tripId: string;
  deletedAt: string;
  restoreUntil: string;
  unpublished: boolean;
}

async function softDelete(trip: ITrip, options: { unpublish?: boolean } = {}): Promise<DeleteView> {
  const deletedAt = clockNow();
  const key = tripKey(trip);
  const members = await CircleMember.find({ tripId: trip._id, inviteStatus: { $in: ['invited', 'accepted'] } }).exec();
  await Trip.updateOne({ _id: trip._id }, { $set: { deletedAt } }).exec();
  // removedAt === deletedAt marks the members this delete removed, so restore can bring back exactly those.
  if (members.length) await CircleMember.updateMany({ _id: { $in: members.map((m) => m._id) } }, { $set: { inviteStatus: 'removed', removedAt: deletedAt } }).exec();
  await Promise.all([stopLocationSharing(trip), stopHealWatcher(trip)]);
  let unpublished = false;
  if (options.unpublish) unpublished = (await CommunityTrip.updateOne({ sourceTripId: trip._id, status: { $ne: 'removed' } }, { $set: { status: 'removed' } }).exec()).modifiedCount > 0;

  const payload = { tripId: key, title: trip.title, by: { userId: String(trip.ownerId), name: await ownerName(trip) }, deletedAt: deletedAt.toISOString() };
  emitToTrip(key, 'trip.deleted', payload);
  if (key !== String(trip._id)) emitToTrip(String(trip._id), 'trip.deleted', payload);
  for (const m of members) if (m.userId) emitToUser(String(m.userId), 'trip.deleted', payload);
  return { tripId: key, deletedAt: deletedAt.toISOString(), restoreUntil: new Date(deletedAt.getTime() + RESTORE_WINDOW_MS).toISOString(), unpublished };
}

export async function deleteTrip(idOrSlug: string, userId: string, options: { unpublish?: boolean } = {}): Promise<DeleteView> {
  const trip = await findTrip(idOrSlug);
  await assertTripMember(trip, userId);
  assertTripOwner(trip, userId);
  await assertIdle(trip);
  return softDelete(trip, options);
}

async function findDeleted(idOrSlug: string): Promise<ITrip> {
  const filter = isValidObjectId(idOrSlug) ? { _id: idOrSlug } : { slug: idOrSlug.toLowerCase() };
  const trip = await Trip.findOne(filter).setOptions({ withDeleted: true }).exec();
  if (!trip) throw new AppError('TRIP_NOT_FOUND', `No trip '${idOrSlug}'`);
  return trip;
}

export async function restoreTrip(idOrSlug: string, userId: string) {
  const trip = await findDeleted(idOrSlug);
  if (String(trip.ownerId) !== userId) throw new AppError('TRIP_NOT_FOUND', `No trip '${idOrSlug}'`);
  if (!trip.deletedAt) return { tripId: tripKey(trip), restored: false };
  if (nowMs() - trip.deletedAt.getTime() > RESTORE_WINDOW_MS) throw new AppError('TRIP_NOT_FOUND', 'This trip was deleted more than 30 days ago');
  const deletedAt = trip.deletedAt;
  await Trip.updateOne({ _id: trip._id }, { $set: { deletedAt: null } }).setOptions({ withDeleted: true }).exec();
  const members = await CircleMember.find({ tripId: trip._id, inviteStatus: 'removed', removedAt: deletedAt }).exec();
  for (const m of members) {
    m.inviteStatus = m.acceptedAt ? 'accepted' : 'invited';
    m.removedAt = null;
    await m.save().catch((err: unknown) => logger.warn({ err, memberId: String(m._id) }, 'restore: circle member not restored'));
  }
  emitToTrip(tripKey(trip), 'trip.restored', { tripId: tripKey(trip) });
  return { tripId: tripKey(trip), restored: true };
}

export async function leaveTrip(idOrSlug: string, userId: string): Promise<{ tripId: string; left: true }> {
  const trip = await findTrip(idOrSlug);
  await assertTripMember(trip, userId);
  if (String(trip.ownerId) === userId) throw new AppError('VALIDATION_FAILED', 'You own this trip; delete it instead', { reason: 'owner' });
  if (isTraveller(trip, userId)) {
    await Trip.updateOne({ _id: trip._id }, { $pull: { participants: { userId } } }).exec();
  }
  const removed = await CircleMember.updateMany({ tripId: trip._id, userId, inviteStatus: { $in: ['invited', 'accepted'] } }, { $set: { inviteStatus: 'removed', removedAt: clockNow() } }).exec();
  if (removed.modifiedCount) emitToTrip(tripKey(trip), 'circle.updated', { tripId: tripKey(trip) });
  return { tripId: tripKey(trip), left: true };
}

/** Deletes every draft of the user's that never got a journey. Drafts still being planned are skipped. */
export async function deleteDrafts(userId: string): Promise<{ deleted: number; tripIds: string[]; skipped: string[] }> {
  if (!isValidObjectId(userId)) return { deleted: 0, tripIds: [], skipped: [] };
  const drafts = await Trip.find({ ownerId: userId, status: 'draft', currentJourneyVersion: { $in: [0, null] } }).exec();
  const tripIds: string[] = [];
  const skipped: string[] = [];
  for (const trip of drafts) {
    if (await activeRunFor(trip)) {
      skipped.push(tripKey(trip));
      continue;
    }
    await softDelete(trip);
    tripIds.push(tripKey(trip));
  }
  return { deleted: tripIds.length, tripIds, skipped };
}

/** For the delete confirmation: confirmed bookings with a PNR/reference, and whether a community copy is live. */
export async function deletionInfo(trip: ITrip): Promise<{ bookingsWithPnr: number; communityPublished: boolean }> {
  const [bookingsWithPnr, published] = await Promise.all([
    Booking.countDocuments({ tripId: trip._id, status: 'confirmed', reference: { $nin: [null, ''] } }).exec(),
    CommunityTrip.exists({ sourceTripId: trip._id, status: { $in: ['published', 'unlisted'] } }).exec(),
  ]);
  return { bookingsWithPnr, communityPublished: Boolean(published) };
}

/** Permanently removes trips deleted more than 30 days ago, with their per-trip data. */
export async function purgeDeletedTrips(now: Date = clockNow()): Promise<number> {
  const cutoff = new Date(now.getTime() - RESTORE_WINDOW_MS);
  const old = await Trip.find({ deletedAt: { $ne: null, $lt: cutoff } }, { _id: 1 }).setOptions({ withDeleted: true }).lean().exec();
  const ids = old.map((t) => t._id);
  if (!ids.length) return 0;
  const byTrip = { tripId: { $in: ids } };
  await Promise.all([
    JourneyVersion.deleteMany(byTrip).exec(),
    TripVersion.deleteMany(byTrip).exec(),
    CircleMember.deleteMany(byTrip).exec(),
    LocationShare.deleteMany(byTrip).exec(),
    LocationPoint.deleteMany(byTrip).exec(),
    TripSignal.deleteMany(byTrip).exec(),
    CheckIn.deleteMany(byTrip).exec(),
    Message.deleteMany(byTrip).exec(),
    AgentExecution.deleteMany(byTrip).exec(),
  ]);
  await Trip.deleteMany({ _id: { $in: ids } }).setOptions({ withDeleted: true }).exec();
  return ids.length;
}
