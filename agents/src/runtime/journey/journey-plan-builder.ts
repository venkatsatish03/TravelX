/**
 * Journey Plan Builder (plan mode)
 *
 * Builds the stages for a whole trip from home through each event, and back home only when the
 * traveller asked for it. Every train, flight, stay and commute comes from the tool gateway; every
 * sightseeing stop comes from the places provider. Nothing is invented.
 *
 * Timing is scheduled backwards from each event (see GatewayLegPlanner):
 *   cab to the venue ends   <= event start - MIN_EVENT_BUFFER_MIN (30)
 *   train/flight arrives    <= that cab's start - EXIT_BUFFER_MIN (30)
 * Same-day options are searched first; if none fits, the evening before, with a stay on arrival.
 * Among the options that fit, the leg planner picks by score (option-scoring.ts), not just price.
 *
 * Between two things on different days the traveller stays in the city they are in: one stay
 * search for the stretch, a stay stage per night, and on each full free day sightseeing near that
 * city, or a side trip to another city when the traveller asked for one (train or flight there and
 * back, or a day-trip cab, plus sightseeing there).
 *
 * Saved preferences used here: pace and travelsWith (stops per free day), interests (which places),
 * stay and budgetStyle (which stay), transport.preferred 'road' (a cab for side trips); the leg
 * planner uses budgetStyle, travelsWith, trainClass, transport and diet.
 */

import type { ClaudeToolsClient } from '../../integrations/claude/claude-tools.client.js';
import { ClaudeToolsError } from '../../integrations/claude/claude-tools.client.js';
import { FREE_DAY_NOTE, FreeDay, isArrivalAnchor, isSightseeing, MapPoint, MAX_ROAD_KM, MIN_EVENT_BUFFER_MIN, Stage } from '../../shared/contracts/journey.js';
import type { Preferences } from '../../shared/contracts/preferences.js';
import type { StayResult } from '../../shared/contracts/tools.js';
import { GatewayLegPlanner, gatewayLegPlanner, goalText, kmBetween, LegPlan, LegPlanOptions, LOCAL_LEG_KM, Source } from './gateway-leg-planner.service.js';
import { addDays, addMinutesIst as ist, istAt, istClockOf, istDateOf } from './ist-time.js';
import { ARRIVAL_WINDOW, pickStay } from './option-scoring.js';
import { PlannerError } from './planner-error.js';
import { rankByInterests, SightseeingPlace, SightseeingPlacesProvider } from './sightseeing-places.provider.js';

/** Transport must arrive this long before the cab to the venue starts. */
export const EXIT_BUFFER_MIN = MIN_EVENT_BUFFER_MIN;
/** Earliest the traveller leaves on the event day itself. */
const SAME_DAY_FROM = '04:00';
/** Earliest the traveller leaves on the day before (afternoon trains and evening flights). */
const EVENING_FROM = '12:00';
/** Stays end and free days start at this time. */
const MORNING = '09:30';
/** Leave the stay no earlier than this on a return day with no time given. */
const RETURN_FROM = '09:30';
const NEARBY_KM = 25;
/** Side trips: leave the stay from this time, be in the other city by SIDE_ARRIVE_BY, leave it by SIDE_LEAVE_BY. */
const SIDE_FROM = '07:00';
const SIDE_ARRIVE_BY = '13:00';
const SIDE_LEAVE_BY = '17:30';
/** A day-trip cab is only offered when the ride is at most this long each way. */
const MAX_DAY_TRIP_CAB_MIN = 300;
const SIDE_RADIUS_KM = 20;
/** Nothing departs sooner than this after now (time to pack and reach the station). */
export const MIN_LEAD_MIN = 120;
/** Leave no earlier than this on the travel day of a plain destination (no time given), after a night in a stay. */
const SOFT_FROM_STAY = '07:00';
/** A plain destination is not planned from today when nothing could arrive before the window closes. */
const SOFT_LAST_ARRIVAL = '20:00';
/** India, roughly: a point outside this box is abroad when the backend did not say which country it is in. */
const INDIA_BOX = { south: 6.5, north: 35.7, west: 68.0, east: 97.5 };
/** A point within this distance of a place abroad is in the same country. */
const SAME_COUNTRY_KM = 400;

/** Free-day shape by the saved pace. */
const PACE_DAY: Record<'RELAXED' | 'BALANCED' | 'PACKED', { maxVisits: number; dayEnd: string; visitMin: number }> = {
  RELAXED: { maxVisits: 2, dayEnd: '17:30', visitMin: 120 },
  BALANCED: { maxVisits: 3, dayEnd: '18:30', visitMin: 90 },
  PACKED: { maxVisits: 4, dayEnd: '20:00', visitMin: 75 },
};

/** Sightseeing stops also carry this label prefix, for readers that predate StageEvent.kind. */
export const SIGHTSEEING_PREFIX = 'Sightseeing:';

export type ProgressCallback = (step: string, message?: string) => Promise<void>;

export interface PlanEvent {
  label: string;
  /** IST ISO time. For a soft arrival goal only the date counts; the plan sets the time to the real arrival. */
  at: string;
  placeText: string;
  durationMin: number;
  /**
   * A plain destination with no event or time ("go to Goa tomorrow"): the best option arriving that day, preferring
   * 09:00–20:00, not a fixed deadline. The "Arrive in" stage is placed when the traveller actually arrives.
   */
  soft?: boolean;
  /** The planner made this "Arrive in <place>" goal from a plain destination: it is relabelled with the town found. */
  generated?: boolean;
  /** A hotel or resort the traveller named there ("The Signature Hoi An"): narrows a country down to its town. */
  stayText?: string | null;
}

/** A day out to another city from where the traveller is staying, and back the same day. */
export interface SideTrip {
  placeText: string;
  /** IST date, or null for the first full free day. */
  date: string | null;
  /** Sights the traveller named there, seen first ("Taj Mahal"). */
  sights: string[];
  /** How to get there when there is a preference (a cloned trip's mode for this leg); falls back to the best option. */
  mode?: 'train' | 'flight' | 'bus' | null;
}

