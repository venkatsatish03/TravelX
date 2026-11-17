import { ARRIVAL_ANCHOR_TIME, ARRIVAL_PREFIX, computeTotals, isArrivalAnchor, isFixedEvent, isSightseeing, MAX_CONNECT_KM, MIN_EVENT_BUFFER_MIN, type Extra, type Journey, type MapPoint, type Stage } from '../shared/contracts/journey.js';
import type { CommuteEstimate, CommuteMode, StayResult, TransportOption, TransportSearchResult } from '../shared/contracts/tools.js';
import { now as clockNow } from '../shared/clock.js';

export type CallTool = <T>(name: string, input: Record<string, unknown>) => Promise<T>;

export interface PlannedEvent {
  label: string;
  at: string;
  placeText: string;
}

export interface BuildRequest {
  tripId: string;
  title: string;
  travellers: number;
  origin: MapPoint;
  events: PlannedEvent[];
  exclude?: string[];
  now?: Date;
  /** Add a sightseeing stop at the last event's venue after it ends. */
  sightseeing?: boolean;
}

export interface BuiltJourney {
  journey: Journey;
  firstHopCards: TransportOption[];
}

export class CannotPlan extends Error {}

const MIN = 60000;
const IST_MS = 330 * MIN;
export const EVENT_MIN = 60;
export const ARRIVE_EARLY_MIN = 45;
export const SAME_CITY_KM = 60;
export const SNACK_AFTER_MIN = 240;
export const SNACK = { title: 'Snack break', durationMin: 20, amount: 150 };
const BOARD_MIN = { train: 30, flight: 90, bus: 20 } as const;
const ALIGHT_MIN = { train: 10, flight: 30, bus: 10 } as const;
const LEAVE_MARGIN_MIN = { train: 120, flight: 180, bus: 90 } as const;
const ARRIVE_MARGIN_MIN = { train: 60, flight: 90, bus: 60 } as const;

export function ist(ms: number): string {
  return `${new Date(ms + IST_MS).toISOString().slice(0, 19)}+05:30`;
}

function dayOf(iso: string): string {
  return ist(Date.parse(iso)).slice(0, 10);
}

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

type Draft = Omit<Stage, 'order'>;

class Timeline {
  readonly stages: Draft[] = [];
  push(stage: Draft): void {
    this.stages.push(stage);
  }
  ordered(): Stage[] {
    return this.stages.map((s, i) => ({ ...s, order: i + 1 }));
  }
}

function km(a: MapPoint, b: MapPoint): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function commuteStage(id: string, est: CommuteEstimate, startMs: number, mode: CommuteMode): Draft {
  const endMs = startMs + est.minutes * MIN;
  const label = { cab: 'Cab', auto: 'Auto', metro: 'Metro', walk: 'Walk' }[mode];
  return {
    id,
    kind: 'commute',
    mode,
    title: `${label} to ${est.toPoint.name}`,
    subtitle: `${est.km} km · about ${est.minutes} min`,
    from: est.fromPoint,
    to: est.toPoint,
    startAt: ist(startMs),
    endAt: ist(endMs),
    durationMin: est.minutes,
    amount: est.amount,
    valueState: est.amount === null ? 'unknown' : 'estimate',
    locked: false,
    extras: [],
  };
}

function transportStage(id: string, card: TransportOption): Draft {
  const extras: Extra[] =
    card.durationMin >= SNACK_AFTER_MIN
      ? [{ id: `${id}-snack`, kind: 'break', title: SNACK.title, startAt: ist(Date.parse(card.departAt) + Math.round(card.durationMin / 2) * MIN), durationMin: SNACK.durationMin, amount: SNACK.amount, valueState: 'estimate' }]
      : [];
  return {
    id,
    kind: 'transport',
    mode: card.mode,
    title: card.name,
    subtitle: `${card.travelClass} · ${card.from} · ${card.duration}`,
    ...(card.fromPoint ? { from: card.fromPoint } : {}),
    ...(card.toPoint ? { to: card.toPoint } : {}),
    startAt: card.departAt,
    endAt: card.arriveAt,
    durationMin: card.durationMin,
    amount: card.amount,
    valueState: card.valueState,
    locked: false,
    extras,
    source: { name: `search_transport:${card.mode}`, retrievedAt: card.retrievedAt },
  };
}

