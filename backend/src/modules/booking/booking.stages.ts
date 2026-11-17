import { istDate } from '../../providers/live/ist.js';
import { capabilityFor, webUrl } from '../../providers/registry.js';
import { AppError } from '../../shared/contracts/errors.js';
import { roomsFor, type Stage } from '../../shared/contracts/journey.js';
import { now as clockNow } from '../../shared/clock.js';
import type { BookableKind } from '../approvals/approvals.model.js';
import { currentJourney } from '../journey/journey.service.js';
import type { ITrip } from '../trips/trips.model.js';
import { assertTraveller, findTrip, travellersOf, travelQueryFor } from '../trips/trips.service.js';
import { Booking, type IBooking } from './booking.model.js';
import { announceBooking, bookingView, confirmWithReference, isDuplicateKey, type BookingView } from './booking.service.js';

/** Statuses that still stand for the stage: a new booking for the same stage returns this one instead. */
const ACTIVE = ['handoff', 'confirmed'] as const;

function stageOf(stages: Stage[], stageId: string, version: number): Stage {
  const stage = stages.find((s) => s.id === stageId);
  if (!stage) throw new AppError('STAGE_NOT_FOUND', `No stage '${stageId}' in journey version ${version}`);
  return stage;
}

/** Trains and flights (transport stages) and stays can be booked. Commutes, buses and events can't. */
export function bookableKind(stage: Stage): BookableKind | null {
  if (stage.kind === 'stay') return 'stay';
  if (stage.kind === 'transport' && (stage.mode === 'train' || stage.mode === 'flight')) return stage.mode;
  return null;
}

function notBookable(stage: Stage, why: string): AppError {
  return new AppError('INVALID_SELECTION', `Stage '${stage.id}' can't be booked: ${why}`, { stageId: stage.id, kind: stage.kind, ...(stage.mode ? { mode: stage.mode } : {}) });
}

/**
 * The handoff link, by the same rules as the approvals flow: a train goes to the IRCTC search, a flight to a Google
 * Flights search for the stage's route and date, and a stay to the hotel's own web link from SerpApi (carried on the
 * stage as handoffUrl), or none.
 */
export function stageHandoffUrl(trip: ITrip, stage: Stage, kind: BookableKind): string | null {
  if (kind === 'stay') return webUrl(stage.handoffUrl);
  const query = travelQueryFor(trip);
  return capabilityFor(kind).deepLink({ from: stage.from?.name ?? query.origin.city, to: stage.to?.name ?? query.destination.city, date: istDate(stage.startAt) });
}

/** The group amount: a train or flight fare × travellers, a stay's room price × rooms. */
export function stageBookingAmount(stage: Stage, kind: BookableKind, travellers: number): number {
  return (stage.amount ?? 0) * (kind === 'stay' ? roomsFor(travellers) : Math.max(travellers, 1));
}

async function keyed(userId: string, idempotencyKey: string, trip: ITrip, stageId: string): Promise<IBooking | null> {
  const existing = await Booking.findOne({ userId, idempotencyKey }).exec();
  if (!existing) return null;
  if (existing.approvalId || String(existing.tripId) !== String(trip._id) || existing.legId !== stageId) {
    throw new AppError('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used for a different booking');
  }
  return existing;
}

/**
 * Starts a booking for a transport or stay stage of the current journey: status 'handoff' with the provider link.
 * The same Idempotency-Key gives the same booking; a stage that already has a standing booking for the same title
 * returns that one. Emits booking.updated.
 */
export async function createStageBooking(userId: string, idempotencyKey: string, tripId: string, stageId: string): Promise<{ booking: BookingView; created: boolean }> {
  const trip = await findTrip(tripId);
  await assertTraveller(trip, userId);
  const repeated = await keyed(userId, idempotencyKey, trip, stageId);
  if (repeated) return { booking: bookingView(repeated), created: false };

  const journey = await currentJourney(trip);
  const stage = stageOf(journey.stages, stageId, journey.version);
  const kind = bookableKind(stage);
  if (!kind) throw notBookable(stage, 'only train and flight stages and stays can be booked');
  if (stage.amount === null) throw notBookable(stage, 'it has no price yet');

  const standing = await Booking.findOne({ tripId: trip._id, approvalId: null, legId: stage.id, title: stage.title, status: { $in: ACTIVE } }).sort({ createdAt: -1 }).exec();
  if (standing) return { booking: bookingView(standing), created: false };

  try {
    const booking = await Booking.create({
      tripId: trip._id,
      userId,
      approvalId: null,
      legId: stage.id,
      journeyVersion: journey.version,
      kind,
      title: stage.title,
      provider: capabilityFor(kind).provider,
      status: 'handoff',
      handoffUrl: stageHandoffUrl(trip, stage, kind),
      amount: stageBookingAmount(stage, kind, travellersOf(trip)),
      idempotencyKey,
      history: [{ at: clockNow(), status: 'handoff' }],
    });
    const view = bookingView(booking);
    await announceBooking(trip, view);
    return { booking: view, created: true };
  } catch (err) {
    if (!isDuplicateKey(err)) throw err;
    const raced = await keyed(userId, idempotencyKey, trip, stageId);
    if (!raced) throw err;
    return { booking: bookingView(raced), created: false };
  }
}

/**
 * Confirms the stage's standing booking with the provider's reference (PNR, booking id). Any traveller on the trip may
 * add it. A confirmed booking locks the stage for replans and heals. Emits booking.updated.
 */
export async function setStageReference(userId: string, tripId: string, stageId: string, reference: string): Promise<BookingView> {
  const trip = await findTrip(tripId);
  await assertTraveller(trip, userId);
  const booking = await Booking.findOne({ tripId: trip._id, approvalId: null, legId: stageId, status: { $in: ACTIVE } }).sort({ createdAt: -1 }).exec();
  if (!booking) throw new AppError('NOT_FOUND', `Stage '${stageId}' has no booking; start one first`, { stageId });
  return confirmWithReference(trip, booking, reference);
}
