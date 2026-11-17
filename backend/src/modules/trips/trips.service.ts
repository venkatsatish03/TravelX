import { isValidObjectId, Types } from 'mongoose';
import { resolvePlace, type Place, type TravelQuery } from '../../providers/index.js';
import { istDate, toIst } from '../../providers/live/ist.js';
import { AppError } from '../../shared/contracts/errors.js';
import { ARRIVAL_ANCHOR_TIME, ARRIVAL_PREFIX, isArrivalAnchor, type MapPoint } from '../../shared/contracts/journey.js';
import { TripPlans } from '../../shared/contracts/plan.js';
import { withPoint } from '../../providers/live/points.js';
import type { SourceItinerary } from '../../shared/contracts/community.js';
import type { TripDraft, TripEvent } from '../../shared/contracts/trip.js';
import { CircleMember, Trip, TripVersion, User, type ITrip } from '../../shared/models.js';
import type { ICriticalEvent, ITripEvent, ITripPlace } from './trips.model.js';
import { preferencesOf } from '../profile/profile.read.js';

export type TripRole = 'traveller' | 'circle';

export interface TripSummary {
  id: string;
  slug: string | null;
  title: string;
  startDate: string;
  status: string;
  role: TripRole;
  /** True when the viewer owns the trip (only the owner can delete it). */
  isOwner: boolean;
  /** False for a draft that never got a journey. */
  hasJourney: boolean;
  destination: string | null;
  completedAt: string | null;
  /** Owner's display name, only on trips the viewer follows (role 'circle'). */
  ownerName?: string | null;
}

/** @deprecated The journey replaces plans; see journey.service.ts. */
export interface LatestPlans {
  version: number;
  plans: TripPlans;
  selectedPlanId: string | null;
  selections: Record<string, number>;
  warnings: string[];
}

export interface CreateTripOptions {
  slug?: string;
  memberIds?: string[];
  clone?: { clonedFrom: { communityTripId: string; version: number; authorId: string }; sourceItinerary: SourceItinerary; cloneKey: string };
  arrivalAnchor?: boolean;
}

export function kindFor(events: { label: string }[]): 'time_critical' | 'leisure' {
  return events.some((e) => !isArrivalAnchor(e.label)) ? 'time_critical' : 'leisure';
}

export function tripKey(trip: ITrip): string {
  return trip.slug ?? String(trip._id);
}

export function travellersOf(trip: ITrip): number {
  return Math.max(trip.travellers ?? 1, 1 + (trip.participants?.length ?? 0));
}

export async function findTrip(idOrSlug: string): Promise<ITrip> {
  const trip = isValidObjectId(idOrSlug) ? await Trip.findById(idOrSlug).exec() : await Trip.findOne({ slug: idOrSlug.toLowerCase() }).exec();
  if (!trip) throw new AppError('TRIP_NOT_FOUND', `No trip '${idOrSlug}'`);
  return trip;
}

export function isTraveller(trip: ITrip, userId: string): boolean {
  return String(trip.ownerId) === userId || trip.participants.some((p) => String(p.userId) === userId);
}

export function travellerIdsOf(trip: ITrip): string[] {
  return [...new Set([String(trip.ownerId), ...trip.participants.map((p) => String(p.userId))])];
}

async function isCircleMember(trip: ITrip, userId: string): Promise<boolean> {
  if (!isValidObjectId(userId)) return false;
  return Boolean(await CircleMember.exists({ tripId: trip._id, userId, inviteStatus: 'accepted' }).exec());
}

export async function tripRoleOf(trip: ITrip, userId: string): Promise<TripRole | null> {
  if (isTraveller(trip, userId)) return 'traveller';
  return (await isCircleMember(trip, userId)) ? 'circle' : null;
}

export async function assertTripMember(trip: ITrip, userId: string): Promise<TripRole> {
  const role = await tripRoleOf(trip, userId);
  if (!role) throw new AppError('NOT_TRIP_MEMBER', 'You are not a member of this trip');
  return role;
}

