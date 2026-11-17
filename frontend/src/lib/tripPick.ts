import type { TripListItem } from '../api/client';
import type { Journey } from '../api/types';

export type TripPlan = { ready: true; startAt: string; endAt: string; today: boolean; destination: string | null } | { ready: false };
export type TripPlans = Record<string, TripPlan | undefined>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DEFAULT_TITLES = ['new trip', 'untitled trip', 'trip'];

export function hasStageToday(journey: Pick<Journey, 'stages'>, now = new Date()): boolean {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = start + 24 * 60 * 60 * 1000;
  return journey.stages.some((s) => Date.parse(s.startAt) < end && Date.parse(s.endAt) >= start);
}

export function destinationOf(journey: Pick<Journey, 'stages'>): string | null {
  const stages = [...journey.stages].sort((a, b) => a.order - b.order);
  const fixed = stages.find((s) => s.kind === 'event' && s.event && s.event.kind !== 'sightseeing');
  return fixed?.event?.place.name ?? stages.filter((s) => s.to).at(-1)?.to?.name ?? null;
}

export function planOf(journey: Journey, now = new Date()): TripPlan {
  return { ready: true, startAt: journey.totals.startAt, endAt: journey.totals.endAt, today: hasStageToday(journey, now), destination: destinationOf(journey) };
}

export const isDraft = (trip: TripListItem, plans: TripPlans) => plans[trip.id]?.ready === false;

const shortDay = (iso: string) => {
  const d = new Date(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

export function tripName(trip: Pick<TripListItem, 'id' | 'title' | 'startDate'>, plan: TripPlan | undefined): string {
  const title = trip.title?.trim() ?? '';
  if (title && !DEFAULT_TITLES.includes(title.toLowerCase())) return title;
  if (plan?.ready && plan.destination) return `${plan.destination} · ${shortDay(plan.startAt)}`;
  if (plan && !plan.ready) return 'Draft, not planned';
  return title || 'Trip';
}

export function bestTrip(trips: TripListItem[], plans: TripPlans, now = Date.now()): TripListItem | null {
  const planned = trips.flatMap((t) => {
    const p = plans[t.id];
    return p?.ready ? [{ t, p }] : [];
  });
  const today = planned.filter((x) => x.p.today).sort((a, b) => Date.parse(a.p.startAt) - Date.parse(b.p.startAt))[0];
  if (today) return today.t;
  const upcoming = planned.filter((x) => Date.parse(x.p.endAt) > now).sort((a, b) => Date.parse(a.p.startAt) - Date.parse(b.p.startAt))[0];
  if (upcoming) return upcoming.t;
  const recent = planned.sort((a, b) => Date.parse(b.p.endAt) - Date.parse(a.p.endAt))[0];
  if (recent) return recent.t;
  return trips.find((t) => plans[t.id] === undefined) ?? null;
}
