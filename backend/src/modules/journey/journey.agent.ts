import { Types } from 'mongoose';
import { resolvePlace, type Place } from '../../providers/index.js';
import type { PlannedTrip } from '../../shared/contracts/agent.js';
import { AppError } from '../../shared/contracts/errors.js';
import { isArrivalAnchor, isFixedEvent, isSoftGoal, istDayOf, Journey, type MapPoint, type Stage } from '../../shared/contracts/journey.js';
import { JourneyVersion, ToolInvocation, type ITrip } from '../../shared/models.js';
import type { ITripEvent, ITripPlace } from '../trips/trips.model.js';
import { kindFor } from '../trips/trips.service.js';
import { HELD_STATUSES, type JourneyReason, type StageStatus } from './journey.model.js';
import { announceJourney, bookedStageIds, buildJourney, saveJourneyVersion, statusesFor, syncTripDates, type SaveJourneyOptions } from './journey.service.js';

interface TracedCard {
  mode: string;
  name: string;
  amount: number;
}

interface TracedStay {
  name: string;
  amount: number;
  totalAmount?: number;
}

export interface AgentJourneySave {
  requestId: string;
  createdBy: string;
  reason: JourneyReason;
  changedFromStageId?: string;
  /** Replans only: the journey the agent was sent. */
  base?: Journey;
  /** Replans only: what the agent was asked to do with changedFromStageId. Defaults from reason. */
  action?: ReplanAction;
  /** heal only: writes the version's healSummary from the checked journey. */
  summarize?: (next: Journey) => string;
}

export type ReplanAction = 'alternative' | 'remove' | 'heal';

/** The label prefix the agents used for sightseeing stops before StageEvent.kind existed. */
export const LEGACY_SIGHTSEEING_PREFIX = 'Sightseeing:';

/**
 * Event stages from the agent: a sightseeing stop (event.kind 'sightseeing', or no kind and a "Sightseeing:" label) is
 * never locked; every other event is fixed and always locked.
 */
function normaliseEvents(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { stages?: unknown }).stages)) return raw;
  const journey = raw as { stages: unknown[] };
  return {
    ...journey,
    stages: journey.stages.map((stage) => {
      if (typeof stage !== 'object' || stage === null || (stage as { kind?: unknown }).kind !== 'event') return stage;
      const event = (stage as { event?: unknown }).event;
      if (typeof event !== 'object' || event === null) return { ...stage, locked: true };
      const { kind, label } = event as { kind?: unknown; label?: unknown };
      const sightseeing = kind === 'sightseeing' || (kind === undefined && typeof label === 'string' && label.trim().startsWith(LEGACY_SIGHTSEEING_PREFIX));
      return { ...stage, locked: !sightseeing, event: { ...event, kind: sightseeing ? 'sightseeing' : (kind ?? 'fixed') } };
    }),
  };
}
export function parseAgentJourney(raw: unknown): Journey {
  const parsed = Journey.safeParse(normaliseEvents(raw));
  if (!parsed.success) throw new AppError('AI_OUTPUT_INVALID', 'The journey does not match the Journey contract', parsed.error.issues);
  return parsed.data;
}

function trainNumber(name: string): string | null {
  return /^(\d{4,5})\b/.exec(name.trim())?.[1] ?? null;
}

/** A flight's airline code and number ("IndiGo 6E 6112", "6E-6112" -> "6E6112"), or null. */
function flightNumber(name: string): string | null {
  const m = /\b([A-Z][A-Z0-9]|[A-Z0-9][A-Z])\s?-?\s?(\d{2,4})\b/.exec(name.toUpperCase());
  return m ? `${m[1]}${m[2]}` : null;
}

