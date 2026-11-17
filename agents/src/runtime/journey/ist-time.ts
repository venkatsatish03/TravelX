/**
 * IST (+05:30) time helpers. Every journey time is an ISO string with the +05:30 offset; the
 * server's own time zone never matters, because nothing here reads local time.
 */

const IST_OFFSET_MIN = 330;

/** iso + minutes, written as IST wall-clock time (YYYY-MM-DDTHH:MM:SS+05:30). */
export function addMinutesIst(iso: string, minutes: number): string {
  const startMs = Date.parse(iso);
  if (isNaN(startMs)) throw new Error(`Invalid time '${iso}'`);
  const wall = new Date(startMs + (minutes + IST_OFFSET_MIN) * 60000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}` +
    `T${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}:${pad(wall.getUTCSeconds())}+05:30`
  );
}

/** IST calendar date of an instant. */
export const istDateOf = (iso: string): string => addMinutesIst(iso, 0).slice(0, 10);

/** IST HH:MM of an instant. */
export const istClockOf = (iso: string): string => addMinutesIst(iso, 0).slice(11, 16);

/** The instant at HH:MM IST on date. */
export const istAt = (date: string, hhmm: string): string => `${date}T${hhmm}:00+05:30`;

/** date (YYYY-MM-DD) plus n calendar days. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Whole minutes from a to b. */
export const minutesBetween = (a: string, b: string): number => Math.floor((Date.parse(b) - Date.parse(a)) / 60000);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const DATETIME_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;

export const isIsoDate = (val: unknown): val is string => typeof val === 'string' && DATE_RE.test(val);

/** "9:05" / "09:05" -> "09:05"; anything else -> null. */
export function normalizeClock(val: unknown): string | null {
  const match = typeof val === 'string' ? TIME_RE.exec(val.trim()) : null;
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : null;
}

/** Check if a location or country is in India */
export function isIndiaLocation(location?: { country?: string; coordinates?: { latitude: number; longitude: number }; city?: string; name?: string }): boolean {
  if (!location) return true; // Default to India in Indian travel context
  if (location.country && /india/i.test(location.country)) return true;
  const nameOrCity = `${location.name || ''} ${location.city || ''}`.toLowerCase();
  if (/(hyderabad|chennai|bengaluru|bangalore|mumbai|delhi|kolkata|pune|ahmedabad|jaipur|kochi|goa|secunderabad|araku|vizag|visakhapatnam)/i.test(nameOrCity)) {
    return true;
  }
  if (location.coordinates) {
    const { latitude: lat, longitude: lng } = location.coordinates;
    if (lat >= 8.0 && lat <= 37.5 && lng >= 68.0 && lng <= 97.5) {
      return true;
    }
  }
  return false;
}

/** Format an ISO instant into a localized display string e.g. "20 Nov 2026, 10:00 AM IST" */
export function formatLocalDisplay(iso: string, isIndia = true): string {
  const date = istDateOf(iso);
  const clock = istClockOf(iso);
  const [y, m, d] = date.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthName = months[parseInt(m, 10) - 1] || m;
  const [h, min] = clock.split(':').map(Number);
  const meridiem = h >= 12 ? 'PM' : 'AM';
  const displayH = h % 12 === 0 ? 12 : h % 12;
  return `${d} ${monthName} ${y}, ${displayH}:${String(min).padStart(2, '0')} ${meridiem}${isIndia ? ' IST' : ''}`;
}

/**
 * Any datetime string -> IST ISO. A time with no offset is IST wall-clock time (what the traveller
 * said), never the server's local time. A time with an offset (Z included) is converted.
 */
export function toIstIso(val: string): string | null {
  const match = DATETIME_RE.exec(val.trim());
  if (!match) return null;
  const [, date, hh, mm, ss, offset] = match;
  const wall = `${date}T${hh}:${mm}:${ss ?? '00'}+05:30`;
  if (!offset) return isNaN(Date.parse(wall)) ? null : wall;
  const instant = Date.parse(val.trim());
  return isNaN(instant) ? null : addMinutesIst(val.trim(), 0);
}
