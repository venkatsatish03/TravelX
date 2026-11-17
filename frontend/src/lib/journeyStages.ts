import type { JourneyStage } from '../api/types';
import type { StageBooking } from '../store/journey';

export const sortStages = (stages: JourneyStage[]) => [...stages].sort((a, b) => a.order - b.order);

export const isSightseeing = (stage: JourneyStage) => stage.kind === 'event' && stage.event?.kind === 'sightseeing';

export const isFixedEvent = (stage: JourneyStage) => stage.kind === 'event' && !isSightseeing(stage);

export const isBoardable = (stage: JourneyStage) =>
  stage.kind === 'transport' && (stage.mode === 'train' || stage.mode === 'flight');

export const isBookable = (stage: JourneyStage) =>
  stage.amount != null && (stage.kind === 'stay' || (stage.kind === 'transport' && (stage.mode === 'train' || stage.mode === 'flight')));

export const pickerMode = (stage: JourneyStage): 'train' | 'flight' | null =>
  stage.kind === 'transport' && (stage.mode === 'train' || stage.mode === 'flight') ? stage.mode : null;

export const isBooked = (booking: StageBooking | undefined) => booking?.status === 'confirmed';

export function canChange(stage: JourneyStage, booking?: StageBooking) {
  if (isFixedEvent(stage) || isBooked(booking)) return false;
  if (stage.status === 'on_board' || stage.status === 'done') return false;
  return isSightseeing(stage) || !stage.locked;
}

export function nextBoardableId(stages: JourneyStage[]): string | null {
  if (stages.some((s) => s.status === 'on_board')) return null;
  return stages.find((s) => isBoardable(s) && (s.status ?? 'planned') === 'planned')?.id ?? null;
}

export const vehicleOf = (stage: JourneyStage) => (stage.mode === 'flight' ? 'flight' : 'train');

export const bookingRefLabel = (stage: JourneyStage) => (stage.kind === 'stay' ? 'Ref' : 'PNR');

export const bookLabel = (stage: JourneyStage) =>
  stage.kind === 'stay' ? 'Book hotel ↗' : stage.mode === 'flight' ? 'Book flight ↗' : 'Book train ↗';

export function bookingSummary(stages: JourneyStage[], bookings: Record<string, StageBooking>) {
  const bookable = stages.filter(isBookable);
  return { booked: bookable.filter((s) => isBooked(bookings[s.id])).length, total: bookable.length };
}

/** The backend's `alternativesAvailable` decides; older backends don't send it, and then commutes get none. */
export const canFindAlternative = (stage: JourneyStage) =>
  stage.alternativesAvailable === undefined ? stage.kind !== 'commute' : stage.alternativesAvailable;

/** A commute the traveller handles themselves ("I'll get there my own way"). */
export const isOwnWay = (stage: JourneyStage) => stage.ownWay === true || stage.mode === 'own';

const FREE_DAY = /\b(\d{4}-\d{2}-\d{2})\b.*\bleft free\b|no sightseeing stop .*?\bfits into (\d{4}-\d{2}-\d{2})/i;
const PLANNER_NOTE = /left free|no sightseeing stop|fits into \d{4}-\d{2}-\d{2}/i;

/** Warnings worth showing the traveller: planner notes about empty days are shown as free-day rows instead. */
export const userWarnings = (warnings: string[]) => warnings.filter((w) => !PLANNER_NOTE.test(w));

const localKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const dayKey = (iso: string) => localKey(new Date(iso));

/** Free days as YYYY-MM-DD, from `journey.freeDays` when the backend sends it, else from the planner's warnings. */
export function freeDays(freeDaysField: (string | { date: string })[] | undefined, warnings: string[]): string[] {
  const days = new Set<string>();
  for (const d of freeDaysField ?? []) {
    const raw = typeof d === 'string' ? d : d?.date;
    if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw)) days.add(raw.slice(0, 10));
  }
  for (const w of warnings) {
    const m = FREE_DAY.exec(w);
    const day = m?.[1] ?? m?.[2];
    if (day) days.add(day);
  }
  return [...days].sort();
}

export type TimelineItem = { type: 'stage'; stage: JourneyStage; day: string } | { type: 'free'; day: string };

/** Stages in order with a free-day row placed after the last stage of its day (or between days). */
export function timelineItems(stages: JourneyStage[], free: string[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const queue = [...free];
  const flushBefore = (day: string | null) => {
    while (queue.length && (day === null || queue[0]! < day)) items.push({ type: 'free', day: queue.shift()! });
  };
  stages.forEach((stage, i) => {
    const day = dayKey(stage.startAt);
    flushBefore(day);
    items.push({ type: 'stage', stage, day });
    const next = stages[i + 1];
    if (!next || dayKey(next.startAt) !== day) {
      while (queue.length && queue[0] === day) items.push({ type: 'free', day: queue.shift()! });
    }
  });
  flushBefore(null);
  return items;
}

/** Local-noon ISO for a YYYY-MM-DD key, so dayOf() labels it right. */
export const dayIso = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y!, m! - 1, d!, 12).toISOString();
};