/** What the traveller asked for on one leg ("the Friday train", "fly back", "on the Chennai Express"). */
export interface TravelWish {
  mode?: 'train' | 'flight' | 'bus' | null;
  /** IST date to leave on (outbound only). */
  date?: string | null;
  /** A train or flight by name or number. */
  service?: string | null;
}

export interface PlanRequest {
  tripId: string;
  /** Honoured first on the leg to the first event; if it can't be, the plan says why in warnings. */
  outbound?: TravelWish | null;
  /** Honoured first on the trip back; if it can't be, the plan says why in warnings. */
  returnWish?: TravelWish | null;
  /** Places in the destination the traveller named; seen first on a free day or a free evening, else a warning says why not. */
  sights?: string[];
  /** The destination the sights are in ("Chennai"), so estimate_commute finds the right Marina Beach. */
  sightsPlace?: string | null;
  home: { text: string; point?: MapPoint };
  /** Sorted by time. */
  events: PlanEvent[];
  /** Only when the traveller asked to come back. time is the earliest departure (HH:MM IST). */
  returnTrip?: { date: string; time?: string | null } | null;
  /** Last day of the trip when there is no return leg: nights in the last city run until then. */
  endDate?: string | null;
  /** Side trips to other cities, planned on free days. */
  sideTrips?: SideTrip[];
  /** The traveller asked for overnight or late travel (no bad-hours penalty). */
  nightOk?: boolean;
  /** Now (ISO). Nothing is planned before today or departs within MIN_LEAD_MIN of it. Default: the clock. */
  now?: string;
  preferences: Preferences;
  onProgress?: ProgressCallback;
}

export interface PlanStrategy {
  /** Add sightseeing stops and side trips on free days. */
  sightseeing: boolean;
  /** Search the evening before an event first (fallback strategy after a failed check). */
  eveningBeforeFirst: boolean;
}

export interface BuiltPlan {
  stages: Stage[];
  sources: Source[];
  /** For the traveller. */
  warnings: string[];
  /** Planner diagnostics (a stop not found, nothing fits a side-trip afternoon): logged, never shown. */
  notes: string[];
  /** Full days left free in one place. */
  freeDays: FreeDay[];
  /** The events as planned: a soft arrival goal carries its real arrival time (and day, if it moved). */
  events: PlanEvent[];
  /** Countries outside India the journey goes to. */
  countries: string[];
}

/** A sightseeing stop: event.kind 'sightseeing', or the label prefix on journeys saved before that field. */
export function isSightseeingStage(stage: Stage): boolean {
  return isSightseeing(stage) || (stage.kind === 'event' && Boolean(stage.event?.label.startsWith(SIGHTSEEING_PREFIX)));
}

/** Stops per free day and when the day ends, from the saved pace; families do at most two stops. */
export function dayShape(preferences: Preferences): { maxVisits: number; dayEnd: string; visitMin: number } {
  const shape = { ...PACE_DAY[preferences.pace ?? 'BALANCED'] };
  if (preferences.travelsWith?.includes('family')) shape.maxVisits = Math.min(shape.maxVisits, 2);
  return shape;
}

interface Hotel {
  stay: StayResult;
  point: MapPoint;
}

/** Where the traveller is and from when they are free to move. */
interface Position {
  point: MapPoint;
  at: string;
}

/** A place to visit: from the places provider, or a sight the traveller named (resolved by estimate_commute). */
interface Candidate {
  name: string;
  to: MapPoint | string;
  source: Source;
}

export class JourneyPlanBuilder {
  private sources: Source[] = [];
  private warnings: string[] = [];
  private notes: string[] = [];
  private freeDays: FreeDay[] = [];
  /** The town of the stretch being planned (the venue's name), for free days. */
  private stayingIn = '';
  private usedPlaces = new Set<string>();
  private pendingSides: SideTrip[] = [];
  /** Named sights not placed yet. */
  private pendingSights: string[] = [];
  /** Places abroad the backend named the country of (estimate_commute toCountry). */
  private abroad: Array<{ point: MapPoint; country: string }> = [];
  /** Earliest departure: now + MIN_LEAD_MIN. */
  private earliest = '';
  /** Today (IST). */
  private today = '';

  constructor(
    private readonly client: ClaudeToolsClient,
    private readonly places: SightseeingPlacesProvider,
    private readonly legs: GatewayLegPlanner = gatewayLegPlanner,
  ) {}

