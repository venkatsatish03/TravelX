import { Alert, Linking } from 'react-native';
import * as Location from 'expo-location';
import type { Journey } from '../api/types';
import { useHealLocation } from '../store/healLocation';
import { useLiveStore } from '../store/liveSync';

export const HEAL_LOCATION_REASON = 'So Tavira can fix your plan if you miss a connection';

export function hasStageToday(journey: Journey, now = new Date()): boolean {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = start + 24 * 60 * 60 * 1000;
  return journey.stages.some((s) => Date.parse(s.startAt) < end && Date.parse(s.endAt) >= start);
}

const explain = () =>
  new Promise<boolean>((resolve) =>
    Alert.alert('Use your location today?', HEAL_LOCATION_REASON, [
      { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Allow', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );

const openSettings = () =>
  Alert.alert('Location is off for Tavira', 'Turn on location for Tavira in your phone settings, then try again.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Open settings', onPress: () => void Linking.openSettings() },
  ]);

export async function ensureHealPermission(fromToggle: boolean): Promise<boolean> {
  const current = await Location.getForegroundPermissionsAsync();
  if (current.status === 'granted') return true;
  if (!current.canAskAgain) {
    if (fromToggle) openSettings();
    useHealLocation.getState().setEnabled(false);
    return false;
  }
  const ok = await explain();
  const granted = ok && (await Location.requestForegroundPermissionsAsync()).status === 'granted';
  if (!granted) useHealLocation.getState().setEnabled(false);
  return granted;
}

export async function ensureTrackingConsent(): Promise<boolean> {
  const live = useLiveStore.getState();
  if (live.consents.location_tracking === true) return true;
  try {
    await live.setConsent('location_tracking', true);
    return useLiveStore.getState().consents.location_tracking === true;
  } catch {
    return false;
  }
}

export async function revokeTrackingConsent(): Promise<void> {
  try {
    await useLiveStore.getState().setConsent('location_tracking', false);
  } catch {
    return;
  }
}

export interface Reading {
  lat: number;
  lng: number;
  accuracyM: number;
  speed: number | null;
  heading: number | null;
  capturedAt: string;
}

export async function readPosition(): Promise<Reading> {
  const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return {
    lat: loc.coords.latitude,
    lng: loc.coords.longitude,
    accuracyM: Math.max(0, loc.coords.accuracy ?? 0),
    speed: loc.coords.speed != null && loc.coords.speed >= 0 ? loc.coords.speed : null,
    heading: loc.coords.heading != null && loc.coords.heading >= 0 && loc.coords.heading <= 360 ? loc.coords.heading : null,
    capturedAt: new Date(loc.timestamp).toISOString(),
  };
}

export async function feedHeal(tripId: string, reading: Reading): Promise<void> {
  const live = useLiveStore.getState();
  live.enqueuePoint(tripId, reading);
  await live.flush();
}

export const SHARING_REASON = 'Your circle sees where you are during this trip';

export type SharingPermission = 'granted' | 'denied';

export async function askSharingPermission(): Promise<SharingPermission> {
  const current = await Location.getForegroundPermissionsAsync();
  if (current.status === 'granted') return 'granted';
  if (!current.canAskAgain) return 'denied';
  const ok = await new Promise<boolean>((resolve) =>
    Alert.alert('Share your live location?', SHARING_REASON, [
      { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Continue', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
  if (!ok) return 'denied';
  return (await Location.requestForegroundPermissionsAsync()).status === 'granted' ? 'granted' : 'denied';
}

export const openAppSettings = () => void Linking.openSettings();
