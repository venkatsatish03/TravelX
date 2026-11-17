/** Pure helpers for location sharing, check-ins and the family map (no React Native imports). */
import type { CheckInKind, LastLocationEntry, LocationAck, LocationPointInput } from '../api/client';
import { initialsOf } from './circle';
import type { FamilyTrip } from '../store/family';

/** Amber for locations older than the backend's stale limit (15 min). */
export const STALE_AMBER = '#B7791F';

export interface QueuedPoint {
  /** The account that recorded it; only that account ever sees or sends it. */
  userId: string;
  tripId: string;
  point: LocationPointInput;
}

/** "just now", "4 min ago", "2 h ago", "3 days ago" */
export function agoText(seconds: number): string {
  if (seconds < 60) return 'just now';
  const min = Math.floor(seconds / 60);
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

export const secondsSince = (iso: string, now = Date.now()) => Math.max(0, Math.round((now - Date.parse(iso)) / 1000));

/**
 * Applies a batch acknowledgement: accepted and duplicate points are synced, rejected ones are dropped (with reason).
 * Returns the points still waiting, the newest synced capture time and the rejections.
 */
export function applyAck(
  sent: QueuedPoint[],
  ack: LocationAck,
): { syncedIds: Set<string>; newestSyncedAt: string | null; rejected: { id: string; reason: string }[] } {
  const syncedIds = new Set([...ack.accepted, ...ack.duplicates]);
  let newest: string | null = null;
  for (const q of sent) {
    if (syncedIds.has(q.point.clientPointId) && (!newest || q.point.capturedAt > newest)) newest = q.point.capturedAt;
  }
  return { syncedIds, newestSyncedAt: newest, rejected: ack.rejected.map((r) => ({ id: r.id, reason: r.reason })) };
}

export const CHECKIN_LABEL: Record<CheckInKind, string> = {
  ok: "I'm OK",
  delayed: 'Delayed',
  need_help: 'Needs help',
  sos: 'SOS',
};

/** What the family view says about a traveller's location. */
export function locationStatus(entry: LastLocationEntry): { text: string; stale: boolean } {
  if (!entry.shared) {
    return entry.reason === 'not_allowed'
      ? { text: `You can't see ${entry.name}'s location`, stale: false }
      : { text: `${entry.name} hasn't turned on location sharing`, stale: false };
  }
  if (!entry.point || entry.ageSec === null) return { text: `${entry.name} hasn't shared a location yet`, stale: false };
  return { text: `Last seen ${agoText(entry.ageSec)}`, stale: entry.stale };
}

/** Map pins from real last locations (only travellers whose location is visible and known). */
export function pinsFrom(entries: LastLocationEntry[], tripTitle: string, skipUserId?: string): (FamilyTrip & { stale: boolean })[] {
  return entries.flatMap((e) => {
    if (!e.shared || !e.point || e.userId === skipUserId) return [];
    const status = locationStatus(e);
    return [
      {
        id: e.userId,
        travelerName: e.name,
        relation: e.name.split(' ')[0] ?? e.name,
        avatarInitials: initialsOf(e.name),
        avatarBg: e.stale ? STALE_AMBER : '#0F7A5C',
        tripTitle,
        destination: tripTitle,
        status: 'Live Now' as const,
        currentLocationName: tripTitle,
        coords: { latitude: e.point.lat, longitude: e.point.lng },
        lastSeenAgo: status.text,
        phone: '',
        checkins: [],
        stale: e.stale,
      },
    ];
  });
}

/** A link family can open from an SMS. */
export const mapsLink = (lat: number, lng: number) => `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