  public async build(req: PlanRequest, strategy: PlanStrategy): Promise<BuiltPlan> {
    this.sources = [];
    this.warnings = [];
    this.notes = [];
    this.freeDays = [];
    this.usedPlaces = new Set();
    this.pendingSides = strategy.sightseeing ? [...(req.sideTrips ?? [])] : [];
    this.pendingSights = strategy.sightseeing ? [...(req.sights ?? [])] : [];
    this.abroad = [];
    const now = req.now ?? new Date().toISOString();
    this.earliest = ist(now, MIN_LEAD_MIN);
    this.today = istDateOf(now);
    if (!strategy.sightseeing && req.sideTrips?.length) {
      this.warnings.push(`Left out the side trip to ${req.sideTrips.map((s) => s.placeText).join(', ')}: it did not fit around the rest of the trip.`);
    }
    if (!strategy.sightseeing && req.sights?.length) {
      this.warnings.push(`Left out your visit to ${listOf(req.sights)}: it did not fit around the rest of the trip.`);
    }
    const stages: Stage[] = [];

    const { home, venues, events: goals } = await this.resolvePoints(req);

    let pos: Position | null = null; // null: still at home
    const events: PlanEvent[] = [];
    for (let i = 0; i < goals.length; i++) {
      const ev = goals[i];
      await req.onProgress?.('Searching transport', `Planning how to reach ${goalText({ title: ev.label, event: { label: ev.label, place: { ...venues[i], name: ev.placeText } } })}`);

      if (ev.soft) {
        // A plain destination: the leg first, then "Arrive at" where and when the traveller actually arrives.
        const goal = pos
          ? await this.softNext(req, pos, ev, venues[i], strategy, `e${i + 1}`, i + 1)
          : await this.softFirst(req, home, ev, venues[i], `e${i + 1}`);
        const planned = { ...ev, at: goal.at };
        events.push(planned);
        const arrived = this.eventStage(`e${i + 1}-event`, planned, venues[i]);
        stages.push(...goal.stages, arrived);
        pos = { point: venues[i], at: arrived.endAt };
        continue;
      }
      events.push(ev);
      const eventStage = this.eventStage(`e${i + 1}-event`, ev, venues[i]);

      if (!pos) {
        stages.push(...(await this.firstLeg(req, home, eventStage, strategy, `e${i + 1}`)).stages);
      } else {
        stages.push(...(await this.nextLeg(req, pos, eventStage, strategy, `e${i + 1}`, i + 1)));
      }
      stages.push(eventStage);
      pos = { point: venues[i], at: eventStage.endAt };
    }

    if (pos) stages.push(...(await this.afterLastEvent(req, pos, home, strategy)));

    if (this.pendingSights.length) {
      this.warnings.push(`Couldn't fit a visit to ${listOf(this.pendingSights)}: the trip has no free time near it that is long enough.`);
    }
    for (const side of this.pendingSides) {
      this.warnings.push(
        side.date
          ? `Could not plan the side trip to ${side.placeText} on ${side.date}: that is not a free day of the trip.`
          : `Could not plan the side trip to ${side.placeText}: the trip has no free full day for it.`,
      );
    }

    const countries = [...new Set(stages.flatMap((s) => [s.from, s.to]).flatMap((p) => (p ? [this.countryOf(p)] : [])).filter((c): c is string => Boolean(c)))];
    const freeDays = [...this.freeDays].sort((a, b) => a.date.localeCompare(b.date));
    return { stages: stages.map((s, idx) => ({ ...s, order: idx + 1 })), sources: this.sources, warnings: this.warnings, notes: this.notes, freeDays, events, countries };
  }

  /** The country a point is in when it is outside India (as the backend named it), else null. */
  public countryOf(point: MapPoint): string | null {
    const near = this.abroad.find((a) => kmBetween(a.point, point) <= SAME_COUNTRY_KM);
    if (near) return near.country;
    const inBox = point.lat >= INDIA_BOX.south && point.lat <= INDIA_BOX.north && point.lng >= INDIA_BOX.west && point.lng <= INDIA_BOX.east;
    return inBox ? null : 'the destination country';
  }

  /** Trains run only inside India: a hop that starts or ends abroad is searched as flights only. */
  private routeModes(from: MapPoint, to: MapPoint): Pick<LegPlanOptions, 'modes'> {
    return this.countryOf(from) || this.countryOf(to) ? { modes: ['flight'] } : {};
  }

  /** The later of a time and the earliest departure (now + MIN_LEAD_MIN). */
  private notBeforeEarliest(at: string): string {
    return Date.parse(at) < Date.parse(this.earliest) ? this.earliest : at;
  }

  /**
   * Home -> a plain destination on its day: the best option that day (arriving 09:00–20:00 scores best). A day before
   * today becomes today; when nothing is left today, tomorrow, with a warning either way.
   */
  private async softFirst(req: PlanRequest, home: MapPoint, ev: PlanEvent, venue: MapPoint, idPrefix: string): Promise<{ stages: Stage[]; at: string }> {
    let day = istDateOf(ev.at);
    if (day < this.today) {
      this.warnings.push(`${day} has already passed, so I planned your trip to ${ev.placeText} from today.`);
      day = this.today;
    }
    const days = day === this.today ? [day, addDays(day, 1)] : [day];
    const reasons: string[] = [];
    for (const d of days) {
      const at = this.notBeforeEarliest(istAt(d, SAME_DAY_FROM));
      if (d === this.today && at >= istAt(d, SOFT_LAST_ARRIVAL)) {
        reasons.push(`it is too late today to leave by ${istClockOf(at)}`);
        continue;
      }
      try {
        const leg = await this.softLeg(req, { point: home, at }, venue, d, idPrefix, req.outbound);
        if (d !== day) this.warnings.push(`Nothing left to ${ev.placeText} today, so I planned it for tomorrow (${d}).`);
        return leg;
      } catch (err) {
        if (!(err instanceof PlannerError)) throw err;
        reasons.push(err.message);
      }
    }
    throw new PlannerError('failed', reasons.join(' Also: '));
  }

  /** Destination -> the next plain destination on a later day: the nights in this city, then the best option that day. */
  private async softNext(
    req: PlanRequest,
    pos: Position,
    ev: PlanEvent,
    venue: MapPoint,
    strategy: PlanStrategy,
    idPrefix: string,
    n: number,
  ): Promise<{ stages: Stage[]; at: string }> {
    const readyDay = istDateOf(pos.at);
    const day = istDateOf(ev.at) > readyDay ? istDateOf(ev.at) : readyDay;
    if (day === readyDay) return this.softLeg(req, { point: pos.point, at: pos.at }, venue, day, idPrefix);
    const hotel = await this.findHotel(req, pos.point, readyDay, day);
    const from = hotel?.point ?? pos.point;
    const leg = await this.softLeg(req, { point: from, at: istAt(day, SOFT_FROM_STAY) }, venue, day, idPrefix);
    const leaveAt = leg.stages[0]?.startAt ?? leg.at;
    if (!hotel) {
      this.warnings.push(`No stay found near ${pos.point.name} between ${readyDay} and ${day}.`);
      return leg;
    }
    return { stages: [...(await this.stretch(req, pos, hotel, leaveAt, strategy, `s${n}`)), ...leg.stages], at: leg.at };
  }

