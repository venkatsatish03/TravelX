import { stateOf, type PresenceView } from '../store/presence';

/** "1:20 PM" in the phone's local time. */
export function clockTime(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "just now", "5 min ago" within the hour, then "1:20 PM" today, else "14 Nov, 1:20 PM". */
export function lastSeenText(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  const age = Math.max(0, now - at);
  if (age < 60_000) return 'just now';
  if (age < 60 * 60_000) return `${Math.floor(age / 60_000)} min ago`;
  const d = new Date(at);
  if (d.toDateString() === new Date(now).toDateString()) return clockTime(iso);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()} ${months[d.getMonth()]}, ${clockTime(iso)}`;
}

/** "Online", "Away · last seen 1:20 PM", "Offline · last seen 5 min ago", or just "Offline" when the app was never seen. */
export function presenceText(p: PresenceView | null, now = Date.now()): string | null {
  if (!p) return null;
  const state = stateOf(p);
  if (state === 'online') return 'Online';
  const label = state === 'away' ? 'Away' : 'Offline';
  return p.lastSeenAt ? `${label} · last seen ${lastSeenText(p.lastSeenAt, now)}` : label;
}

/** "13:20" today, "14 Nov 13:20" on another day. */
export function hhmm(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  const t = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === new Date(now).toDateString()) return t;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()} ${months[d.getMonth()]} ${t}`;
}

/** "just now", "4 min ago", "2 h ago", "3 days ago". */
export function minAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.floor((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

/** No location for this long while sharing (and no presence) reads as "No update for N min". */
export const NO_UPDATE_AFTER_MS = 3 * 60_000;

export type StatusTone = 'online' | 'away' | 'offline' | 'none';

export interface TravellerStatus {
  tone: StatusTone;
  /** "Online · sharing live location", "Offline · last seen 13:20", "No update for 5 min", … */
  headline: string;
  /** "Last location 4 min ago", or null when there is nothing to add. */
  detail: string | null;
}

/**
 * One status for a traveller, shared by the Travelling row, the map pin, the map card and the family journey screen.
 * Presence comes first; the location time is secondary. Without presence, a sharing traveller whose last point is
 * older than 3 min shows "No update for N min" instead of "Sharing live location".
 */
export function travellerStatus(
  name: string,
  presence: PresenceView | null,
  sharing: { enabled: boolean; capturedAt: string | null } | null,
  now = Date.now(),
): TravellerStatus {
  const sharingOn = sharing?.enabled === true;
  const at = sharingOn ? sharing!.capturedAt : null;
  const detail = at ? `Last location ${minAgo(at, now)}` : sharingOn ? 'Waiting for the first location' : null;

  if (presence) {
    const state = stateOf(presence);
    if (state === 'online') return { tone: 'online', headline: sharingOn ? 'Online · sharing live location' : 'Online', detail };
    const label = state === 'away' ? 'Away' : 'Offline';
    return { tone: state, headline: presence.lastSeenAt ? `${label} · last seen ${hhmm(presence.lastSeenAt, now)}` : label, detail };
  }

  if (!sharingOn) return { tone: 'none', headline: `${name} hasn’t turned on location sharing`, detail: null };
  if (at && now - Date.parse(at) > NO_UPDATE_AFTER_MS) {
    return { tone: 'offline', headline: `No update for ${minAgo(at, now).replace(/ ago$/, '')}`, detail: `Last location ${hhmm(at, now)}` };
  }
  return { tone: 'online', headline: 'Sharing live location', detail };
}
