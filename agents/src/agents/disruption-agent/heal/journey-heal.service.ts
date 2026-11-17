/**
 * Journey Heal (disruption agent, replan mode, action 'heal')
 *
 * The backend reports a disruption on one stage (delay, cancel, running_late, weather).
 * Heal keeps every following event reachable with at least MIN_EVENT_BUFFER_MIN (30) minutes to spare:
 *
 * 1. Stages before the affected one come back exactly as they were. So does any stage with status
 *    on_board or done (for an on_board delayed stage the backend has already moved its endAt).
 * 2. From the affected stage on, each leg up to the next event is first re-timed (same stages, later
 *    times). If that can't reach the event in time (missed connection, cancelled service, wrong place),
 *    the trip planner's leg planner builds a new leg from the tool gateway.
 *    The leg after the last fixed event (the trip home, or the last leg) is planned towards where the trip ends,
 *    on the day it was planned for if anything still runs, else the day after (the summary says so).
 *    A late cab whose next leg breaks is replaced by a new cab from its pickup; if that is not enough, the leg is
 *    planned again from the pickup (e.g. a later train).
 * 3. If no tool option arrives in time, heal fails with the reason. It never invents options. The error carries one
 *    line for the traveller (PlannerError.alert, sent as data.alert and warnings[0]): how late they will be, or how
 *    little time they will have, with the leg as it is.
 *
 * Sightseeing stops (event.kind 'sightseeing') are optional: only fixed events end a leg and are kept
 * at their time. Sightseeing stops inside a leg move with the delay; when that no longer reaches the
 * fixed event, heal first shortens them (latest first, to SHORT_VISIT_MIN), then drops them (latest
 * first, the cabs around a dropped stop becoming one cab from estimate_commute) before it re-plans the
 * leg or fails. The summary says which stops were shortened or dropped.
 *
 * Signals:
 * - delay, weather with minutes: the affected stage runs `minutes` late (startAt and endAt move, unless
 *   it is on_board, where the backend has already moved endAt).
 * - running_late: the traveller reaches the affected stage `minutes` late. A commute or stay moves; a
 *   train or flight is kept if there is still time to board, otherwise it is missed and replaced.
 * - cancel, weather without minutes: the affected stage is gone and is replaced from where it started.
 */

import { logger } from '../../../core/logger.js';
import { ClaudeToolsClient } from '../../../integrations/claude/claude-tools.client.js';
import {
  computeTotals,
  isFixedEvent,
  isSightseeing,
  Journey,
  MapPoint,
  MAX_CONNECT_KM,
  MIN_EVENT_BUFFER_MIN,
  Stage,
  validateJourney,
} from '../../../shared/contracts/journey.js';
import { Preferences } from '../../../shared/contracts/preferences.js';
import { PlannerError } from '../../../runtime/journey/gateway-journey-planner.service.js';
import {
  BOARD_MIN,
  gatewayLegPlanner,
  GatewayLegPlanner,
  istClock,
  istDate,
  kmBetween,
  LegCursor,
  LegPlan,
  LegPlanOptions,
  Source,
} from '../../../runtime/journey/gateway-leg-planner.service.js';
import { addDays, istDateOf } from '../../../runtime/journey/ist-time.js';
import { ARRIVAL_WINDOW } from '../../../runtime/journey/option-scoring.js';
import { isSoftGoal, moveSoftGoal, softGoalLatest } from '../../../runtime/journey/soft-goal.js';
import { FROZEN_STATUSES, HealChange } from './heal.schema.js';
import { withCommuteFlags } from '../../../runtime/journey/commute-alternatives.js';

/** A stage as the backend sent it: the contract fields plus whatever it carries (e.g. status). */
type RawStage = Stage & { status?: string; [key: string]: unknown };

export interface HealInput {
  toolBaseUrl: string;
  authToken?: string;
  tripId: string;
  currentJourney: unknown;
  change: unknown;
  preferences?: unknown;
  onProgress?: (step: string, message?: string) => Promise<void>;
}

export interface HealResult {
  /** The full journey. Unchanged stages are returned as sent, including fields such as status. */
  journey: Record<string, unknown>;
  /** One line for the traveller; the route puts it in warnings[0]. */
  summary: string;
  warnings: string[];
  sources: Source[];
}

interface HealedLeg {
  /** The fixed event the new leg reaches, or none for the trip's last leg (towards `to`). */
  event?: Stage;
  to?: MapPoint;
  plan: LegPlan;
}

/** A sightseeing stop is shortened to this before it is dropped. */
const SHORT_VISIT_MIN = 45;
/** A late cab is replaced by a new one that picks the traveller up at most this long after the planned start. */
const REBOOK_PICKUP_MIN = 10;