function stayStage(id: string, hotel: StayResult, point: MapPoint, startMs: number, endMs: number): Draft {
  return {
    id,
    kind: 'stay',
    title: hotel.name,
    subtitle: `${hotel.nights} night${hotel.nights === 1 ? '' : 's'} · ${hotel.subtitle}`,
    from: point,
    to: point,
    startAt: ist(startMs),
    endAt: ist(endMs),
    durationMin: Math.round((endMs - startMs) / MIN),
    amount: hotel.totalAmount,
    valueState: hotel.valueState,
    locked: false,
    extras: [],
    ...(hotel.handoffUrl ? { handoffUrl: hotel.handoffUrl } : {}),
  };
}

function eventMinutes(event: PlannedEvent): number {
  return isArrivalAnchor(event.label) ? 0 : EVENT_MIN;
}

function eventStage(id: string, event: PlannedEvent, venue: MapPoint): Draft {
  const at = Date.parse(event.at);
  const minutes = eventMinutes(event);
  return {
    id,
    kind: 'event',
    title: event.label,
    subtitle: event.placeText,
    to: venue,
    from: venue,
    startAt: event.at,
    endAt: ist(at + minutes * MIN),
    durationMin: minutes,
    amount: null,
    valueState: 'unknown',
    locked: true,
    extras: [],
    event: { label: event.label, at: event.at, place: venue, kind: 'fixed' },
  };
}

interface Leg {
  stages: Draft[];
}

class Planner {
  readonly cardsByHop: TransportOption[][] = [];

  constructor(
    private readonly call: CallTool,
    private readonly tripId: string,
    private readonly today: string,
    private readonly exclude: Set<string>,
  ) {}

  commute(from: MapPoint | string, to: MapPoint | string, mode: CommuteMode = 'cab', departAt?: string): Promise<CommuteEstimate> {
    return this.call<CommuteEstimate>('estimate_commute', { tripId: this.tripId, from, to, mode, ...(departAt ? { departAt } : {}) });
  }

  private async search(here: MapPoint, event: PlannedEvent, mode: 'train' | 'flight', date: string, freeAt: number): Promise<TransportOption[]> {
    const eventAt = Date.parse(event.at);
    const res = await this.call<TransportSearchResult>('search_transport', {
      tripId: this.tripId,
      from: here,
      to: event.placeText,
      date,
      mode,
      departAfter: ist(freeAt + LEAVE_MARGIN_MIN[mode] * MIN),
      arriveBy: ist(eventAt - ARRIVE_MARGIN_MIN[mode] * MIN),
    });
    return res.cards.filter((c) => !this.exclude.has(c.name)).sort((a, b) => Date.parse(b.arriveAt) - Date.parse(a.arriveAt) || a.amount - b.amount);
  }