export async function assertTraveller(trip: ITrip, userId: string): Promise<void> {
  const role = await assertTripMember(trip, userId);
  if (role !== 'traveller') throw new AppError('NOT_TRIP_OWNER', 'Only travellers on this trip can do this');
}

export function placePoint(place: Pick<ITripPlace, 'label' | 'lat' | 'lng'> | null | undefined): MapPoint | undefined {
  if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return undefined;
  return { name: place.label, lat: place.lat, lng: place.lng };
}

export function tripPoints(trip: ITrip): { originPoint?: MapPoint; destinationPoint?: MapPoint } {
  return { ...withPoint('originPoint', placePoint(trip.origin)), ...withPoint('destinationPoint', placePoint(trip.destinations[0])) };
}

export function tripDetail(trip: ITrip) {
  return {
    id: String(trip._id),
    slug: trip.slug ?? null,
    title: trip.title,
    kind: trip.kind,
    purpose: trip.purpose,
    origin: trip.origin,
    destinations: trip.destinations,
    ...tripPoints(trip),
    startDate: trip.startDate.toISOString(),
    endDate: trip.endDate.toISOString(),
    events: eventsOf(trip),
    criticalEvents: trip.criticalEvents,
    currentJourneyVersion: trip.currentJourneyVersion ?? 0,
    travellers: travellersOf(trip),
    budgetPerPerson: trip.budgetPerPerson ?? null,
    currentVersion: trip.currentVersion,
    status: trip.status,
    ownerId: String(trip.ownerId),
    completedAt: trip.status === 'completed' ? trip.completedAt?.toISOString() ?? null : null,
    completedDestinations: trip.status === 'completed' ? (trip.completedDestinations ?? []).map(({ name, lat, lng }) => ({ name, lat, lng })) : [],
    clonedFrom: trip.clonedFrom
      ? { communityTripId: String(trip.clonedFrom.communityTripId), version: trip.clonedFrom.version, authorId: String(trip.clonedFrom.authorId) }
      : null,
  };
}

export async function listTripsForUser(userId: string): Promise<TripSummary[]> {
  if (!isValidObjectId(userId)) return [];
  const circleTripIds = await CircleMember.find({ userId, inviteStatus: 'accepted' }).distinct('tripId').exec();
  const trips = await Trip.find({ $or: [{ ownerId: userId }, { 'participants.userId': userId }, { _id: { $in: circleTripIds } }] })
    .sort({ startDate: 1 })
    .exec();
  const followedOwners = [...new Set(trips.filter((t) => !isTraveller(t, userId)).map((t) => String(t.ownerId)))];
  const owners = followedOwners.length ? await User.find({ _id: { $in: followedOwners } }, { name: 1 }).lean().exec() : [];
  const ownerNames = new Map(owners.map((u) => [String(u._id), u.name?.trim() || null]));
  return trips.map((trip) => ({
    id: String(trip._id),
    slug: trip.slug ?? null,
    title: trip.title,
    startDate: istDate(trip.startDate.toISOString()),
    status: trip.status,
    role: isTraveller(trip, userId) ? 'traveller' : 'circle',
    isOwner: String(trip.ownerId) === userId,
    hasJourney: (trip.currentJourneyVersion ?? 0) > 0,
    destination: trip.destinations[0]?.city || trip.destinations[0]?.label || null,
    completedAt: trip.status === 'completed' ? trip.completedAt?.toISOString() ?? null : null,
    ...(isTraveller(trip, userId) ? {} : { ownerName: ownerNames.get(String(trip.ownerId)) ?? null }),
  }));
}

/** @deprecated The journey replaces plans; see journey.service.ts. */
export async function savePlanVersion(idOrSlug: string, plans: TripPlans, createdBy: string, warnings: string[] = []): Promise<{ version: number }> {
  const trip = await findTrip(idOrSlug);
  const tripPlans = TripPlans.parse({ ...plans, tripId: tripKey(trip) });
  const bumped = await Trip.findOneAndUpdate({ _id: trip._id }, { $inc: { currentVersion: 1 } }, { returnDocument: 'after' }).exec();
  if (!bumped) throw new AppError('TRIP_NOT_FOUND', `No trip '${idOrSlug}'`);
  await TripVersion.create({ tripId: trip._id, version: bumped.currentVersion, tripPlans, createdBy, warnings });
  return { version: bumped.currentVersion };
}