  /** One leg to a plain destination on `day`: what the traveller asked for first, then the best option. */
  private async softLeg(
    req: PlanRequest,
    cursor: Position,
    venue: MapPoint,
    day: string,
    idPrefix: string,
    wish?: TravelWish | null,
  ): Promise<{ stages: Stage[]; at: string }> {
    const local = kmBetween(cursor.point, venue) <= LOCAL_LEG_KM;
    // A short cab ride: leave in the morning, not at 04:00.
    const at = local && cursor.at < istAt(day, '09:00') ? this.notBeforeEarliest(istAt(day, '09:00')) : this.notBeforeEarliest(cursor.at);
    const opts: LegPlanOptions = {
      ...this.legOpts(req, idPrefix),
      arriveWindow: ARRIVAL_WINDOW,
      cabFallbackMin: MAX_DAY_TRIP_CAB_MIN,
      endId: 'to-venue',
    };
    const run = async (extra: Partial<LegPlanOptions>) => {
      const plan = await this.legs.planReturn(this.client, { point: cursor.point, at }, venue, day, { ...opts, ...extra, ...this.routeModes(cursor.point, venue) });
      this.sources.push(...plan.sources);
      this.warnings.push(...plan.notes);
      return { stages: plan.stages, at: plan.stages.at(-1)?.endAt ?? at };
    };
    if (wish && (wish.mode || wish.service)) {
      try {
        return await run(wishOpts(wish));
      } catch (err) {
        if (!(err instanceof PlannerError)) throw err;
        this.warnings.push(`Couldn't plan ${wishText(wish)} to ${venue.name}: ${err.message} Planned the best other option instead.`);
      }
    }
    return run({});
  }

  /**
   * One estimate_commute per event resolves the venue (and, the first time, home) to points. Home keeps the name the
   * traveller or their home city gave it, never a landmark the geocoder named the point after.
   *
   * A plain destination that is a country (the backend swapped it for its main city: Vietnam → Hanoi) is narrowed by
   * the hotel the traveller named there ("The Signature Hoi An" is in Hoi An); with nothing to narrow it, the planner
   * asks which city, offering the country's arrival cities. Goals the planner made are relabelled "Arrive in <town>".
   */
  private async resolvePoints(req: PlanRequest): Promise<{ home: MapPoint; venues: MapPoint[]; events: PlanEvent[] }> {
    let home = req.home.point;
    let from: MapPoint | string = home ?? req.home.text;
    const venues: MapPoint[] = [];
    const events: PlanEvent[] = [];
    for (const ev of req.events) {
      let est = await this.client.estimateCommute({ tripId: req.tripId, from, to: ev.placeText, mode: 'cab' });
      this.source('estimate_commute');
      const country = est.resolvedFrom?.to?.reason === 'country_hub' ? est.resolvedFrom.to : null;
      if (country && ev.soft) {
        if (!ev.stayText) {
          const options = country.options?.length ? country.options : [country.city];
          throw new PlannerError('needs_input', `Which city in ${country.input}?`, undefined, options.slice(0, 3));
        }
        est = await this.client.estimateCommute({ tripId: req.tripId, from, to: `${ev.stayText}, ${country.input}`, mode: 'cab' });
        this.source('estimate_commute');
      }
      this.noteCountries(est);
      if (!home) home = { ...est.fromPoint, name: req.home.text.trim() || est.fromPoint.name };
      venues.push(est.toPoint);
      from = est.toPoint;
      if (ev.generated) {
        const town = (est.resolvedFrom?.to?.reason !== 'country_hub' ? est.resolvedFrom?.to?.city : undefined) ?? est.toCity ?? ev.placeText;
        events.push({ ...ev, label: `Arrive in ${town}`, placeText: town });
      } else {
        events.push(ev);
      }
    }
    if (!home) throw new PlannerError('needs_input', 'Where are you starting your journey from?');
    return { home, venues, events };
  }

  /** Remembers the countries estimate_commute named for places outside India. */
  private noteCountries(est: { fromPoint: MapPoint; toPoint: MapPoint; fromCountry?: string; toCountry?: string }): void {
    if (est.fromCountry) this.abroad.push({ point: est.fromPoint, country: est.fromCountry });
    if (est.toCountry) this.abroad.push({ point: est.toPoint, country: est.toCountry });
  }

  /** Home -> first event: the event day first, then the evening before (with a stay on arrival). */
  private async firstLeg(req: PlanRequest, home: MapPoint, eventStage: Stage, strategy: PlanStrategy, idPrefix: string): Promise<LegPlan> {
    const day = istDateOf(eventStage.startAt);
    const sameDay = { point: home, at: istAt(day, SAME_DAY_FROM), dates: [day] };
    const evening = { point: home, at: istAt(addDays(day, -1), EVENING_FROM), dates: [addDays(day, -1)] };
    if (kmBetween(home, eventStage.event!.place) <= LOCAL_LEG_KM) return this.leg(req, sameDay, eventStage, idPrefix);
    const attempts = (strategy.eveningBeforeFirst ? [evening, sameDay] : [sameDay, evening]).filter((a) => a.dates[0] >= this.today);

    // What the traveller asked for ("the Friday train") is tried first, exactly as asked.
    const wish = req.outbound;
    if (wish && (wish.mode || wish.date || wish.service)) {
      let asked = attempts;
      if (wish.date && wish.date > day) {
        this.warnings.push(`You asked to leave on ${wish.date}, after ${eventStage.title} on ${day}, so I planned to arrive in time instead.`);
      } else if (wish.date) {
        asked = [{ point: home, at: istAt(wish.date, SAME_DAY_FROM), dates: [wish.date] }];
      }
      try {
        return await this.firstThatWorks(asked.map((a) => () => this.leg(req, a, eventStage, idPrefix, wish)));
      } catch (err) {
        if (!(err instanceof PlannerError)) throw err;
        this.warnings.push(`Couldn't plan ${wishText(wish)} to ${eventStage.title}: ${err.message} Planned the best other option instead.`);
      }
    }
    return this.firstThatWorks(attempts.map((a) => () => this.leg(req, a, eventStage, idPrefix)));
  }

