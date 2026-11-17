/**
 * Gateway Journey Planner Service
 *
 * Implements Section 8 & Section 9 of BUILD-SHARED-CONTRACTS.md:
 * - Uses ONLY the tool gateway endpoints:
 *     POST {toolBaseUrl}/internal/tools/search_transport
 *     POST {toolBaseUrl}/internal/tools/search_stays
 *     POST {toolBaseUrl}/internal/tools/estimate_commute
 * - Forwards Bearer token received in /run or /v1/run.
 * - Reads the trip from the message with Groq; no city dictionary, no sample fallbacks.
 * - Never invents data. If a hop has no results it fails with the reason; if info is missing, it asks.
 * - Plan mode builds the stages with JourneyPlanBuilder (backward timing from each event, stays,
 *   free-day sightseeing, the return leg when asked) and checks them with the shared Journey rules
 *   before returning. Replan mode (data: { journey }) is below.
 */

import { z } from 'zod';
import { logger } from '../../core/logger.js';
import {
  Journey,
  Stage,
  computeTotals,
  validateJourney,
  MapPoint,
  ARRIVAL_ANCHOR_TIME,
  isArrivalAnchor,
  roadLegTooLong,
} from '../../shared/contracts/journey.js';
import { TripEventInput } from '../../shared/contracts/trip.js';
import { Preferences } from '../../shared/contracts/preferences.js';
import {
  ClaudeToolsClient,
  ClaudeToolsNotConfiguredError,
} from '../../integrations/claude/claude-tools.client.js';
import { groqClient } from '../../integrations/groq/groq.client.js';
import { addDays, addMinutesIst, istAt, istClockOf, isIsoDate, normalizeClock, toIstIso } from './ist-time.js';
import { istToday, resolveCalendarDate, resolveRelativeDate } from './date-phrases.js';
import { PlannerError } from './planner-error.js';
import { isSightseeingStage, JourneyPlanBuilder, PlanEvent, PlanRequest, PlanStrategy, SideTrip, TravelWish } from './journey-plan-builder.js';
import { asksForNightTravel } from './option-scoring.js';
import { isSameService, kmBetween, LOCAL_LEG_KM, roadTooLong } from './gateway-leg-planner.service.js';
import { commuteAlternatives, CommuteMode, MODE_TITLE, withCommuteFlags } from './commute-alternatives.js';
import { osmSightseeingProvider, SightseeingPlacesProvider } from './sightseeing-places.provider.js';
import { inSoftWindow, isSoftGoal, moveSoftGoal, softGoalLatest } from './soft-goal.js';

export { PlannerError };

export interface PlanTripResult {
  trip: {
    title: string;
    travellers: number;
    events: TripEventInput[];
  };
  journey: Journey;
  sources: Array<{ name: string; retrievedAt: string }>;
  warnings: string[];
  /** Planner diagnostics, logged and never shown (e.g. "No sightseeing stop near X fits into <day>"). */
  notes: string[];
}

export interface ReplanTripResult {
  journey: Journey;
  sources: Array<{ name: string; retrievedAt: string }>;
  warnings: string[];
}

export type ProgressCallback = (step: string, message?: string) => Promise<void>;

export interface ExtractedTrip {
  title: string;
  origin: string;
  destination: string | null;
  /** Every destination in order when the message names more than one ("Phuket & Krabi"); else [] or the one. */
  destinations: string[];
  /** Nights the message gives for the whole trip ("5 nights", "a week" = 7), or null. */
  nights: number | null;
  travellers: number;
  startDate: string | null;
  endDate: string | null;
  isLeisure: boolean;
  events: Array<TripEventInput & { durationMin: number }>;
  returnTrip: { date: string; time: string | null } | null;
  /** Days out to other cities from the main destination ("in between I want to see the Taj Mahal in Agra"). */
  sideTrips: SideTrip[];
  /** The message asks for overnight, night or red-eye travel. */
  nightTravel: boolean;
  /** What the message asks for on the way there ("the Friday train", "on the Chennai Express"), or null. */
  outbound: TravelWish | null;
  /** What the message asks for on the way back ("fly back"), or null. */
  returnWish: TravelWish | null;
  /** Places in the main destination the message names ("see Marina Beach"). */
  sights: string[];
  /** A hotel or resort the message names for the stay ("The Signature Hoi An"), or null. */
  stay: string | null;
}

const DEFAULT_EVENT_MIN = 60;

const Point = z.object({ name: z.string(), lat: z.number(), lng: z.number() });
/** The parts of a cloned trip's sourceItinerary (backend SourceItinerary) the planner reads. */
const SourceLegs = z.object({
  destination: z.string().optional(),
  origin: z.string().optional(),
  legs: z.array(z.object({ kind: z.string(), title: z.string().optional(), from: Point.optional(), to: Point.optional() })),
});
type SourceLegs = z.infer<typeof SourceLegs>;

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function wishOf(raw: unknown, withDate: boolean): TravelWish | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const mode = r.mode === 'train' || r.mode === 'flight' || r.mode === 'bus' ? r.mode : null;
  const date = withDate && isIsoDate(r.date) ? (r.date as string) : null;
  const service = typeof r.service === 'string' && r.service.trim() ? r.service.trim() : null;
  return mode || date || service ? { mode, date, service } : null;
}

/**
 * "the Friday train", "Friday's flight", "on Friday by train": the weekday and mode the message gives for the way
 * there, read without Groq so a missed field is still honoured. Not when the phrase is about coming back.
 */
