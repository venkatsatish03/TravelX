import { istClock, toIst } from '../../providers/live/ist.js';
import { isFixedEvent, MIN_EVENT_BUFFER_MIN, type Journey, type Stage } from '../../shared/contracts/journey.js';
import type { StageStatus } from '../journey/journey.model.js';
import type { SignalKind } from './autoheal.model.js';

const MIN = 60000;

/** Minutes assumed when a "running late" or "delay" signal has none (a delayed check-in without a number). */
export const DEFAULT_LATE_MIN = 15;

export interface Disruption {
  stageId: string;
  kind: SignalKind;
  minutes?: number | null | undefined;
}

export type Impact =
  | { verdict: 'ignore'; why: string }
  | { verdict: 'minor'; warning: string }
  | {
      verdict: 'heal';
      /** The stage the replan starts from. */
      fromStageId: string;
      /** Set for an on-board stage: the backend moves its end by this much before the agent sees the journey. */
      shift: { stageId: string; minutes: number } | null;
      /** Why the backend could not absorb it, for the agent and the logs. */
      reason: string;
      /** The cause in the traveller's words, the start of the heal summary. */
      cause: string;
    };

const FIXED_MODES = new Set(['train', 'flight', 'bus']);

/** Trains, flights and buses leave at their time whatever happens before them. */
export function isFixedDeparture(stage: Stage): boolean {
  return stage.kind === 'transport' && FIXED_MODES.has(stage.mode ?? '');
}

function minutesOf(d: Disruption): number {
  if (typeof d.minutes === 'number' && d.minutes >= 0) return Math.round(d.minutes);
  return d.kind === 'weather' ? 0 : DEFAULT_LATE_MIN;
}

function sorted(journey: Pick<Journey, 'stages'>): Stage[] {
  return [...journey.stages].sort((a, b) => a.order - b.order);
}

function capital(text: string): string {
  return text ? text[0]!.toUpperCase() + text.slice(1) : text;
}

const MODE_LABEL: Record<string, string> = { train: 'Train', flight: 'Flight', bus: 'Bus', cab: 'Cab', auto: 'Auto', metro: 'Metro', walk: 'Walk' };

/** "Train 12760" for a train whose title starts with its number, else the stage title. */
export function stageName(stage: Stage): string {
  const number = stage.mode === 'train' ? /^(\d{4,5})\b/.exec(stage.title.trim())?.[1] : undefined;
  return number ? `Train ${number}` : stage.title;
}

function shortLabel(stage: Stage): string {
  return MODE_LABEL[stage.mode ?? ''] ?? capital(stage.kind);
}

/** "10:00 interview": the event's IST clock time and its label, first letter lowered unless it reads as a name. */
export function eventPhrase(stage: Stage): string {
  const label = stage.event?.label ?? stage.title;
  const lowered = /^[A-Z][a-z]/.test(label) && !/\s[A-Z]/.test(label) ? label[0]!.toLowerCase() + label.slice(1) : label;
  return `${istClock(stage.event?.at ?? stage.startAt)} ${lowered}`;
}

function nextEventAfter(stages: Stage[], index: number): Stage | undefined {
  return stages.slice(index + 1).find(isFixedEvent);
}

function causeOf(stage: Stage, kind: SignalKind, minutes: number): string {
  const name = stageName(stage);
  if (kind === 'cancel') return `${name} was cancelled`;
  if (kind === 'running_late') return `You're running ${minutes} min late for ${name}`;
  if (kind === 'weather') return `Weather is holding up ${name} by ${minutes} min`;
  return `${name} is ${minutes} min late`;
}

function minorText(stage: Stage, kind: SignalKind, minutes: number, event: Stage | undefined): string {
  const head =
    kind === 'running_late' ? `Running ${minutes} min late`
    : kind === 'weather' ? `Weather may slow ${shortLabel(stage).toLowerCase()} ${stage.title} by ${minutes} min`
    : `${shortLabel(stage)} delayed ${minutes} min`;
  return event ? `${head}: you'll still make your ${eventPhrase(event)}` : `${head}. Nothing else on your plan is affected`;
}

/**
 * Applies a delay to one stage and pushes it down the timeline. Commutes move later; a stay absorbs it (you check in
 * later and leave at the same time); a train, flight or bus leaves on time, so arriving after its departure misses it; a
 * fixed event must still be reached at least MIN_EVENT_BUFFER_MIN before it starts. A sightseeing stop moves later like a
 * commute. Returns the first stage that breaks, or null.
 */
export function cascade(stages: Stage[], index: number, startShiftMin: number, endShiftMin: number): { broken: Stage | null; lateMin: number; shifted: Stage[] } {
  const shifted = stages.map((s) => ({ ...s }));
  const at = shifted[index]!;
  at.startAt = toIst(new Date(Date.parse(at.startAt) + startShiftMin * MIN));
  at.endAt = toIst(new Date(Date.parse(at.endAt) + endShiftMin * MIN));
  let prevEnd = Date.parse(at.endAt);
  for (let i = index + 1; i < shifted.length; i++) {
    const stage = shifted[i]!;
    const start = Date.parse(stage.startAt);
    if (isFixedEvent(stage)) {
      const latest = Date.parse(stage.event?.at ?? stage.startAt) - MIN_EVENT_BUFFER_MIN * MIN;
      if (prevEnd > latest) return { broken: stage, lateMin: Math.ceil((prevEnd - latest) / MIN), shifted };
      return { broken: null, lateMin: 0, shifted };
    }
    if (prevEnd <= start) return { broken: null, lateMin: 0, shifted };
    if (isFixedDeparture(stage)) return { broken: stage, lateMin: Math.ceil((prevEnd - start) / MIN), shifted };
    if (stage.kind === 'stay') {
      stage.startAt = toIst(new Date(Math.min(prevEnd, Date.parse(stage.endAt))));
      prevEnd = Math.max(prevEnd, Date.parse(stage.endAt));
      continue;
    }
    const length = Date.parse(stage.endAt) - start;
    stage.startAt = toIst(new Date(prevEnd));
    stage.endAt = toIst(new Date(prevEnd + length));
    prevEnd += length;
  }
  return { broken: null, lateMin: 0, shifted };
}