/** What fitting a leg needs from the heal run: the tools, for a cab around a dropped stop. */
interface FitContext {
  client: ClaudeToolsClient;
  tripId: string;
  newVersion: number;
  sources: Source[];
  /** Cabs around dropped stops, by stop id, so a leg checked twice asks the tools once. */
  bridges: Map<string, RawStage | null>;
}

interface FittedLeg {
  stages: RawStage[];
  changed: boolean;
  cursor: LegCursor;
  dropped: string[];
  shortened: string[];
}

const ms = (iso: string) => Date.parse(iso);
const minutesBetween = (from: string, to: string) => Math.ceil((ms(to) - ms(from)) / 60000);

function startPoint(stage: Stage): MapPoint | undefined {
  return stage.from ?? stage.event?.place ?? stage.to;
}

function endPoint(stage: Stage): MapPoint | undefined {
  return stage.to ?? stage.event?.place ?? stage.from;
}

function isFrozen(stage: RawStage): boolean {
  return (
    typeof stage.status === 'string' &&
    (FROZEN_STATUSES as readonly string[]).includes(stage.status)
  );
}

export class JourneyHealService {
  constructor(private readonly legPlanner: GatewayLegPlanner = gatewayLegPlanner) {}

  public async heal(input: HealInput): Promise<HealResult> {
    const changeParsed = HealChange.safeParse(input.change);
    if (!changeParsed.success) {
      const issues = changeParsed.error.issues.map(
        i => `${i.path.join('.') || 'change'}: ${i.message}`,
      );
      throw new PlannerError('failed', `The heal request is not valid: ${issues.join('; ')}`);
    }
    const change = changeParsed.data;

    const journeyParsed = Journey.safeParse(input.currentJourney);
    if (!journeyParsed.success) {
      const issues = journeyParsed.error.issues
        .slice(0, 5)
        .map(i => `${i.path.join('.')}: ${i.message}`);
      throw new PlannerError(
        'failed',
        `currentJourney does not match the Journey contract: ${issues.join('; ')}`,
      );
    }
    const journey = journeyParsed.data;
    // The stages as sent (same order as journey.stages), so fields the contract does not list, such as
    // status, come back untouched.
    const raw: RawStage[] = JSON.parse(
      JSON.stringify((input.currentJourney as { stages: unknown[] }).stages),
    );

    const prefsParsed = Preferences.safeParse(input.preferences ?? {});
    const preferences: Preferences = prefsParsed.success ? prefsParsed.data : {};

    const a = raw.findIndex(s => s.id === change.stageId);
    if (a === -1)
      throw new PlannerError('failed', `Stage '${change.stageId}' is not in the journey`);
    const affected = raw[a];
    if (affected.kind === 'event' && !isSightseeing(affected)) {
      throw new PlannerError(
        'failed',
        `'${affected.title}' is an event at a fixed time; heal can only move the travel around it`,
      );
    }

    const client = new ClaudeToolsClient({ baseUrl: input.toolBaseUrl, token: input.authToken });
    await input.onProgress?.(
      'Understanding your trip',
      `Checking how ${this.signalText(change, affected)}`,
    );

    const newVersion = journey.version + 1;
    const out: RawStage[] = raw.slice(0, a);
    const sources: Source[] = [];
    const notes: string[] = [];
    const healed: HealedLeg[] = [];
    const dropped: string[] = [];
    const shortened: string[] = [];
    let retimed = false;
    const fit: FitContext = { client, tripId: input.tripId, newVersion, sources, bridges: new Map() };

    // 1. The affected stage.
    const m = change.signal.minutes ?? 0;
    const prev = raw[a - 1];
    let cursor: LegCursor;
    let replaced = false;
    const fallbackPoint = startPoint(affected) ?? endPoint(affected);
    if (!fallbackPoint)
      throw new PlannerError('failed', `Stage '${affected.id}' has no place to plan from`);

    const kind = change.signal.kind;
    if (isFrozen(affected)) {
      out.push(affected);
      cursor = { point: endPoint(affected)!, at: affected.endAt };
    } else if (kind === 'delay' || (kind === 'weather' && m > 0)) {
      const shifted = this.shift(affected, m);
      const replaceable = affected.kind === 'transport' || affected.kind === 'commute';
      if (replaceable && m > 0 && !(await this.nextLegHolds(raw, a, shifted, fit))) {
        // Not boarded yet and the late arrival breaks the next leg: replace it from where it departs. A late cab is
        // replaced by a new one picking up shortly after the planned start.
        replaced = true;
        const at =
          affected.kind === 'commute'
            ? this.addMinutes(affected.startAt, Math.min(m, REBOOK_PICKUP_MIN))
            : this.departureTime(prev, affected);
        cursor = { point: fallbackPoint, at };
      } else {
        out.push(shifted);
        retimed = m > 0;
        cursor = { point: endPoint(shifted)!, at: shifted.endAt };
      }
    } else if (kind === 'running_late') {
      if (affected.kind === 'transport') {
        const readyAt = this.addMinutes(prev ? prev.endAt : affected.startAt, m);
        const board =
          BOARD_MIN[
            affected.mode === 'flight' ? 'flight' : affected.mode === 'bus' ? 'bus' : 'train'
          ];
        if (ms(readyAt) + board * 60000 <= ms(affected.startAt)) {
          out.push(affected);
          cursor = { point: endPoint(affected)!, at: affected.endAt };
        } else {
          replaced = true;
          cursor = { point: fallbackPoint, at: readyAt };
        }
      } else {
        const shifted = this.shift(affected, m);
        if (affected.kind === 'commute' && m > 0 && !(await this.nextLegHolds(raw, a, shifted, fit))) {
          // The traveller is late for a cab and the leg after it no longer works: plan again from the pickup.
          replaced = true;
          cursor = { point: fallbackPoint, at: this.addMinutes(affected.startAt, m) };
        } else {
          out.push(shifted);
          retimed = m > 0;
          cursor = { point: endPoint(shifted)!, at: shifted.endAt };
        }
      }
    } else if (isSightseeing(affected)) {
      // A sightseeing stop that can't happen (closed, weather): leave it out and carry on from there.
      dropped.push(affected.title);
      cursor = { point: fallbackPoint, at: this.departureTime(prev, affected) };
    } else {
      // cancel, or weather with no delay estimate: the service is gone.
      replaced = true;
      cursor = { point: fallbackPoint, at: this.departureTime(prev, affected) };
    }

    // A cancelled, missed or late cab: book the same ride again from the tools, then carry on. If the leg after it
    // still breaks, the new cab is taken back and the leg is planned again from the pickup (e.g. a later train).
    let rebook: { from: LegCursor; redo: RawStage } | null = null;
    if (replaced && affected.kind === 'commute' && affected.from && affected.to) {
      const pickup = cursor;
      const commuteMode =
        affected.mode === 'auto' || affected.mode === 'metro' || affected.mode === 'walk'
          ? affected.mode
          : 'cab';
      const est = await client.estimateCommute({
        tripId: input.tripId,
        from: affected.from,
        to: affected.to,
        mode: commuteMode,
        departAt: cursor.at,
      });
      sources.push({ name: 'estimate_commute', retrievedAt: new Date().toISOString() });
      const redo = {
        ...this.legPlanner.commuteStage(`${affected.id}-h${newVersion}`, est, cursor.at),
        mode: commuteMode,
        title: commuteMode === 'cab' ? `Cab to ${est.toPoint.name}` : affected.title,
      } as RawStage;
      out.push(redo);
      cursor = { point: est.toPoint, at: redo.endAt };
      rebook = { from: pickup, redo };
      replaced = false;
    }

    const exclude = {
      excludeTransportNames: replaced && affected.kind === 'transport' ? [affected.title] : [],
      excludeStayNames: replaced && affected.kind === 'stay' ? [affected.title] : [],
    };

    // 2. Walk the following legs, one event at a time. Later stages keep their gap to the affected
    // stage's planned end; for an on_board delayed stage the backend has already moved endAt by `m`.
    const delayedOnBoard = isFrozen(affected) && (kind === 'delay' || kind === 'weather');
    let prevOriginalEnd = delayedOnBoard ? this.addMinutes(affected.endAt, -m) : affected.endAt;
    let i = a + 1;
    while (i < raw.length) {
      const e = raw.findIndex((s, idx) => idx >= i && isFixedEvent(s));
      const leg = raw.slice(i, e === -1 ? raw.length : e);
      const event = e === -1 ? undefined : raw[e];

      const kept: FittedLeg | null = leg.some(isFrozen)
        ? { stages: leg, changed: false, cursor: this.after(leg, cursor), dropped: [], shortened: [] }
        : await this.fitLeg(leg, cursor, prevOriginalEnd, event, fit);

      if (kept) {
        out.push(...kept.stages);
        retimed ||= kept.changed;
        cursor = kept.cursor;
        dropped.push(...kept.dropped);
        shortened.push(...kept.shortened);
      } else {
        // A new leg replaces this one, sightseeing stops included.
        dropped.push(...leg.filter(isSightseeing).map(s => s.title));
        // Where the traveller got to with the leg as it was: for the lateness alert.
        const asWas = cursor;
        if (rebook && i === a + 1) {
          // The new cab alone does not save the leg: plan the whole leg again from the pickup.
          out.splice(out.indexOf(rebook.redo), 1);
          cursor = rebook.from;
          rebook = null;
        }
        const target = event ? event.title : this.tripEnd(raw).name;
        await input.onProgress?.('Searching transport', `Finding a new way to ${target} from ${cursor.point.name}`);
        let plan: LegPlan;
        try {
          plan = event && isSoftGoal(event)
            ? // A soft arrival goal: any option that day arriving by 20:00 (or the original arrival, if later).
              await this.legPlanner.planReturn(client, cursor, event.event!.place, istDateOf(event.startAt), {
                tripId: input.tripId,
                preferences,
                idPrefix: `${event.id}-h${newVersion}`,
                ...exclude,
                arriveBy: softGoalLatest(event),
                arriveWindow: ARRIVAL_WINDOW,
                endId: 'to-venue',
                onProgress: input.onProgress,
              })
            : event
            ? await this.legPlanner.planLeg(client, cursor, event, {
                tripId: input.tripId,
                preferences,
                idPrefix: `${event.id}-h${newVersion}`,
                ...exclude,
                onProgress: input.onProgress,
              })
            : await this.planToEnd(client, cursor, leg, this.tripEnd(raw), {
                tripId: input.tripId,
                preferences,
                idPrefix: `end-h${newVersion}`,
                ...exclude,
                onProgress: input.onProgress,
              });
        } catch (err) {
          if (!(err instanceof PlannerError)) throw err;
          if (event) throw this.lateAlert(change, affected, leg, asWas, prevOriginalEnd, event, err);
          const head = this.capital(this.signalText(change, affected));
          throw new PlannerError('failed', err.message, `${head}, and we found no other way to ${target} that day or the next.`);
        }
        out.push(...(plan.stages as RawStage[]));
        const last = plan.stages.at(-1);
        if (last) cursor = { point: last.to ?? cursor.point, at: last.endAt };
        sources.push(...plan.sources);
        notes.push(...plan.notes);
        healed.push(event ? { event, plan } : { to: this.tripEnd(raw), plan });
      }

      if (!event) break;
      // A soft arrival goal moves to when the traveller now arrives; a trip event keeps its time.
      const placed = isSoftGoal(event) ? (moveSoftGoal(event, cursor.at) as RawStage) : event;
      if (placed !== event && placed.startAt !== event.startAt) {
        notes.push(`You now arrive in ${event.event!.place.name} at ${istClock(placed.startAt)} (was ${istClock(event.startAt)}).`);
      }
      out.push(placed);
      cursor = { point: event.event!.place, at: placed.endAt };
      prevOriginalEnd = event.endAt;
      i = e + 1;
    }

    // 3. Order, totals, rules.
    let lastOrder = Number.NEGATIVE_INFINITY;
    const stages = out.map((s, idx) => {
      if (idx < a) {
        lastOrder = s.order;
        return s;
      }
      const order = s.order > lastOrder ? s.order : Math.max(lastOrder + 1, 1);
      lastOrder = order;
      // New and moved commutes say whether "Find alternative" has anything to offer.
      const isNew = !raw.some(r => r.id === s.id);
      const flagged = s.kind === 'commute' && isNew ? withCommuteFlags([s])[0]! : s;
      return order === s.order ? flagged : { ...flagged, order };
    });

    this.assertUnchanged(raw, stages, a);

    const events = stages
      .filter(s => isFixedEvent(s) && s.event)
      .map(s => ({ id: s.id, label: s.event!.label, at: s.event!.at }));
    const check = validateJourney({ stages }, { events });
    if (check.errors.length) {
      throw new PlannerError(
        'failed',
        `The healed journey breaks the Journey rules: ${check.errors.join('; ')}`,
      );
    }
    const late = this.tightEvents(stages, a);
    if (late.length) {
      const head = this.capital(this.signalText(change, affected));
      throw new PlannerError('failed', `After healing, ${late.join('; ')}`, `${head}: ${late[0]}, and no faster way was found.`);
    }

    const healedJourney = {
      ...(input.currentJourney as Record<string, unknown>),
      version: newVersion,
      totals: computeTotals(stages, journey.travellers),
      stages,
      warnings: check.warnings,
    };
    const final = Journey.safeParse(healedJourney);
    if (!final.success) {
      const issues = final.error.issues
        .slice(0, 5)
        .map(iss => `${iss.path.join('.')}: ${iss.message}`);
      throw new PlannerError(
        'failed',
        `The healed journey does not match the Journey contract: ${issues.join('; ')}`,
      );
    }

    const summary = this.summary(change, affected, raw, a, healed, retimed, dropped, shortened, rebook?.redo);
    logger.info(
      {
        tripId: input.tripId,
        stageId: change.stageId,
        signal: change.signal.kind,
        healedLegs: healed.length,
        droppedStops: dropped.length,
        reason: change.reason,
      },
      'Journey healed',
    );
    return {
      journey: healedJourney,
      summary,
      warnings: [summary, ...notes, ...check.warnings],
      sources,
    };
  }

