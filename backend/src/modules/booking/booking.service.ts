import { isValidObjectId } from 'mongoose';
import { AppError } from '../../shared/contracts/errors.js';
import type { BookingStatus } from '../../shared/contracts/tools.js';
import { emitToUser } from '../../shared/sockets.js';
import { capabilityFor } from '../../providers/registry.js';
import { Approval } from '../approvals/approvals.model.js';
import { ownApproval } from '../approvals/approvals.service.js';
import { CircleMember } from '../circle/circle.model.js';
import type { ITrip } from '../trips/trips.model.js';
import { assertTraveller, assertTripMember, findTrip, travelQueryFor, travellerIdsOf, tripKey } from '../trips/trips.service.js';
import { Booking, type IBooking } from './booking.model.js';
import type { CreateBookingBody } from './booking.schemas.js';
import { now as clockNow } from '../../shared/clock.js';

/** What a traveller sees. `stageId` is null for a booking made through the deprecated approvals flow. */
export interface BookingView extends BookingStatus {
  stageId: string | null;
  journeyVersion: number | null;
  title: string | null;
}

/** What a circle member sees: no amounts, links or references. */
export interface CircleBookingView {
  stageId: string | null;
  kind: BookingStatus['kind'];
  title: string;
  status: BookingStatus['status'];
}

export function stageIdOf(booking: Pick<IBooking, 'approvalId' | 'legId'>): string | null {
  return booking.approvalId ? null : booking.legId;
}

export function bookingView(booking: IBooking): BookingView {
  return {
    id: String(booking._id),
    stageId: stageIdOf(booking),
    legId: booking.legId,
    journeyVersion: booking.journeyVersion ?? null,
    kind: booking.kind,
    title: booking.title ?? null,
    provider: booking.provider,
    status: booking.status,
    handoffUrl: booking.handoffUrl ?? null,
    reference: booking.reference ?? null,
    amount: booking.amount,
  };
}

export function isDuplicateKey(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}

function sameRequest(booking: IBooking, body: CreateBookingBody): boolean {
  return String(booking.approvalId) === body.approvalId && booking.legId === body.legId;
}

async function replay(userId: string, idempotencyKey: string, body: CreateBookingBody): Promise<IBooking | null> {
  const existing = await Booking.findOne({ userId, idempotencyKey }).exec();
  if (!existing) return null;
  if (!sameRequest(existing, body)) throw new AppError('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used for a different booking');
  return existing;
}

/** Deprecated: books a leg of a confirmed approval. The app books journey stages instead (booking.stages.ts). */
export async function createBooking(userId: string, idempotencyKey: string, body: CreateBookingBody): Promise<{ booking: BookingView; created: boolean }> {
  const repeated = await replay(userId, idempotencyKey, body);
  if (repeated) return { booking: bookingView(repeated), created: false };
  const approval = await ownApproval(userId, body.approvalId);
  const trip = await findTrip(String(approval.tripId));
  await assertTraveller(trip, userId);
  if (approval.status !== 'confirmed') throw new AppError('APPROVAL_NOT_CONFIRMED', `Approval is ${approval.status}`, { status: approval.status });
  const item = approval.items.find((i) => i.legId === body.legId);
  if (!item) throw new AppError('INVALID_SELECTION', `Leg '${body.legId}' is not in this approval`);
  const sameLeg = await Booking.findOne({ approvalId: approval._id, legId: item.legId, status: { $ne: 'cancelled' } }).exec();
  if (sameLeg) return { booking: bookingView(sameLeg), created: false };
  const query = travelQueryFor(trip);
  const handoffUrl = item.handoffUrl ?? capabilityFor(item.kind).deepLink({ from: query.origin.city, to: query.destination.city, date: query.date });
  try {
    const booking = await Booking.create({
      tripId: approval.tripId,
      userId,
      approvalId: approval._id,
      legId: item.legId,
      kind: item.kind,
      title: item.title,
      provider: item.provider,
      status: 'handoff',
      handoffUrl,
      amount: item.amount,
      idempotencyKey,
      history: [{ at: clockNow(), status: 'handoff' }],
    });
    const view = bookingView(booking);
    await announceBooking(trip, view);
    return { booking: view, created: true };
  } catch (err) {
    if (!isDuplicateKey(err)) throw err;
    const raced = await replay(userId, idempotencyKey, body);
    if (!raced) throw err;
    return { booking: bookingView(raced), created: false };
  }
}