  private async fit(card: TransportOption, here: MapPoint, event: PlannedEvent, venue: MapPoint, freeAt: number, n: number, earlyMin = ARRIVE_EARLY_MIN): Promise<Leg | null> {
    if (!card.fromPoint || !card.toPoint) return null;
    const mode = card.mode;
    const eventAt = Date.parse(event.at);
    const departAt = Date.parse(card.departAt);
    const arriveAt = Date.parse(card.arriveAt);
    const first = await this.commute(here, card.fromPoint, 'cab', card.departAt);
    const firstStart = departAt - (BOARD_MIN[mode] + first.minutes) * MIN;
    if (firstStart < freeAt) return null;
    const stages: Draft[] = [commuteStage(`e${n}-to-${mode === 'flight' ? 'airport' : 'station'}`, first, firstStart, 'cab'), transportStage(`e${n}-${mode}`, card)];
    const landed = arriveAt + ALIGHT_MIN[mode] * MIN;

    if (dayOf(card.arriveAt) < dayOf(event.at)) {
      const { stays } = await this.call<{ stays: StayResult[] }>('search_stays', { tripId: this.tripId, near: venue, checkIn: dayOf(card.arriveAt), checkOut: dayOf(event.at) });
      const open = stays.filter((h) => !this.exclude.has(h.name)).sort((a, b) => a.totalAmount - b.totalAmount);
      const hotel = open[Math.floor((open.length - 1) / 2)];
      if (!hotel) return null;
      const hotelPoint = hotel.lat !== undefined && hotel.lng !== undefined ? { name: hotel.name, lat: hotel.lat, lng: hotel.lng } : venue;
      const toHotel = await this.commute(card.toPoint, hotelPoint);
      const checkIn = landed + toHotel.minutes * MIN;
      const morning = await this.commute(hotelPoint, venue);
      const leave = eventAt - (earlyMin + morning.minutes) * MIN;
      if (leave <= checkIn) return null;
      stages.push(commuteStage(`e${n}-to-hotel`, toHotel, landed, 'cab'), stayStage(`e${n}-stay`, hotel, hotelPoint, checkIn, leave), commuteStage(`e${n}-to-venue`, morning, leave, 'cab'));
      return { stages };
    }

    const last = await this.commute(card.toPoint, venue, 'cab', ist(landed));
    if (landed + last.minutes * MIN > eventAt - earlyMin * MIN) return null;
    stages.push(commuteStage(`e${n}-to-venue`, last, landed, 'cab'));
    return { stages };
  }

  /** Every leg that still reaches the event in time, starting at `here` once free. Searches use the hop's origin, as the first plan did. */
  async legsFrom(hopOrigin: MapPoint, here: MapPoint, freeAt: number, event: PlannedEvent, venue: MapPoint, n: number, modes: ('train' | 'flight')[]): Promise<{ card: TransportOption; leg: Leg }[]> {
    const eventDay = dayOf(event.at);
    const found: { card: TransportOption; leg: Leg }[] = [];
    for (const mode of modes) {
      for (const date of [eventDay, addDays(eventDay, -1)]) {
        if (date < this.today) continue;
        let cards: TransportOption[];
        try {
          cards = await this.search(hopOrigin, event, mode, date, freeAt - LEAVE_MARGIN_MIN[mode] * MIN);
        } catch {
          continue;
        }
        for (const card of cards) {
          // A replan accepts the backend's minimum buffer before the event, not the planner's comfier one.
          const leg = await this.fit(card, here, event, venue, freeAt, n, MIN_EVENT_BUFFER_MIN);
          if (leg) found.push({ card, leg });
        }
      }
    }
    return found;
  }

  async hop(here: MapPoint, event: PlannedEvent, venue: MapPoint, freeAt: number, n: number): Promise<Leg> {
    const eventDay = dayOf(event.at);
    const seen: TransportOption[] = [];
    for (const mode of ['train', 'flight'] as const) {
      for (const date of [eventDay, addDays(eventDay, -1)]) {
        if (date < this.today) continue;
        const cards = await this.search(here, event, mode, date, freeAt);
        seen.push(...cards);
        for (const card of cards) {
          const leg = await this.fit(card, here, event, venue, freeAt, n);
          if (leg) {
            this.cardsByHop.push(seen);
            return leg;
          }
        }
      }
    }
    this.cardsByHop.push(seen);
    throw new CannotPlan(`No train or flight gets you to ${event.placeText} in time for ${event.label}. Can you leave earlier, or move it?`);
  }
}

export const SIGHTS_AFTER_MIN = 60;
export const SIGHTS_MIN = 120;