export function departureWish(message: string, today: string): TravelWish | null {
  const m =
    /\b(sun|mon|tues|wednes|thurs|fri|satur)day(?:'s)?\s+(?:\w+\s+){0,2}?(train|flight|bus)\b(?!\s+(?:back|home|return))/i.exec(message) ??
    /\b(?:on\s+)?(sun|mon|tues|wednes|thurs|fri|satur)day\s+by\s+(train|flight|air|bus)\b/i.exec(message);
  if (!m) return null;
  const before = message.slice(Math.max(0, m.index - 25), m.index).toLowerCase();
  if (/\b(back|return|home)\b/.test(before)) return null;
  const want = WEEKDAYS.findIndex((d) => d.startsWith(m[1].toLowerCase()));
  const from = new Date(`${today}T12:00:00+05:30`);
  const ahead = (want - from.getUTCDay() + 7) % 7;
  const date = new Date(from.getTime() + ahead * 86400000).toISOString().slice(0, 10);
  const mode = m[2].toLowerCase() === 'air' ? 'flight' : (m[2].toLowerCase() as TravelWish['mode']);
  return { mode, date, service: null };
}

/** The first YYYY-MM-DD date in the message that is not before today, or null. */
function isoDateIn(message: string, today: string): string | null {
  return (message.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []).find((d) => isIsoDate(d) && d >= today) ?? null;
}

/** Nights per destination when the message names several and no length: this many each. */
const DEFAULT_NIGHTS_EACH = 2;
const SOURCE_MODES = new Set(['train', 'flight', 'bus']);

/** The question for a trip with no date, with one-tap answers. */
export function askWhen(dest: string): PlannerError {
  return new PlannerError('needs_input', `When do you want to go to ${dest}?`, undefined, ['Tomorrow', 'This weekend']);
}

/** n nights split over k places, the extra nights to the first ones: 5 over 2 -> [3, 2]. */
export function splitNights(n: number, k: number): number[] {
  return Array.from({ length: k }, (_, i) => Math.floor(n / k) + (i < n % k ? 1 : 0));
}

/** The trip's start date counts only when the traveller set it, not when it is a draft trip's default (today). */
export function userStartDate(trip: Record<string, any>): string | null {
  if (!isIsoDate(trip.startDate)) return null;
  const set = typeof trip.datesSet === 'boolean' ? trip.datesSet : trip.status !== undefined && trip.status !== 'draft';
  return set ? trip.startDate : null;
}

/** A context or clone event that is the backend's default "Arrive in X" anchor at 14:00: a soft arrival goal. */
function isDefaultAnchor(e: { label?: string; at: string }): boolean {
  return isArrivalAnchor(String(e.label ?? '')) && istClockOf(e.at) === ARRIVAL_ANCHOR_TIME;
}

function eventMinutes(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.max(Math.round(n), 15), 720) : DEFAULT_EVENT_MIN;
}

/** Sightseeing stops and the cabs of their day, which a failed check can drop without new searches. */
function withoutSightseeing(stages: Stage[]): Stage[] {
  const dayIds = new Set(
    stages.filter(isSightseeingStage).map((s) => s.id.replace(/-visit\d+$/, '')),
  );
  return stages
    .filter((s) => !isSightseeingStage(s) && ![...dayIds].some((d) => s.id.startsWith(`${d}-`)))
    .map((s, i) => ({ ...s, order: i + 1 }));
}

function modeOf(kind: string | undefined): 'train' | 'flight' | 'bus' | null {
  return kind && SOURCE_MODES.has(kind) ? (kind as 'train' | 'flight' | 'bus') : null;
}

export class GatewayJourneyPlannerService {
  constructor(
    private readonly places: SightseeingPlacesProvider = osmSightseeingProvider,
    /** Now; tests pass a fixed clock. */
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** Any datetime string -> IST ISO (+05:30). A time without an offset is IST, never server-local. */
  public normalizeToIstIso(val: string): string {
    const iso = toIstIso(String(val));
    if (!iso) throw new PlannerError('needs_input', `When is the event? I could not read the time '${val}'.`);
    return iso;
  }

  public addMinutesToIstIso(istIso: string, minutes: number): string {
    try {
      return addMinutesIst(istIso, minutes);
    } catch {
      throw new PlannerError('failed', `Invalid event time '${istIso}'`);
    }
  }

  /**
   * Reads title, origin, travellers, events, and an explicit return from the message with Groq.
   */
  public async extractTripDetails(
    message: string,
    defaultOrigin: string,
    defaultTravellers: number,
    today: string,
    contextDestination?: string | null,
  ): Promise<ExtractedTrip> {
    const prompt = `You read travel requests for an Indian multi-modal travel planner. All times are IST.
Context:
- Today (IST): ${today} (${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(`${today}T12:00:00Z`).getUTCDay()]})
- Home city (use when the message names no origin): "${defaultOrigin || 'unknown'}"
- Known destination: "${contextDestination || ''}"

Message: "${message}"

Return JSON ONLY with these keys:
- "title": string, "<Origin> → <Place 1> → <Place 2> ..."
- "origin": string | null. The starting city. If the message names none, the home city; null if that is unknown.
- "destination": string | null. Main destination city or town (the first one when there are several). Never a
  country when the message also names a town or a hotel there: "Vietnam, staying at The Signature Hoi An" -> "Hoi An".
  Only a country when the message names nothing smaller.
- "destinations": string[]. Every destination in visiting order when the message names more than one ("Phuket & Krabi"
  -> ["Phuket", "Krabi"]); [] otherwise. Places anywhere in the world are fine.
- "nights": number | null. Nights for the whole trip when the message says so ("5 nights" = 5, "a week" = 7).
- "travellers": number | null. Everyone travelling ("with 3 friends" = 4, "me and my wife" = 2). null when the message
  does not say how many people travel.
- "startDate", "endDate": "YYYY-MM-DD" | null. Only dates the message gives for the trip as a whole.
- "isLeisure": boolean. true when there is no fixed-time appointment.
- "missingTime": boolean. true when an appointment (interview, meeting, exam, conference...) has no time of day.
- "missingTimeQuestion": string | null. A short question asking for that time.
- "events": array of { "label": string, "date": "YYYY-MM-DD", "time": "HH:MM" (24 h, IST) | null, "placeText": string, "durationMin": number | null }.
  One entry per fixed-time appointment, in the order they happen. label is the appointment ("Visa interview"),
  placeText the city or venue. durationMin only when the message says how long it lasts.
  Sightseeing or "seeing places" is NOT an event.
- "returnTrip": { "date": "YYYY-MM-DD", "time": "HH:MM" | null } | null. ONLY when the message explicitly asks to
  return or come back home, with the day it gives; time only if it gives one. Otherwise null.
- "sideTrips": array of { "place": string, "date": "YYYY-MM-DD" | null, "sights": string[] }. Visits to ANOTHER city
  or town during the trip, from the main destination and back ("in between I want to visit Agra and see the Taj
  Mahal" -> { "place": "Agra", "date": null, "sights": ["Taj Mahal"] }). Not the main destination, not the home city,
  not appointments. sights: only places the message names there. [] when there are none.
- "nightTravel": boolean. true only when the message asks for overnight, night or red-eye travel.
- "outbound": { "mode": "train" | "flight" | "bus" | null, "date": "YYYY-MM-DD" | null, "service": string | null } | null.
  ONLY what the message itself asks for on the way there: "the Friday train" -> { "mode": "train", "date": <that Friday>,
  "service": null }; "on the Chennai Express" -> { "mode": "train", "date": null, "service": "Chennai Express" };
  "fly there" -> { "mode": "flight", ... }; a train or flight number goes in service. null when it asks for nothing.
- "returnTravel": { "mode": "train" | "flight" | "bus" | null, "service": string | null } | null. The same for the way
  back ("take the train back"). null when it asks for nothing.
- "stay": string | null. The hotel, resort or homestay the message names for the stay ("The Signature Hoi An"); null
  when it names none.
- "sights": string[]. Places to see in the MAIN destination that the message names ("see Marina Beach" -> ["Marina
  Beach"]). Not side-trip sights, not appointments. [] when none.

Dates: a day or month without a year is the next one on or after today. "on 18th" after an earlier date in
another month's context means that month. "this weekend" is the coming Saturday. Never a date before today. Never
guess a time the message does not give, and never guess a date the message does not give: null.`;

    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Groq extraction timeout')), 15000),
    );

    let responseText: string;
    try {
      const groqPromise = groqClient.generateText(
        prompt,
        'You are an expert travel event extraction parser. Output JSON only.',
      );
      responseText = await Promise.race([groqPromise, timeoutPromise]);
    } catch (err: unknown) {
      const reason =
        (err as Error).message === 'Groq extraction timeout'
          ? 'did not answer within 15 s'
          : (err as Error).message;
      throw new PlannerError('failed', `Could not read the events from the message: Groq ${reason}`);
    }

    const jsonMatch = responseText.match(/\{[\s\S]*\}/);
    let parsed: any;
    try {
      parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : null;
    } catch {
      parsed = null;
    }
    if (!parsed) {
      throw new PlannerError('failed', 'Could not read the events from the message: Groq did not return JSON');
    }

    if (parsed.missingTime) {
      throw new PlannerError(
        'needs_input',
        parsed.missingTimeQuestion || 'What time is your appointment? Tell me the time so I can plan around it.',
      );
    }

    const events: ExtractedTrip['events'] = [];
    for (const e of Array.isArray(parsed.events) ? parsed.events : []) {
      const rawLabel = String(e.label || '').replace(/^(an?|the)\s+/i, '').trim();
      const placeText = String(e.placeText || e.place || '').trim();
      if (!rawLabel || !placeText) {
        throw new PlannerError('needs_input', 'Which place and what kind of event is each stop? I could not tell from the message.');
      }
      const clock = normalizeClock(e.time);
      let at: string | null = null;
      if (isIsoDate(e.date) && clock) at = istAt(e.date, clock);
      else if (e.at && String(e.at).includes('T')) at = toIstIso(String(e.at));
      if (!at) {
        throw new PlannerError(
          'needs_input',
          parsed.missingTimeQuestion || `What day and time is your ${rawLabel.toLowerCase()} in ${placeText}?`,
        );
      }
      events.push({
        label: rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1),
        at,
        placeText,
        durationMin: eventMinutes(e.durationMin),
      });
    }

