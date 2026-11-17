/**
 * Scores train and flight options so the planner picks the best one, not just the cheapest.
 *
 *   score = price × weights.price
 *         + waiting penalty    (hours outside the ideal 60–120 min between arrival and the venue cab)
 *         + bad-hours penalty  (each departure or arrival between 23:00 and 06:00 IST, unless asked for)
 *         + travel-time cost   (hours on the train or plane plus the cab to board it)
 *         + daytime penalty    (returns with no time given: hours before 08:00 or after 20:00 departure)
 *         + class penalty      (a train in a class other than the saved trainClass)
 *         + arrival penalty    (a plain destination with no time: hours the arrival falls outside 09:00–20:00)
 *
 * Penalties are in rupees, so they add to the price. The weights come from the traveller's saved
 * preferences: budgetStyle sets how much price counts against time and hours; travelsWith 'family'
 * makes bad hours and long waits cost more. Lower is better.
 */

import type { Preferences } from '../../shared/contracts/preferences.js';
import { addMinutesIst } from './ist-time.js';

/** Ideal time between arriving (out of the station or airport) and the cab to the venue. */
export const IDEAL_WAIT_MIN = { from: 60, to: 120 } as const;
/** Bad hours: departures or arrivals from 23:00 up to (not including) 06:00 IST. */
export const BAD_HOURS = { from: 23 * 60, to: 6 * 60 } as const;
/** Daytime for a return with no time given: departures from 08:00 to 20:00 IST. */
export const DAYTIME = { from: 8 * 60, to: 20 * 60 } as const;
/** A plain destination with no event or time: the arrival the planner aims for, 09:00 to 20:00 IST (soft). */
export const ARRIVAL_WINDOW = { from: 9 * 60, to: 20 * 60 } as const;

export interface PickWeights {
  /** Multiplier on the fare. */
  price: number;
  /** Rupees per hour of waiting beyond IDEAL_WAIT_MIN.to (and per hour short of IDEAL_WAIT_MIN.from, halved). */
  waitPerHour: number;
  /** Rupees per departure or arrival in bad hours. */
  badHour: number;
  /** Rupees per hour of travel. */
  travelPerHour: number;
  /** Rupees per hour a return with no time given leaves outside daytime. */
  daytimePerHour: number;
}

const BY_BUDGET_STYLE: Record<'budget' | 'mid' | 'comfort', PickWeights> = {
  // Price matters most: a cheap 05:30 flight with a long wait still wins over a dearer one.
  budget: { price: 1, waitPerHour: 100, badHour: 300, travelPerHour: 30, daytimePerHour: 400 },
  mid: { price: 1, waitPerHour: 300, badHour: 800, travelPerHour: 120, daytimePerHour: 1000 },
  // Time and good hours matter most: price counts half.
  comfort: { price: 0.5, waitPerHour: 600, badHour: 1500, travelPerHour: 400, daytimePerHour: 2000 },
};

/** Weights from the saved preferences (budgetStyle, travelsWith). No budgetStyle: 'mid'. */
export function weightsFor(preferences: Preferences): PickWeights {
  const base = { ...BY_BUDGET_STYLE[preferences.budgetStyle ?? 'mid'] };
  if (preferences.travelsWith?.includes('family')) {
    base.badHour *= 1.5;
    base.waitPerHour *= 1.25;
  }
  return base;
}

export interface ScoreContext {
  weights: PickWeights;
  /** The traveller asked for overnight or late travel: no bad-hours penalty. */
  nightOk: boolean;
  /** A return with no time given: prefer daytime departures. */
  daytime: boolean;
  /** Saved train class ('SL', '3A', ...), or null for any. */
  trainClass: string | null;
  /** A soft arrival goal: arriving outside this window (minutes after IST midnight) costs, it is never rejected. */
  arriveWindow: { from: number; to: number } | null;
}

export function scoreContext(
  preferences: Preferences,
  extra: { nightOk?: boolean; daytime?: boolean; arriveWindow?: { from: number; to: number } | null } = {},
): ScoreContext {
  const trainClass = preferences.trainClass && preferences.trainClass !== 'any' ? preferences.trainClass : null;
  return {
    weights: weightsFor(preferences),
    nightOk: Boolean(extra.nightOk),
    daytime: Boolean(extra.daytime),
    trainClass,
    arriveWindow: extra.arriveWindow ?? null,
  };
}

export interface OptionFacts {
  mode: 'train' | 'flight' | 'bus';
  travelClass?: string;
  /** Fare plus anything this option adds (a stay on arrival, cabs). */
  price: number;
  departAt: string;
  arriveAt: string;
  /** Minutes on the move: the train or flight plus the cab to board it. */
  travelMin: number;
  /** Minutes between leaving the station or airport and the cab to the venue; null when not waiting for an event. */
  waitMin: number | null;
}