  /**
   * Event i -> event i+1. Same day: straight from the venue. Later day: a stretch in the current city
   * (stay, free days), then the leg on the event day; if nothing fits, the leg on the evening before.
   */
  private async nextLeg(req: PlanRequest, pos: Position, eventStage: Stage, strategy: PlanStrategy, idPrefix: string, n: number): Promise<Stage[]> {
    const day = istDateOf(eventStage.startAt);
    const readyDay = istDateOf(pos.at);
    if (day === readyDay) {
      return (await this.leg(req, { point: pos.point, at: pos.at, dates: [day] }, eventStage, idPrefix)).stages;
    }

    const local = kmBetween(pos.point, eventStage.event!.place) <= LOCAL_LEG_KM;
    const hotel = await this.findHotel(req, pos.point, readyDay, day);
    const evening = addDays(day, -1);
    const eveningAt = evening === readyDay ? (pos.at > istAt(evening, EVENING_FROM) ? pos.at : istAt(evening, EVENING_FROM)) : istAt(evening, EVENING_FROM);
    // Leaving on the evening right after the event: go straight from the venue, no night here.
    const eveningFrom = evening === readyDay || !hotel ? pos.point : hotel.point;

    const sameDay = async () => {
      const leg = await this.leg(req, { point: hotel?.point ?? pos.point, at: istAt(day, SAME_DAY_FROM), dates: [day] }, eventStage, idPrefix);
      return { leg, from: hotel?.point ?? pos.point };
    };
    const eveningBefore = async () => {
      const leg = await this.leg(req, { point: eveningFrom, at: eveningAt, dates: [evening] }, eventStage, idPrefix);
      return { leg, from: eveningFrom };
    };
    const attempts = local ? [sameDay] : strategy.eveningBeforeFirst ? [eveningBefore, sameDay] : [sameDay, eveningBefore];
    const { leg, from } = await this.firstThatWorks(attempts);

    const leaveAt = leg.stages[0]?.startAt ?? eventStage.startAt;
    const stretch = from === hotel?.point ? await this.stretch(req, pos, hotel, leaveAt, strategy, `s${n}`) : [];
    if (!hotel && istDateOf(leaveAt) > readyDay) this.warnings.push(`No stay found near ${pos.point.name} for the night of ${readyDay}.`);
    return [...stretch, ...leg.stages];
  }

  /** After the last event: the return leg if asked for, else nights until the trip's end date. */
  private async afterLastEvent(req: PlanRequest, pos: Position, home: MapPoint, strategy: PlanStrategy): Promise<Stage[]> {
    const readyDay = istDateOf(pos.at);
    const ret = req.returnTrip;
    if (ret) {
      // No time given: leave from RETURN_FROM, and daytime departures score better.
      const earliest = istAt(ret.date, ret.time ?? RETURN_FROM);
      const daytime = !ret.time;
      if (ret.date === readyDay) {
        const at = earliest > pos.at ? earliest : pos.at;
        return this.returnLeg(req, { point: pos.point, at }, home, ret.date, daytime);
      }
      const hotel = await this.findHotel(req, pos.point, readyDay, ret.date);
      const from = hotel?.point ?? pos.point;
      const back = await this.returnLeg(req, { point: from, at: earliest }, home, ret.date, daytime);
      if (!hotel) {
        this.warnings.push(`No stay found near ${pos.point.name} between ${readyDay} and ${ret.date}.`);
        return back;
      }
      const leaveAt = back[0]?.startAt ?? istAt(ret.date, MORNING);
      return [...(await this.stretch(req, pos, hotel, leaveAt, strategy, 'sr')), ...back];
    }

    const end = req.endDate;
    if (!end || end <= readyDay) return [];
    const hotel = await this.findHotel(req, pos.point, readyDay, end);
    if (!hotel) {
      this.warnings.push(`No stay found near ${pos.point.name} between ${readyDay} and ${end}.`);
      return [];
    }
    return this.stretch(req, pos, hotel, istAt(end, MORNING), strategy, 'sr');
  }

  private async returnLeg(req: PlanRequest, cursor: Position, home: MapPoint, date: string, daytime: boolean): Promise<Stage[]> {
    await req.onProgress?.('Searching transport', `Planning your trip back to ${home.name} on ${date}`);
    const wish = req.returnWish;
    if (wish && (wish.mode || wish.service)) {
      try {
        const plan = await this.legs.planReturn(this.client, { ...cursor, at: this.notBeforeEarliest(cursor.at) }, home, date, { ...this.legOpts(req, 'ret'), ...wishOpts(wish), daytime, ...this.routeModes(cursor.point, home) });
        this.sources.push(...plan.sources);
        this.warnings.push(...plan.notes);
        return plan.stages;
      } catch (err) {
        if (!(err instanceof PlannerError)) throw err;
        this.warnings.push(`Couldn't plan ${wishText(wish)} back to ${home.name}: ${err.message} Planned the best other option instead.`);
      }
    }
    try {
      const plan = await this.legs.planReturn(this.client, { ...cursor, at: this.notBeforeEarliest(cursor.at) }, home, date, { ...this.legOpts(req, 'ret'), daytime, ...this.routeModes(cursor.point, home) });
      this.sources.push(...plan.sources);
      this.warnings.push(...plan.notes);
      return plan.stages;
    } catch (err) {
      if (!(err instanceof PlannerError)) throw err;
      this.warnings.push(`Could not plan the trip back home: ${err.message}`);
      return [];
    }
  }

  private async leg(req: PlanRequest, a: { point: MapPoint; at: string; dates: string[] }, eventStage: Stage, idPrefix: string, wish?: TravelWish): Promise<LegPlan> {
    const plan = await this.legs.planLeg(this.client, { point: a.point, at: this.notBeforeEarliest(a.at) }, eventStage, {
      ...this.legOpts(req, idPrefix),
      ...wishOpts(wish),
      ...this.routeModes(a.point, eventStage.event!.place),
      searchDates: a.dates,
    });
    this.sources.push(...plan.sources);
    this.warnings.push(...plan.notes);
    return plan;
  }

  private legOpts(req: PlanRequest, idPrefix: string): LegPlanOptions {
    return {
      tripId: req.tripId,
      preferences: req.preferences,
      idPrefix,
      exitMin: EXIT_BUFFER_MIN,
      nightOk: req.nightOk,
      onProgress: req.onProgress,
    };
  }