/** The service a transport stage is: its train or flight number, else its name (an operator), without case or punctuation. */
function serviceOf(stage: Stage): string {
  const number =
    stage.mode === 'train' ? (/(?:^|\D)(\d{5})(?:\D|$)/.exec(stage.title)?.[1] ?? trainNumber(stage.title)) : stage.mode === 'flight' ? flightNumber(stage.title) : null;
  return number ?? stage.title.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * An alternative that is the stage itself under another id: a transport stage with the same mode, the same train or
 * flight number (or operator) and the same departure time as the stage the traveller asked to replace.
 */
export function repeatedOption(base: Journey, next: Pick<Journey, 'stages'>, stageId: string): Stage | null {
  const changed = base.stages.find((s) => s.id === stageId);
  if (!changed || changed.kind !== 'transport') return null;
  return (
    next.stages.find(
      (s) => s.id !== changed.id && s.kind === 'transport' && s.mode === changed.mode && serviceOf(s) === serviceOf(changed) && Date.parse(s.startAt) === Date.parse(changed.startAt),
    ) ?? null
  );
}

function sameName(card: TracedCard, title: string): boolean {
  if (card.name.trim() === title.trim()) return true;
  const number = card.mode === 'train' ? trainNumber(card.name) : null;
  return Boolean(number && number === trainNumber(title));
}

async function toolResults(requestId: string): Promise<{ cards: TracedCard[]; stays: TracedStay[] }> {
  const rows = await ToolInvocation.find({ agentRequestId: requestId, result: 'success', tool: { $in: ['search_transport', 'search_stays'] } }).lean().exec();
  const output = (row: (typeof rows)[number]) => (row.sanitisedOutput ?? {}) as { cards?: TracedCard[]; stays?: TracedStay[] };
  return { cards: rows.flatMap((r) => output(r).cards ?? []), stays: rows.flatMap((r) => output(r).stays ?? []) };
}

export function untraceable(stages: Stage[], found: { cards: TracedCard[]; stays: TracedStay[] }, carried: Stage[] = []): string[] {
  const errors: string[] = [];
  for (const stage of stages) {
    if (carried.some((old) => sameStage(old, stage) && old.title === stage.title)) continue;
    if (stage.kind === 'transport' && (stage.mode === 'train' || stage.mode === 'flight')) {
      const hit = found.cards.some((c) => c.mode === stage.mode && sameName(c, stage.title) && c.amount === stage.amount);
      if (!hit) errors.push(`Stage '${stage.id}' (${stage.mode} ${stage.title}, ₹${stage.amount ?? 'null'}) matches no search_transport result from this run`);
    }
    if (stage.kind === 'stay' && !(stage.amount === null && stage.valueState === 'unknown')) {
      const hit = found.stays.some((s) => s.name.trim() === stage.title.trim() && (s.totalAmount === stage.amount || s.amount === stage.amount));
      if (!hit) errors.push(`Stage '${stage.id}' (stay ${stage.title}, ₹${stage.amount ?? 'null'}) matches no search_stays result from this run`);
    }
  }
  return errors;
}

function eventKey(e: { label: string; at: Date | string; placeText: string }): string {
  return `${e.label.trim().toLowerCase()}|${new Date(e.at).getTime()}|${e.placeText.trim().toLowerCase()}`;
}

async function geocodeEvents(planned: PlannedTrip): Promise<Place[]> {
  return Promise.all(
    planned.events.map(async (event, i) => {
      try {
        return await resolvePlace(event.placeText, `trip.events.${i}.placeText`);
      } catch (err) {
        if (err instanceof AppError && err.code === 'VALIDATION_FAILED') throw new AppError('AI_OUTPUT_INVALID', `The agent's event place '${event.placeText}' could not be found`, err.details);
        throw err;
      }
    }),
  );
}

function tripPlaceOf(place: Place, label: string): ITripPlace {
  return { label, name: place.name, formatted: place.formatted, lat: place.lat, lng: place.lng, city: place.city, district: place.district, state: place.state, placeId: place.placeId };
}

/** keepTravellers: the trip's travellers were asked for explicitly (a clone), so the plan can't lower them. */
export async function applyPlannedTrip(trip: ITrip, planned: PlannedTrip, options: { keepTravellers?: boolean } = {}): Promise<void> {
  const places = await geocodeEvents(planned);
  const existing = new Map((trip.events ?? []).map((e) => [eventKey(e), e]));
  const events: ITripEvent[] = planned.events
    .map((input, i) => {
      const place = places[i]!;
      const at = new Date(input.at);
      const kept = existing.get(eventKey({ ...input, at }));
      return { id: kept?.id ?? `ev_${new Types.ObjectId().toHexString()}`, label: input.label, at, place: { name: place.name, lat: place.lat, lng: place.lng }, placeText: input.placeText };
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const destinations = new Map<string, ITripPlace>();
  planned.events.forEach((input, i) => {
    const place = places[i]!;
    if (!destinations.has(place.placeId)) destinations.set(place.placeId, tripPlaceOf(place, input.placeText));
  });
  trip.title = planned.title;
  trip.travellers = Math.max(planned.travellers, 1 + (trip.participants?.length ?? 0), options.keepTravellers ? (trip.travellers ?? 1) : 1);
  trip.events = events;
  trip.criticalEvents = events.filter((e) => !isArrivalAnchor(e.label)).map((e) => ({ label: e.label, date: e.at, location: e.placeText, mustArriveBefore: e.at }));
  if (destinations.size) trip.destinations = [...destinations.values()];
  trip.kind = kindFor(events);
  if (trip.status === 'draft') trip.status = 'planning';
}

function samePoint(a: MapPoint | undefined, b: MapPoint | undefined): boolean {
  if (!a || !b) return a === b;
  return a.lat === b.lat && a.lng === b.lng && a.name === b.name;
}

/** The fields a replan must not touch on the stages before the changed one. */
export function sameStage(a: Stage, b: Stage): boolean {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    Date.parse(a.startAt) === Date.parse(b.startAt) &&
    Date.parse(a.endAt) === Date.parse(b.endAt) &&
    a.amount === b.amount &&
    samePoint(a.from, b.from) &&
    samePoint(a.to, b.to)
  );
}

function describe(stage: Stage | undefined): string {
  return stage ? `'${stage.id}' (${stage.kind}, ${stage.startAt} → ${stage.endAt}, ₹${stage.amount ?? 'null'})` : 'nothing';
}

/**
 * Replan rules on top of the plan checks. Frozen: every stage up to and including the last fixed event or anchor before
 * the changed stage (nothing if there is none), every booked stage anywhere, and every on-board or done stage. Fixed
 * events never move. Sightseeing stops freeze nothing and may be moved, replaced or dropped.
 */
export function replanErrors(
  base: Journey,
  next: Pick<Journey, 'stages'>,
  change: { stageId: string; action: ReplanAction },
  booked: ReadonlySet<string> = new Set(),
  statuses: ReadonlyMap<string, StageStatus> = new Map(),
): string[] {
  const errors: string[] = [];
  const before = [...base.stages].sort((a, b) => a.order - b.order);
  const after = [...next.stages].sort((a, b) => a.order - b.order);
  const at = before.findIndex((s) => s.id === change.stageId);
  if (at < 0) return [`Stage '${change.stageId}' is not in journey version ${base.version}`];
  const lastEvent = before.slice(0, at).map(isFixedEvent).lastIndexOf(true);
  for (let i = 0; i <= lastEvent; i++) {
    const was = before[i]!;
    const now = after[i];
    if (!now || !sameStage(was, now)) errors.push(`Stage ${i + 1} must stay ${describe(was)} because it is at or before '${before[lastEvent]!.id}', the last fixed event before '${change.stageId}', but it is ${describe(now)}`);
  }
  for (const was of before.filter((s) => booked.has(s.id))) {
    if (!after.some((now) => sameStage(was, now) && now.title === was.title)) errors.push(`Stage ${describe(was)} is booked and must come back unchanged`);
  }
  for (const was of before.filter((s) => HELD_STATUSES.includes(statuses.get(s.id) ?? 'planned'))) {
    if (!after.some((now) => sameStage(was, now) && now.title === was.title)) errors.push(`Stage ${describe(was)} is ${statuses.get(was.id)} and must come back unchanged`);
  }
  for (const was of before.filter((s) => isFixedEvent(s) && s.event)) {
    if (isSoftGoal(was)) {
      // A soft arrival goal may move to the new arrival, but stays on its day and at its place.
      const moved = after.find((s) => isSoftGoal(s) && s.event!.label === was.event!.label && samePoint(s.event!.place, was.event!.place));
      if (!moved) errors.push(`Event stage '${was.id}' (${was.event!.label}) is missing`);
      else if (istDayOf(moved.event!.at) !== istDayOf(was.event!.at)) errors.push(`Event stage '${moved.id}' (${was.event!.label}) must stay on ${istDayOf(was.event!.at)}`);
      continue;
    }
    const now = after.find((s) => isFixedEvent(s) && s.event?.label === was.event!.label && Date.parse(s.event.at) === Date.parse(was.event!.at));
    if (!now) errors.push(`Event stage '${was.id}' (${was.event!.label} at ${was.event!.at}) is missing or moved`);
    else if (Date.parse(now.startAt) !== Date.parse(was.startAt) || Date.parse(now.endAt) !== Date.parse(was.endAt) || !samePoint(now.event!.place, was.event!.place)) {
      errors.push(`Event stage '${now.id}' (${was.event!.label}) must keep its times ${was.startAt} → ${was.endAt} and place ${was.event!.place.name}`);
    }
  }
  const changed = before[at]!;
  const kept = after.find((s) => s.id === changed.id && sameStage(changed, s) && s.title === changed.title);
  if (kept) {
    const why = { remove: 'was to be removed but is still there unchanged', alternative: 'came back unchanged; an alternative must differ', heal: 'came back unchanged; a heal must change it' }[change.action];
    errors.push(`Stage '${changed.id}' ${why}`);
  }
  return errors;
}

/** A replan moved a soft arrival goal: the trip's "Arrive at" event follows it (same label and day). */
export function moveSoftGoals(trip: ITrip, stages: Stage[]): void {
  for (const event of trip.events ?? []) {
    if (!isArrivalAnchor(event.label)) continue;
    const day = istDayOf(event.at.toISOString());
    // Label and day: the stored place is the resolved town, the stage's the venue point, so names can differ.
    const goal = stages.find((s) => isSoftGoal(s) && s.event!.label === event.label && istDayOf(s.event!.at) === day);
    if (goal && Date.parse(goal.event!.at) !== event.at.getTime()) event.at = new Date(goal.event!.at);
  }
}

export async function saveAgentJourney(trip: ITrip, raw: unknown, save: AgentJourneySave): Promise<Journey> {
  const parsed = parseAgentJourney(raw);
  const draft = { title: parsed.title, stages: parsed.stages, warnings: parsed.warnings, ...(parsed.freeDays ? { freeDays: parsed.freeDays } : {}) };
  if (save.base) {
    const newer = await JourneyVersion.findOne({ tripId: trip._id, version: { $gt: save.base.version } }, { version: 1 }).sort({ version: -1 }).lean().exec();
    if (newer) throw new AppError('JOURNEY_BUSY', `The journey moved to version ${newer.version} while this replan of version ${save.base.version} ran`);
    const booked = await bookedStageIds(trip);
    const action: ReplanAction = save.action ?? (save.reason === 'remove' ? 'remove' : save.reason === 'auto_heal' ? 'heal' : 'alternative');
    const repeat = action === 'alternative' ? repeatedOption(save.base, parsed, save.changedFromStageId ?? '') : null;
    if (repeat) {
      throw new AppError('NO_ALTERNATIVE', `No other option for ${repeat.title}: the agent offered the same ${repeat.mode} again`, { stageId: save.changedFromStageId, offered: repeat.id });
    }
    // Statuses are read now, not when the run started: a stage marked on board mid-run is protected too.
    const statuses = await statusesFor(trip, trip.currentJourneyVersion ?? save.base.version);
    const errors = replanErrors(save.base, parsed, { stageId: save.changedFromStageId ?? '', action }, booked, statuses);
    if (errors.length) throw new AppError('AI_OUTPUT_INVALID', 'The replan changed stages it must keep', { errors });
    moveSoftGoals(trip, parsed.stages);
  }
  const checked = buildJourney(trip, draft, 1);
  const errors = untraceable(checked.stages, await toolResults(save.requestId), save.base?.stages);
  if (errors.length) throw new AppError('AI_OUTPUT_INVALID', 'Some stages do not trace back to a tool result from this run', { errors });
  await syncTripDates(trip, checked);
  const options: SaveJourneyOptions = { reason: save.reason, ...(save.changedFromStageId ? { changedFromStageId: save.changedFromStageId } : {}), ...(save.summarize ? { healSummary: save.summarize(checked) } : {}) };
  const journey = await saveJourneyVersion(trip, draft, save.createdBy, options);
  announceJourney(trip, journey, options);
  return journey;
}
