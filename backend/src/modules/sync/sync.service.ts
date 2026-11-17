import { createHash } from 'node:crypto';
import { AppError } from '../../shared/contracts/errors.js';
import type { Leg, Plan } from '../../shared/contracts/plan.js';
import { stableStringify } from '../../shared/stable-json.js';
import type { Journey } from '../../shared/contracts/journey.js';
import { bookingsForCircle, bookingsForTrip, type BookingView, type CircleBookingView } from '../booking/booking.service.js';
import { bookableKind } from '../booking/booking.stages.js';
import { currentJourneyWithStatus, journeyFor, type JourneyView } from '../journey/journey.service.js';
import { listCheckIns } from '../checkins/checkins.service.js';
import { listCircle, travellerContacts, visibleMembers } from '../circle/circle.service.js';
import type { ITrip } from '../trips/trips.model.js';
import { assertTripMember, getLatestPlans, travellersOf, tripDetail, tripKey, type LatestPlans, type TripRole } from '../trips/trips.service.js';
import { now as clockNow } from '../../shared/clock.js';

export const BUNDLE_CHECKINS = 20;
const BOOKABLE = new Set<Leg['kind']>(['train', 'flight', 'stay']);

export interface SelectedLeg extends Leg {
  selectedOption: number | null;
}

export interface SelectedPlan extends Omit<Plan, 'legs'> {
  legs: SelectedLeg[];
  perPersonTotal: number;
  groupTotal: number;
}

export interface Readiness {
  hasPlan: boolean;
  hasBookingRefs: boolean;
  hasCircle: boolean;
  missing: string[];
}

async function latestOrNull(trip: ITrip): Promise<LatestPlans | null> {
  try {
    return await getLatestPlans(tripKey(trip));
  } catch (err) {
    if (err instanceof AppError && err.code === 'PLANS_NOT_READY') return null;
    throw err;
  }
}

export function applySelections(plan: Plan, selections: Record<string, number>, travellers: number): SelectedPlan {
  let perPersonTotal = plan.total;
  const legs = plan.legs.map((leg): SelectedLeg => {
    const index = selections[leg.id];
    const option = index === undefined ? undefined : leg.options?.[index];
    if (index === undefined || !option) return { ...leg, selectedOption: leg.options?.length ? 0 : null };
    perPersonTotal += option.amount - (leg.options?.[0]?.amount ?? 0);
    return { ...leg, amount: option.amount, selectedOption: index };
  });
  return { ...plan, legs, perPersonTotal, groupTotal: perPersonTotal * travellers };
}

/** Bookable ids still without a confirmed reference: the journey's train, flight and stay stages, else the selected plan's legs. */
function unbookedIds(journey: Journey | null, plan: SelectedPlan | null, bookings: BookingView[]): string[] {
  const confirmed = new Set(bookings.filter((b) => b.status === 'confirmed' && b.reference).map((b) => b.legId));
  if (journey) return journey.stages.filter((s) => bookableKind(s) && s.amount !== null && !confirmed.has(s.id)).map((s) => s.id);
  return (plan?.legs ?? []).filter((l) => BOOKABLE.has(l.kind) && !confirmed.has(l.id)).map((l) => l.id);
}

function readiness(journey: Journey | null, plan: SelectedPlan | null, bookings: BookingView[], circleSize: number, showBookingRefs: boolean): Readiness {
  const missing: string[] = [];
  const hasPlan = Boolean(journey ?? plan);
  if (!hasPlan) missing.push('plan');
  const unbooked = unbookedIds(journey, plan, bookings);
  if (showBookingRefs) for (const id of unbooked) missing.push(`booking_ref:${id}`);
  if (!circleSize) missing.push('circle');
  return { hasPlan, hasBookingRefs: hasPlan && unbooked.length === 0, hasCircle: circleSize > 0, missing };
}

async function journeyOrNull(trip: ITrip, role: TripRole): Promise<{ journey: Journey; view: JourneyView } | null> {
  try {
    const { journey, statuses, booked } = await currentJourneyWithStatus(trip);
    return { journey, view: journeyFor(journey, role, statuses, booked) };
  } catch (err) {
    if (err instanceof AppError && err.code === 'JOURNEY_NOT_READY') return null;
    throw err;
  }
}

/** Each stage's booking: the newest one still standing (handoff or confirmed), else the newest. Approvals-flow bookings are left out. */
export function byStage<T extends { stageId: string | null; status: string }>(bookings: T[]): Record<string, T> {
  const out: Record<string, T> = {};
  for (const b of bookings) {
    if (!b.stageId) continue;
    const kept = out[b.stageId];
    const standing = (x: T) => x.status === 'handoff' || x.status === 'confirmed';
    if (!kept || standing(b) || !standing(kept)) out[b.stageId] = b;
  }
  return out;
}

function withoutHandoffLinks(plan: SelectedPlan): SelectedPlan {
  return { ...plan, legs: plan.legs.map(({ handoffUrl: _handoffUrl, ...leg }) => leg) };
}

export function etagOf(content: unknown): string {
  return `"${createHash('sha256').update(stableStringify(content)).digest('base64url')}"`;
}

export function matchesEtag(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(',').some((tag) => {
    const t = tag.trim();
    return t === '*' || t.replace(/^W\//, '') === etag;
  });
}

export async function offlineBundle(trip: ITrip, viewerId: string): Promise<{ etag: string; bundle: Record<string, unknown> }> {
  const role = await assertTripMember(trip, viewerId);
  const isTraveller = role === 'traveller';
  const [current, latest, bookings, circle, checkIns, travellers] = await Promise.all([
    journeyOrNull(trip, role),
    latestOrNull(trip),
    bookingsForTrip(String(trip._id)),
    listCircle(trip),
    listCheckIns(trip, viewerId, BUNDLE_CHECKINS),
    travellerContacts(trip),
  ]);
  const plan = latest?.plans.plans.find((p) => p.id === latest.selectedPlanId);
  const fullPlan = plan && latest ? applySelections(plan, latest.selections, travellersOf(trip)) : null;
  const selectedPlan = fullPlan && !isTraveller ? withoutHandoffLinks(fullPlan) : fullPlan;
  const accepted = circle.filter((m) => m.inviteStatus === 'accepted');
  const visibleBookings: BookingView[] | CircleBookingView[] = isTraveller ? bookings : await bookingsForCircle(String(trip._id));
  const content = JSON.parse(
    JSON.stringify({
      version: latest?.version ?? trip.currentVersion,
      trip: tripDetail(trip),
      journey: current?.view ?? null,
      selectedPlan,
      bookings: visibleBookings,
      bookingsByStage: byStage<BookingView | CircleBookingView>(visibleBookings),
      circle: visibleMembers(
        circle.map(({ id, name, phone, role: memberRole, inviteStatus, canSeeLocation, userId }) => ({ id, name, phone, role: memberRole, inviteStatus, canSeeLocation, userId })),
        viewerId,
        role,
      ),
      travellers,
      checkIns,
      readiness: readiness(current?.journey ?? null, fullPlan, bookings, accepted.length, isTraveller),
    }),
  ) as Record<string, unknown>;
  const etag = etagOf(content);
  return { etag, bundle: { ...content, generatedAt: clockNow().toISOString() } };
}
