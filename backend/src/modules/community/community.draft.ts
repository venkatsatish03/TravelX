import type { CommunityGroup, ItineraryLeg, Season } from '../../shared/contracts/community.js';
import { AppError } from '../../shared/contracts/errors.js';
import { isFixedEvent, isSightseeing, roomsFor, type Journey, type MapPoint, type Stage } from '../../shared/contracts/journey.js';
import { Booking, CircleMember, User, type ITrip } from '../../shared/models.js';
import { haversineKm } from '../../providers/live/distance.js';
import { daysBetween, istDate } from '../../providers/live/ist.js';
import { PHONE_RE } from '../moderation/moderation.service.js';
import { applySelections, type SelectedLeg } from '../sync/sync.service.js';
import { currentJourney } from '../journey/journey.service.js';
import { eventsOf, getLatestPlans, travellerIdsOf, travellersOf, tripKey } from '../trips/trips.service.js';

export const HOME_RADIUS_KM = 1;
const TRAVELLER = 'a fellow traveller';

export interface DraftContent {
  title: string;
  origin: string;
  destination: string;
  durationDays: number;
  season: Season;
  travelStyle: string[];
  group: CommunityGroup;
  transportModes: string[];
  itinerary: ItineraryLeg[];
  costs: { planned: number; actual: null };
}

interface Redactor {
  text(value: string): string;
  point(value: MapPoint | undefined): MapPoint | undefined;
}

const SEASON_BY_MONTH: Season[] = ['winter', 'winter', 'summer', 'summer', 'summer', 'monsoon', 'monsoon', 'monsoon', 'monsoon', 'post_monsoon', 'post_monsoon', 'winter'];

export function seasonOf(date: string): Season {
  return SEASON_BY_MONTH[Number(date.slice(5, 7)) - 1] ?? 'winter';
}