/** A sightseeing stop near the venue: an unlocked event stage with event.kind 'sightseeing'. */
function sightseeingStage(id: string, after: PlannedEvent, place: MapPoint, startMs: number): Draft {
  const label = `Sightseeing: ${after.placeText} old town`;
  const at = ist(startMs);
  return {
    id,
    kind: 'event',
    title: label,
    subtitle: after.placeText,
    from: place,
    to: place,
    startAt: at,
    endAt: ist(startMs + SIGHTS_MIN * MIN),
    durationMin: SIGHTS_MIN,
    amount: null,
    valueState: 'unknown',
    locked: false,
    extras: [],
    event: { label, at, place, kind: 'sightseeing' },
  };
}

export async function buildJourneyFromTools(call: CallTool, request: BuildRequest): Promise<BuiltJourney> {
  const now = (request.now ?? clockNow()).getTime();
  const planner = new Planner(call, request.tripId, ist(now).slice(0, 10), new Set(request.exclude ?? []));
  const timeline = new Timeline();
  const events = [...request.events].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let here = request.origin;
  let freeAt = now;

  for (const [i, event] of events.entries()) {
    const n = i + 1;
    const eventAt = Date.parse(event.at);
    const probe = await planner.commute(here, event.placeText);
    const venue = probe.toPoint;
    if (probe.km <= SAME_CITY_KM) {
      const start = Math.max(freeAt, eventAt - (ARRIVE_EARLY_MIN + probe.minutes) * MIN);
      timeline.push(commuteStage(`e${n}-to-venue`, probe, start, 'cab'));
    } else {
      for (const stage of (await planner.hop(here, event, venue, freeAt, n)).stages) timeline.push(stage);
    }
    timeline.push(eventStage(`e${n}-event`, event, venue));
    here = venue;
    freeAt = eventAt + eventMinutes(event) * MIN;
  }

  const last = events.at(-1);
  if (request.sightseeing && last && here !== request.origin) timeline.push(sightseeingStage(`e${events.length}-sights`, last, here, freeAt + SIGHTS_AFTER_MIN * MIN));
  const stages = timeline.ordered();
  if (!stages.length) throw new CannotPlan('Which events should I plan around? Tell me what, where and when.');
  return {
    journey: { tripId: request.tripId, version: 1, title: request.title, travellers: request.travellers, currency: 'INR', totals: computeTotals(stages, request.travellers), stages, warnings: [] },
    firstHopCards: planner.cardsByHop[0] ?? [],
  };
}

export interface HealSignalInput {
  stageId: string;
  kind: 'delay' | 'cancel' | 'running_late' | 'weather';
  minutes?: number;
}

export interface ReplanChangeInput {
  stageId: string;
  action: 'alternative' | 'remove' | 'heal';
  hint?: string;
  signal?: HealSignalInput;
  reason?: string;
}

export interface ReplanRequest {
  current: Journey;
  change: ReplanChangeInput;
  /** Stage id → status. On-board and done stages come back unchanged. */
  stageStatus?: Record<string, string>;
  /** The trip events, to find each event's placeText; falls back to the event stage's subtitle. */
  events?: PlannedEvent[];
  now?: Date;
}

function endPoint(stage: Stage): MapPoint | undefined {
  return stage.to ?? stage.event?.place ?? stage.from;
}

function startPoint(stage: Stage): MapPoint | undefined {
  return stage.from ?? stage.event?.place ?? stage.to;
}

const COMMUTE_MODES: CommuteMode[] = ['cab', 'auto', 'metro', 'walk'];

/** The failure reasons when a hint can't be met honestly. The current version then stays. */
export const NO_BETTER = { cheaper: 'No cheaper option found', faster: 'No faster option found' } as const;

/** Only a known price below the current known price counts as cheaper. */
function isCheaper(amount: number | null, current: number | null): boolean {
  return amount !== null && current !== null && amount < current;
}

/** Door to door: from the first stage of the leg leaving to the last one arriving before the event. */
function doorMinutes(stages: { startAt: string; endAt: string }[]): number {
  return Math.round((Date.parse(stages.at(-1)!.endAt) - Date.parse(stages[0]!.startAt)) / MIN);
}