    const ret = parsed.returnTrip;
    const returnTrip =
      ret && typeof ret === 'object' && isIsoDate(ret.date) ? { date: ret.date, time: normalizeClock(ret.time) } : null;
    const origin = parsed.origin ? String(parsed.origin).trim() : defaultOrigin;
    const destination = parsed.destination ? String(parsed.destination).trim().toLowerCase() : '';
    const sideTrips: SideTrip[] = [];
    for (const t of Array.isArray(parsed.sideTrips) ? parsed.sideTrips : []) {
      const placeText = String(t?.place || '').trim();
      const lower = placeText.toLowerCase();
      if (!placeText || lower === destination || lower === origin.toLowerCase()) continue;
      const sights = Array.isArray(t.sights) ? t.sights.map((x: unknown) => String(x).trim()).filter(Boolean).slice(0, 5) : [];
      sideTrips.push({ placeText, date: isIsoDate(t.date) ? t.date : null, sights });
    }

    // Explicit requests: Groq's fields, with the weekday and mode read from the text when Groq left them out.
    const seen = departureWish(message, today);
    const fromGroq = wishOf(parsed.outbound, true);
    const outbound = fromGroq || seen ? { mode: fromGroq?.mode ?? seen?.mode ?? null, date: fromGroq?.date ?? seen?.date ?? null, service: fromGroq?.service ?? null } : null;
    const sights = Array.isArray(parsed.sights) ? parsed.sights.map((x: unknown) => String(x).trim()).filter(Boolean).slice(0, 5) : [];
    const told = Number(parsed.travellers);