async function latestVersion(idOrSlug: string) {
  const trip = await findTrip(idOrSlug);
  const latest = await TripVersion.findOne({ tripId: trip._id }).sort({ version: -1 }).exec();
  if (!latest) throw new AppError('PLANS_NOT_READY', 'Plans for this trip are not ready yet');
  return { trip, latest };
}

/** @deprecated The journey replaces plans; see journey.service.ts. */
export async function getLatestPlans(idOrSlug: string): Promise<LatestPlans> {
  const { latest } = await latestVersion(idOrSlug);
  return {
    version: latest.version,
    plans: TripPlans.parse(latest.tripPlans),
    selectedPlanId: latest.selectedPlanId ?? null,
    selections: Object.fromEntries(latest.selections ?? new Map()),
    warnings: latest.warnings ?? [],
  };
}

/** @deprecated The journey replaces plans; see journey.service.ts. */
export async function selectPlan(idOrSlug: string, planId: string, selections: Record<string, number>): Promise<{ selectedPlanId: string; total: number; perPersonTotal: number }> {
  const { trip, latest } = await latestVersion(idOrSlug);
  const plans = TripPlans.parse(latest.tripPlans);
  const plan = plans.plans.find((p) => p.id === planId);
  if (!plan) throw new AppError('INVALID_SELECTION', `No plan '${planId}' in the latest version`);

  const problems: string[] = [];
  let perPersonTotal = plan.total;
  for (const [legId, index] of Object.entries(selections)) {
    const leg = plan.legs.find((l) => l.id === legId);
    if (!leg?.options) problems.push(`Leg '${legId}' has no options`);
    else if (!Number.isInteger(index) || index < 0 || index >= leg.options.length) problems.push(`Option ${index} is out of range for leg '${legId}'`);
    else perPersonTotal += (leg.options[index]?.amount ?? 0) - (leg.options[0]?.amount ?? 0);
  }
  if (problems.length) throw new AppError('INVALID_SELECTION', 'Some selections are not valid', { problems });

  latest.selectedPlanId = planId;
  latest.selections = new Map(Object.entries(selections));
  await latest.save();
  return { selectedPlanId: planId, perPersonTotal, total: perPersonTotal * travellersOf(trip) };
}

function toTripPlace(label: string, place: Place): ITripPlace {
  return { label, ...place };
}

function endOfDay(date: string): Date {
  return new Date(`${date}T23:59:59+05:30`);
}

export async function originFor(origin: string | undefined, ownerId: string): Promise<string> {
  if (origin) return origin;
  const home = (await preferencesOf(ownerId)).homeCity;
  if (!home) throw new AppError('VALIDATION_FAILED', 'Send an origin, or set a home city in your preferences', { field: 'origin', reason: 'no_home_city' });
  return home.name;
}

function eventId(): string {
  return `ev_${new Types.ObjectId().toHexString()}`;
}

function byTime<T extends { at: Date }>(events: T[]): T[] {
  return [...events].sort((a, b) => a.at.getTime() - b.at.getTime());
}

async function eventsFor(draft: TripDraft, destination: ITripPlace, arrivalAnchor: boolean): Promise<ITripEvent[]> {
  if (draft.events?.length) {
    const places = await Promise.all(draft.events.map((event, i) => resolvePlace(event.placeText, `events.${i}.placeText`)));
    return byTime(
      draft.events.map((event, i) => {
        const place = places[i]!;
        return { id: eventId(), label: event.label, at: new Date(event.at), place: { name: place.name, lat: place.lat, lng: place.lng }, placeText: event.placeText };
      }),
    );
  }
  const place = placePoint(destination)!;
  if (!draft.deadline && arrivalAnchor) {
    return [{ id: eventId(), label: `${ARRIVAL_PREFIX} in ${destination.city}`, at: new Date(`${draft.startDate}T${ARRIVAL_ANCHOR_TIME}:00+05:30`), place, placeText: draft.destination }];
  }
  if (!draft.deadline) return [];
  return [{ id: eventId(), label: draft.deadlineLabel ?? 'Deadline', at: new Date(draft.deadline), place, placeText: draft.destination }];
}