export interface Score {
  total: number;
  parts: { price: number; wait: number; badHours: number; travel: number; daytime: number; trainClass: number; arrival: number };
}

/** Minutes after IST midnight. */
function clockMin(iso: string): number {
  const hhmm = addMinutesIst(iso, 0).slice(11, 16);
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
}

export function inBadHours(iso: string): boolean {
  const m = clockMin(iso);
  return m >= BAD_HOURS.from || m < BAD_HOURS.to;
}

/** Minutes outside [IDEAL_WAIT_MIN.from, IDEAL_WAIT_MIN.to]; too short counts half (the 30 min floor is a hard rule elsewhere). */
export function waitPenaltyHours(waitMin: number): number {
  if (waitMin > IDEAL_WAIT_MIN.to) return (waitMin - IDEAL_WAIT_MIN.to) / 60;
  if (waitMin < IDEAL_WAIT_MIN.from) return (IDEAL_WAIT_MIN.from - waitMin) / 120;
  return 0;
}

function windowMissHours(iso: string, window: { from: number; to: number }): number {
  const m = clockMin(iso);
  if (m < window.from) return (window.from - m) / 60;
  if (m > window.to) return (m - window.to) / 60;
  return 0;
}

function daytimeMissHours(iso: string): number {
  return windowMissHours(iso, DAYTIME);
}

export function scoreOption(o: OptionFacts, ctx: ScoreContext): Score {
  const w = ctx.weights;
  const parts = {
    price: o.price * w.price,
    wait: o.waitMin === null ? 0 : waitPenaltyHours(o.waitMin) * w.waitPerHour,
    badHours: ctx.nightOk ? 0 : [o.departAt, o.arriveAt].filter(inBadHours).length * w.badHour,
    travel: (o.travelMin / 60) * w.travelPerHour,
    daytime: ctx.daytime ? daytimeMissHours(o.departAt) * w.daytimePerHour : 0,
    // The saved class is a strong wish: a matching train comes first whatever it costs.
    trainClass: o.mode === 'train' && ctx.trainClass && (o.travelClass ?? '').toUpperCase() !== ctx.trainClass ? 1e6 : 0,
    arrival: ctx.arriveWindow ? windowMissHours(o.arriveAt, ctx.arriveWindow) * w.daytimePerHour : 0,
  };
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return { total: Math.round(total), parts };
}

/** "overnight train", "night bus", "red-eye", "late night flight": the traveller asked for night travel. */
export function asksForNightTravel(message: string): boolean {
  return /\b(overnight|over-night|red[\s-]?eye|night (train|bus|flight|journey)|late[\s-]night)\b/i.test(message);
}

type StayKind = NonNullable<Preferences['stay']>[number];
/** Words in a stay's name or subtitle that mark its kind. */
const STAY_WORDS: Record<StayKind, RegExp> = {
  hostel: /hostel|dorm|backpacker/i,
  budget_hotel: /budget|hotel|inn\b|lodge|residency/i,
  premium: /resort|premium|luxury|palace|suites?\b|grand|taj|oberoi|marriott|hyatt|itc\b|leela|hilton|radisson|novotel|5[\s-]?star/i,
  homestay: /home\s?stay|guest\s?house|villa|b&b|bnb|cottage/i,
};

/**
 * The stay to book from a search, by the saved stay kinds and budget style:
 * - stays whose name or subtitle matches a saved kind come first (hostel, budget hotel, premium, homestay);
 * - budget and mid: the cheapest of those; comfort, or only 'premium' saved: the middle of the price range
 *   (the dearest when nothing matched 'premium').
 * No stay preferences: the cheapest, as before.
 */
export function pickStay<T extends { name: string; subtitle: string; amount: number }>(stays: T[], preferences: Preferences): T | undefined {
  if (!stays.length) return undefined;
  const kinds = preferences.stay ?? [];
  const matching = kinds.length ? stays.filter((s) => kinds.some((k) => STAY_WORDS[k].test(`${s.name} ${s.subtitle}`))) : [];
  const pool = [...(matching.length ? matching : stays)].sort((a, b) => a.amount - b.amount);
  const onlyPremium = kinds.length > 0 && kinds.every((k) => k === 'premium');
  if (onlyPremium && !matching.length) return pool[pool.length - 1];
  if (onlyPremium || preferences.budgetStyle === 'comfort') return pool[Math.floor(pool.length / 2)];
  return pool[0];
}

const DIET_LABEL: Record<NonNullable<Preferences['diet']>, string> = { veg: 'veg', nonveg: 'non-veg', vegan: 'vegan', jain: 'Jain' };

/** "Snack break (veg)" for the saved diet, "Snack break" without one. */
export function snackTitle(preferences: Preferences | undefined): string {
  const diet = preferences?.diet;
  return diet ? `Snack break (${DIET_LABEL[diet]})` : 'Snack break';
}