/** Stores the provider's reference (PNR, booking id) and confirms the booking. Emits booking.updated. */
export async function confirmWithReference(trip: ITrip, booking: IBooking, reference: string): Promise<BookingView> {
  if (booking.status === 'confirmed' && booking.reference === reference) return bookingView(booking);
  if (booking.status === 'cancelled' || booking.status === 'failed') {
    throw new AppError('VALIDATION_FAILED', `A ${booking.status} booking cannot take a reference`, { status: booking.status });
  }
  booking.reference = reference;
  booking.status = 'confirmed';
  booking.history.push({ at: clockNow(), status: 'confirmed', reference });
  await booking.save();
  const view = bookingView(booking);
  await announceBooking(trip, view);
  return view;
}

/** Deprecated: the reference for an approvals-flow booking, by booking id. */
export async function setReference(userId: string, id: string, reference: string): Promise<BookingView> {
  const booking = isValidObjectId(id) ? await Booking.findById(id).exec() : null;
  if (!booking || String(booking.userId) !== userId) throw new AppError('NOT_FOUND', `No booking '${id}'`);
  const trip = await findTrip(String(booking.tripId));
  await assertTraveller(trip, userId);
  return confirmWithReference(trip, booking, reference);
}

export async function bookingsForTrip(tripObjectId: string): Promise<BookingView[]> {
  const bookings = await Booking.find({ tripId: tripObjectId }).sort({ createdAt: 1 }).exec();
  return bookings.map(bookingView);
}

/**
 * booking.updated: travellers get `{ bookingId, tripId, stageId, legId, status, reference }`; accepted circle members get
 * the same without `reference`.
 */
export async function announceBooking(trip: ITrip, view: BookingView): Promise<void> {
  const key = tripKey(trip);
  const reduced = { bookingId: view.id, tripId: key, stageId: view.stageId, legId: view.legId, status: view.status };
  const travellers = travellerIdsOf(trip);
  for (const userId of travellers) emitToUser(userId, 'booking.updated', { ...reduced, reference: view.reference });
  const circle = await CircleMember.find({ tripId: trip._id, inviteStatus: 'accepted', userId: { $nin: [null, ...travellers] } }, { userId: 1 }).exec();
  for (const m of circle) emitToUser(String(m.userId), 'booking.updated', reduced);
}

export async function bookingsForCircle(tripObjectId: string): Promise<CircleBookingView[]> {
  const bookings = await Booking.find({ tripId: tripObjectId }).sort({ createdAt: 1 }).exec();
  const approvalIds = [...new Set(bookings.flatMap((b) => (b.approvalId ? [String(b.approvalId)] : [])))];
  const approvals = approvalIds.length ? await Approval.find({ _id: { $in: approvalIds } }, { items: 1 }).exec() : [];
  const titles = new Map(approvals.flatMap((a) => a.items.map((i) => [`${String(a._id)}\n${i.legId}`, i.title] as const)));
  return bookings.map((b) => ({
    stageId: stageIdOf(b),
    kind: b.kind,
    title: b.title ?? titles.get(`${String(b.approvalId)}\n${b.legId}`) ?? b.provider,
    status: b.status,
  }));
}

export async function bookingsFor(trip: ITrip, viewerId: string): Promise<BookingView[] | CircleBookingView[]> {
  const role = await assertTripMember(trip, viewerId);
  return role === 'traveller' ? bookingsForTrip(String(trip._id)) : bookingsForCircle(String(trip._id));
}