  /**
   * Keep a leg's stages, moving commutes and stays later by the delay so their gaps stay the same.
   * Returns null when the leg no longer works: wrong place, a train or flight that can no longer be
   * boarded, or arriving under MIN_EVENT_BUFFER_MIN before the event.
   */
  private retime(
    leg: RawStage[],
    cursor: LegCursor,
    prevOriginalEnd: string,
    event: RawStage | undefined,
    short: Set<string> = new Set(),
    /** false: only the arrival time is wanted (for the lateness alert), not MIN_EVENT_BUFFER_MIN to spare. */
    needBuffer = true,
  ): { stages: RawStage[]; changed: boolean; cursor: LegCursor } | null {
    const stages: RawStage[] = [];
    let c = cursor;
    let origEnd = prevOriginalEnd;
    let changed = false;

    for (const s of leg) {
      const sp = startPoint(s);
      if (sp && kmBetween(c.point, sp) > MAX_CONNECT_KM) return null;
      const delay = Math.max(0, minutesBetween(origEnd, c.at));

      if (s.kind === 'transport') {
        const board =
          BOARD_MIN[s.mode === 'flight' ? 'flight' : s.mode === 'bus' ? 'bus' : 'train'];
        if (ms(c.at) + board * 60000 > ms(s.startAt)) return null;
        stages.push(s);
        c = { point: endPoint(s) ?? c.point, at: s.endAt };
      } else if (s.kind === 'stay') {
        if (ms(c.at) <= ms(s.startAt)) {
          stages.push(s);
        } else {
          if (ms(s.endAt) - ms(c.at) < 60 * 60000) return null;
          stages.push({ ...s, startAt: c.at, durationMin: minutesBetween(c.at, s.endAt) });
          changed = true;
        }
        c = { point: endPoint(s) ?? c.point, at: s.endAt };
      } else if (isSightseeing(s)) {
        // Sightseeing: moves with the delay like a commute, and may be shortened.
        const dur = short.has(s.id) ? Math.min(s.durationMin, SHORT_VISIT_MIN) : s.durationMin;
        let start = delay > 0 ? this.addMinutes(s.startAt, delay) : s.startAt;
        if (ms(start) < ms(c.at)) start = c.at;
        const moved: RawStage =
          start === s.startAt && dur === s.durationMin
            ? s
            : { ...s, startAt: start, endAt: this.addMinutes(start, dur), durationMin: dur, event: { ...s.event!, at: start } };
        if (moved !== s) changed = true;
        stages.push(moved);
        c = { point: endPoint(moved) ?? c.point, at: moved.endAt };
      } else {
        // Commute: move it by the delay so the gap before it stays, and never start before the traveller is there.
        // For the lateness alert (needBuffer false), the earliest arrival: a late cab leaves as soon as the traveller is ready.
        let moved = !needBuffer && ms(c.at) > ms(s.startAt) ? this.shift(s, minutesBetween(s.startAt, c.at)) : delay > 0 ? this.shift(s, delay) : s;
        if (ms(moved.startAt) < ms(c.at)) moved = this.shift(s, minutesBetween(s.startAt, c.at));
        if (moved !== s) changed = true;
        stages.push(moved);
        c = { point: endPoint(moved) ?? c.point, at: moved.endAt };
      }
      origEnd = s.endAt;
    }

    if (event) {
      const venue = event.event!.place;
      if (kmBetween(c.point, venue) > MAX_CONNECT_KM) return null;
      if (needBuffer && isSoftGoal(event)) {
        // A soft arrival goal: arriving any time up to 20:00 that day (or the original arrival, if later) holds.
        if (ms(c.at) > ms(softGoalLatest(event))) return null;
      } else if (needBuffer && ms(c.at) + MIN_EVENT_BUFFER_MIN * 60000 > ms(event.startAt)) return null;
    }
    return { stages, changed, cursor: c };
  }

