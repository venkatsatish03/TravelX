/**
 * Travel-date phrases read without Groq, in IST, relative to now: "today", "tonight", "tomorrow",
 * "day after tomorrow", "in 3 days", "this weekend", "next weekend", "this Friday", "on Friday",
 * "next Friday", "on the 20th", "20th Nov", "Nov 20", "20 November".
 *
 * Rules:
 * - "this weekend" is the coming Saturday (today when it is Saturday or Sunday); "next weekend" the one after.
 * - "Friday" / "this Friday" / "on Friday" is the next Friday on or after today; "next Friday" the next one after today.
 * - A day of the month without a month ("the 20th") is this month's if it has not passed, else next month's.
 * - A day and month without a year is this year's if it has not passed, else next year's.
 * Never a date before today.
 */

import { addDays, addMinutesIst } from './ist-time.js';

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAY_RE = '(sun|mon|tue|tues|wed|wednes|thu|thur|thurs|fri|sat|satur)(?:day)?';
const MONTH_RE = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';

/** IST date (YYYY-MM-DD) of an instant. */
export function istToday(now: Date): string {
  return addMinutesIst(now.toISOString(), 0).slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday, for an IST date. */
function weekday(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

function weekdayIndex(word: string): number {
  return WEEKDAYS.findIndex((d) => d.startsWith(word.toLowerCase().slice(0, 3)));
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** The next date on or after `today` that falls on day `d` of a month (this month or a later one). */
function nextDayOfMonth(today: string, d: number): string | null {
  if (d < 1 || d > 31) return null;
  let [y, m] = today.split('-').map(Number);
  m -= 1;
  for (let i = 0; i < 13; i++) {
    if (d <= daysInMonth(y, m)) {
      const date = iso(y, m, d);
      if (date >= today) return date;
    }
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
  }
  return null;
}

/** Day d of month m: this year's if it has not passed, else next year's. */
function nextDayMonth(today: string, d: number, m: number): string | null {
  const y = Number(today.slice(0, 4));
  for (const year of [y, y + 1]) {
    if (d >= 1 && d <= daysInMonth(year, m)) {
      const date = iso(year, m, d);
      if (date >= today) return date;
    }
  }
  return null;
}

/** The next date on or after `from` that is weekday `wd`. */
function onOrAfter(from: string, wd: number): string {
  return addDays(from, (wd - weekday(from) + 7) % 7);
}

function norm(message: string): string {
  return ` ${message.toLowerCase().replace(/\s+/g, ' ')} `;
}

/** The travel date any phrase in the message names (relative first, then a calendar date), or null. */
export function resolveDatePhrase(message: string, now: Date): string | null {
  return resolveRelativeDate(message, now) ?? resolveCalendarDate(message, now);
}

/** A date relative to now: today, tomorrow, in N days, a weekend, a weekday. */
export function resolveRelativeDate(message: string, now: Date): string | null {
  const text = norm(message);
  const today = istToday(now);

  if (/\bday after tomorrow\b/.test(text)) return addDays(today, 2);
  if (/\b(tomorrow|tmrw|tmr)\b/.test(text)) return addDays(today, 1);
  if (/\b(today|tonight|this evening)\b/.test(text)) return today;
  const inDays = /\bin (\d{1,2}) days?\b/.exec(text);
  if (inDays) return addDays(today, Number(inDays[1]));

  const weekend = /\b(this|next|coming)?\s*weekend\b/.exec(text);
  if (weekend) {
    const wd = weekday(today);
    const thisSat = wd === 6 || wd === 0 ? today : onOrAfter(today, 6);
    if (weekend[1] === 'next') return wd === 0 ? addDays(today, 6) : addDays(thisSat, 7);
    return thisSat;
  }

  const day = new RegExp(`\\b(this|next|coming|on)?\\s*${WEEKDAY_RE}\\b`).exec(text);
  if (day) {
    const wd = weekdayIndex(day[2]);
    if (wd >= 0) return day[1] === 'next' ? onOrAfter(addDays(today, 1), wd) : onOrAfter(today, wd);
  }
  return null;
}

/** A calendar date without a year: "20th Nov", "Nov 20", "on the 20th". */
export function resolveCalendarDate(message: string, now: Date): string | null {
  const text = norm(message);
  const today = istToday(now);

  const dayMonth = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH_RE}(?![a-z])`).exec(text);
  if (dayMonth) return nextDayMonth(today, Number(dayMonth[1]), MONTHS.indexOf(dayMonth[2].slice(0, 3)));
  const monthDay = new RegExp(`\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(text);
  if (monthDay) return nextDayMonth(today, Number(monthDay[2]), MONTHS.indexOf(monthDay[1].slice(0, 3)));

  const nth = /\b(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)\b|\bon\s+(\d{1,2})(?:st|nd|rd|th)\b/.exec(text);
  if (nth) return nextDayOfMonth(today, Number(nth[1] ?? nth[2]));
  return null;
}