function preference(hint: string | undefined): 'cheaper' | 'faster' | null {
  const text = (hint ?? '').toLowerCase();
  if (/cheap|budget|less money|lower price/.test(text)) return 'cheaper';
  if (/fast|quick|short|sooner/.test(text)) return 'faster';
  return null;
}

/**
 * Hints are honest: "cheaper" only takes an option whose stage costs less than the current one, "faster" only one
 * that arrives earlier or takes less door-to-door time, else the run fails with NO_BETTER. No hint: the first option that fits.
 *
 * Replan mode for the fake AI services. A train or flight change plans its whole hop again, from the last event before
 * it (or the trip start) to the next event; a commute change swaps the commute's mode in place; a removal whose
 * neighbours already connect just drops the stage. Everything outside the re-planned part is copied unchanged.
 */
export async function replanJourneyFromTools(call: CallTool, request: ReplanRequest): Promise<Journey> {
  if (request.change.action === 'heal') return healJourneyFromTools(call, request);
  const { current, change } = request;
  const now = (request.now ?? clockNow()).getTime();
  const stages = [...current.stages].sort((a, b) => a.order - b.order);
  const at = stages.findIndex((s) => s.id === change.stageId);
  const target = stages[at];
  if (!target) throw new CannotPlan(`There is no stage '${change.stageId}' in this journey.`);
  if (isFixedEvent(target)) throw new CannotPlan(`${target.title} is an event and can't change.`);
  const kept = stages.slice(0, at);
  const prev = kept.at(-1);
  const next = stages[at + 1];
  const nextEventAt = stages.findIndex((s, i) => i > at && isFixedEvent(s));
  const planner = new Planner(call, current.tripId, ist(now).slice(0, 10), new Set([target.title]));
  const finish = (middle: Draft[], rest: Stage[], frozen: Stage[] = kept): Journey => {
    const ordered = [...frozen, ...middle, ...rest].map((s, i) => ({ ...s, order: i + 1 }));
    return { ...current, version: current.version + 1, totals: computeTotals(ordered, current.travellers), stages: ordered, warnings: [] };
  };

  const connects = prev && next && endPoint(prev) && startPoint(next) && km(endPoint(prev)!, startPoint(next)!) <= MAX_CONNECT_KM;
  if (change.action === 'remove' && (connects || (isSightseeing(target) && !next))) return finish([], stages.slice(at + 1));
  if (isSightseeing(target)) throw new CannotPlan(`I only know one stop near ${target.subtitle}.`);

  if (target.kind === 'commute') {
    if (!target.from || !target.to) throw new CannotPlan(`I can't tell where ${target.title} goes.`);
    const latestEnd = next ? Date.parse(next.startAt) : Infinity;
    const startMs = Date.parse(target.startAt);
    const fits: { mode: CommuteMode; est: CommuteEstimate }[] = [];
    for (const mode of COMMUTE_MODES.filter((m) => m !== target.mode)) {
      const est = await planner.commute(target.from, target.to, mode, target.startAt);
      if (est.minutes > 0 && startMs + est.minutes * MIN <= latestEnd) fits.push({ mode, est });
    }
    if (!fits.length) throw new CannotPlan(`No other way to get from ${target.from.name} to ${target.to.name} in time.`);
    const prefer = change.action === 'alternative' ? preference(change.hint) : null;
    const honest =
      prefer === 'cheaper' ? fits.filter((f) => isCheaper(f.est.amount, target.amount)).sort((a, b) => a.est.amount! - b.est.amount!)
      : prefer === 'faster' ? fits.filter((f) => f.est.minutes < target.durationMin).sort((a, b) => a.est.minutes - b.est.minutes)
      : fits;
    const pick = honest[0];
    if (!pick) throw new CannotPlan(NO_BETTER[prefer!]);
    return finish([commuteStage(`${target.id}-${pick.mode}`, pick.est, startMs, pick.mode)], stages.slice(at + 1));
  }

  if (target.kind === 'stay' || nextEventAt < 0) throw new CannotPlan(`I can only find alternatives for trains, flights and commutes here.`);

  const eventStage = stages[nextEventAt]!;
  const ev = eventStage.event!;
  const placeText = request.events?.find((e) => Date.parse(e.at) === Date.parse(ev.at))?.placeText ?? eventStage.subtitle;
  const event: PlannedEvent = { label: ev.label, at: ev.at, placeText };
  // The hop is planned again from the last event before the change (or the trip start): its access cab can change too.
  const lastEventAt = kept.map(isFixedEvent).lastIndexOf(true);
  const lastEvent = kept[lastEventAt];
  const hopOrigin = lastEvent?.event?.place ?? stages[0]!.from ?? startPoint(target)!;
  const freeAt = lastEvent ? Date.parse(lastEvent.endAt) : now;
  const n = stages.slice(0, nextEventAt).filter(isFixedEvent).length + 1;
  const first = target.mode === 'flight' ? 'flight' : 'train';
  const legs = await planner.legsFrom(hopOrigin, hopOrigin, freeAt, event, ev.place, n, [first, first === 'train' ? 'flight' : 'train']);
  if (!legs.length) throw new CannotPlan(`No other train or flight gets you to ${event.placeText} in time for ${event.label}.`);
  const prefer = change.action === 'alternative' ? preference(change.hint) : null;
  const hop = stages.slice(lastEventAt + 1, nextEventAt);
  const was = { arrive: Date.parse(hop.at(-1)!.endAt), door: doorMinutes(hop) };
  const honest =
    prefer === 'cheaper' ? legs.filter((l) => isCheaper(l.card.amount, target.amount)).sort((a, b) => a.card.amount - b.card.amount)
    : prefer === 'faster' ? legs.filter((l) => Date.parse(l.leg.stages.at(-1)!.endAt) < was.arrive || doorMinutes(l.leg.stages) < was.door).sort((a, b) => doorMinutes(a.leg.stages) - doorMinutes(b.leg.stages))
    : legs;
  const pick = honest[0];
  if (!pick) throw new CannotPlan(NO_BETTER[prefer!]);
  return finish(pick.leg.stages, stages.slice(nextEventAt), stages.slice(0, lastEventAt + 1));
}