  /** Whether the leg after the affected stage still reaches its fixed event (shortening or dropping sightseeing if needed). */
  private async nextLegHolds(raw: RawStage[], a: number, shifted: RawStage, fit: FitContext): Promise<boolean> {
    const e = raw.findIndex((s, idx) => idx > a && isFixedEvent(s));
    if (e === -1) return true;
    const leg = raw.slice(a + 1, e);
    if (leg.some(isFrozen)) return true;
    const cursor = { point: endPoint(shifted)!, at: shifted.endAt };
    return (await this.fitLeg(leg, cursor, raw[a].endAt, raw[e], fit)) !== null;
  }

  /**
   * retime, and when that fails, the same leg with its sightseeing stops shortened (latest first),
   * then dropped (latest first; the rest at full length, then shortened). Null when nothing fits.
   */
  private async fitLeg(
    leg: RawStage[],
    cursor: LegCursor,
    prevOriginalEnd: string,
    event: RawStage | undefined,
    fit: FitContext,
  ): Promise<FittedLeg | null> {
    const asIs = this.retime(leg, cursor, prevOriginalEnd, event);
    if (asIs) return { ...asIs, dropped: [], shortened: [] };
    const stops = leg.filter(isSightseeing).reverse();
    if (!stops.length || !event) return null;

    const names = (ids: string[]) => ids.map(id => leg.find(s => s.id === id)!.title);
    const shortenable = stops.filter(s => s.durationMin > SHORT_VISIT_MIN).map(s => s.id);
    for (let k = 1; k <= shortenable.length; k++) {
      const short = new Set(shortenable.slice(0, k));
      const done = this.retime(leg, cursor, prevOriginalEnd, event, short);
      if (done) return { ...done, changed: true, dropped: [], shortened: names([...short]) };
    }

    let current = leg;
    for (let k = 1; k <= stops.length; k++) {
      const next = await this.withoutStop(current, stops[k - 1], cursor, fit);
      if (!next) return null;
      current = next;
      const dropIds = stops.slice(0, k).map(s => s.id);
      const rest = shortenable.filter(id => !dropIds.includes(id));
      for (const short of [new Set<string>(), new Set(rest)]) {
        const done = this.retime(current, cursor, prevOriginalEnd, event, short);
        if (done) return { ...done, changed: true, dropped: names(dropIds), shortened: names([...short]) };
      }
    }
    return null;
  }

