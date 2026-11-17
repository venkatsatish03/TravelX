/**
 * Gateway Leg Planner (trip planner, single leg)
 *
 * Plans one leg of a journey: from where the traveller is, at a given time, to a locked event stage
 * (planLeg), or to any point on a given day (planReturn: the trip home, and side trips).
 * Used by the trip planner's plan mode and by the disruption agent's heal action.
 *
 * Rules:
 * - Every new train, flight, stay and commute comes from the tool gateway
 *   (search_transport, search_stays, estimate_commute). Nothing is invented: if no option
 *   arrives in time, it throws PlannerError('failed') with the reason.
 * - The traveller must reach the event at least MIN_EVENT_BUFFER_MIN (30) minutes early.
 * - Choice: the user's transport preferences decide which modes are searched first (saved preferred
 *   modes, then the rest, avoided modes only as a last resort). Within that, every card that works is
 *   scored (option-scoring.ts: price, waiting, bad hours, travel time, train class, weighted by the
 *   saved budget style) and the lowest score wins, not simply the cheapest.
 */

import { ClaudeToolsClient } from '../../integrations/claude/claude-tools.client.js';
import { logger } from '../../core/logger.js';
import {
  isArrivalAnchor,
  MapPoint,
  MAX_ROAD_KM,
  MAX_ROAD_MIN,
  MIN_EVENT_BUFFER_MIN,
  Stage,
  StageAlternative,
  StageMode,
} from '../../shared/contracts/journey.js';
import { Preferences } from '../../shared/contracts/preferences.js';
import { CommuteEstimate, StayResult, TransportOption } from '../../shared/contracts/tools.js';
import { PlannerError } from './planner-error.js';
import { addMinutesIst, istAt } from './ist-time.js';
import { OptionFacts, pickStay, ScoreContext, scoreContext, scoreOption, snackTitle } from './option-scoring.js';

export type Source = { name: string; retrievedAt: string };
type CardMode = TransportOption['mode'];

/** Within this distance of the venue the leg is a cab ride, not a train or flight. */
export const LOCAL_LEG_KM = 40;
/** Time to be at the station or airport before departure. */
export const BOARD_MIN: Record<CardMode, number> = { flight: 60, train: 15, bus: 10 };
/** Time from arrival to leaving the station or airport. */
export const EXIT_MIN: Record<CardMode, number> = { flight: 30, train: 10, bus: 5 };
/** Arrival time the planner aims for before an event; MIN_EVENT_BUFFER_MIN is the hard limit. */
const VENUE_AIM_MIN = 45;
/** A stay is added when the traveller arrives on an earlier day with at least this much time to spare. */
const OVERNIGHT_GAP_MIN = 8 * 60;
/** Cards checked with real cab times per search group (each costs one or more estimate_commute). */
const MAX_CANDIDATES = 3;
/** search_transport calls per leg (the metered providers have a small quota). */
const MAX_TRANSPORT_SEARCHES = 4;

export interface LegCursor {
  point: MapPoint;
  at: string;
}

export interface LegPlanOptions {
  tripId: string;
  preferences: Preferences;
  /** Prefix for new stage ids, so they never collide with existing ones. */
  idPrefix: string;
  /** Card names that must not be offered again (e.g. the cancelled train). */
  excludeTransportNames?: string[];
  /** Stay names that must not be offered again (e.g. the cancelled hotel). */
  excludeStayNames?: string[];
  onProgress?: (step: string, message?: string) => Promise<void>;
  /**
   * IST dates to search (plan mode). For each tier of modes (saved preferred, the rest, avoided),
   * every mode of the tier is searched on each date and the best-scoring card wins.
   * Default (heal): one mode and date at a time, the cursor's date then the event's date.
   */
  searchDates?: string[];
  /** Minutes from arrival until the traveller leaves the station or airport. Default EXIT_MIN per mode. */
  exitMin?: number;
  /** The traveller asked for overnight or late travel: departures and arrivals at night are not penalised. */
  nightOk?: boolean;
  /** planReturn: no time was given, so daytime departures score better. */
  daytime?: boolean;
  /** planReturn: must be out of the station or airport by this time. */
  arriveBy?: string;
  /** planReturn: id suffix of the last cab (default 'home'). */
  endId?: string;
  /** Only these modes (the traveller asked for them: "the Friday train"). Default: by preferences. */
  modes?: CardMode[];
  /** Only this service (the traveller named it: "the Chennai Express", "6E 501"). */
  service?: string;
  /** planReturn: a soft arrival goal (minutes after IST midnight); arriving outside it costs in the score, never rejects. */
  arriveWindow?: { from: number; to: number };
  /** planReturn: when no train or flight works, a direct cab of at most this many minutes is used instead. */
  cabFallbackMin?: number;
}

