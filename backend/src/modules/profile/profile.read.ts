import { isValidObjectId } from 'mongoose';
import { PREFERENCE_KEYS, Preferences } from '../../shared/contracts/preferences.js';
import { User, UserPreferences, type IUser, type IUserPreferences } from '../../shared/models.js';

export function isOnboardingComplete(user: Pick<IUser, 'onboardingCompletedAt'>): boolean {
  return Boolean(user.onboardingCompletedAt);
}

export function toPreferences(doc: IUserPreferences | null): Preferences {
  if (!doc) return {};
  const raw = doc.toObject() as Record<string, unknown>;
  const picked = Object.fromEntries(PREFERENCE_KEYS.filter((key) => raw[key] !== undefined && raw[key] !== null).map((key) => [key, raw[key]]));
  return Preferences.parse(picked);
}

export async function preferencesOf(userId: string): Promise<Preferences> {
  if (!isValidObjectId(userId)) return {};
  return toPreferences(await UserPreferences.findOne({ userId }).exec());
}

export async function travellerProfile(userId: string): Promise<{ preferences: Preferences; travellerAge: number | null; onboardingComplete: boolean }> {
  const user = isValidObjectId(userId) ? await User.findById(userId, { age: 1, onboardingCompletedAt: 1 }).exec() : null;
  return {
    preferences: await preferencesOf(userId),
    travellerAge: user?.age ?? null,
    onboardingComplete: user ? isOnboardingComplete(user) : false,
  };
}