  /**
   * The leg without one sightseeing stop: the cab to it, the stop and the cab from it become one cab
   * (estimate_commute), or nothing when the traveller ends up where they started. Null if no cab is found.
   */
  private async withoutStop(leg: RawStage[], stop: RawStage, cursor: LegCursor, fit: FitContext): Promise<RawStage[] | null> {
    const k = leg.findIndex(s => s.id === stop.id);
    const before = leg[k - 1]?.kind === 'commute' ? leg[k - 1] : undefined;
    const after = leg[k + 1]?.kind === 'commute' ? leg[k + 1] : undefined;
    const lo = before ? k - 1 : k;
    const hi = after ? k + 1 : k;
    const from = before ? startPoint(before) : leg[k - 1] ? endPoint(leg[k - 1]) : cursor.point;
    const to = after ? endPoint(after) : leg[k + 1] ? startPoint(leg[k + 1]) : undefined;
    const rest = [...leg.slice(0, lo), ...leg.slice(hi + 1)];
    if (!from || !to || kmBetween(from, to) <= MAX_CONNECT_KM) return rest;

    if (!fit.bridges.has(stop.id)) {
      const startAt = before ? before.startAt : stop.startAt;
      try {
        const est = await fit.client.estimateCommute({ tripId: fit.tripId, from, to, mode: 'cab', departAt: startAt });
        fit.sources.push({ name: 'estimate_commute', retrievedAt: new Date().toISOString() });
        fit.bridges.set(stop.id, this.legPlanner.commuteStage(`${stop.id}-skip-h${fit.newVersion}`, est, startAt) as RawStage);
      } catch (err) {
        logger.warn({ err: (err as Error).message, stop: stop.id }, 'No cab around a dropped sightseeing stop');
        fit.bridges.set(stop.id, null);
      }
    }
    const bridge = fit.bridges.get(stop.id);
    if (!bridge) return null;
    return [...leg.slice(0, lo), bridge, ...leg.slice(hi + 1)];
  }