/**
 * The deterministic impact check. A delay that every following event still absorbs with at least a 30 min buffer is
 * minor: a warning, no replan. Anything else (a cancellation, a missed train or flight, an event reached late) is a heal.
 * A stage with a confirmed booking is locked like an on-board one: a delay heals from the stage after it, and a
 * cancellation or a missed departure is a warning, since a heal may not replace it.
 */
export function assessImpact(journey: Pick<Journey, 'stages'>, statuses: ReadonlyMap<string, StageStatus>, d: Disruption, booked: ReadonlySet<string> = new Set()): Impact {
  const stages = sorted(journey);
  const index = stages.findIndex((s) => s.id === d.stageId);
  const stage = stages[index];
  if (!stage) return { verdict: 'ignore', why: 'stage_not_in_journey' };
  const status = statuses.get(stage.id) ?? 'planned';
  if (status === 'done' || status === 'took_other') return { verdict: 'ignore', why: `stage_${status}` };
  const minutes = minutesOf(d);
  const event = nextEventAfter(stages, index);
  const onBoard = status === 'on_board';
  const isBooked = !onBoard && booked.has(stage.id);
  const cause = causeOf(stage, d.kind, minutes);

  if (isFixedEvent(stage)) return { verdict: 'minor', warning: `Running ${minutes} min late for your ${eventPhrase(stage)}` };

  const heal = (reason: string): Impact => {
    if (!onBoard && !isBooked) return { verdict: 'heal', fromStageId: stage.id, shift: null, reason, cause };
    const next = stages[index + 1];
    return { verdict: 'heal', fromStageId: next?.id ?? stage.id, shift: minutes ? { stageId: stage.id, minutes } : null, reason, cause };
  };
  const keptBooked = (): Impact => ({ verdict: 'minor', warning: `${cause}. It's booked, so your plan keeps it: check with the operator` });

  if (d.kind === 'cancel') return isBooked ? keptBooked() : heal(`${cause}`);
  if (d.kind === 'running_late' && isFixedDeparture(stage) && !onBoard && minutes > 0) return isBooked ? keptBooked() : heal(`${cause}, so it leaves without you`);
  if (minutes === 0) return { verdict: 'minor', warning: minorText(stage, d.kind, minutes, event) };

  // Late to a commute or stay moves all of it; a late train or flight (not boarded yet) leaves and arrives later; on board only the arrival moves.
  const { broken, lateMin } = cascade(stages, index, onBoard ? 0 : minutes, minutes);
  if (!broken) return { verdict: 'minor', warning: minorText(stage, d.kind, minutes, event) };
  const spare = MIN_EVENT_BUFFER_MIN - lateMin;
  const arrival = spare > 0 ? `only ${spare} min before it starts` : spare === 0 ? 'just as it starts' : `${-spare} min after it starts`;
  const what = broken.kind === 'event' ? `you'd reach ${broken.event?.label ?? broken.title} ${arrival} (${MIN_EVENT_BUFFER_MIN} min needed)` : `you'd miss ${stageName(broken)} by ${lateMin} min`;
  return heal(`${cause}, so ${what}`);
}

/** The journey the agent is sent for an on-board (or booked) heal: the stage the traveller is on ends `minutes` later. */
export function withShift(journey: Journey, shift: { stageId: string; minutes: number } | null | undefined): Journey {
  if (!shift) return journey;
  return {
    ...journey,
    stages: journey.stages.map((s) =>
      s.id === shift.stageId ? { ...s, endAt: toIst(new Date(Date.parse(s.endAt) + shift.minutes * MIN)), durationMin: s.durationMin + shift.minutes } : s,
    ),
  };
}

function key(stage: Stage): string {
  return `${stage.id}|${stage.title}|${stage.amount}|${stage.startAt}`;
}

/** "Train 12760 is 90 min late. Moved you to IndiGo 6E 6112 to reach your 10:00 interview". */
export function healSummaryOf(base: Journey, next: Journey, fromStageId: string, cause: string): string {
  const before = new Set(base.stages.map(key));
  const added = sorted(next).filter((s) => !before.has(key(s)));
  const moved = added.find((s) => s.kind === 'transport') ?? added.find((s) => !isFixedEvent(s));
  const ordered = sorted(next);
  const from = Math.max(0, ordered.findIndex((s) => s.id === (moved?.id ?? fromStageId)));
  const event = ordered.slice(from).find(isFixedEvent);
  const change = moved ? (moved.kind === 'transport' ? `Moved you to ${moved.title}` : `Changed to ${moved.title}`) : 'Re-planned the rest of your journey';
  return `${cause}. ${change}${event ? ` to reach your ${eventPhrase(event)}` : ''}`;
}

/** The note added when a heal finds nothing. */
export function healFailedText(journey: Pick<Journey, 'stages'>, fromStageId: string): string {
  const stages = sorted(journey);
  const event = nextEventAfter(stages, Math.max(0, stages.findIndex((s) => s.id === fromStageId)) - 1);
  return event ? `We couldn't find a way to make your ${eventPhrase(event)}. Call the venue or change your plans` : "We couldn't re-plan around this delay. Change your plans or check other options";
}
