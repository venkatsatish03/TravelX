import { z } from 'zod';
import type { TripEvent } from './trip.js';

const Iso = z.string().datetime({ offset: true });
const Rupees = z.number().int().nonnegative();
const Minutes = z.number().int().nonnegative();

export const MapPoint = z.object({
  name: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type MapPoint = z.infer<typeof MapPoint>;

export const Extra = z.object({
  id: z.string().min(1),
  kind: z.enum(['break', 'detour', 'wait']),
  title: z.string(),
  place: MapPoint.optional(),
  startAt: Iso.optional(),
  durationMin: Minutes,
  amount: Rupees.nullable(),
  valueState: z.enum(['estimate', 'unknown']),
});
export type Extra = z.infer<typeof Extra>;

export const StageKind = z.enum(['event', 'transport', 'commute', 'stay']);
export type StageKind = z.infer<typeof StageKind>;

export const StageMode = z.enum(['train', 'flight', 'bus', 'cab', 'auto', 'metro', 'walk']);
export type StageMode = z.infer<typeof StageMode>;

/** A stage's live status. Missing means planned. on_board and done stages come back unchanged from every replan. */
export const StageStatus = z.enum(['planned', 'on_board', 'done', 'took_other']);
export type StageStatus = z.infer<typeof StageStatus>;

/**
 * 'fixed' (the default): one of the trip's events or an "Arrive at" anchor. Always locked; replans freeze up to the last one.
 * 'sightseeing': a stop the planner added. Not locked: it can be removed or replaced, and replans and heals don't freeze around it.
 */
export const StageEventKind = z.enum(['fixed', 'sightseeing']);
export type StageEventKind = z.infer<typeof StageEventKind>;

export const StageEvent = z.object({ label: z.string(), at: Iso, place: MapPoint, kind: StageEventKind.default('fixed') });
export type StageEvent = z.infer<typeof StageEvent>;

export const StageAlternativeCategory = z.enum([
  'best',
  'cheapest',
  'fastest',
  'recommended',
  'comfort',
  'budget',
  'mid',
  'direct',
]);
export type StageAlternativeCategory = z.infer<typeof StageAlternativeCategory>;

export const StageAlternative = z.object({
  id: z.string().min(1),
  title: z.string(),
  subtitle: z.string().optional(),
  mode: StageMode.optional(),
  amount: Rupees.nullable(),
  valueState: z.enum(['quote', 'estimate', 'unknown']).default('quote'),
  startAt: Iso.optional(),
  endAt: Iso.optional(),
  durationMin: Minutes.optional(),
  handoffUrl: z.string().url().optional(),
  source: z.object({ name: z.string(), retrievedAt: z.string() }).optional(),
  category: StageAlternativeCategory.optional(),
  isRecommended: z.boolean().optional(),
  provenance: z
    .object({
      provider: z.string(),
      retrievedAt: z.string(),
      toolExecutionId: z.string().optional(),
      isLiveQuote: z.boolean().optional(),
      originalPrice: z.number().optional(),
      currency: z.string().optional(),
    })
    .optional(),
});
export type StageAlternative = z.infer<typeof StageAlternative>;

export const Stage = z
  .object({
    id: z.string().min(1),
    order: z.number().int(),
    kind: StageKind,
    title: z.string(),
    subtitle: z.string(),
    from: MapPoint.optional(),
    to: MapPoint.optional(),
    startAt: Iso,
    endAt: Iso,
    durationMin: Minutes,
    mode: StageMode.optional(),
    amount: Rupees.nullable(),
    valueState: z.enum(['quote', 'estimate', 'unknown']),
    locked: z.boolean(),
    extras: z.array(Extra),
    handoffUrl: z.string().url().optional(),
    source: z.object({ name: z.string(), retrievedAt: z.string() }).optional(),
    event: StageEvent.optional(),
    status: StageStatus.optional(),
    /** Available alternatives for this stage (e.g. up to 5 flight, train, or hotel choices). */
    alternatives: z.array(StageAlternative).optional(),
    /**
     * Commute stages: whether "Find alternative" can offer another way (auto, metro). false means there is none, so
     * the app hides the button and POST …/alternative answers NO_ALTERNATIVE. Missing: the app shows the button.
     */
    alternativesAvailable: z.boolean().optional(),
    /**
     * Commute stages: the traveller makes their own way (they removed the cab). Kept so the timeline still connects;
     * always `amount: 0`. The mode stays what the leg was (cab, auto...): there is no 'own' mode.
     */
    ownWay: z.boolean().optional(),
  })
  .superRefine((stage, ctx) => {
    if (stage.kind === 'event' && !stage.event) ctx.addIssue({ code: 'custom', path: ['event'], message: 'An event stage needs event' });
    if (stage.kind !== 'event' && stage.event) ctx.addIssue({ code: 'custom', path: ['event'], message: 'Only event stages carry event' });
    if (stage.kind === 'event' && stage.event?.kind !== 'sightseeing' && !stage.locked) ctx.addIssue({ code: 'custom', path: ['locked'], message: 'Fixed event stages are always locked' });
    if (stage.kind === 'event' && stage.event?.kind === 'sightseeing' && stage.locked) ctx.addIssue({ code: 'custom', path: ['locked'], message: 'Sightseeing stops are never locked' });
    if (stage.ownWay && stage.kind !== 'commute') ctx.addIssue({ code: 'custom', path: ['ownWay'], message: 'Only commute stages can be your own way' });
    if (stage.ownWay && stage.amount !== 0) ctx.addIssue({ code: 'custom', path: ['amount'], message: 'An own-way stage costs 0' });
  });
export type Stage = z.infer<typeof Stage>;

export const JourneyTotals = z.object({
  perPerson: Rupees.nullable(),
  group: Rupees.nullable(),
  headline: z.enum(['group', 'person']),
  approxPortionPerPerson: Rupees,
  travelMin: Minutes,
  startAt: Iso,
  endAt: Iso,
});
export type JourneyTotals = z.infer<typeof JourneyTotals>;

/** A full day in one place with nothing planned: the app shows it as "Free day — explore on your own". */
export const FreeDay = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  place: z.string(),
  note: z.string(),
});
export type FreeDay = z.infer<typeof FreeDay>;
export const FREE_DAY_NOTE = 'Free day — explore on your own';