  /** Runs attempts in order; returns the first that plans, or fails with every reason. */
  private async firstThatWorks<T>(attempts: Array<() => Promise<T>>): Promise<T> {
    const reasons: string[] = [];
    for (const attempt of attempts) {
      try {
        return await attempt();
      } catch (err) {
        if (!(err instanceof PlannerError)) throw err;
        reasons.push(err.message);
      }
    }
    throw new PlannerError('failed', reasons.join(' Also: '));
  }

  private async findHotel(req: PlanRequest, near: MapPoint, checkIn: string, checkOut: string): Promise<Hotel | null> {
    if (checkOut <= checkIn) return null;
    await req.onProgress?.('Searching stays', `Looking up stays near ${near.name}`);
    const res = await this.client.searchStays({ tripId: req.tripId, near, checkIn, checkOut });
    this.source('search_stays');
    const stay = pickStay(res.stays, req.preferences);
    if (!stay) return null;
    return { stay, point: { name: stay.name, lat: stay.lat ?? near.lat, lng: stay.lng ?? near.lng } };
  }

  /**
   * From the venue at pos.at until leaveAt, in one city: cab to the stay, a stay stage per night
   * (each night at the stay's per-night price), and on each full free day a side trip the traveller
   * asked for, or sightseeing near the stay.
   */
  private async stretch(req: PlanRequest, pos: Position, hotel: Hotel, leaveAt: string, strategy: PlanStrategy, id: string): Promise<Stage[]> {
    const stages: Stage[] = [];
    this.stayingIn = pos.point.name;
    // A sight the traveller named, on the free evening after arriving here (before the stay).
    let from = pos.point;
    let freeFrom = pos.at;
    if (strategy.sightseeing && this.pendingSights.length) {
      const dayEnd = istAt(istDateOf(pos.at), dayShape(req.preferences).dayEnd);
      const endBy = Date.parse(dayEnd) < Date.parse(leaveAt) ? dayEnd : leaveAt;
      if (Date.parse(endBy) > Date.parse(pos.at)) {
        const visits = await this.visitLoop(req, { from: pos.point, at: pos.at, endBy, near: pos.point, named: this.pendingSights, placeText: req.sightsPlace ?? undefined, id: `${id}-d1`, radiusKm: NEARBY_KM, onlyNamed: true });
        if (visits.stages.length) {
          stages.push(...visits.stages);
          this.placed(visits.names);
          from = visits.from;
          freeFrom = visits.at;
        }
      }
    }
    const toStay = await this.client.estimateCommute({ tripId: req.tripId, from, to: hotel.point, mode: 'cab', departAt: freeFrom });
    this.source('estimate_commute');
    stages.push(this.legs.commuteStage(`${id}-to-stay`, toStay, freeFrom));
    let t = stages[stages.length - 1].endAt;
    if (Date.parse(t) >= Date.parse(leaveAt)) {
      throw new PlannerError('failed', `Not enough time to reach ${hotel.stay.name} before leaving at ${istClockOf(leaveAt)}`);
    }

    // One stay stage per night, so each carries the per-night price search_stays quoted.
    for (let night = 1; Date.parse(t) < Date.parse(leaveAt); night++) {
      const today = istDateOf(t);
      const morning = t < istAt(today, MORNING) ? today : addDays(today, 1);
      const leaving = istDateOf(leaveAt) <= morning;
      const stayEnd = leaving ? leaveAt : istAt(morning, MORNING);
      stages.push(this.legs.stayStage(`${id}-night${night}`, hotel.stay, hotel.point, t, stayEnd));
      t = stayEnd;
      if (leaving) break;
      // `morning` starts a full free day in this city.
      if (!strategy.sightseeing) {
        this.freeDay(morning, this.stayingIn || hotel.point.name);
        continue;
      }
      const dayId = `${id}-d${night + 1}`;
      const side = this.takeSideTrip(morning);
      let day: Stage[] = [];
      if (side) {
        day = await this.sideTripDay(req, hotel, morning, side, dayId);
        // A side trip leaves before the usual morning: the night's stay ends when it starts.
        const lastNight = stages[stages.length - 1];
        if (day.length && Date.parse(day[0].startAt) < Date.parse(lastNight.endAt)) {
          stages[stages.length - 1] = this.legs.stayStage(lastNight.id, hotel.stay, hotel.point, lastNight.startAt, day[0].startAt);
        }
      }
      if (!day.length) day = await this.sightseeingDay(req, hotel, t, dayId, { named: this.pendingSights, placeText: req.sightsPlace ?? undefined });
      stages.push(...day);
      if (day.length) t = day[day.length - 1].endAt;
    }
    return stages;
  }

  /** The side trip for this free day: one dated for it, else the first undated one. */
  private takeSideTrip(day: string): SideTrip | null {
    const i = this.pendingSides.findIndex((s) => s.date === day);
    const j = i >= 0 ? i : this.pendingSides.findIndex((s) => !s.date);
    if (j < 0) return null;
    return this.pendingSides.splice(j, 1)[0];
  }