  /** When the traveller is at the start of the affected stage: the end of the stage before, or its start. */
  private departureTime(prev: RawStage | undefined, affected: RawStage): string {
    return prev && ms(prev.endAt) < ms(affected.startAt) ? prev.endAt : affected.startAt;
  }

  /** Where the trip ends: the end of its last stage (home after the trip back, or the last stop). */
  private tripEnd(raw: RawStage[]): MapPoint {
    for (let k = raw.length - 1; k >= 0; k--) {
      const p = endPoint(raw[k]);
      if (p) return p;
    }
    throw new PlannerError('failed', 'The journey has no place where it ends');
  }

  /**
   * The trip's last leg, after the last fixed event: from the cursor to where the trip ends, on the day the leg was
   * planned for (or the cursor's day, if later), else the day after. Every option comes from the tools.
   */
  private async planToEnd(
    client: ClaudeToolsClient,
    cursor: LegCursor,
    leg: RawStage[],
    to: MapPoint,
    opts: LegPlanOptions,
  ): Promise<LegPlan> {
    if (kmBetween(cursor.point, to) <= MAX_CONNECT_KM) return { stages: [], sources: [], notes: [] };
    const first = leg.find(s => s.kind === 'transport') ?? leg[0];
    const planned = istDate(first ? first.startAt : cursor.at);
    const day = planned > istDate(cursor.at) ? planned : istDate(cursor.at);
    const reasons: string[] = [];
    for (const date of [day, addDays(day, 1)]) {
      try {
        const plan = await this.legPlanner.planReturn(client, cursor, to, date, { ...opts, endId: 'end' });
        // Already at the station or airport: no cab to it.
        const [lead, ...rest] = plan.stages;
        const standing = lead?.kind === 'commute' && rest.length > 0 && lead.from && lead.to && kmBetween(lead.from, lead.to) <= MAX_CONNECT_KM;
        const notes =
          date === day
            ? plan.notes
            : [...plan.notes, `Nothing gets you to ${to.name} on ${day} any more, so the new plan leaves on ${date}. You'll need a place to stay that night.`];
        return { ...plan, stages: standing ? rest : plan.stages, notes };
      } catch (err) {
        if (!(err instanceof PlannerError)) throw err;
        reasons.push(err.message);
      }
    }
    throw new PlannerError('failed', reasons.join(' Also: '));
  }