export const Journey = z.object({
  tripId: z.string(),
  version: z.number().int().positive(),
  title: z.string(),
  travellers: z.number().int().positive(),
  currency: z.literal('INR'),
  totals: JourneyTotals,
  stages: z.array(Stage).min(1),
  /** For the traveller only (visa checks, "You'll be about 13 min late", ₹ estimate notes). Planner diagnostics are logged, not sent. */
  warnings: z.array(z.string()),
  /** Days left free (no sightseeing fits or none was found), in date order. Missing on journeys saved before this field. */
  freeDays: z.array(FreeDay).optional(),
});
export type Journey = z.infer<typeof Journey>;

export const ARRIVAL_PREFIX = 'Arrive';
export const ARRIVAL_ANCHOR_TIME = '14:00';

export function isArrivalAnchor(label: string): boolean {
  return label.trim().startsWith(`${ARRIVAL_PREFIX} `);
}

/** A trip event or an "Arrive at" anchor: an event stage that isn't a sightseeing stop. Replans never move these. */
type EventLike = { kind: string; event?: { kind?: string | undefined } | undefined };

export function isFixedEvent(stage: EventLike): boolean {
  return stage.kind === 'event' && (stage.event?.kind ?? 'fixed') === 'fixed';
}

/**
 * A soft arrival goal: the "Arrive at <place>" anchor of a plain destination (no event or time). Unlike a trip event it
 * marks when the traveller arrives, so a replan or heal may move it within its own IST day, at the same place.
 */
export function isSoftGoal(stage: EventLike & { event?: { kind?: string | undefined; label?: string } | undefined }): boolean {
  return isFixedEvent(stage) && isArrivalAnchor(stage.event?.label ?? '');
}

/** The IST calendar day of an ISO time. */
export function istDayOf(iso: string): string {
  return new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 10);
}

export function isSightseeing(stage: EventLike): boolean {
  return stage.kind === 'event' && stage.event?.kind === 'sightseeing';
}

export const PEOPLE_PER_ROOM = 2;
export const MIN_EVENT_BUFFER_MIN = 30;
export const MAX_CONNECT_KM = 2;
/** A road leg (cab, auto, ...) is never longer than this by road; a longer hop is a train or flight. */
export const MAX_ROAD_KM = 300;
/** ...or longer than this. */
export const MAX_ROAD_MIN = 360;
/** Straight-line km above which no road leg can be under MAX_ROAD_KM (roads are at least as long as the line). */
const MAX_ROAD_LINE_KM = MAX_ROAD_KM;

export function roomsFor(travellers: number): number {
  return Math.ceil(Math.max(travellers, 1) / PEOPLE_PER_ROOM);
}

type Priced = { amount: number | null; valueState: string };

function priced(stages: Stage[]): Array<Priced & { perRoom: boolean }> {
  return stages.flatMap((stage) => [
    { amount: stage.amount, valueState: stage.valueState, perRoom: stage.kind === 'stay' },
    ...stage.extras.map((extra) => ({ amount: extra.amount, valueState: extra.valueState, perRoom: false })),
  ]);
}

export function computeTotals(stages: Stage[], travellers: number): JourneyTotals {
  const ordered = [...stages].sort((a, b) => a.order - b.order);
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  if (!first || !last) throw new Error('computeTotals needs at least one stage');
  const known = priced(ordered).filter((item): item is Priced & { amount: number; perRoom: boolean } => item.amount !== null);
  const people = Math.max(travellers, 1);
  const rooms = roomsFor(people);
  const share = (item: { amount: number; perRoom: boolean }) => (item.perRoom ? Math.round((item.amount * rooms) / people) : item.amount);
  const perPerson = known.length ? known.reduce((sum, item) => sum + share(item), 0) : null;
  const group = known.length ? known.reduce((sum, item) => sum + item.amount * (item.perRoom ? rooms : people), 0) : null;
  return {
    perPerson,
    group,
    headline: travellers > 1 ? 'group' : 'person',
    approxPortionPerPerson: known.filter((item) => item.valueState === 'estimate').reduce((sum, item) => sum + share(item), 0),
    travelMin: ordered.filter((s) => s.kind === 'transport' || s.kind === 'commute').reduce((sum, s) => sum + s.durationMin, 0),
    startAt: first.startAt,
    endAt: last.endAt,
  };
}