/** "12163 Chennai Express" is the "Chennai Express", "12163" and "chennai express". */
export function matchesService(name: string, wanted: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return serviceKey(name) === serviceKey(wanted) || (norm(wanted).length >= 3 && norm(name).includes(norm(wanted)));
}

export interface LegPlan {
  stages: Stage[];
  sources: Source[];
  transport?: TransportOption;
  stay?: StayResult;
  notes: string[];
}

const ms = (iso: string) => Date.parse(iso);
const ist = addMinutesIst;
export const istDate = (iso: string) => ist(iso, 0).slice(0, 10);
export const istClock = (iso: string) => ist(iso, 0).slice(11, 16);
const minutesBetween = (a: string, b: string) => Math.round((ms(b) - ms(a)) / 60000);
const now = () => new Date().toISOString();

/**
 * A cab or other road leg longer than MAX_ROAD_KM (300 km) or MAX_ROAD_MIN (6 h) is never planned: the leg needs a
 * train or flight instead. Null when the ride is fine, else the reason.
 */
export function roadTooLong(est: Pick<CommuteEstimate, 'km' | 'minutes' | 'toPoint'>): string | null {
  if (est.km <= MAX_ROAD_KM && est.minutes <= MAX_ROAD_MIN) return null;
  const hours = Math.round((est.minutes / 60) * 10) / 10;
  return `the cab to ${est.toPoint.name} would be ${Math.round(est.km)} km (about ${hours} h), more than the ${MAX_ROAD_KM} km a road leg may be`;
}

/** What the traveller is heading for: "Kodaikanal" for an "Arrive in Kodaikanal" goal, else "Interview in Chennai". */
export function goalText(eventStage: Pick<Stage, 'title'> & { event?: { label: string; place: MapPoint } }): string {
  const place = eventStage.event?.place.name;
  if (isArrivalAnchor(eventStage.event?.label ?? eventStage.title)) return place ?? eventStage.title;
  return place && !eventStage.title.toLowerCase().includes(place.toLowerCase()) ? `${eventStage.title} in ${place}` : eventStage.title;
}

/**
 * A card the backend sent without a station or airport point is still an option: the city it leaves from or goes to
 * stands in for the missing point. Logged for the AI team, never a traveller warning.
 */
export function withCityPoints(card: TransportOption, from: MapPoint, to: MapPoint, tripId?: string): TransportOption {
  if (card.fromPoint && card.toPoint) return card;
  logger.info({ tripId, card: card.name, missing: [card.fromPoint ? null : 'fromPoint', card.toPoint ? null : 'toPoint'].filter(Boolean) }, 'Transport option without coordinates; using the city point');
  return { ...card, fromPoint: card.fromPoint ?? from, toPoint: card.toPoint ?? to };
}

export function kmBetween(a: MapPoint, b: MapPoint): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * What identifies a service, whatever the provider calls it: the train number ("12760 Charminar Express" and
 * "Charminar Express (12760)" are both 12760), the flight's airline code and number ("IndiGo 6E 6112", "6E-6112"),
 * else the name without case, spaces or punctuation.
 */
