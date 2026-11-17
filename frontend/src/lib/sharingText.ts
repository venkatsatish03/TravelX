import type { LocationSharingView } from '../api/types';
import { timeOf } from './journeyText';

export const FRESH_FOR_MS = 30 * 60 * 1000;

/** "updated 4 min ago" for the last 30 minutes, then "last seen 08:42". */
export function sharedAgo(capturedAt: string, now = Date.now()): string {
  const age = Math.max(0, now - Date.parse(capturedAt));
  if (age >= FRESH_FOR_MS) return `last seen ${timeOf(capturedAt)}`;
  const min = Math.floor(age / 60000);
  return min < 1 ? 'updated just now' : `updated ${min} min ago`;
}

export function sharingStatus(view: LocationSharingView | null, userId: string, name: string, isMe: boolean, now = Date.now()): { text: string; on: boolean } {
  if (!view) return { text: 'Location not loaded', on: false };
  if (!view.enabled || view.userId !== userId) return { text: isMe ? 'Your location isn’t shared' : `${name} hasn’t turned on location sharing`, on: false };
  if (!view.point) return { text: 'Sharing live location · waiting for the first point', on: true };
  return { text: isMe ? `Sharing live location · updated ${timeOf(view.point.capturedAt)}` : `Sharing live location · ${sharedAgo(view.point.capturedAt, now)}`, on: true };
}
