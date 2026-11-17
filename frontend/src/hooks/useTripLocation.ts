import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect, useIsFocused } from 'expo-router';
import * as Location from 'expo-location';
import type { Journey } from '../api/types';
import { ensureHealPermission, ensureTrackingConsent, feedHeal, hasStageToday, readPosition } from '../lib/healLocation';
import { useHealLocation } from '../store/healLocation';
import { useOnboardingStore } from '../store/onboarding';
import { useSharingStore, useTripSharing } from '../store/sharing';

export const LOCATION_EVERY_MS = 90 * 1000;

function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  return active;
}

/**
 * The one GPS watcher for a trip screen (Journey, Live). While the screen is focused and the app is in the foreground it
 * reads the position every 90 s and feeds it to live sharing (when the owner has it on) and to auto-heal (on a trip day,
 * when the Profile toggle is on). Nothing runs in the background or on other screens.
 */
export function useTripLocation(tripId: string | null, journey: Journey | null, offline: boolean): void {
  const focused = useIsFocused();
  const appActive = useAppActive();
  const me = useOnboardingStore((s) => s.user?.id ?? null);
  const view = useTripSharing(tripId).view;
  const healEnabled = useHealLocation((s) => s.enabled);
  const sharing = Boolean(view?.enabled && me && view.userId === me);
  const heal = healEnabled && journey !== null && hasStageToday(journey);
  const run = Boolean(tripId) && focused && appActive && !offline && (sharing || heal);
  const roles = useRef({ sharing, heal });
  roles.current = { sharing, heal };

  useFocusEffect(
    useCallback(() => {
      if (tripId) void useSharingStore.getState().load(tripId);
    }, [tripId]),
  );

  useEffect(() => {
    if (!run || !tripId) return undefined;
    let alive = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    (async () => {
      let permitted = (await Location.getForegroundPermissionsAsync()).status === 'granted';
      if (!permitted && roles.current.heal && !roles.current.sharing) permitted = await ensureHealPermission(false);
      if (!permitted || !alive) return;
      const healOk = roles.current.heal ? await ensureTrackingConsent() : false;
      const tick = async () => {
        if (!alive || AppState.currentState !== 'active') return;
        const reading = await readPosition().catch(() => null);
        if (!reading || !alive) return;
        if (roles.current.sharing) void useSharingStore.getState().sendPoint(tripId, { lat: reading.lat, lng: reading.lng, accuracyM: reading.accuracyM, capturedAt: reading.capturedAt });
        if (healOk && roles.current.heal) void feedHeal(tripId, reading).catch(() => undefined);
      };
      void tick();
      timer = setInterval(() => void tick(), LOCATION_EVERY_MS);
    })().catch(() => undefined);
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
    };
  }, [run, tripId, sharing, heal]);
}