function criticalEventOf(event: ITripEvent, location: string): ICriticalEvent {
  return { label: event.label, date: event.at, location, mustArriveBefore: event.at };
}

export function eventsOf(trip: ITrip): TripEvent[] {
  if (trip.events?.length) {
    return byTime(trip.events).map((e) => ({ id: e.id, label: e.label, at: toIst(e.at), place: { name: e.place.name, lat: e.place.lat, lng: e.place.lng }, placeText: e.placeText }));
  }
  const fallback = placePoint(trip.destinations[0]) ?? placePoint(trip.origin);
  if (!fallback) return [];
  return byTime((trip.criticalEvents ?? []).map((e, i) => ({ e, i, at: e.mustArriveBefore ?? e.date }))).map(({ e, i, at }) => ({
    id: `ev_legacy_${i}`,
    label: e.label,
    at: toIst(at),
    place: fallback,
    placeText: e.location ?? fallback.name,
  }));
}

export async function createTrip(draft: TripDraft, ownerId: string, options: CreateTripOptions = {}): Promise<{ id: string; tripId: string }> {
  const [origin, destination] = await Promise.all([resolvePlace(draft.origin, 'origin'), resolvePlace(draft.destination, 'destination')]);
  const destinationPlace = toTripPlace(draft.destination, destination);
  const events = await eventsFor(draft, destinationPlace, options.arrivalAnchor ?? false);
  const fromDeadline = !draft.events?.length;
  const trip = await Trip.create({
    ...(options.slug ? { slug: options.slug } : {}),
    ownerId,
    participants: (options.memberIds ?? []).map((userId) => ({ userId, role: 'traveler' })),
    travellers: Math.max(draft.travellers, 1 + (options.memberIds?.length ?? 0)),
    purpose: draft.purpose,
    kind: kindFor(events),
    title: draft.title ?? `${origin.city} → ${destination.city}`,
    origin: toTripPlace(draft.origin, origin),
    destinations: [destinationPlace],
    startDate: new Date(`${draft.startDate}T00:00:00+05:30`),
    endDate: endOfDay(draft.endDate ?? draft.startDate),
    events,
    criticalEvents: events.filter((e) => !isArrivalAnchor(e.label)).map((event) => criticalEventOf(event, fromDeadline ? destination.city : event.placeText)),
    status: 'planning',
    currency: 'INR',
    ...(draft.budgetPerPerson ? { budgetPerPerson: draft.budgetPerPerson } : {}),
    ...(options.clone ? { clonedFrom: options.clone.clonedFrom, sourceItinerary: options.clone.sourceItinerary, cloneKey: options.clone.cloneKey } : {}),
  });
  const id = String(trip._id);
  return { id, tripId: trip.slug ?? id };
}

export function tripPlace(place: ITripPlace): Place {
  return { name: place.name, formatted: place.formatted, lat: place.lat, lng: place.lng, city: place.city, district: place.district, state: place.state, placeId: place.placeId };
}

export function tripDeadline(trip: ITrip): string | null {
  return eventsOf(trip).find((e) => !isArrivalAnchor(e.label))?.at ?? null;
}

export function travelQueryFor(trip: ITrip): TravelQuery {
  const destination = trip.destinations[0];
  if (!destination) throw new AppError('VALIDATION_FAILED', 'Trip has no destination', { field: 'destination' });
  return {
    origin: tripPlace(trip.origin),
    destination: tripPlace(destination),
    date: istDate(trip.startDate.toISOString()),
    deadline: tripDeadline(trip),
    travellers: travellersOf(trip),
  };
}