  /**
   * A day out to another city: there by train or flight (or a day-trip cab when the traveller prefers
   * road trips, or nothing else runs), sightseeing there (named sights first), and back to the stay.
   * Returns [] with a warning when it cannot be planned; the day is then sightseeing near the stay.
   */
  private async sideTripDay(req: PlanRequest, hotel: Hotel, day: string, side: SideTrip, id: string): Promise<Stage[]> {
    const startAt = istAt(day, SIDE_FROM);
    await req.onProgress?.('Searching transport', `Planning your day trip to ${side.placeText} on ${day}`);
    let cityCab;
    try {
      cityCab = await this.client.estimateCommute({ tripId: req.tripId, from: hotel.point, to: side.placeText, mode: 'cab', departAt: startAt });
      this.source('estimate_commute');
    } catch (err) {
      if (!(err instanceof ClaudeToolsError)) throw err;
      this.warnings.push(`Could not find ${side.placeText} for the side trip: ${err.message}`);
      return [];
    }
    const city = cityCab.toPoint;
    // Close enough to be part of this city: an ordinary sightseeing day, with the named sights first.
    if (kmBetween(hotel.point, city) <= LOCAL_LEG_KM) {
      const named = side.sights.length ? side.sights : [side.placeText];
      return this.sightseeingDay(req, hotel, istAt(day, MORNING), id, { near: city, named, placeText: side.placeText });
    }

    const prefersRoad = req.preferences.transport?.preferred?.includes('road') ?? false;
    const cabOk = cityCab.minutes <= MAX_DAY_TRIP_CAB_MIN && cityCab.km <= MAX_ROAD_KM;
    const reasons: string[] = [];
    let there: Stage[] | null = null;
    let byCab = false;
    if (!(prefersRoad && cabOk)) {
      // The preferred mode for this leg first (a cloned trip's), then the best option.
      const tries: Array<Partial<LegPlanOptions>> = side.mode ? [wishOpts({ mode: side.mode }), {}] : [{}];
      for (const extra of tries) {
        try {
          const plan = await this.legs.planReturn(this.client, { point: hotel.point, at: this.notBeforeEarliest(startAt) }, city, day, {
            ...this.legOpts(req, `${id}-there`),
            ...extra,
            ...this.routeModes(hotel.point, city),
            arriveBy: istAt(day, SIDE_ARRIVE_BY),
            endId: 'to-city',
          });
          this.sources.push(...plan.sources);
          this.warnings.push(...plan.notes);
          there = plan.stages;
          break;
        } catch (err) {
          if (!(err instanceof PlannerError)) throw err;
          reasons.push(err.message);
        }
      }
    }
    if (!there && cabOk) {
      there = [this.legs.commuteStage(`${id}-there-cab`, cityCab, startAt)];
      byCab = true;
    }
    if (!there) {
      this.warnings.push(`Could not plan the side trip to ${side.placeText} on ${day}: ${reasons.join(' ') || 'no way there'}`);
      return [];
    }

    const arrived = there[there.length - 1];
    const visits = await this.visitLoop(req, {
      from: arrived.to ?? city,
      at: arrived.endAt,
      endBy: istAt(day, SIDE_LEAVE_BY),
      near: city,
      named: side.sights,
      placeText: side.placeText,
      id,
    });
    if (!visits.stages.length) this.notes.push(`No sightseeing stop in ${side.placeText} fits into ${day}.`);

    let back: Stage[] | null = null;
    if (!byCab) {
      try {
        back = await this.firstThatWorks(
          (side.mode ? [wishOpts({ mode: side.mode }), {}] : [{}]).map((extra) => async () => {
            const plan = await this.legs.planReturn(this.client, { point: visits.from, at: visits.at }, hotel.point, day, {
              ...this.legOpts(req, `${id}-back`),
              ...extra,
              ...this.routeModes(visits.from, hotel.point),
              endId: 'to-stay',
            });
            this.sources.push(...plan.sources);
            this.warnings.push(...plan.notes);
            return plan.stages;
          }),
        );
      } catch (err) {
        if (!(err instanceof PlannerError)) throw err;
        reasons.push(err.message);
      }
    }
    if (!back && (byCab || cabOk)) {
      const cab = await this.client.estimateCommute({ tripId: req.tripId, from: visits.from, to: hotel.point, mode: 'cab', departAt: visits.at });
      this.source('estimate_commute');
      if (cab.minutes <= MAX_DAY_TRIP_CAB_MIN && cab.km <= MAX_ROAD_KM) back = [this.legs.commuteStage(`${id}-back-cab`, cab, visits.at)];
    }
    if (!back) {
      this.warnings.push(`Could not plan the side trip to ${side.placeText} on ${day}: no way back to ${hotel.stay.name} that day. ${reasons.join(' ')}`.trim());
      for (const name of visits.names) this.usedPlaces.delete(name);
      return [];
    }
    return [...there, ...visits.stages, ...back];
  }

  /** A free day: from the stay to a few sights near it (or near opts.near) and back, finishing by the pace's day end. */
  private async sightseeingDay(
    req: PlanRequest,
    hotel: Hotel,
    startAt: string,
    id: string,
    opts: { near?: MapPoint; named?: string[]; placeText?: string } = {},
  ): Promise<Stage[]> {
    const day = istDateOf(startAt);
    const shape = dayShape(req.preferences);
    const visits = await this.visitLoop(req, {
      from: hotel.point,
      at: startAt,
      endBy: istAt(day, shape.dayEnd),
      near: opts.near ?? hotel.point,
      named: opts.named ?? [],
      placeText: opts.placeText,
      id,
      radiusKm: NEARBY_KM,
    });
    this.placed(visits.names);
    if (!visits.stages.length) {
      // Not a warning: the day is a free day the app shows as "Free day — explore on your own".
      this.notes.push(
        visits.found
          ? `No sightseeing stop near ${hotel.point.name} fits into ${day}; that day is left free.`
          : `No sightseeing places found near ${hotel.point.name} for ${day}; that day is left free.`,
      );
      this.freeDay(day, this.stayingIn || hotel.point.name);
      return [];
    }
    const back = await this.client.estimateCommute({ tripId: req.tripId, from: visits.from, to: hotel.point, mode: 'cab', departAt: visits.at });
    this.source('estimate_commute');
    return [...visits.stages, this.legs.commuteStage(`${id}-back`, back, visits.at)];
  }

