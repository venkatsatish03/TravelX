import type { HomeCity } from '../api/types';
import type { TravelPreferences } from '../store/onboarding';

/**
 * Onboarding answers: the labels the question screens show ↔ the values the backend stores
 * (backend/src/shared/contracts/preferences.ts).
 */

const INTERESTS: Record<string, string> = {
  Beaches: 'beaches',
  Mountains: 'mountains',
  Heritage: 'heritage',
  Nightlife: 'nightlife',
  Adventure: 'adventure',
  Food: 'food',
  Nature: 'nature',
  Spiritual: 'spiritual',
  Shopping: 'shopping',
};
const TRANSPORT: Record<string, string> = { Train: 'train', Flight: 'flight', Bus: 'bus', 'Road Trip': 'road' };
const TRAIN_CLASS: Record<string, string> = { 'Sleeper (SL)': 'SL', '3AC': '3A', '2AC': '2A', '1AC': '1A', 'No preference': 'any' };
const BUDGET: Record<string, string> = { Budget: 'budget', 'Mid-range': 'mid', Comfort: 'comfort' };
const PACE: Record<string, string> = { Relaxed: 'RELAXED', Balanced: 'BALANCED', Packed: 'PACKED' };
const TRAVELS_WITH: Record<string, string> = { Solo: 'solo', Partner: 'partner', Family: 'family', Friends: 'friends' };
const DIET: Record<string, string> = { Veg: 'veg', 'Non-veg': 'nonveg', Vegan: 'vegan', Jain: 'jain' };
const STAY: Record<string, string> = { Hostel: 'hostel', 'Budget Hotel': 'budget_hotel', Premium: 'premium', Homestay: 'homestay' };

const invert = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [v, k]));
const list = (labels: string[], m: Record<string, string>) => labels.map((l) => m[l]).filter((v): v is string => Boolean(v));
const labels = (values: string[] | undefined, m: Record<string, string>) => {
  const back = invert(m);
  return (values ?? []).map((v) => back[v]).filter((l): l is string => Boolean(l));
};
const one = (value: string | undefined, m: Record<string, string>) => (value ? invert(m)[value] ?? '' : '');

/** GET/PATCH /v1/me/preferences `preferences` (only answered fields are present). */
export interface BackendPreferences {
  interests?: string[];
  transport?: { preferred: string[]; avoid: string[] };
  trainClass?: string;
  budgetStyle?: string;
  pace?: string;
  travelsWith?: string[];
  diet?: string;
  stay?: string[];
  homeCity?: HomeCity;
}

export type PreferencesPatch = {
  [K in Exclude<keyof BackendPreferences, 'homeCity'>]?: BackendPreferences[K] | null;
} & { homeCity?: string | null };

/** The PATCH body for one question screen (1–7). An empty answer clears the field (null). */
export function patchForQuestion(question: number, p: TravelPreferences): PreferencesPatch {
  const listOrNull = (values: string[]) => (values.length ? values : null);
  switch (question) {
    case 1:
      return { interests: listOrNull(list(p.vibes, INTERESTS)) };
    case 2: {
      const preferred = list(p.transitModes, TRANSPORT);
      return { transport: preferred.length ? { preferred, avoid: [] } : null };
    }
    case 3:
      return { trainClass: TRAIN_CLASS[p.trainClass] ?? null };
    case 4:
      return { budgetStyle: BUDGET[p.budgetStyle] ?? null };
    case 5:
      return { pace: PACE[p.tripPace] ?? null };
    case 6:
      return { travelsWith: listOrNull(list(p.companions, TRAVELS_WITH)) };
    case 7:
      return { diet: DIET[p.foodType] ?? null, stay: p.stayType && STAY[p.stayType] ? [STAY[p.stayType]] : null };
    default:
      return {};
  }
}

/** Backend answers → the labels the question screens and profile show. */
export function labelsFromBackend(b: BackendPreferences): TravelPreferences {
  return {
    homeCity: b.homeCity?.name ?? '',
    vibes: labels(b.interests, INTERESTS),
    transitModes: labels(b.transport?.preferred, TRANSPORT),
    trainClass: one(b.trainClass, TRAIN_CLASS),
    budgetStyle: one(b.budgetStyle, BUDGET),
    tripPace: one(b.pace, PACE),
    companions: labels(b.travelsWith, TRAVELS_WITH),
    foodType: one(b.diet, DIET),
    // The question screen picks one stay type; the backend keeps a list.
    stayType: labels(b.stay, STAY)[0] ?? '',
  };
}

/** Rows for the profile: every saved answer as labels, "Not answered" when skipped. */
export function answerRows(b: BackendPreferences): { label: string; value: string; icon: string }[] {
  const show = (parts: string[]) => (parts.length ? parts.join(', ') : 'Not answered');
  const l = labelsFromBackend(b);
  return [
    { label: 'Home city', value: l.homeCity || 'Not answered', icon: 'pin' },
    { label: 'Loves on a trip', value: show(l.vibes), icon: 'compass' },
    { label: 'Travels by', value: show(l.transitModes), icon: 'train' },
    { label: 'Train class', value: l.trainClass || 'Not answered', icon: 'ticket' },
    { label: 'Budget style', value: l.budgetStyle || 'Not answered', icon: 'ticket' },
    { label: 'Trip pace', value: l.tripPace || 'Not answered', icon: 'clock' },
    { label: 'Travels with', value: show(l.companions), icon: 'people' },
    { label: 'Food', value: l.foodType || 'Not answered', icon: 'utensils' },
    { label: 'Stay', value: show(labels(b.stay, STAY)), icon: 'bed' },
  ];
}
