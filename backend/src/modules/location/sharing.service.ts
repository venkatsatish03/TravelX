import { AppError } from '../../shared/contracts/errors.js';
import type { LocationSharingView, SharedPointInput, SharingEvent } from '../../shared/contracts/location-sharing.js';
import { emitToTrip } from '../../shared/sockets.js';
import { now as clockNow, nowMs } from '../../shared/clock.js';
import { assertTripOwner } from '../circle/circle.service.js';
import type { ITrip } from '../trips/trips.model.js';
import { assertTripMember, tripKey } from '../trips/trips.service.js';
import { MAX_FUTURE_SKEW_MS } from './location.service.js';
import { LocationShare, type ILocationShare } from './sharing.model.js';

function view(doc: ILocationShare | null): LocationSharingView {
  if (!doc?.enabled) return { enabled: false };
  const p = doc.point;
  return {
    enabled: true,
    userId: String(doc.userId),
    point: p ? { lat: p.lat, lng: p.lng, accuracyM: p.accuracyM, capturedAt: p.capturedAt.toISOString() } : null,
    updatedAt: p ? p.receivedAt.toISOString() : null,
  };
}

function announce(trip: ITrip, event: SharingEvent): void {
  emitToTrip(tripKey(trip), 'location.updated', event);
}

export async function setSharing(trip: ITrip, userId: string, enabled: boolean): Promise<LocationSharingView> {
  assertTripOwner(trip, userId);
  if (enabled && trip.status === 'completed') throw new AppError('LOCATION_SHARING_OFF', 'This trip is finished; live location sharing is off');
  const doc = await LocationShare.findOneAndUpdate(
    { tripId: trip._id },
    { $set: { enabled, userId, ...(enabled ? {} : { point: null }) } },
    { upsert: true, returnDocument: 'after' },
  ).exec();
  if (!enabled) announce(trip, { tripId: tripKey(trip), userId, source: 'sharing', enabled: false });
  return view(doc);
}

export async function shareLatest(trip: ITrip, userId: string, input: SharedPointInput): Promise<LocationSharingView> {
  assertTripOwner(trip, userId);
  const capturedAt = new Date(input.capturedAt);
  if (capturedAt.getTime() > nowMs() + MAX_FUTURE_SKEW_MS) throw new AppError('VALIDATION_FAILED', 'capturedAt is in the future', { reason: 'in_future' });
  const current = await LocationShare.findOne({ tripId: trip._id }).exec();
  if (!current?.enabled) throw new AppError('LOCATION_SHARING_OFF', 'Live location sharing is off for this trip');
  if (current.point && current.point.capturedAt.getTime() >= capturedAt.getTime()) return view(current);
  const point = { lat: input.lat, lng: input.lng, accuracyM: input.accuracyM, capturedAt, receivedAt: clockNow() };
  const doc = await LocationShare.findOneAndUpdate({ _id: current._id, enabled: true }, { $set: { point } }, { returnDocument: 'after' }).exec();
  if (!doc?.enabled) throw new AppError('LOCATION_SHARING_OFF', 'Live location sharing is off for this trip');
  announce(trip, { tripId: tripKey(trip), userId, source: 'sharing', enabled: true, lat: input.lat, lng: input.lng, accuracyM: input.accuracyM, capturedAt: capturedAt.toISOString() });
  return view(doc);
}

export async function readSharing(trip: ITrip, viewerId: string): Promise<LocationSharingView> {
  await assertTripMember(trip, viewerId);
  return view(await LocationShare.findOne({ tripId: trip._id }).exec());
}