export function groupOf(purpose: string, travellers: number): CommunityGroup {
  if (purpose === 'family') return 'family';
  if (travellers <= 1) return 'solo';
  return travellers === 2 ? 'pair' : 'group';
}

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replacer(terms: string[], by: string): (value: string) => string {
  const unique = [...new Set(terms.map((t) => t.trim()).filter((t) => t.length >= 2))].sort((a, b) => b.length - a.length);
  if (!unique.length) return (value) => value;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${unique.map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
  return (value) => value.replace(re, by);
}

/**
 * Takes out the home area (any point within HOME_RADIUS_KM of home, and its names), booking references, phone numbers,
 * other travellers' and circle members' names, and the trip's event labels and venues (names, and any point within
 * HOME_RADIUS_KM of a venue).
 */
async function redactorFor(trip: ITrip, journey: Journey | null = null): Promise<Redactor> {
  const otherIds = travellerIdsOf(trip).filter((id) => id !== String(trip.ownerId));
  const [users, members, bookings] = await Promise.all([
    User.find({ _id: { $in: otherIds } }, { name: 1 }).exec(),
    CircleMember.find({ tripId: trip._id }, { name: 1 }).exec(),
    Booking.find({ tripId: trip._id, reference: { $type: 'string' } }, { reference: 1 }).exec(),
  ]);
  const home = trip.origin;
  const city = trip.destinations[0]?.city ?? 'the destination';
  const events = eventsOf(trip);
  const fixedStages = (journey?.stages ?? []).filter(isFixedEvent);
  const venuePoints = [...events.map((e) => e.place), ...fixedStages.flatMap((s) => (s.event ? [s.event.place] : []))].filter((p): p is MapPoint => Boolean(p));
  const venues = [...trip.criticalEvents.map((e) => e.location ?? ''), ...events.flatMap((e) => [e.placeText, e.place?.name ?? '']), ...venuePoints.map((p) => p.name)].filter((v) => v.toLowerCase() !== city.toLowerCase());
  const labels = [...trip.criticalEvents.map((e) => e.label), ...events.map((e) => e.label), ...fixedStages.map((s) => s.event?.label ?? '')];
  const steps = [
    replacer(bookings.map((b) => b.reference ?? ''), ''),
    replacer([home.formatted, home.label, home.name].filter((v) => v.toLowerCase() !== home.city.toLowerCase()), home.city),
    replacer(venues, city),
    replacer(labels, ''),
    replacer([...users.map((u) => u.name), ...members.map((m) => m.name)], TRAVELLER),
    (value: string) => value.replace(new RegExp(PHONE_RE.source, 'gi'), ''),
    (value: string) => value.replace(/\s{2,}/g, ' ').trim(),
  ];
  const text = (value: string) => steps.reduce((v, step) => step(v), value);
  return {
    text,
    point: (p) => (!p || haversineKm(home, p) <= HOME_RADIUS_KM || venuePoints.some((v) => haversineKm(v, p) <= HOME_RADIUS_KM) ? undefined : { ...p, name: text(p.name) }),
  };
}

function itineraryLeg(leg: SelectedLeg, redact: Redactor): ItineraryLeg {
  const from = redact.point(leg.from);
  const to = redact.point(leg.to);
  return {
    kind: leg.kind,
    title: redact.text(leg.title),
    subtitle: redact.text(leg.subtitle),
    amount: leg.amount ?? null,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
}

const MODE_KIND: Partial<Record<NonNullable<Stage['mode']>, ItineraryLeg['kind']>> = { train: 'train', flight: 'flight' };
const EXTRA_LABEL = { break: 'Break', detour: 'Detour', wait: 'Wait' } as const;

/** A stage's per-person amount: a stay's room price is shared by the people in the room. */
function perPerson(stage: Stage, travellers: number): number | null {
  if (stage.amount === null) return null;
  return stage.kind === 'stay' ? Math.round((stage.amount * roomsFor(travellers)) / Math.max(travellers, 1)) : stage.amount;
}

/**
 * The journey as itinerary legs: transport (trains and flights by mode, everything else by road), commutes as road,
 * stays, and each stage's extras right after it. Events are left out: fixed events are private (their labels and venues
 * are redacted everywhere), and sightseeing stops have no itinerary kind yet.
 */
export function journeyLegs(journey: Journey, redact: Redactor): ItineraryLeg[] {
  const legs: ItineraryLeg[] = [];
  const point = (key: 'from' | 'to', p: MapPoint | undefined) => {
    const kept = redact.point(p);
    return kept ? { [key]: kept } : {};
  };
  for (const stage of [...journey.stages].sort((a, b) => a.order - b.order)) {
    if (isFixedEvent(stage) || isSightseeing(stage)) continue;
    const kind: ItineraryLeg['kind'] = stage.kind === 'stay' ? 'stay' : (MODE_KIND[stage.mode ?? 'cab'] ?? 'road');
    legs.push({ kind, title: redact.text(stage.title), subtitle: redact.text(stage.subtitle), amount: perPerson(stage, journey.travellers), ...point('from', stage.from), ...point('to', stage.to) });
    for (const extra of stage.extras) {
      legs.push({ kind: 'road', title: redact.text(extra.title), subtitle: `${EXTRA_LABEL[extra.kind]} · ${extra.durationMin} min`, amount: extra.amount, ...point('to', extra.place) });
    }
  }
  return legs;
}

/** The draft from the current journey: its stages and extras, redacted, with the journey's per-person total. */
async function draftFromJourney(trip: ITrip, journey: Journey, destinationCity: string): Promise<DraftContent> {
  const redact = await redactorFor(trip, journey);
  const itinerary = journeyLegs(journey, redact);
  const start = istDate(journey.totals.startAt);
  const end = istDate(journey.totals.endAt);
  return {
    title: `${trip.origin.city} → ${destinationCity}`,
    origin: trip.origin.city,
    destination: destinationCity,
    durationDays: Math.max(1, daysBetween(start, end) + 1),
    season: seasonOf(start),
    travelStyle: [trip.purpose],
    group: groupOf(trip.purpose, travellersOf(trip)),
    transportModes: [...new Set(itinerary.map((l) => l.kind).filter((k) => k !== 'stay'))],
    itinerary,
    costs: { planned: journey.totals.perPerson ?? itinerary.reduce((sum, l) => sum + (l.amount ?? 0), 0), actual: null },
  };
}

/** Builds the draft from the trip's current journey; a trip with no journey yet (older trips) uses its selected plan. */
export async function buildDraft(trip: ITrip): Promise<DraftContent> {
  const destination = trip.destinations[0];
  if (!destination) throw new AppError('VALIDATION_FAILED', 'This trip has no destination to share');
  if (trip.currentJourneyVersion) return draftFromJourney(trip, await currentJourney(trip), destination.city);
  const latest = await getLatestPlans(tripKey(trip));
  const plan = latest.plans.plans.find((p) => p.id === latest.selectedPlanId);
  if (!plan) throw new AppError('INVALID_SELECTION', 'Select a plan before sharing this trip');
  const selected = applySelections(plan, latest.selections, travellersOf(trip));
  const redact = await redactorFor(trip);
  const start = istDate(trip.startDate.toISOString());
  const end = istDate(trip.endDate.toISOString());
  return {
    title: `${trip.origin.city} → ${destination.city}`,
    origin: trip.origin.city,
    destination: destination.city,
    durationDays: Math.max(1, daysBetween(start, end) + 1),
    season: seasonOf(start),
    travelStyle: [trip.purpose],
    group: groupOf(trip.purpose, travellersOf(trip)),
    transportModes: [...new Set(selected.legs.map((l) => l.kind).filter((k) => k !== 'stay'))],
    itinerary: selected.legs.map((leg) => itineraryLeg(leg, redact)),
    costs: { planned: selected.perPersonTotal, actual: null },
  };
}