export function serviceKey(name: string): string {
  const train = /(?:^|\D)(\d{5})(?:\D|$)/.exec(name) ?? /^\s*(\d{4})\b/.exec(name);
  if (train) return `#${train[1]}`;
  const flight = /\b([A-Z][A-Z0-9]|[A-Z0-9][A-Z])\s?-?\s?(\d{2,4})\b/.exec(name.toUpperCase());
  if (flight) return `${flight[1]}${flight[2]}`;
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * The same service as `stage`: same mode and train or flight number; or, for a name without a number (a bus
 * operator), the same name at the same departure time.
 */
export function isSameService(card: Pick<TransportOption, 'mode' | 'name' | 'departAt'>, stage: Pick<Stage, 'mode' | 'title' | 'startAt'>): boolean {
  if (card.mode !== stage.mode) return false;
  const key = serviceKey(card.name);
  if (key !== serviceKey(stage.title)) return false;
  const numbered = /\d/.test(key);
  return numbered || Date.parse(card.departAt) === Date.parse(stage.startAt);
}

type ModeEntry = { mode: CardMode; avoided: boolean };

/** Modes in the order to search, with avoided modes last. */
export function modeOrder(preferences: Preferences): ModeEntry[] {
  return modeTiers(preferences).flat();
}

/**
 * Modes in tiers: the saved preferred modes (or train and flight when none are saved), then the
 * other modes the traveller does not avoid, then the avoided ones. 'road' is not a card mode; it is
 * used for side trips (a day-trip cab).
 */
export function modeTiers(preferences: Preferences): ModeEntry[][] {
  const avoid = preferences.transport?.avoid ?? [];
  const explicit = (preferences.transport?.preferred ?? []).filter(
    (m): m is CardMode => (m === 'train' || m === 'flight' || m === 'bus') && !avoid.includes(m),
  );
  const rest = (['train', 'flight'] as const).filter(m => !avoid.includes(m) && !explicit.includes(m));
  const avoided = (['train', 'flight'] as const).filter(m => avoid.includes(m));
  const tiers = explicit.length ? [explicit, rest] : [rest];
  return [...tiers.map(t => t.map(mode => ({ mode, avoided: false }))), avoided.map(mode => ({ mode, avoided: true }))].filter(
    t => t.length > 0,
  );
}

function exitMin(mode: CardMode, opts: Pick<LegPlanOptions, 'exitMin'>): number {
  return opts.exitMin ?? EXIT_MIN[mode];
}

type Search = ModeEntry & { date: string };

/**
 * Groups of (mode, date) searches. The best card of the first group that has one wins.
 * Plan mode (searchDates): per tier of modes and date, all modes of the tier together.
 * Heal (no searchDates): each (mode, date) on its own, mode by mode, as before.
 */
function searchGroups(cursor: LegCursor, arriveBy: string, opts: LegPlanOptions): Search[][] {
  const tiers = askedTiers(opts) ?? modeTiers(opts.preferences);
  if (opts.searchDates?.length) {
    return tiers.flatMap(tier => opts.searchDates!.map(date => tier.map(m => ({ ...m, date }))));
  }
  const dates = [...new Set([istDate(cursor.at), istDate(arriveBy)])];
  return tiers.flat().flatMap(m => dates.map(date => [{ ...m, date }]));
}

/** The modes the traveller asked for, as one tier; null when they did not ask. */
function askedTiers(opts: LegPlanOptions): ModeEntry[][] | null {
  return opts.modes?.length ? [opts.modes.map(mode => ({ mode, avoided: false }))] : null;
}

/** Why a card is not the service the traveller named, or null. */
function notAsked(card: TransportOption, opts: LegPlanOptions): string | null {
  return opts.service && !matchesService(card.name, opts.service) ? `${card.name} is not the ${opts.service}` : null;
}

function searchStep(mode: CardMode): string {
  return mode === 'flight' ? 'Searching flights' : mode === 'train' ? 'Searching trains' : 'Searching buses';
}

/** Adds a rejection reason once: one train listed per class must not crowd out the other reasons. */
function note(rejections: string[], reason: string): void {
  if (!rejections.includes(reason)) rejections.push(reason);
}

interface Built {
  plan: LegPlan;
  facts: OptionFacts;
}

export class GatewayLegPlanner {
  /**
   * Plan cursor -> event. The event stage itself is not returned; it stays as it is.
   */
  public async planLeg(
    client: ClaudeToolsClient,
    cursor: LegCursor,
    eventStage: Stage,
    opts: LegPlanOptions,
  ): Promise<LegPlan> {
    if (eventStage.kind !== 'event' || !eventStage.event) {
      throw new PlannerError('failed', `Stage '${eventStage.id}' is not an event`);
    }
    const venue = eventStage.event.place;
    if (kmBetween(cursor.point, venue) <= LOCAL_LEG_KM) {
      const local = await this.finishToVenue(
        client,
        cursor.point,
        cursor.at,
        eventStage,
        opts,
        'local',
      );
      if (!local.ok) throw new PlannerError('failed', local.reason);
      return { stages: local.stages, sources: local.sources, stay: local.stay, notes: local.notes };
    }
    return this.planIntercity(client, cursor, eventStage, opts);
  }

  private async planIntercity(
    client: ClaudeToolsClient,
    cursor: LegCursor,
    eventStage: Stage,
    opts: LegPlanOptions,
  ): Promise<LegPlan> {
    const event = eventStage.event!;
    const arriveBy = ist(event.at, -MIN_EVENT_BUFFER_MIN);
    const exclude = new Set((opts.excludeTransportNames ?? []).map(serviceKey));
    const ctx = scoreContext(opts.preferences, { nightOk: opts.nightOk });
    const sources: Source[] = [];
    const tried: string[] = [];
    const rejections: string[] = [];
    let searches = 0;

    for (const group of searchGroups(cursor, arriveBy, opts)) {
      const pool: Array<{ card: TransportOption; avoided: boolean }> = [];
      for (const { mode, avoided, date } of group) {
        if (searches >= MAX_TRANSPORT_SEARCHES) break;
        const earliestDepart = ist(cursor.at, BOARD_MIN[mode]);
        if (ms(earliestDepart) >= ms(arriveBy)) continue;

        await opts.onProgress?.(searchStep(mode), `Looking up ${mode}s to ${event.place.name} on ${date}`);
        searches++;
        tried.push(`${mode} on ${date}`);
        const res = await client.searchTransport({
          tripId: opts.tripId,
          from: cursor.point,
          to: event.place,
          date,
          mode,
          departAfter: cursor.at,
          arriveBy,
          ...(mode === 'train' && ctx.trainClass ? { travelClass: ctx.trainClass } : {}),
        });
        sources.push({ name: `search_transport:${mode}`, retrievedAt: now() });

        for (const raw of res.cards) {
          if (raw.mode !== mode || exclude.has(serviceKey(raw.name))) continue;
          const c = withCityPoints(raw, cursor.point, event.place, opts.tripId);
          const why =
            ms(c.departAt) < ms(earliestDepart)
                ? `leaves ${istClock(c.departAt)}, too soon to board from ${cursor.point.name}`
                : ms(ist(c.arriveAt, exitMin(c.mode, opts))) > ms(arriveBy)
                  ? `arrives ${istClock(c.arriveAt)}, too late`
                  : null;
          const other = notAsked(c, opts);
          if (why) note(rejections, `${c.name} ${why}`);
          else if (other) note(rejections, other);
          else pool.push({ card: c, avoided });
        }
      }
      if (!pool.length) continue;

      // Rank on the card alone (the venue cab is not known yet), then check the best few with real cabs.
      const aim = ist(event.at, -VENUE_AIM_MIN);
      const ranked = pool
        .map(p => ({ ...p, pre: scoreOption(this.cardFacts(p.card, minutesBetween(ist(p.card.arriveAt, exitMin(p.card.mode, opts)), aim)), ctx).total }))
        .sort((a, b) => a.pre - b.pre || ms(a.card.arriveAt) - ms(b.card.arriveAt));

      let best: (Built & { score: number }) | null = null;
      for (const { card, avoided } of ranked.slice(0, MAX_CANDIDATES)) {
        const built = await this.outbound(client, cursor, card, avoided, eventStage, opts, sources, rejections);
        if (!built) continue;
        const score = scoreOption(built.facts, ctx).total;
        if (!best || score < best.score) best = { ...built, score };
      }
      if (best) {
        const mainStage = best.plan.stages.find(s => s.kind === 'transport');
        if (mainStage) {
          mainStage.alternatives = ranked.slice(0, 5).map((r, idx) => ({
            id: `alt_${(r.card.id || r.card.name).replace(/[^a-zA-Z0-9_-]/g, '_')}_${idx}`,
            title: r.card.name,
            subtitle: `${r.card.travelClass || ''} · ₹${r.card.amount}`.trim(),
            mode: r.card.mode,
            amount: r.card.amount,
            valueState: r.card.valueState,
            departureTime: r.card.departAt,
            arrivalTime: r.card.arriveAt,
            durationMinutes: r.card.durationMin,
            providerSource: `search_transport:${r.card.mode}`,
            category: (idx === 0 ? 'best' : idx === 1 ? 'cheapest' : idx === 2 ? 'fastest' : 'comfort') as any,
            confidence: 0.95,
            provenance: {
              provider: `search_transport:${r.card.mode}`,
              retrievedAt: r.card.retrievedAt || new Date().toISOString(),
              isLiveQuote: r.card.valueState === 'quote',
            },
            metadata: {
              mode: r.card.mode,
              travelClass: r.card.travelClass,
            },
          }));
        }
        return { ...best.plan, sources };
      }
    }

    const why = rejections.length ? ` (${rejections.slice(0, 4).join('; ')})` : '';
    throw new PlannerError(
      'failed',
      `No option from ${cursor.point.name} reaches ${goalText(eventStage)} by ${istClock(arriveBy)} ` +
        `(${MIN_EVENT_BUFFER_MIN} min before ${istClock(event.at)}). Searched ${tried.join(', ') || 'nothing: not enough time to board'}${why}.`,
    );
  }

  /** Facts for scoring a card before the cabs are known. */
  private cardFacts(card: TransportOption, waitMin: number | null): OptionFacts {
    return {
      mode: card.mode,
      travelClass: card.travelClass,
      price: card.amount,
      departAt: card.departAt,
      arriveAt: card.arriveAt,
      travelMin: card.durationMin,
      waitMin,
    };
  }

  /** Cab to the station or airport, the card, then on to the venue. Null (with the reason recorded) when it does not fit. */
  private async outbound(
    client: ClaudeToolsClient,
    cursor: LegCursor,
    card: TransportOption,
    avoided: boolean,
    eventStage: Stage,
    opts: LegPlanOptions,
    sources: Source[],
    rejections: string[],
  ): Promise<Built | null> {
    const toStation = await client.estimateCommute({
      tripId: opts.tripId,
      from: cursor.point,
      to: card.fromPoint!,
      mode: 'cab',
      departAt: cursor.at,
    });
    sources.push({ name: 'estimate_commute', retrievedAt: now() });
    const farStation = roadTooLong(toStation);
    if (farStation) {
      rejections.push(`${card.name}: ${farStation}`);
      return null;
    }
    const leaveAt = ist(card.departAt, -(BOARD_MIN[card.mode] + toStation.minutes));
    if (ms(leaveAt) < ms(cursor.at)) {
      rejections.push(`${card.name}: the ${toStation.minutes} min cab to ${toStation.toPoint.name} is too long`);
      return null;
    }

    const readyAt = ist(card.arriveAt, exitMin(card.mode, opts));
    const finish = await this.finishToVenue(client, card.toPoint!, readyAt, eventStage, opts, card.mode);
    if (!finish.ok) {
      rejections.push(`${card.name}: ${finish.reason}`);
      return null;
    }
    sources.push(...finish.sources);

    const notes = [...finish.notes];
    if (avoided) {
      notes.push(`Used a ${card.mode} although you avoid ${card.mode}s: nothing else reaches ${eventStage.title} in time.`);
    }
    const stages = [
      this.commuteStage(`${opts.idPrefix}-to-${card.mode === 'flight' ? 'airport' : 'station'}`, toStation, leaveAt),
      this.transportStage(`${opts.idPrefix}-${card.mode}`, card, opts.preferences),
      ...finish.stages,
    ];
    // Waiting: from out of the station or airport to the venue cab. A night in a stay is not waiting.
    const venueCab = finish.stages[finish.stages.length - 1];
    const waitMin = finish.stay ? null : minutesBetween(readyAt, venueCab.startAt);
    const price = stages.reduce((sum, s) => sum + (s.amount ?? 0), 0);
    return {
      plan: { stages, sources, transport: card, stay: finish.stay, notes },
      facts: { ...this.cardFacts(card, waitMin), price, travelMin: card.durationMin + toStation.minutes },
    };
  }

  /**
   * Cursor -> `to` on `date` (IST): cab to the station or airport, the train or flight, cab to `to`.
   * The trip home, and the legs of a side trip. Cards must leave on that date, no earlier than the
   * cursor allows (and arrive by opts.arriveBy when given). Every card that fits is scored; with
   * opts.daytime (no time given) daytime departures score better. Nothing is invented: if no card
   * works it throws PlannerError('failed') with the reason.
   */
  public async planReturn(
    client: ClaudeToolsClient,
    cursor: LegCursor,
    to: MapPoint,
    date: string,
    opts: LegPlanOptions,
  ): Promise<LegPlan> {
    const sources: Source[] = [];
    const endId = opts.endId ?? 'home';
    if (kmBetween(cursor.point, to) <= LOCAL_LEG_KM) {
      const cab = await client.estimateCommute({ tripId: opts.tripId, from: cursor.point, to, mode: 'cab', departAt: cursor.at });
      sources.push({ name: 'estimate_commute', retrievedAt: now() });
      return { stages: [this.commuteStage(`${opts.idPrefix}-${endId}`, cab, cursor.at)], sources, notes: [] };
    }

    const ctx: ScoreContext = scoreContext(opts.preferences, { nightOk: opts.nightOk, daytime: opts.daytime, arriveWindow: opts.arriveWindow });
    const exclude = new Set((opts.excludeTransportNames ?? []).map(serviceKey));
    const tried: string[] = [];
    const rejections: string[] = [];
    let searches = 0;
    for (const tier of askedTiers(opts) ?? modeTiers(opts.preferences)) {
      const pool: Array<{ card: TransportOption; avoided: boolean }> = [];
      for (const { mode, avoided } of tier) {
        if (searches >= MAX_TRANSPORT_SEARCHES) break;
        const earliestDepart = ist(cursor.at, BOARD_MIN[mode]);
        await opts.onProgress?.(searchStep(mode), `Looking up ${mode}s to ${to.name} on ${date}`);
        searches++;
        tried.push(`${mode} on ${date}`);
        const res = await client.searchTransport({
          tripId: opts.tripId,
          from: cursor.point,
          to,
          date,
          mode,
          departAfter: earliestDepart,
          ...(opts.arriveBy ? { arriveBy: opts.arriveBy } : {}),
          ...(mode === 'train' && ctx.trainClass ? { travelClass: ctx.trainClass } : {}),
        });
        sources.push({ name: `search_transport:${mode}`, retrievedAt: now() });

        for (const raw of res.cards) {
          if (raw.mode !== mode || exclude.has(serviceKey(raw.name))) continue;
          const c = withCityPoints(raw, cursor.point, to, opts.tripId);
          const why =
            istDate(c.departAt) !== date
                ? `leaves on ${istDate(c.departAt)}, not ${date}`
                : ms(c.departAt) < ms(earliestDepart)
                  ? `leaves ${istClock(c.departAt)}, too soon to board`
                  : opts.arriveBy && ms(ist(c.arriveAt, exitMin(c.mode, opts))) > ms(opts.arriveBy)
                    ? `arrives ${istClock(c.arriveAt)}, too late`
                    : null;
          const other = notAsked(c, opts);
          if (why) note(rejections, `${c.name} ${why}`);
          else if (other) note(rejections, other);
          else pool.push({ card: c, avoided });
        }
      }

      const ranked = pool
        .map(p => ({ ...p, pre: scoreOption(this.cardFacts(p.card, null), ctx).total }))
        .sort((a, b) => a.pre - b.pre || ms(a.card.departAt) - ms(b.card.departAt));

      let best: (Built & { score: number }) | null = null;
      for (const { card, avoided } of ranked.slice(0, MAX_CANDIDATES)) {
        const toStation = await client.estimateCommute({
          tripId: opts.tripId,
          from: cursor.point,
          to: card.fromPoint!,
          mode: 'cab',
          departAt: cursor.at,
        });
        sources.push({ name: 'estimate_commute', retrievedAt: now() });
        const farStation = roadTooLong(toStation);
        if (farStation) {
          rejections.push(`${card.name}: ${farStation}`);
          continue;
        }
        const leaveAt = ist(card.departAt, -(BOARD_MIN[card.mode] + toStation.minutes));
        if (ms(leaveAt) < ms(cursor.at)) {
          rejections.push(`${card.name}: the ${toStation.minutes} min cab to ${toStation.toPoint.name} is too long`);
          continue;
        }
        const outAt = ist(card.arriveAt, exitMin(card.mode, opts));
        const onward = await client.estimateCommute({ tripId: opts.tripId, from: card.toPoint!, to, mode: 'cab', departAt: outAt });
        sources.push({ name: 'estimate_commute', retrievedAt: now() });
        const farOnward = roadTooLong(onward);
        if (farOnward) {
          rejections.push(`${card.name}: ${farOnward}`);
          continue;
        }
        const stages = [
          this.commuteStage(`${opts.idPrefix}-to-${card.mode === 'flight' ? 'airport' : 'station'}`, toStation, leaveAt),
          this.transportStage(`${opts.idPrefix}-${card.mode}`, card, opts.preferences),
          this.commuteStage(`${opts.idPrefix}-${endId}`, onward, outAt),
        ];
        const notes = avoided
          ? [`Used a ${card.mode} to ${to.name} although you avoid ${card.mode}s: nothing else runs on ${date}.`]
          : [];
        const price = stages.reduce((sum, s) => sum + (s.amount ?? 0), 0);
        const facts = { ...this.cardFacts(card, null), price, travelMin: card.durationMin + toStation.minutes };
        const score = scoreOption(facts, ctx).total;
        if (!best || score < best.score) best = { plan: { stages, sources, transport: card, notes }, facts, score };
      }
      if (best) {
        const mainStage = best.plan.stages.find(s => s.kind === 'transport');
        if (mainStage) {
          mainStage.alternatives = ranked.slice(0, 5).map((r, idx) => ({
            id: `alt_${(r.card.id || r.card.name).replace(/[^a-zA-Z0-9_-]/g, '_')}_${idx}`,
            title: r.card.name,
            subtitle: `${r.card.travelClass || ''} · ₹${r.card.amount}`.trim(),
            mode: r.card.mode,
            amount: r.card.amount,
            valueState: r.card.valueState,
            departureTime: r.card.departAt,
            arrivalTime: r.card.arriveAt,
            durationMinutes: r.card.durationMin,
            providerSource: `search_transport:${r.card.mode}`,
            category: (idx === 0 ? 'best' : idx === 1 ? 'cheapest' : idx === 2 ? 'fastest' : 'comfort') as any,
            confidence: 0.95,
            provenance: {
              provider: `search_transport:${r.card.mode}`,
              retrievedAt: r.card.retrievedAt || new Date().toISOString(),
              isLiveQuote: r.card.valueState === 'quote',
            },
            metadata: {
              mode: r.card.mode,
              travelClass: r.card.travelClass,
            },
          }));
        }
        return { ...best.plan, sources };
      }
    }

    const why = rejections.length ? ` (${rejections.slice(0, 4).join('; ')})` : '';
    if (opts.cabFallbackMin) {
      const cab = await client.estimateCommute({ tripId: opts.tripId, from: cursor.point, to, mode: 'cab', departAt: cursor.at });
      sources.push({ name: 'estimate_commute', retrievedAt: now() });
      if (cab.minutes <= opts.cabFallbackMin && !roadTooLong(cab)) {
        const hours = Math.round((cab.minutes / 60) * 10) / 10;
        // A soft arrival goal: leave in the morning, not at the earliest the cursor allows.
        const morning = istAt(date, '08:00');
        const startAt = opts.arriveWindow && ms(morning) > ms(cursor.at) ? morning : cursor.at;
        return {
          stages: [this.commuteStage(`${opts.idPrefix}-${endId}`, cab, startAt)],
          sources,
          notes: [`No ${tried.length ? 'flight or train' : 'flight'} to ${to.name} on ${date} fits, so this leg is a cab (about ${hours} h).`],
        };
      }
    }
    const local = kmBetween(cursor.point, to) <= MAX_ROAD_KM ? '' : ` It is too far to go by cab (over ${MAX_ROAD_KM} km).`;
    throw new PlannerError(
      'failed',
      `No train or flight from ${cursor.point.name} to ${to.name} on ${date} after ${istClock(cursor.at)}. ` +
        `Searched ${tried.join(', ') || 'nothing'}${why}.${local}`,
    );
  }

  /**
   * From a point (station, airport, or where the traveller is) to the venue, adding a stay when the
   * traveller arrives on an earlier day with a night to spare.
   */
  private async finishToVenue(
    client: ClaudeToolsClient,
    from: MapPoint,
    readyAt: string,
    eventStage: Stage,
    opts: LegPlanOptions,
    via: string,
  ): Promise<
    | { ok: true; stages: Stage[]; sources: Source[]; stay?: StayResult; notes: string[] }
    | { ok: false; reason: string }
  > {
    const event = eventStage.event!;
    const latestArrive = ms(ist(event.at, -MIN_EVENT_BUFFER_MIN));
    const sources: Source[] = [];
    const notes: string[] = [];
    const needsStay =
      istDate(readyAt) < istDate(event.at) &&
      ms(event.at) - ms(readyAt) >= OVERNIGHT_GAP_MIN * 60000;

    if (needsStay) {
      const res = await client.searchStays({
        tripId: opts.tripId,
        near: from,
        checkIn: istDate(readyAt),
        checkOut: istDate(event.at),
      });
      sources.push({ name: 'search_stays', retrievedAt: new Date().toISOString() });
      const exclude = new Set(opts.excludeStayNames ?? []);
      const stay = pickStay(res.stays.filter(s => !exclude.has(s.name)), opts.preferences);

      if (stay) {
        const stayPoint: MapPoint = {
          name: stay.name,
          lat: stay.lat ?? from.lat,
          lng: stay.lng ?? from.lng,
        };
        const toStay = await client.estimateCommute({
          tripId: opts.tripId,
          from,
          to: stayPoint,
          mode: 'cab',
          departAt: readyAt,
        });
        const toVenue = await client.estimateCommute({
          tripId: opts.tripId,
          from: stayPoint,
          to: event.place,
          mode: 'cab',
          departAt: ist(event.at, -(VENUE_AIM_MIN + 60)),
        });
        sources.push(
          { name: 'estimate_commute', retrievedAt: new Date().toISOString() },
          { name: 'estimate_commute', retrievedAt: new Date().toISOString() },
        );
        const checkInAt = ist(readyAt, toStay.minutes);
        const leaveStayAt = ist(event.at, -(VENUE_AIM_MIN + toVenue.minutes));
        if (ms(leaveStayAt) > ms(checkInAt) && !roadTooLong(toStay) && !roadTooLong(toVenue)) {
          return {
            ok: true,
            stages: [
              this.commuteStage(`${opts.idPrefix}-to-stay`, toStay, readyAt),
              this.stayStage(`${opts.idPrefix}-stay`, stay, stayPoint, checkInAt, leaveStayAt),
              this.commuteStage(`${opts.idPrefix}-to-venue`, toVenue, leaveStayAt),
            ],
            sources,
            stay,
            notes,
          };
        }
      } else {
        notes.push(
          `No stay found near ${from.name}, so the plan goes straight on to ${goalText(eventStage)}.`,
        );
      }
    }

    const commute = await client.estimateCommute({
      tripId: opts.tripId,
      from,
      to: event.place,
      mode: 'cab',
      departAt: readyAt,
    });
    sources.push({ name: 'estimate_commute', retrievedAt: new Date().toISOString() });
    const far = roadTooLong(commute);
    if (far) return { ok: false, reason: far };
    const aimStart = ist(event.at, -(VENUE_AIM_MIN + commute.minutes));
    const startAt = ms(aimStart) > ms(readyAt) ? aimStart : readyAt;
    const endAt = ist(startAt, commute.minutes);
    if (ms(endAt) > latestArrive) {
      return {
        ok: false,
        reason: `the ${commute.minutes} min cab from ${commute.fromPoint.name} reaches ${goalText(eventStage)} at ${istClock(endAt)}, under ${MIN_EVENT_BUFFER_MIN} min before ${istClock(event.at)}`,
      };
    }
    return {
      ok: true,
      stages: [
        this.commuteStage(
          `${opts.idPrefix}-to-venue${via === 'local' ? '-local' : ''}`,
          commute,
          startAt,
        ),
      ],
      sources,
      notes,
    };
  }

  public commuteStage(id: string, est: CommuteEstimate, startAt: string): Stage {
    return {
      id,
      order: 0,
      kind: 'commute',
      title: `Cab to ${est.toPoint.name}`,
      subtitle: `${est.km.toFixed(1)} km · about ${est.minutes} min`,
      from: est.fromPoint,
      to: est.toPoint,
      startAt,
      endAt: ist(startAt, est.minutes),
      durationMin: est.minutes,
      mode: 'cab',
      amount: est.amount,
      valueState: 'estimate',
      locked: false,
      extras: [],
      source: { name: 'estimate_commute', retrievedAt: new Date().toISOString() },
    };
  }

  /** preferences.diet names the snack break on long rides ("Snack break (veg)"). */
  public transportStage(id: string, card: TransportOption, preferences?: Preferences): Stage {
    const extras: Stage['extras'] = [];
    if (card.durationMin >= 240) {
      extras.push({
        id: `${id}-snack`,
        kind: 'break',
        title: snackTitle(preferences),
        startAt: ist(card.departAt, Math.round(card.durationMin / 2)),
        durationMin: 20,
        amount: 150,
        valueState: 'estimate',
      });
    }
    return {
      id,
      order: 0,
      kind: 'transport',
      title: card.name,
      subtitle: [card.travelClass, card.from, card.duration].filter(Boolean).join(' · '),
      from: card.fromPoint!,
      to: card.toPoint!,
      startAt: card.departAt,
      endAt: card.arriveAt,
      durationMin: card.durationMin,
      mode: card.mode as StageMode,
      amount: card.amount,
      valueState: card.valueState,
      locked: false,
      extras,
      source: {
        name: `search_transport:${card.mode}`,
        retrievedAt: card.retrievedAt || new Date().toISOString(),
      },
    };
  }

  public stayStage(
    id: string,
    stay: StayResult,
    point: MapPoint,
    startAt: string,
    endAt: string,
  ): Stage {
    return {
      id,
      order: 0,
      kind: 'stay',
      title: stay.name,
      subtitle: stay.subtitle || 'Overnight stay',
      from: point,
      to: point,
      startAt,
      endAt,
      durationMin: Math.floor((ms(endAt) - ms(startAt)) / 60000),
      amount: stay.amount,
      valueState: stay.valueState,
      locked: false,
      extras: [],
      ...(stay.handoffUrl ? { handoffUrl: stay.handoffUrl } : {}),
      source: { name: 'search_stays', retrievedAt: new Date().toISOString() },
    };
  }
}

export const gatewayLegPlanner = new GatewayLegPlanner();