export interface TripHint {
  destination?: string | null;
  startDate?: string;
}

export function arrivalAnchor(trip: TripHint): PlannedEvent | null {
  if (!trip.destination || !trip.startDate) return null;
  return { label: `${ARRIVAL_PREFIX} at ${trip.destination}`, at: `${trip.startDate}T${ARRIVAL_ANCHOR_TIME}:00+05:30`, placeText: trip.destination };
}

export function plannedEvents(known: PlannedEvent[], message: string, trip: TripHint, now: Date = clockNow()): PlannedEvent[] {
  if (known.length) return known;
  const spoken = parseEvents(message, now);
  if (spoken.length) return spoken;
  const anchor = arrivalAnchor(trip);
  return anchor ? [anchor] : [];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const FILLER = new Set(['i', 'have', 'has', 'got', 'a', 'an', 'my', 'the', 'then', 'and', 'also', 'there', 'is', 'with']);
const CLAUSE = /([a-z][a-z ]*?)\s+in\s+([a-z][a-z .]*?)\s+at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s+on\s+(\d{1,2})\s+([a-z]{3})[a-z]*/gi;

function labelOf(words: string): string {
  const list = words.trim().split(/\s+/);
  const lastFiller = list.map((w) => FILLER.has(w.toLowerCase())).lastIndexOf(true);
  const label = list.slice(lastFiller + 1).join(' ') || list.at(-1) || 'Event';
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function parseEvents(message: string, now: Date = clockNow()): PlannedEvent[] {
  const today = ist(now.getTime()).slice(0, 10);
  const events: PlannedEvent[] = [];
  for (const m of message.matchAll(CLAUSE)) {
    const [, what = '', where = '', hh = '0', mm = '00', ampm, dd = '1', mon = ''] = m;
    const month = MONTHS.indexOf(mon.toLowerCase());
    if (month < 0) continue;
    const h = Number(hh);
    const p = ampm?.toLowerCase();
    const hour = p === 'pm' ? (h % 12) + 12 : p === 'am' ? h % 12 : h;
    const dayIn = (y: number) => `${y}-${String(month + 1).padStart(2, '0')}-${dd.padStart(2, '0')}`;
    const year = Number(today.slice(0, 4)) + (dayIn(Number(today.slice(0, 4))) < today ? 1 : 0);
    events.push({ label: labelOf(what), at: `${dayIn(year)}T${String(hour).padStart(2, '0')}:${mm}:00+05:30`, placeText: where.trim().replace(/\.$/, '') });
  }
  return events;
}

const HELD = new Set(['on_board', 'done']);
const FIXED = new Set(['train', 'flight', 'bus']);

function isFixed(stage: Stage | Draft): boolean {
  return stage.kind === 'transport' && FIXED.has(stage.mode ?? '');
}

/**
 * Pushes `stages` (already re-timed up to `from - 1`) later from index `from`: commutes move, stays check in later,
 * a train, flight or bus must not be missed, and an event must keep MIN_EVENT_BUFFER_MIN. Returns null if one breaks.
 */
function pushLater(stages: Draft[], from: number, prevEndMs: number): Draft[] | null {
  const out = stages.map((s) => ({ ...s }));
  let prevEnd = prevEndMs;
  for (let i = from; i < out.length; i++) {
    const stage = out[i]!;
    const start = Date.parse(stage.startAt);
    if (isFixedEvent(stage)) return prevEnd <= Date.parse(stage.startAt) - MIN_EVENT_BUFFER_MIN * MIN ? out : null;
    if (prevEnd <= start) return out;
    if (isFixed(stage)) return null;
    if (stage.kind === 'stay') {
      if (prevEnd >= Date.parse(stage.endAt)) return null;
      stage.startAt = ist(prevEnd);
      stage.durationMin = Math.round((Date.parse(stage.endAt) - prevEnd) / MIN);
      return out;
    }
    const length = Date.parse(stage.endAt) - start;
    stage.startAt = ist(prevEnd);
    stage.endAt = ist(prevEnd + length);
    prevEnd += length;
  }
  return out;
}

function legAmount(stages: Draft[]): number {
  return stages.reduce((sum, s) => sum + (s.amount ?? 0) + s.extras.reduce((x, e) => x + (e.amount ?? 0), 0), 0);
}

/**
 * Heal mode for the fake AI services: re-plan from the affected stage so every following event is still reached.
 * A commute is first re-timed from when the traveller is actually free (cheapest mode that still fits); otherwise the hop
 * to the next event is planned again from the last event, on-board or done stage before it, cheapest feasible leg first.
 * The delayed or cancelled train or flight is never offered again.
 */
export async function healJourneyFromTools(call: CallTool, request: ReplanRequest): Promise<Journey> {
  const { current, change } = request;
  const now = (request.now ?? clockNow()).getTime();
  const status = request.stageStatus ?? {};
  // On-board and done stages, and stages the backend sent locked (a confirmed booking), come back unchanged.
  const held = (s: Stage) => HELD.has(status[s.id] ?? 'planned') || (s.locked && !isFixedEvent(s));
  const stages = [...current.stages].sort((a, b) => a.order - b.order);
  const at = stages.findIndex((s) => s.id === change.stageId);
  const target = stages[at];
  if (!target) throw new CannotPlan(`There is no stage '${change.stageId}' in this journey.`);
  if (isFixedEvent(target) || held(target)) throw new CannotPlan(`${target.title} can't change any more.`);
  const signal = change.signal;
  const minutes = signal?.minutes ?? 15;
  const hit = stages.find((s) => s.id === signal?.stageId);
  const nextEventAt = stages.findIndex((s, i) => i > at && isFixedEvent(s));
  if (nextEventAt < 0) throw new CannotPlan('There is no event after this stage to heal towards.');
  const finish = (frozen: Stage[], middle: Draft[], rest: Stage[] | Draft[]): Journey => {
    const ordered = [...frozen, ...middle, ...rest].map((s, i) => ({ ...s, order: i + 1 }));
    return { ...current, version: current.version + 1, totals: computeTotals(ordered, current.travellers), stages: ordered, warnings: [] };
  };

  const exclude = new Set<string>([...(isFixed(target) ? [target.title] : []), ...(hit && isFixed(hit) ? [hit.title] : [])]);
  const planner = new Planner(call, current.tripId, ist(now).slice(0, 10), exclude);

  // 1. A commute: leave when free, by the cheapest mode that still makes everything after it.
  if (target.kind === 'commute' && target.from && target.to) {
    const prev = stages[at - 1];
    const lateBy = signal?.stageId === target.id && signal.kind !== 'cancel' ? minutes : 0;
    const startMs = Math.max(Date.parse(target.startAt) + lateBy * MIN, prev ? Date.parse(prev.endAt) : 0);
    const options: { mode: CommuteMode; est: CommuteEstimate }[] = [];
    for (const mode of COMMUTE_MODES) {
      if (signal?.kind === 'cancel' && signal.stageId === target.id && mode === target.mode) continue;
      const est = await planner.commute(target.from, target.to, mode, ist(startMs));
      if (est.minutes > 0) options.push({ mode, est });
    }
    options.sort((a, b) => (a.est.amount ?? Infinity) - (b.est.amount ?? Infinity) || a.est.minutes - b.est.minutes);
    for (const { mode, est } of options) {
      const moved = { ...commuteStage(target.id, est, startMs, mode), from: target.from, to: target.to };
      const rest = pushLater(stages.slice(at + 1), 0, startMs + est.minutes * MIN);
      if (rest) return finish(stages.slice(0, at), [moved], rest);
    }
  }

  // 2. Plan the hop to the next event again, from the last event, on-board or done stage before the target.
  const before = stages.slice(0, at);
  const lastEventAt = before.map(isFixedEvent).lastIndexOf(true);
  const lastHeldAt = before.map((s) => held(s)).lastIndexOf(true);
  const frozenEnd = Math.max(lastEventAt, lastHeldAt);
  const anchor = stages[frozenEnd];
  const lastEvent = stages[lastEventAt];
  const hopOrigin = lastEvent?.event?.place ?? stages[0]!.from ?? startPoint(target)!;
  const here = (anchor && endPoint(anchor)) ?? hopOrigin;
  const freeAt = Math.max(now, anchor ? Date.parse(anchor.endAt) : now);
  const eventStage = stages[nextEventAt]!;
  const ev = eventStage.event!;
  const placeText = request.events?.find((e) => Date.parse(e.at) === Date.parse(ev.at))?.placeText ?? eventStage.subtitle;
  const event: PlannedEvent = { label: ev.label, at: ev.at, placeText };
  const n = stages.slice(0, nextEventAt).filter(isFixedEvent).length + 1;
  const first = target.mode === 'flight' ? 'flight' : 'train';
  const legs = await planner.legsFrom(hopOrigin, here, freeAt, event, ev.place, n, [first, first === 'train' ? 'flight' : 'train']);
  if (!legs.length) throw new CannotPlan(`No train or flight still gets you to ${event.placeText} in time for ${event.label}.`);
  legs.sort((a, b) => legAmount(a.leg.stages) - legAmount(b.leg.stages) || Date.parse(a.leg.stages.at(-1)!.endAt) - Date.parse(b.leg.stages.at(-1)!.endAt));
  const frozen = stages.slice(0, frozenEnd + 1);
  const taken = new Set(frozen.map((s) => s.id));
  const middle = legs[0]!.leg.stages.map((s) => (taken.has(s.id) ? { ...s, id: `${s.id}-healed` } : s));
  return finish(frozen, middle, stages.slice(nextEventAt));
}