    const destinations = Array.isArray(parsed.destinations)
      ? [...new Set(parsed.destinations.map((x: unknown) => String(x).trim()).filter(Boolean))].slice(0, 4) as string[]
      : [];
    const nights = Number(parsed.nights);
    return {
      title: String(parsed.title || '').trim(),
      origin,
      destination: parsed.destination ? String(parsed.destination).trim() : (destinations[0] ?? null),
      destinations,
      nights: Number.isInteger(nights) && nights > 0 && nights <= 60 ? nights : null,
      // Only a number the message gives replaces the trip's travellers.
      travellers: Number.isInteger(told) && told > 0 ? told : defaultTravellers,
      startDate: isIsoDate(parsed.startDate) ? parsed.startDate : null,
      endDate: isIsoDate(parsed.endDate) ? parsed.endDate : null,
      isLeisure: Boolean(parsed.isLeisure),
      events,
      returnTrip,
      sideTrips,
      nightTravel: parsed.nightTravel === true || asksForNightTravel(message),
      outbound,
      returnWish: wishOf(parsed.returnTravel, false),
      sights,
      stay: typeof parsed.stay === 'string' && parsed.stay.trim() ? parsed.stay.trim() : null,
    };
  }

  /**
   * Plan a complete multi-event journey strictly using tool gateway calls.
   */
  public async planJourney(
    toolBaseUrl: string,
    authToken: string | undefined,
    tripId: string,
    message: string,
    context: Record<string, unknown>,
    onProgress?: ProgressCallback,
  ): Promise<PlanTripResult> {
    const client = new ClaudeToolsClient({ baseUrl: toolBaseUrl, token: authToken });
    if (!client.isConfigured()) {
      throw new ClaudeToolsNotConfiguredError(
        'Claude tools baseUrl is not configured. Set context.toolBaseUrl or CLAUDE_TOOL_BASE_URL.',
      );
    }

    await onProgress?.('Understanding your trip', 'Reading your request and trip preferences');

    const tripContext = (context.trip as any) || {};
    const contextEvents = (context.events as any[]) || [];
    const preferences: Preferences = (context.preferences as Preferences) || {};
    let originPoint = context.originPoint as MapPoint | undefined;
    // The saved home city (onboarding) is the start when the trip and the message give none.
    const homeCity = preferences.homeCity;

    const defaultOrigin = String(tripContext.origin || context.from || originPoint?.name || homeCity?.name || '').trim();
    const defaultTravellers = Number(tripContext.travellers || context.travellers || 1);

    let title = String(tripContext.title || '');
    let originStr = defaultOrigin;
    let travellers = defaultTravellers;
    let events: PlanEvent[] = [];
    let returnTrip: ExtractedTrip['returnTrip'] = null;
    let endDate: string | null = null;
    let sideTrips: SideTrip[] = [];
    let nightOk = message ? asksForNightTravel(message) : false;
    let outbound: TravelWish | null = null;
    let returnWish: TravelWish | null = null;
    let sights: string[] = [];
    let sightsPlace: string | null = null;
    let stayText: string | null = null;
    const planWarnings: string[] = [];

    const source = SourceLegs.safeParse(context.sourceItinerary);
    const cloning = source.success && (context.cloneRun === true || !message?.trim());
    if (cloning) {
      // A cloned community trip: the requested travellers, dates and origin (context.trip), and the whole source
      // itinerary (the trip back and the side trips), not just the way there. No Groq: the message is the backend's.
      const plan = this.clonePlan(source.data, tripContext, contextEvents, context.destinationPoint as MapPoint | undefined, originPoint);
      events = plan.events;
      returnTrip = plan.returnTrip;
      endDate = plan.endDate;
      sideTrips = plan.sideTrips;
      outbound = plan.outbound;
      returnWish = plan.returnWish;
    } else if (contextEvents.length > 0 && (!message || message.trim().length === 0)) {
      events = contextEvents.map((e) => {
        const at = this.normalizeToIstIso(e.at);
        return { label: e.label, at, placeText: e.placeText || e.place?.name || '', durationMin: eventMinutes(e.durationMin), soft: isDefaultAnchor({ label: e.label, at }) };
      });
    } else {
      const extracted = await this.extractTripDetails(
        message,
        defaultOrigin,
        defaultTravellers,
        istToday(this.clock()),
        tripContext.destination,
      );
      title = extracted.title || title;
      originStr = extracted.origin || defaultOrigin;
      travellers = extracted.travellers || defaultTravellers;
      returnTrip = extracted.returnTrip;
      endDate = extracted.endDate;
      sideTrips = extracted.sideTrips;
      nightOk = extracted.nightTravel;
      outbound = extracted.outbound;
      returnWish = extracted.returnWish;
      sights = extracted.sights;
      sightsPlace = extracted.destination || tripContext.destination || null;
      stayText = extracted.stay;

      if (extracted.events.length > 0) {
        events = extracted.events;
      } else if (extracted.isLeisure || extracted.destination || extracted.destinations.length || tripContext.destination) {
        // A plain destination: a soft arrival goal per place ("Arrive at <place>"), never a made-up deadline.
        const dests = extracted.destinations.length ? extracted.destinations : [extracted.destination || tripContext.destination].filter(Boolean);
        if (!dests.length) throw new PlannerError('needs_input', 'Where do you want to go?');
        // The date the message gives (read in IST, then Groq's), else the trip's only if the traveller set it.
        // Relative phrases ("tomorrow", "this weekend", "next Friday") are read here in IST; a calendar date Groq read
        // is next, then one read here; a day before today is never used.
        const today = istToday(this.clock());
        const fromGroq = extracted.startDate && extracted.startDate >= today ? extracted.startDate : null;
        const startDate =
          // A calendar date the message spells out ("from 2026-11-27") beats a vague phrase ("weekend trip").
          isoDateIn(message, today) ?? resolveCalendarDate(message, this.clock()) ?? resolveRelativeDate(message, this.clock()) ?? fromGroq ?? userStartDate(tripContext);
        if (!startDate) throw askWhen(dests.join(' and '));
        const told = extracted.nights ?? (extracted.endDate && extracted.endDate > startDate ? Math.round((Date.parse(extracted.endDate) - Date.parse(startDate)) / 86400000) : null);
        let nights = told;
        if (dests.length > 1 && !nights) {
          nights = DEFAULT_NIGHTS_EACH * dests.length;
          planWarnings.push(`You didn't say how long, so I planned ${DEFAULT_NIGHTS_EACH} nights in each place.`);
        }
        const split = nights ? splitNights(nights, dests.length) : [0];
        let day = startDate;
        events = dests.map((dest, i) => {
          // "Arrive in <town>": the builder puts in the town the place resolves to (never a country).
          const ev: PlanEvent = { label: `Arrive in ${dest}`, at: istAt(day, ARRIVAL_ANCHOR_TIME), placeText: dest, durationMin: 0, soft: true, generated: true, stayText: i === 0 ? stayText : null };
          day = addDays(day, split[i] ?? 0);
          return ev;
        });
        if (nights && !returnTrip) endDate = addDays(startDate, nights);
      } else {
        throw new PlannerError(
          'needs_input',
          'Which events or destinations should I plan around? Tell me what, where and when.',
        );
      }
    }

    if (!originPoint && homeCity && (!originStr || originStr.toLowerCase() === homeCity.name.toLowerCase())) {
      originPoint = homeCity;
    }
    if (!originStr && !originPoint) {
      throw new PlannerError('needs_input', 'Where are you starting your journey from?');
    }

    events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const now = this.clock();
    const past = events.find((e) => !e.soft && Date.parse(e.at) < now.getTime());
    if (past) {
      throw new PlannerError('needs_input', `Your ${past.label.toLowerCase()} on ${past.at.slice(0, 10)} at ${istClockOf(past.at)} has already passed. When is it?`);
    }
    const lastDay = events[events.length - 1].at.slice(0, 10);
    if (returnTrip && returnTrip.date < lastDay) {
      throw new PlannerError(
        'needs_input',
        `You said you come back on ${returnTrip.date}, before your last stop on ${lastDay}. Which day do you return?`,
      );
    }

    const request: PlanRequest = {
      tripId,
      home: { text: originStr || originPoint!.name, point: originPoint },
      events,
      returnTrip,
      endDate: !returnTrip && endDate && endDate > lastDay ? endDate : null,
      sideTrips,
      nightOk,
      outbound,
      returnWish,
      sights,
      sightsPlace,
      preferences,
      now: now.toISOString(),
      onProgress,
    };
    const eventsOf = (planned: PlanEvent[]) => planned.map((e, idx) => ({ id: `ev_${idx + 1}`, label: e.label, at: e.at }));
    const builder = new JourneyPlanBuilder(client, this.places);

    await onProgress?.('Searching transport', 'Searching transport options for your route');
    const first = await builder.build(request, { sightseeing: true, eveningBeforeFirst: false });
    let stages = first.stages;
    let sources = first.sources;
    let warnings = first.warnings;
    let notes = first.notes ?? [];
    let freeDays = first.freeDays ?? [];
    let planned = first.events ?? events;
    let countries = first.countries ?? [];
    let tripEvents = eventsOf(planned);
    let errors = this.checkJourney(stages, tripEvents, travellers, tripId);

    if (errors.length > 0) {
      logger.warn({ errors }, 'Planned journey broke the Journey rules; repairing');
      // Fix 1, no new tool calls: drop the sightseeing stops, the most movable part.
      const trimmed = withoutSightseeing(stages);
      if (trimmed.length < stages.length && this.checkJourney(trimmed, tripEvents, travellers, tripId).length === 0) {
        stages = trimmed;
        warnings = [...warnings, 'Left out the sightseeing stops: they did not fit around the rest of the trip.'];
        errors = [];
      } else {
        // Fix 2, one retry: re-pick every leg, evening-before options first, no sightseeing.
        const retryStrategy: PlanStrategy = { sightseeing: false, eveningBeforeFirst: true };
        const retry = await builder.build(request, retryStrategy);
        const retryErrors = this.checkJourney(retry.stages, eventsOf(retry.events ?? events), travellers, tripId);
        if (retryErrors.length > 0) {
          const road = retry.stages.map(roadLegTooLong).find(Boolean);
          throw new PlannerError(
            'failed',
            `Could not build a journey that follows the Journey rules: ${retryErrors.join('; ')}`,
            road ? `We couldn't find a train or flight for part of this trip, and ${road.replace(/; a hop.*$/, '')} is too far by road. Try a nearby city with an airport or station.` : undefined,
          );
        }
        stages = retry.stages;
        sources = [...sources, ...retry.sources];
        warnings = retry.warnings;
        notes = retry.notes ?? [];
        freeDays = retry.freeDays ?? [];
        planned = retry.events ?? events;
        countries = retry.countries ?? [];
        tripEvents = eventsOf(planned);
        errors = [];
      }
    }

    await onProgress?.('Building your journey', 'Calculating totals and verifying timeline rules');
    const validation = validateJourney({ stages }, { events: tripEvents });
    const substituted = client.substitutions.map(
      (s) => `Could not use '${s.from}' as a place, so I planned with ${s.to}, the first place the search suggested.`,
    );
    // Abroad: trains are India-only (flights were searched), stays and cabs are in ₹, cabs approximate.
    const abroad = countries.length
      ? [
          ...countries.map((c) => (c === 'the destination country' ? 'Check visa requirements for your destination.' : `Check visa requirements for ${c}.`)),
          'Prices abroad are shown in ₹; local cab fares are ≈ estimates.',
        ]
      : [];
    // warnings are for the traveller; the check's notes name stage ids and go to the log with the planner's own notes.
    const allWarnings = [...new Set([...substituted, ...planWarnings, ...warnings, ...abroad])];
    const devNotes = [...new Set([...notes, ...validation.warnings])];
    if (devNotes.length) logger.info({ tripId, notes: devNotes }, 'Planner notes (not shown to the traveller)');
    stages = withCommuteFlags(stages);
    const finalTitle = title || this.titleFor(stages, request.home.text);

    const journey: Journey = {
      tripId,
      version: 1,
      title: finalTitle,
      travellers,
      currency: 'INR',
      totals: computeTotals(stages, travellers),
      stages,
      warnings: allWarnings,
      ...(freeDays.length ? { freeDays } : {}),
    };

    return {
      trip: {
        title: finalTitle,
        travellers,
        events: planned.map((e) => ({ label: e.label, at: e.at, placeText: e.placeText })),
      },
      journey,
      sources,
      warnings: allWarnings,
      notes: devNotes,
    };
  }

  /**
   * The plan request for a cloned community trip. The requested origin, dates and travellers come from the trip. A
   * clone is a round trip from that origin: the trip back is planned on the end date (many published itineraries only
   * list the way there). From the itinerary: a side trip for every leg that leaves the destination for another city
   * (not a stop on the way there, such as the airport before a hill town, and not the way home).
   */
  private clonePlan(
    source: SourceLegs,
    tripContext: Record<string, any>,
    contextEvents: any[],
    destinationPoint: MapPoint | undefined,
    originPoint: MapPoint | undefined,
  ): {
    events: PlanEvent[];
    returnTrip: ExtractedTrip['returnTrip'];
    endDate: string | null;
    sideTrips: SideTrip[];
    outbound: TravelWish | null;
    returnWish: TravelWish | null;
  } {
    const startDate = isIsoDate(tripContext.startDate) ? (tripContext.startDate as string) : null;
    const endDate = isIsoDate(tripContext.endDate) ? (tripContext.endDate as string) : null;
    let events: PlanEvent[] = contextEvents.map((e) => {
      const at = this.normalizeToIstIso(e.at);
      return { label: e.label, at, placeText: e.placeText || e.place?.name || '', durationMin: eventMinutes(e.durationMin), soft: isDefaultAnchor({ label: e.label, at }) };
    });
    if (!events.length) {
      const dest = tripContext.destination || source.destination;
      if (!dest) throw new PlannerError('needs_input', 'Where does this trip go?');
      if (!startDate) throw askWhen(dest);
      events = [{ label: `Arrive in ${dest}`, at: istAt(startDate, ARRIVAL_ANCHOR_TIME), placeText: dest, durationMin: 0, soft: true, generated: true }];
    }

    const legs = source.legs.filter((l) => l.kind !== 'stay');
    const dest = destinationPoint ?? (contextEvents[0]?.place as MapPoint | undefined);
    const sourceOrigin = legs[0]?.from;
    const near = (p?: MapPoint, q?: MapPoint) => Boolean(p && q && kmBetween(p, q) <= LOCAL_LEG_KM);

    const sideTrips: SideTrip[] = [];
    const seen: MapPoint[] = [];
    for (const leg of legs) {
      const { from, to } = leg;
      if (!from || !to || !near(from, dest)) continue;
      if (near(to, dest) || near(to, sourceOrigin) || near(to, originPoint) || seen.some((p) => near(p, to))) continue;
      seen.push(to);
      sideTrips.push({ placeText: to.name, date: null, sights: [], mode: modeOf(leg.kind) });
    }
    // The source trip's mode per leg is tried first (the way there: its first train or flight; back: its last one
    // into the source origin); when that mode has no option, the leg falls back to the usual scoring.
    const transport = legs.filter((l) => SOURCE_MODES.has(l.kind));
    const there = transport[0];
    const back = [...transport].reverse().find((l) => l !== there && near(l.to, sourceOrigin));
    const wish = (l: (typeof legs)[number] | undefined): TravelWish | null => (modeOf(l?.kind) ? { mode: modeOf(l?.kind), date: null, service: null } : null);
    return { events, returnTrip: endDate ? { date: endDate, time: null } : null, endDate, sideTrips, outbound: wish(there), returnWish: wish(back) };
  }

  /**
   * Another way to do a commute stage: an auto (short rides), the metro (both ends in a metro city) or a cab, priced by
   * estimate_commute. It arrives when the current one does (leaving earlier if it is slower), so nothing after it moves;
   * one that would have to leave before the previous stage ends does not fit. Hints are honest: "cheaper" only offers
   * an option with a known lower fare, "faster" only a shorter ride. No hint: the cheapest priced option, else the first.
   */
  private async commuteAlternative(
    client: ClaudeToolsClient,
    tripId: string,
    stage: Stage,
    prev: Stage | undefined,
    hint?: string,
  ): Promise<{ stage: Stage; source: { name: string; retrievedAt: string } }> {
    const modes = commuteAlternatives(stage);
    if (!modes.length || !stage.from || !stage.to) {
      throw new PlannerError('failed', `No other way than ${stage.title}: no auto or metro for this ride`, `There's no other way to do ${stage.title}, so it stays in your plan.`);
    }
    const options: Array<{ mode: CommuteMode; est: Awaited<ReturnType<ClaudeToolsClient['estimateCommute']>> }> = [];
    for (const mode of modes) {
      const est = await client.estimateCommute({ tripId, from: stage.from, to: stage.to, mode, departAt: stage.startAt });
      if (mode === 'auto' && est.amount === null) continue; // the backend prices no auto for this ride
      options.push({ mode, est });
    }
    const latestStart = (minutes: number) => this.addMinutesToIstIso(stage.endAt, -minutes);
    let fits = options.filter((o) => !prev || Date.parse(latestStart(o.est.minutes)) >= Date.parse(prev.endAt));
    const h = (hint || '').toLowerCase();
    if (h.includes('cheap')) {
      fits = fits.filter((o) => o.est.amount !== null && o.est.amount < (stage.amount ?? Infinity)).sort((a, b) => a.est.amount! - b.est.amount!);
      if (!fits.length) throw new PlannerError('failed', `No cheaper option than ${stage.title} (₹${stage.amount})`, `There's no cheaper way to do ${stage.title}, so it stays in your plan.`);
    } else if (h.includes('fast') || h.includes('quick')) {
      fits = fits.filter((o) => o.est.minutes < stage.durationMin).sort((a, b) => a.est.minutes - b.est.minutes);
      if (!fits.length) throw new PlannerError('failed', `No faster option than ${stage.title} (${stage.durationMin} min)`, `There's no faster way to do ${stage.title}, so it stays in your plan.`);
    } else {
      fits = [...fits.filter((o) => o.est.amount !== null).sort((a, b) => a.est.amount! - b.est.amount!), ...fits.filter((o) => o.est.amount === null)];
    }
    const best = fits[0];
    if (!best) {
      throw new PlannerError('failed', `No other way than ${stage.title} fits before ${istClockOf(stage.endAt)}`, `The other ways take too long to fit, so ${stage.title} stays in your plan.`);
    }
    const startAt = latestStart(best.est.minutes);
    const source = { name: 'estimate_commute', retrievedAt: new Date().toISOString() };
    return {
      source,
      stage: {
        ...stage,
        id: `${stage.id}-alt`,
        mode: best.mode,
        title: `${MODE_TITLE[best.mode]} to ${best.est.toPoint.name}`,
        subtitle: `${best.est.km.toFixed(1)} km · about ${best.est.minutes} min${best.mode === 'metro' ? ' · plus the walk to the station' : ''}`,
        from: best.est.fromPoint,
        to: best.est.toPoint,
        startAt,
        endAt: stage.endAt,
        durationMin: best.est.minutes,
        amount: best.est.amount,
        valueState: 'estimate',
        extras: [],
        source,
        ownWay: undefined,
      },
    };
  }

  /** The same checks the backend runs on a plan: the Journey schema, then validateJourney. */
  public checkJourney(
    stages: Stage[],
    tripEvents: Array<{ id: string; label: string; at: string }>,
    travellers: number,
    tripId: string,
  ): string[] {
    if (stages.length === 0) return ['The journey has no stages'];
    const parsed = Journey.safeParse({
      tripId,
      version: 1,
      title: 'check',
      travellers,
      currency: 'INR',
      totals: computeTotals(stages, travellers),
      stages,
      warnings: [],
    });
    if (!parsed.success) {
      return parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    }
    return validateJourney({ stages }, { events: tripEvents }).errors;
  }

  private titleFor(stages: Stage[], home: string): string {
    const places = stages
      .filter((s) => s.kind === 'event' && !isSightseeingStage(s))
      .map((s) => s.subtitle);
    return [home, ...places.filter((p, i) => p !== places[i - 1])].join(' → ');
  }

  /**
   * Replan a selected stage and downstream stages with strict historical immutability.
   * Priority 2:
   * - alternative: find a different option (hint: "cheaper" = cheapest, "faster" = quickest)
   *   making the next event in time, then re-time stages after it.
   * - remove: fill the gap, or drop the stage if its neighbours already connect.
   * - every stage before the changed one must come back exactly as it was.
   */
  public async replanJourney(
    toolBaseUrl: string,
    authToken: string | undefined,
    tripId: string,
    currentJourney: Journey,
    change: { stageId: string; action: 'alternative' | 'remove'; hint?: string },
    onProgress?: ProgressCallback,
  ): Promise<ReplanTripResult> {
    const client = new ClaudeToolsClient({
      baseUrl: toolBaseUrl,
      token: authToken,
    });

    const changedStageIndex = currentJourney.stages.findIndex((s) => s.id === change.stageId);
    if (changedStageIndex === -1) {
      throw new PlannerError('failed', `Stage not found: ${change.stageId}`);
    }

    const targetStage = currentJourney.stages[changedStageIndex];
    if (targetStage.locked) {
      throw new PlannerError('failed', `Cannot replan locked stage: ${targetStage.id}`);
    }

    await onProgress?.('Understanding your trip', `Replanning stage '${targetStage.title}'`);

    // Preserve earlier stages (strict historical immutability)
    const preservedStages = currentJourney.stages.slice(0, changedStageIndex);
    const replannedStages: Stage[] = [...preservedStages];
    const recordedSources: Array<{ name: string; retrievedAt: string }> = [];
    const recordedWarnings: string[] = [];

    let order = preservedStages.length + 1;

    if (change.action === 'alternative') {
      await onProgress?.('Searching transport', 'Searching alternative options');

      if (targetStage.kind === 'transport') {
        const mode = targetStage.mode === 'flight' ? 'flight' : 'train';
        const nextEvent = currentJourney.stages
          .slice(changedStageIndex + 1)
          .find((s) => s.kind === 'event' && !isSightseeingStage(s));
        // A soft arrival goal ("Arrive at Goa") may be reached any time up to 20:00 that day; a trip event keeps its
        // deadline (30 min before it starts).
        const soft = Boolean(nextEvent && isSoftGoal(nextEvent));
        const arriveBy = nextEvent ? (soft ? softGoalLatest(nextEvent) : this.addMinutesToIstIso(nextEvent.startAt, -30)) : undefined;
        const prevStage = preservedStages[preservedStages.length - 1];
        const departAfter = prevStage?.endAt;

        const searchRes = await client.searchTransport({
          tripId,
          from: targetStage.from || targetStage.title,
          to: targetStage.to || targetStage.subtitle,
          date: targetStage.startAt.split('T')[0],
          mode,
          departAfter,
          arriveBy,
        });

        // Never the current option again, whatever id or name format the provider gives it.
        const others = (searchRes.cards || []).filter((c) => c.mode === mode && !isSameService(c, targetStage));
        // Cards that arrive in time
        let candidates = others.filter((c) => {
          if (arriveBy && Date.parse(c.arriveAt) > Date.parse(arriveBy)) return false;
          if (departAfter && Date.parse(c.departAt) < Date.parse(departAfter)) return false;
          return true;
        });

        const date = targetStage.startAt.slice(0, 10);
        if (candidates.length === 0 && others.length > 0 && nextEvent && arriveBy) {
          // Other options exist but none arrives in time: say so, never offer one that misses the event.
          const by = istClockOf(arriveBy);
          throw new PlannerError(
            'failed',
            `No other ${mode} than ${targetStage.title} on ${date} arrives by ${by} for ${nextEvent.title}`,
            `No other ${mode} gets you to ${nextEvent.title} in time, so ${targetStage.title} stays in your plan.`,
          );
        }

        // Hints are honest: "cheaper" only offers a cheaper option, "faster" only a quicker one.
        const hint = (change.hint || '').toLowerCase();
        if (hint.includes('cheap')) {
          candidates = candidates.filter((c) => c.amount < (targetStage.amount ?? Infinity)).sort((a, b) => a.amount - b.amount);
          if (!candidates.length && others.length) {
            throw new PlannerError('failed', `No cheaper ${mode} than ${targetStage.title} (₹${targetStage.amount}) on ${date}${nextEvent ? ` that reaches ${nextEvent.title} in time` : ''}`, `There's no cheaper ${mode} for this leg, so ${targetStage.title} stays in your plan.`);
          }
        } else if (hint.includes('fast') || hint.includes('quick')) {
          candidates = candidates.filter((c) => c.durationMin < targetStage.durationMin).sort((a, b) => a.durationMin - b.durationMin);
          if (!candidates.length && others.length) {
            throw new PlannerError('failed', `No faster ${mode} than ${targetStage.title} (${targetStage.durationMin} min) on ${date}${nextEvent ? ` that reaches ${nextEvent.title} in time` : ''}`, `There's no faster ${mode} for this leg, so ${targetStage.title} stays in your plan.`);
          }
        }
        if (soft && nextEvent) {
          // For a soft goal, options arriving 09:00–20:00 come first (stable: the hint's order within each group).
          candidates = [...candidates.filter((c) => inSoftWindow(nextEvent, c.arriveAt)), ...candidates.filter((c) => !inSoftWindow(nextEvent, c.arriveAt))];
        }

        const altCard = candidates[0];
        if (!altCard) {
          const message = `No other ${mode} than ${targetStage.title} on ${targetStage.startAt.slice(0, 10)}: the search found ${
            (searchRes.cards || []).length ? 'only that one' : 'nothing'
          }`;
          throw new PlannerError('failed', message, `There's no other ${mode} for this leg on that day, so ${targetStage.title} stays in your plan.`);
        }

        recordedSources.push({
          name: `search_transport:${mode}`,
          retrievedAt: altCard.retrievedAt || new Date().toISOString(),
        });

        const newFrom = altCard.fromPoint || targetStage.from;
        const newTo = altCard.toPoint || targetStage.to;

        const altStage: Stage = {
          ...targetStage,
          id: `${targetStage.id}-alt`,
          order: order++,
          title: altCard.name,
          subtitle: `${altCard.travelClass || ''} · ${altCard.from || ''} · ${altCard.duration || ''}`.replace(/^[\s·]+|[\s·]+$/g, ''),
          from: newFrom,
          to: newTo,
          amount: altCard.amount,
          valueState: altCard.valueState,
          startAt: altCard.departAt || targetStage.startAt,
          endAt: altCard.arriveAt || targetStage.endAt,
          durationMin: altCard.durationMin || targetStage.durationMin,
          source: {
            name: `search_transport:${mode}`,
            retrievedAt: altCard.retrievedAt || new Date().toISOString(),
          },
        };
        replannedStages.push(altStage);
        // Stages from here on were re-timed in this replan (a cab among them may be taken back below).
        const firstRetimed = replannedStages.length;

        // Re-time downstream stages after it
        let prevEndAt = altStage.endAt;
        let prevPoint = altStage.to;

        for (let i = changedStageIndex + 1; i < currentJourney.stages.length; i++) {
          const downstream = currentJourney.stages[i];

          if (downstream.kind === 'commute') {
            const commuteDepartAt = this.addMinutesToIstIso(prevEndAt, 5);
            let updatedCommute = downstream;

            try {
              if (prevPoint && downstream.to) {
                const commuteEst = await client.estimateCommute({
                  tripId,
                  from: prevPoint,
                  to: downstream.to,
                  mode:
                    downstream.mode === 'auto' ||
                    downstream.mode === 'metro' ||
                    downstream.mode === 'walk'
                      ? downstream.mode
                      : 'cab',
                  departAt: commuteDepartAt,
                });

                const tooFar = roadTooLong(commuteEst);
                if (tooFar) {
                  throw new PlannerError('failed', `The new option leaves a road leg that is too long: ${tooFar}`, `That option would need a cab of over 300 km afterwards, so ${targetStage.title} stays in your plan.`);
                }
                const commuteEndAt = this.addMinutesToIstIso(
                  commuteDepartAt,
                  commuteEst.minutes,
                );

                updatedCommute = {
                  ...downstream,
                  order: order++,
                  from: commuteEst.fromPoint,
                  to: commuteEst.toPoint,
                  startAt: commuteDepartAt,
                  endAt: commuteEndAt,
                  durationMin: commuteEst.minutes,
                  amount: commuteEst.amount,
                };
                prevEndAt = commuteEndAt;
                prevPoint = commuteEst.toPoint;
              } else {
                const commuteEndAt = this.addMinutesToIstIso(
                  commuteDepartAt,
                  downstream.durationMin,
                );
                updatedCommute = {
                  ...downstream,
                  order: order++,
                  startAt: commuteDepartAt,
                  endAt: commuteEndAt,
                };
                prevEndAt = commuteEndAt;
              }
            } catch (err) {
              if (err instanceof PlannerError) throw err;
              const commuteEndAt = this.addMinutesToIstIso(
                commuteDepartAt,
                downstream.durationMin,
              );
              updatedCommute = {
                ...downstream,
                order: order++,
                startAt: commuteDepartAt,
                endAt: commuteEndAt,
              };
              prevEndAt = commuteEndAt;
            }

            replannedStages.push(updatedCommute);
          } else if (isSightseeingStage(downstream) && Date.parse(prevEndAt) > Date.parse(downstream.startAt)) {
            // A sightseeing stop is not locked: one the new option no longer leaves time for is dropped,
            // with the cab to it, so the next cab leaves from where the traveller was.
            const cabToStop = replannedStages[replannedStages.length - 1];
            const place = downstream.event?.place ?? downstream.to;
            if (
              replannedStages.length > firstRetimed &&
              cabToStop?.kind === 'commute' &&
              cabToStop.to &&
              place &&
              Math.hypot(cabToStop.to.lat - place.lat, cabToStop.to.lng - place.lng) < 0.02
            ) {
              replannedStages.pop();
              order--;
              prevEndAt = this.addMinutesToIstIso(cabToStop.startAt, -5);
              prevPoint = cabToStop.from ?? prevPoint;
            }
            recordedWarnings.push(`Dropped the stop at ${downstream.title}: the new option arrives after it starts.`);
          } else if (isSoftGoal(downstream)) {
            // A soft goal moves to the new arrival, up to 20:00 that day (or the original arrival, if later).
            if (Date.parse(prevEndAt) > Date.parse(softGoalLatest(downstream))) {
              throw new PlannerError('failed', `Alternative option reaches ${downstream.event!.place.name} at ${istClockOf(prevEndAt)}, after ${istClockOf(softGoalLatest(downstream))}`);
            }
            const moved = moveSoftGoal(downstream, prevEndAt);
            if (moved.startAt !== downstream.startAt) recordedWarnings.push(`You now arrive in ${downstream.event!.place.name} at ${istClockOf(prevEndAt)} (was ${istClockOf(downstream.startAt)}).`);
            replannedStages.push({ ...moved, order: order++ });
            prevPoint = downstream.to || downstream.event?.place;
          } else if (downstream.kind === 'stay' && Date.parse(prevEndAt) > Date.parse(downstream.startAt)) {
            // Arriving later: the stay starts when the traveller gets there.
            replannedStages.push({ ...downstream, order: order++, startAt: prevEndAt, durationMin: Math.max(0, Math.floor((Date.parse(downstream.endAt) - Date.parse(prevEndAt)) / 60000)) });
            prevEndAt = downstream.endAt;
            prevPoint = downstream.to;
          } else if (downstream.kind === 'event') {
            // Fixed events keep their time
            if (Date.parse(prevEndAt) > Date.parse(downstream.startAt)) {
              throw new PlannerError(
                'failed',
                `Alternative option arrives too late for event '${downstream.title}' at ${downstream.startAt}`,
              );
            }
            replannedStages.push({
              ...downstream,
              order: order++,
            });
            prevEndAt = downstream.endAt;
            prevPoint = downstream.to || downstream.event?.place;
          } else {
            replannedStages.push({
              ...downstream,
              order: order++,
            });
            prevEndAt = downstream.endAt;
            prevPoint = downstream.to;
          }
        }
      } else if (targetStage.kind === 'commute') {
        const alt = await this.commuteAlternative(client, tripId, targetStage, preservedStages[preservedStages.length - 1], change.hint);
        recordedSources.push(alt.source);
        replannedStages.push({ ...alt.stage, order: order++ });
        for (let i = changedStageIndex + 1; i < currentJourney.stages.length; i++) {
          replannedStages.push({ ...currentJourney.stages[i], order: order++ });
        }
      } else {
        // Stays and sightseeing stops have no alternative search here: say so instead of returning the stage unchanged.
        throw new PlannerError('failed', `No alternative search for ${targetStage.kind} stage ${targetStage.id}`, `Tavira can't find another option for ${targetStage.title} yet, so it stays in your plan.`);
      }
    } else if (change.action === 'remove') {
      // Remove action: fill the gap, or drop the stage if its neighbours already connect
      await onProgress?.('Building your journey', 'Removing stage and bridging connection');

      const prevStage = preservedStages[preservedStages.length - 1];
      const nextStage = currentJourney.stages[changedStageIndex + 1];

      if (targetStage.kind === 'commute') {
        // A removed cab is not put back under another name: the same leg stays, marked as the traveller's own way
        // (ownWay: true, amount 0, same mode, times and places), so the timeline still connects.
        const to = targetStage.to?.name ?? targetStage.title.replace(/^\w+ to /, '');
        replannedStages.push({
          ...targetStage,
          id: `${targetStage.id}-own`,
          order: order++,
          title: `Your own way to ${to}`,
          amount: 0,
          valueState: 'estimate',
          extras: [],
          ownWay: true,
        });
      } else if (prevStage && nextStage) {
        const endOfPrev = prevStage.to || prevStage.from;
        const startOfNext = nextStage.from || nextStage.to;

        // Check distance between neighbours
        let gapKm = 0;
        if (endOfPrev && startOfNext) {
          const rad = (d: number) => (d * Math.PI) / 180;
          const h =
            Math.sin(rad(startOfNext.lat - endOfPrev.lat) / 2) ** 2 +
            Math.cos(rad(endOfPrev.lat)) *
              Math.cos(rad(startOfNext.lat)) *
              Math.sin(rad(startOfNext.lng - endOfPrev.lng) / 2) ** 2;
          gapKm = 2 * 6371 * Math.asin(Math.sqrt(h));
        }

        // If gap is more than 2 km, fill the gap with a commute or transport leg
        if (gapKm > 2 && endOfPrev && startOfNext) {
          const commuteEst = await client.estimateCommute({
            tripId,
            from: endOfPrev,
            to: startOfNext,
            mode: 'cab',
            departAt: prevStage.endAt,
          });

          const tooFar = roadTooLong(commuteEst);
          if (tooFar) {
            throw new PlannerError('failed', `Removing ${targetStage.title} leaves a gap too long for the road: ${tooFar}`, `Without ${targetStage.title} you'd need a cab of over 300 km, so it stays in your plan.`);
          }
          const bridgeStartAt = prevStage.endAt;
          const bridgeEndAt = this.addMinutesToIstIso(bridgeStartAt, commuteEst.minutes);

          replannedStages.push({
            id: `gap-commute-${Date.now()}`,
            order: order++,
            kind: 'commute',
            title: `Cab to ${commuteEst.toPoint.name || startOfNext.name}`,
            subtitle: `${commuteEst.km.toFixed(1)} km · about ${commuteEst.minutes} min`,
            from: commuteEst.fromPoint,
            to: commuteEst.toPoint,
            startAt: bridgeStartAt,
            endAt: bridgeEndAt,
            durationMin: commuteEst.minutes,
            mode: 'cab',
            amount: commuteEst.amount,
            valueState: 'estimate',
            locked: false,
            extras: [],
          });
        }
      }

      // Append downstream stages
      for (let i = changedStageIndex + 1; i < currentJourney.stages.length; i++) {
        replannedStages.push({
          ...currentJourney.stages[i],
          order: order++,
        });
      }
    }

    const travellers = currentJourney.travellers;
    // Stages before the changed one come back exactly as sent; the rest say whether a commute has alternatives.
    const flagged = [...replannedStages.slice(0, changedStageIndex), ...withCommuteFlags(replannedStages.slice(changedStageIndex))];
    const totals = computeTotals(flagged, travellers);

    const updatedJourney: Journey = {
      ...currentJourney,
      version: currentJourney.version + 1,
      totals,
      stages: flagged,
      warnings: recordedWarnings,
    };

    return {
      journey: updatedJourney,
      sources: recordedSources,
      warnings: recordedWarnings,
    };
  }
}

export const gatewayJourneyPlannerService = new GatewayJourneyPlannerService();
