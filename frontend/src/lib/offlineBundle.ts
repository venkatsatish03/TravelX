import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, ApiError } from '../api/client';
import type { OfflineBundle } from '../api/types';
import { useOnboardingStore } from '../store/onboarding';
import { OFFLINE_PREFIX } from './offlineKeys';

export interface SavedBundle {
  savedAt: string;
  bundle: OfflineBundle;
}

const keyFor = (tripId: string) => {
  const userId = useOnboardingStore.getState().user?.id;
  return userId ? `${OFFLINE_PREFIX}${userId}:${tripId}` : null;
};

export async function fetchAndSaveBundle(tripId: string): Promise<SavedBundle | null> {
  const key = keyFor(tripId);
  if (!key) return null;
  const bundle = await api.offlineBundle(tripId);
  const saved: SavedBundle = { savedAt: new Date().toISOString(), bundle };
  await AsyncStorage.setItem(key, JSON.stringify(saved));
  return saved;
}

export async function readSavedBundle(tripId: string): Promise<SavedBundle | null> {
  const key = keyFor(tripId);
  if (!key) return null;
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw) as SavedBundle;
    return saved?.bundle ? saved : null;
  } catch {
    return null;
  }
}

export const isNetworkError = (e: unknown) => e instanceof ApiError && (e.code === 'NETWORK' || e.code === 'TIMEOUT');