  /**
   * Cab -> visit -> cab -> visit ... from `from` at `at`: named sights first, then places near `near`
   * (saved interests first), as many as the saved pace allows (plus the named ones) before endBy.
   */
  private async visitLoop(
    req: PlanRequest,
    o: { from: MapPoint; at: string; endBy: string; near: MapPoint; named: string[]; placeText?: string; id: string; radiusKm?: number; onlyNamed?: boolean },
  ): Promise<{ stages: Stage[]; from: MapPoint; at: string; names: string[]; found: boolean }> {
    const shape = dayShape(req.preferences);
    const interests = req.preferences.interests;
    // Only the named sights (a free evening): no places search, estimate_commute finds them by name.
    const found = o.onlyNamed
      ? { places: [] as SightseeingPlace[], source: { name: 'estimate_commute', retrievedAt: new Date().toISOString() } }
      : await this.places.findNear(o.near, { radiusKm: o.radiusKm ?? SIDE_RADIUS_KM, limit: 12, ...(interests?.length ? { interests } : {}) });
    if (!o.onlyNamed) this.sources.push(found.source);
    const fromProvider = rankByInterests(found.places, interests);

    // Named sights: the provider's place when it has one by that name, else the name for estimate_commute.
    const candidates: Candidate[] = [];
    for (const name of o.named) {
      const hit = fromProvider.find((p: SightseeingPlace) => sameSight(p.name, name));
      const text = o.placeText && !name.toLowerCase().includes(o.placeText.toLowerCase()) ? `${name}, ${o.placeText}` : name;
      candidates.push(hit ? { name: hit.name, to: hit, source: found.source } : { name, to: text, source: { name: 'estimate_commute', retrievedAt: new Date().toISOString() } });
    }
    for (const p of fromProvider) {
      if (!candidates.some((c) => sameSight(c.name, p.name))) candidates.push({ name: p.name, to: p, source: found.source });
    }
    const fresh = candidates.filter((c) => !this.usedPlaces.has(c.name.toLowerCase()));
    if (fresh.length) await req.onProgress?.('Finding places', `Picking places to see near ${o.near.name} on ${istDateOf(o.at)}`);

    const stages: Stage[] = [];
    const names: string[] = [];
    const dayEnd = Date.parse(o.endBy);
    const maxVisits = o.onlyNamed ? o.named.length : Math.max(shape.maxVisits, o.named.length);
    let at = o.at;
    let from = o.from;
    let visits = 0;
    for (const place of fresh.slice(0, maxVisits + 2)) {
      if (visits >= maxVisits) break;
      let cab;
      try {
        cab = await this.client.estimateCommute({ tripId: req.tripId, from, to: place.to, mode: 'cab', departAt: at });
        this.source('estimate_commute');
      } catch (err) {
        if (!(err instanceof ClaudeToolsError)) throw err;
        this.notes.push(`Could not find ${place.name}: ${err.message}`);
        continue;
      }
      const arrive = ist(at, cab.minutes);
      const leave = ist(arrive, shape.visitMin);
      // Leave room to get back: assume the ride back is no longer than the ride there plus an hour.
      if (Date.parse(ist(leave, cab.minutes + 60)) > dayEnd) continue;
      visits++;
      stages.push(this.legs.commuteStage(`${o.id}-to-visit${visits}`, cab, at));
      stages.push(this.visitStage(`${o.id}-visit${visits}`, place.name, cab.toPoint, arrive, shape.visitMin, place.source));
      this.usedPlaces.add(place.name.toLowerCase());
      names.push(place.name.toLowerCase());
      at = leave;
      from = cab.toPoint;
    }
    return { stages, from, at, names, found: candidates.length > 0 };
  }

  private eventStage(id: string, ev: PlanEvent, venue: MapPoint): Stage {
    const anchor = isArrivalAnchor(ev.label);
    const durationMin = anchor ? 0 : ev.durationMin;
    return {
      id,
      order: 0,
      kind: 'event',
      title: ev.label,
      subtitle: ev.placeText,
      from: venue,
      to: venue,
      startAt: ev.at,
      endAt: ist(ev.at, durationMin),
      durationMin,
      amount: null,
      valueState: 'unknown',
      locked: true,
      extras: [],
      event: { label: ev.label, at: ev.at, place: venue, kind: 'fixed' },
    };
  }

  /** A sightseeing stop: an event stage with event.kind 'sightseeing', never locked, so it can be removed or replaced. */
  private visitStage(id: string, name: string, reached: MapPoint, at: string, visitMin: number, source: Source): Stage {
    const point: MapPoint = { name, lat: reached.lat, lng: reached.lng };
    return {
      id,
      order: 0,
      kind: 'event',
      title: name,
      subtitle: `Sightseeing · about ${visitMin} min`,
      from: point,
      to: point,
      startAt: at,
      endAt: ist(at, visitMin),
      durationMin: visitMin,
      amount: null,
      valueState: 'unknown',
      locked: false,
      extras: [],
      event: { label: `${SIGHTSEEING_PREFIX} ${name}`, at, place: point, kind: 'sightseeing' },
      source,
    };
  }

  private freeDay(date: string, place: string): void {
    if (!this.freeDays.some((d) => d.date === date)) this.freeDays.push({ date, place, note: FREE_DAY_NOTE });
  }

  private source(name: string): void {
    this.sources.push({ name, retrievedAt: new Date().toISOString() });
  }

  /** Named sights that now have a stop are no longer pending. */
  private placed(names: string[]): void {
    this.pendingSights = this.pendingSights.filter((n) => !names.some((v) => sameSight(v, n)));
  }
}

/** Leg options for what the traveller asked for. */
function wishOpts(wish?: TravelWish): Pick<LegPlanOptions, 'modes' | 'service'> {
  return {
    ...(wish?.mode ? { modes: [wish.mode] } : {}),
    ...(wish?.service ? { service: wish.service } : {}),
  };
}

/** "the train on 2026-11-20", "the Chennai Express", "a flight". */
function wishText(wish: TravelWish): string {
  const what = wish.service ? `the ${wish.service}` : wish.mode ? `the ${wish.mode}` : 'the trip';
  return wish.date ? `${what} on ${wish.date}` : what;
}

function listOf(xs: string[]): string {
  return xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : (xs[0] ?? '');
}

/** "Taj Mahal" matches "Taj Mahal" and "Taj Mahal, Agra". */
function sameSight(a: string, b: string): boolean {
  const x = a.toLowerCase().trim();
  const y = b.toLowerCase().trim();
  return x === y || (x.length >= 6 && y.includes(x)) || (y.length >= 6 && x.includes(y));
}
