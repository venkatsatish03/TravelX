import { isValidObjectId } from 'mongoose';
import { AppError } from '../../shared/contracts/errors.js';
import type { HomeCity, PreferencesInput, PreferencesPatch, PreferencesView } from '../../shared/contracts/preferences.js';
import { resolvePlace } from '../../providers/index.js';
import { User, UserPreferences, type IUser, type IUserPreferences } from '../../shared/models.js';
import { isOnboardingComplete, toPreferences } from './profile.read.js';
import { now as clockNow } from '../../shared/clock.js';

async function userOrFail(userId: string): Promise<IUser> {
  const user = isValidObjectId(userId) ? await User.findById(userId).exec() : null;
  if (!user) throw new AppError('USER_NOT_FOUND', 'User no longer exists');
  return user;
}

/**
 * Resolves the typed home city with the same resolver as search_transport: a state or region goes to its travel hub
 * (Delhi → New Delhi), a district to its city (Bangalore Urban → Bengaluru). An unknown name is VALIDATION_FAILED on
 * `homeCity` with `details.suggestions`.
 */
export async function geocodeHomeCity(text: string): Promise<HomeCity> {
  const typed = text.trim().replace(/\s+/g, ' ');
  const place = await resolvePlace(typed, 'homeCity');
  const from = place.resolvedFrom;
  // A country is not a home city: ask for the town ("Vietnam" → Hanoi, Ho Chi Minh City or Da Nang).
  if (from && (from.reason === 'country_hub' || from.reason === 'access_hub')) {
    throw new AppError('VALIDATION_FAILED', `Which city in ${typed}?`, { field: 'homeCity', value: typed, reason: 'country', suggestions: from.options ?? [from.city] });
  }
  return {
    name: from ? from.city : typed,
    city: place.city,
    label: typed,
    lat: place.lat,
    lng: place.lng,
    ...(from ? { resolvedFrom: { input: from.input, city: from.city, reason: from.reason as 'region_hub' | 'city' | 'region_town' } } : {}),
  };
}

async function view(user: IUser, doc: IUserPreferences | null): Promise<PreferencesView> {
  return { preferences: toPreferences(doc), onboardingComplete: isOnboardingComplete(user) };
}

export async function getPreferences(userId: string): Promise<PreferencesView> {
  const user = await userOrFail(userId);
  return view(user, await UserPreferences.findOne({ userId: user._id }).exec());
}

async function resolved<T extends PreferencesInput | PreferencesPatch>(answers: T): Promise<Record<string, unknown>> {
  const { homeCity, ...rest } = answers;
  if (typeof homeCity !== 'string') return { ...rest, ...(homeCity === null ? { homeCity: null } : {}) };
  return { ...rest, homeCity: await geocodeHomeCity(homeCity) };
}

export async function patchPreferences(userId: string, patch: PreferencesPatch): Promise<PreferencesView> {
  const user = await userOrFail(userId);
  const answers = await resolved(patch);
  const $set: Record<string, unknown> = { source: 'user' };
  const $unset: Record<string, ''> = {};
  for (const [key, value] of Object.entries(answers)) {
    if (value === undefined) continue;
    if (value === null) $unset[key] = '';
    else $set[key] = value;
  }
  const doc = await UserPreferences.findOneAndUpdate(
    { userId: user._id },
    { $set, ...(Object.keys($unset).length ? { $unset } : {}), $setOnInsert: { userId: user._id } },
    { upsert: true, returnDocument: 'after', runValidators: true },
  ).exec();
  return view(user, doc);
}

export async function replacePreferences(userId: string, input: PreferencesInput): Promise<PreferencesView> {
  const user = await userOrFail(userId);
  const answers = await resolved(input);
  const doc = await UserPreferences.findOneAndReplace(
    { userId: user._id },
    { userId: user._id, source: 'user', ...answers },
    { upsert: true, returnDocument: 'after', runValidators: true },
  ).exec();
  return view(user, doc);
}

export async function completeOnboarding(userId: string): Promise<{ onboardingComplete: true; onboardingCompletedAt: string }> {
  const user = await userOrFail(userId);
  const completedAt = user.onboardingCompletedAt ?? clockNow();
  if (!user.onboardingCompletedAt) {
    await User.updateOne({ _id: user._id, onboardingCompletedAt: null }, { $set: { onboardingCompletedAt: completedAt } }).exec();
  }
  const fresh = await User.findById(user._id, { onboardingCompletedAt: 1 }).exec();
  return { onboardingComplete: true, onboardingCompletedAt: (fresh?.onboardingCompletedAt ?? completedAt).toISOString() };
}