  /**
   * A leg to a fixed event that nothing can save: the error carries one line for the traveller, how late they will be
   * (or how little time they will have) with the leg as it is, or that no other way was found.
   */
  private lateAlert(
    change: HealChange,
    affected: Stage,
    leg: RawStage[],
    asWas: LegCursor,
    prevOriginalEnd: string,
    event: RawStage,
    err: PlannerError,
  ): PlannerError {
    const head = this.capital(this.signalText(change, affected));
    const label = `${istClock(event.startAt)} ${event.event!.label.charAt(0).toLowerCase()}${event.event!.label.slice(1)}`;
    const reach = this.retime(leg, asWas, prevOriginalEnd, event, new Set(), false);
    if (!reach) {
      return new PlannerError('failed', err.message, `${head}, and we couldn't find another way to make your ${label} in time.`);
    }
    const at = reach.cursor.at;
    const spare = minutesBetween(at, event.startAt);
    const alert =
      spare < 0
        ? `${head}. You'll be about ${-spare} min late for your ${label}: the earliest you can get there is ${istClock(at)}. Let them know you're running late.`
        : `${head}. You'll reach your ${label} at ${istClock(at)}, only ${spare} min before it starts, and no faster way was found.`;
    return new PlannerError('failed', err.message, alert);
  }

  private capital(text: string): string {
    return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  }

  private after(leg: RawStage[], cursor: LegCursor): LegCursor {
    const last = leg[leg.length - 1];
    return last ? { point: endPoint(last) ?? cursor.point, at: last.endAt } : cursor;
  }

  private shift(stage: RawStage, minutes: number): RawStage {
    if (minutes === 0) return stage;
    return {
      ...stage,
      startAt: this.addMinutes(stage.startAt, minutes),
      endAt: this.addMinutes(stage.endAt, minutes),
      extras: stage.extras.map(x =>
        x.startAt ? { ...x, startAt: this.addMinutes(x.startAt, minutes) } : x,
      ),
    };
  }

  private addMinutes(iso: string, minutes: number): string {
    // Keep the +05:30 offset the rest of the journey uses.
    const d = new Date(ms(iso) + minutes * 60000 + 330 * 60000).toISOString().slice(0, 19);
    return `${d}+05:30`;
  }

  /** Stages before the affected one, and every on_board/done stage, must come back as they were sent. */
  private assertUnchanged(before: RawStage[], after: RawStage[], a: number): void {
    const byId = new Map(after.map(s => [s.id, s]));
    for (let idx = 0; idx < before.length; idx++) {
      const s = before[idx];
      if (idx >= a && !isFrozen(s)) continue;
      const now = byId.get(s.id);
      const strip = (x: RawStage) => (idx < a ? x : { ...x, order: 0 });
      if (!now || JSON.stringify(strip(now)) !== JSON.stringify(strip(s))) {
        throw new PlannerError(
          'failed',
          `Heal would change stage '${s.id}', which must stay as it is`,
        );
      }
    }
  }