export interface JourneyCheck {
  errors: string[];
  warnings: string[];
}

function km(a: MapPoint, b: MapPoint): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function startPoint(stage: Stage): MapPoint | undefined {
  return stage.from ?? stage.event?.place ?? stage.to;
}

function endPoint(stage: Stage): MapPoint | undefined {
  return stage.to ?? stage.event?.place ?? stage.from;
}

function checkOrder(stages: Stage[], errors: string[]): void {
  let latest: Stage | undefined;
  stages.forEach((stage, i) => {
    const prev = stages[i - 1];
    if (Date.parse(stage.endAt) < Date.parse(stage.startAt)) errors.push(`Stage '${stage.id}' ends before it starts`);
    if (prev && stage.order <= prev.order) errors.push(`Stage '${stage.id}' has order ${stage.order}, not after '${prev.id}' (${prev.order})`);
    if (prev && Date.parse(stage.startAt) < Date.parse(prev.startAt)) errors.push(`Stage '${stage.id}' starts before '${prev.id}'; stages must be ordered by startAt`);
    else if (latest && Date.parse(stage.startAt) < Date.parse(latest.endAt)) errors.push(`Stage '${stage.id}' overlaps '${latest.id}'`);
    if (!latest || Date.parse(stage.endAt) > Date.parse(latest.endAt)) latest = stage;
  });
}

function checkEvents(stages: Stage[], events: Pick<TripEvent, 'id' | 'label' | 'at'>[], errors: string[], warnings: string[]): void {
  for (const event of events) {
    const at = Date.parse(event.at);
    const index = stages.findIndex((s) => isFixedEvent(s) && s.event && Date.parse(s.event.at) === at);
    const stage = stages[index];
    if (!stage) {
      errors.push(`Trip event '${event.id}' (${event.label} at ${event.at}) is missing from the journey`);
      continue;
    }
    if (!stage.locked) errors.push(`Event stage '${stage.id}' must be locked`);
    if (Date.parse(stage.startAt) !== at) errors.push(`Event stage '${stage.id}' starts at ${stage.startAt}, not at the event time ${event.at}`);
    const prev = stages[index - 1];
    // An "Arrive at" anchor marks when the traveller arrives; it has no start to be early for.
    if (!prev || isArrivalAnchor(event.label)) continue;
    const bufferMin = Math.floor((at - Date.parse(prev.endAt)) / 60000);
    if (bufferMin >= 0 && bufferMin < MIN_EVENT_BUFFER_MIN) {
      warnings.push(`Stage '${prev.id}' ends ${bufferMin} min before ${event.label}; aim for at least ${MIN_EVENT_BUFFER_MIN} min`);
    }
  }
}

function checkRoadLegs(stages: Stage[], errors: string[]): void {
  for (const stage of stages) {
    const why = roadLegTooLong(stage);
    if (why) errors.push(`Stage '${stage.id}': ${why}`);
  }
}

function checkConnections(stages: Stage[], warnings: string[]): void {
  stages.forEach((stage, i) => {
    const prev = stages[i - 1];
    if (!prev) return;
    const end = endPoint(prev);
    const start = startPoint(stage);
    if (!end || !start) return;
    const gap = km(end, start);
    if (gap > MAX_CONNECT_KM) warnings.push(`'${prev.id}' ends at ${end.name}, ${gap.toFixed(1)} km from where '${stage.id}' starts (${start.name})`);
  });
}

export function validateJourney(journey: Pick<Journey, 'stages'>, trip: { events: Pick<TripEvent, 'id' | 'label' | 'at'>[] }): JourneyCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  checkOrder(journey.stages, errors);
  checkEvents(journey.stages, trip.events, errors, warnings);
  checkConnections(journey.stages, warnings);
  checkRoadLegs(journey.stages, errors);
  return { errors, warnings };
}

/** The reason a commute stage is too long for the road (over MAX_ROAD_KM in a straight line, or over MAX_ROAD_MIN), or null. */
export function roadLegTooLong(stage: Pick<Stage, 'kind' | 'from' | 'to' | 'durationMin' | 'title'>): string | null {
  if (stage.kind !== 'commute') return null;
  const line = stage.from && stage.to ? km(stage.from, stage.to) : 0;
  if (line > MAX_ROAD_LINE_KM) return `'${stage.title}' is over ${MAX_ROAD_KM} km (${Math.round(line)} km in a straight line); a hop that long needs a train or flight`;
  if (stage.durationMin > MAX_ROAD_MIN) return `'${stage.title}' takes ${Math.round(stage.durationMin / 6) / 10} h by road, over ${MAX_ROAD_MIN / 60} h; a hop that long needs a train or flight`;
  return null;
}
