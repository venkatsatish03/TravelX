import { useCallback, useEffect, useRef } from 'react';
import { joinTrip } from '../api/socket';
import { useJourneyStore, useTripJourneyState } from '../store/journey';
import { isOfflineNow, useIsOffline } from './useOnline';

export function useTripJourney(tripId: string | null) {
  const state = useTripJourneyState(tripId);
  const offline = useIsOffline();
  const wasOffline = useRef(offline);

  const reload = useCallback(async () => {
    if (!tripId) return;
    const store = useJourneyStore.getState();
    if (await isOfflineNow()) return store.showOffline(tripId);
    await Promise.all([store.load(tripId), store.loadBookings(tripId), store.saveBundle(tripId)]);
  }, [tripId]);

  useEffect(() => {
    if (!tripId) return;
    void joinTrip(tripId).catch(() => undefined);
    void reload();
  }, [tripId, reload]);

  useEffect(() => {
    if (!tripId || offline === wasOffline.current) return;
    wasOffline.current = offline;
    if (offline) void useJourneyStore.getState().showOffline(tripId);
    else {
      void joinTrip(tripId).catch(() => undefined);
      void reload();
    }
  }, [offline, tripId, reload]);

  return { ...state, offline: state.offlineAt !== null, reload };
}