  /** Events after the affected stage that end up with less than MIN_EVENT_BUFFER_MIN to spare. */
  private tightEvents(stages: RawStage[], a: number): string[] {
    const out: string[] = [];
    stages.forEach((s, idx) => {
      if (idx <= a || !isFixedEvent(s) || isSoftGoal(s)) return;
      const prev = stages[idx - 1];
      if (!prev || isFixedEvent(prev)) return;
      const spare = minutesBetween(prev.endAt, s.startAt);
      if (spare < MIN_EVENT_BUFFER_MIN) {
        out.push(
          `you would reach ${s.title} at ${istClock(prev.endAt)}, only ${spare} min before ${istClock(s.startAt)}`,
        );
      }
    });
    return out;
  }

  private stageName(stage: Stage): string {
    if (stage.kind === 'transport') {
      if (stage.mode === 'train' && !/train/i.test(stage.title)) return `Train ${stage.title}`;
      if (stage.mode === 'flight' && !/flight/i.test(stage.title)) return `Flight ${stage.title}`;
      return stage.title;
    }
    if (stage.kind === 'stay') return `your stay at ${stage.title}`;
    return `your ${stage.title.charAt(0).toLowerCase()}${stage.title.slice(1)}`;
  }

  private signalText(change: HealChange, affected: Stage): string {
    const name = this.stageName(affected);
    const m = change.signal.minutes ?? 0;
    switch (change.signal.kind) {
      case 'delay':
        return `${name} is ${m} min late`;
      case 'cancel':
        return `${name} is cancelled`;
      case 'running_late':
        return `you are running ${m} min late for ${name}`;
      case 'weather':
        return m > 0 ? `weather is holding up ${name} by ${m} min` : `weather has stopped ${name}`;
    }
  }

  private summary(
    change: HealChange,
    affected: Stage,
    raw: RawStage[],
    a: number,
    healed: HealedLeg[],
    retimed: boolean,
    dropped: string[] = [],
    shortened: string[] = [],
    rebooked?: RawStage,
  ): string {
    const what = this.signalText(change, affected);
    const head = `${what.charAt(0).toUpperCase()}${what.slice(1)}.`;
    const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0]);
    const stops =
      (dropped.length ? ` Dropped your stop${dropped.length > 1 ? 's' : ''} at ${list(dropped)} to make it in time.` : '') +
      (shortened.length ? ` Shortened your stop${shortened.length > 1 ? 's' : ''} at ${list(shortened)} to ${SHORT_VISIT_MIN} min.` : '');
    const eventLabel = (ev: Stage) =>
      `${istClock(ev.startAt)} ${ev.event!.label.charAt(0).toLowerCase()}${ev.event!.label.slice(1)}`;

    if (healed.length) {
      const first = healed[0];
      const later = healed.length - 1;
      const more = later
        ? ` Also re-planned travel ${healed[later].event ? 'to' : 'after'} ${later} later event${later > 1 ? 's' : ''}.`
        : '';
      const how = first.plan.transport
        ? `Moved you to ${first.plan.transport.name}`
        : first.plan.stay
          ? `Moved your stay to ${first.plan.stay.name}`
          : `Re-planned your cab`;
      const goal = first.event ? `to reach your ${eventLabel(first.event)}` : `to get you to ${first.to!.name}`;
      // A trip home moved to the next day is said in the summary, not only in the warnings.
      const nextDay = first.event ? '' : first.plan.notes.filter(n => n.startsWith('Nothing gets you')).map(n => ` ${n}`).join('');
      return `${head} ${how} ${goal}.${nextDay}${more}${stops}`;
    }
    const next = raw.slice(a + 1).find(isFixedEvent);
    if (rebooked) {
      const goal = next ? `to reach your ${eventLabel(next)}` : `to ${rebooked.to?.name ?? 'where you were going'}`;
      return `${head} Booked a new ${rebooked.mode === 'cab' ? 'cab' : rebooked.mode ?? 'ride'} ${goal}.${stops}`;
    }
    if (!next)
      return `${head} No events after this stage${retimed ? '; later stages were re-timed' : ''}.${stops}`;
    return retimed || stops
      ? `${head} You still make your ${eventLabel(next)}; later stages were re-timed.${stops}`
      : `${head} You still make your ${eventLabel(next)}; no changes needed.`;
  }
}

export const journeyHealService = new JourneyHealService();
