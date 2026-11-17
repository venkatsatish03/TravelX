/** Pure family-circle helpers (no React Native imports). */
import type { CircleMember, CircleView, TripListItem } from '../api/client';
import { bestTrip, isDraft, type TripPlans } from './tripPick';

export type CircleEntry = CircleView['members'][number];
export const isFullMember = (m: CircleEntry): m is CircleMember => 'id' in m;

const isLetter = (ch: string) => {
  const code = ch.codePointAt(0) ?? 0;
  return ch.toLowerCase() !== ch.toUpperCase() || (code >= 0x0900 && code <= 0x0dff);
};

const lettersOnly = (text: string) => Array.from(text).map((ch) => (isLetter(ch) ? ch : ' ')).join('');

export const initialsOf = (name: string, fallback?: string | null) => {
  const fromName = lettersOnly(name)
    .split(' ')
    .filter(Boolean)
    .map((p) => Array.from(p)[0]!)
    .slice(0, 2)
    .join('')
    .toUpperCase();
  if (fromName) return fromName;
  const first = Array.from(lettersOnly(fallback ?? '')).find((ch) => ch !== ' ');
  return first ? first.toUpperCase() : '?';
};

/** The trip whose circle this user manages: the selected one if it is still theirs and planned, else the best planned one (a stage today, else the next upcoming). Never an empty draft. */
export function travellerTrip(trips: TripListItem[], selectedTripId: string | null, plans: TripPlans = {}): TripListItem | null {
  // A finished trip no longer shares location or presence, so it is never the "current" trip.
  const own = trips.filter((t) => t.role === 'traveller' && !isDraft(t, plans) && t.status !== 'completed');
  const selected = own.find((t) => t.id === selectedTripId);
  if (selected) return selected;
  return bestTrip(own, plans) ?? [...own].sort((a, b) => (a.id < b.id ? 1 : -1))[0] ?? null;
}

export const inviteSms = (code: string) => `Follow my trip in Tavira with code ${code}`;

