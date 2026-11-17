import { useEffect } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { getSocket, joinTrip, sendAway, sendHeartbeat } from '../api/socket';
import { usePresenceStore } from '../store/presence';
import { useFamilyStore } from '../store/family';
import { useLiveStore } from '../store/liveSync';
import { useSharingStore } from '../store/sharing';
import { useOnboardingStore } from '../store/onboarding';
import { useTripLifecycle } from '../store/tripLifecycle';

const FLUSH_EVERY_MS = 30000;
const HEARTBEAT_EVERY_MS = 30000;

/**
 * App-wide live sync while signed in:
 * - loads consents and the family circle,
 * - sends queued location points and check-ins on start, on reconnect and every 30 s,
 * - joins the socket rooms of the user's own and followed trips and routes their events.
 */
export function useLiveSync(): void {
  const userId = useOnboardingStore((s) => s.user?.id);
  const trips = useFamilyStore((s) => s.trips);
  const tripIds = trips.map((t) => t.id).join(',');

  // Consents, circle and the first flush after sign-in.
  useEffect(() => {
    const live = useLiveStore.getState();
    // Switch the account first: only this user's queued items (an offline SOS, say) are sent.
    void live.setUser(userId ?? null);
    if (!userId) return;
    void live.loadConsents().catch(() => undefined);
    void useFamilyStore.getState().load();
  }, [userId]);

  // Flush on reconnect and on a timer.
  useEffect(() => {
    if (!userId) return undefined;
    const unsubscribe = NetInfo.addEventListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false) void useLiveStore.getState().flush();
    });
    const timer = setInterval(() => void useLiveStore.getState().flush(), FLUSH_EVERY_MS);
    return () => {
      unsubscribe();
      clearInterval(timer);
    };
  }, [userId]);

  // Presence heartbeat every 30 s while the app is in the foreground; "away" once on going to the background. Coming back to the foreground or back online
  // reconnects the socket if needed and beats at once, so the circle sees "Online" again quickly.
  useEffect(() => {
    if (!userId) return undefined;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer) return;
      sendHeartbeat();
      timer = setInterval(sendHeartbeat, HEARTBEAT_EVERY_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    if (AppState.currentState === 'active') start();
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') return start();
      if (state === 'background' && timer) sendAway();
      stop();
    });
    let wasOnline = true;
    const netSub = NetInfo.addEventListener((state) => {
      const online = state.isConnected === true && state.isInternetReachable !== false;
      if (online && !wasOnline && AppState.currentState === 'active') sendHeartbeat();
      wasOnline = online;
    });
    return () => {
      stop();
      appSub.remove();
      netSub();
    };
  }, [userId]);

  // Socket rooms and events.
  useEffect(() => {
    if (!userId || !tripIds) return undefined;
    let detach: (() => void) | null = null;
    (async () => {
      const socket = await getSocket();
      const { trips: list } = useFamilyStore.getState();
      await Promise.all(list.map((t) => joinTrip(t.id)));
      // Event tripIds are the slug when the trip has one, else the id.
      const idOf = (key: string) => list.find((t) => t.id === key || t.slug === key)?.id ?? key;
      const live = useLiveStore.getState;

      const onLocation: Parameters<typeof socket.on<'location.updated'>>[1] = (e: any) => {
        if (e?.source === 'sharing') return useSharingStore.getState().onEvent(idOf(e.tripId), e);
        live().onLocationUpdated({ ...e, tripId: idOf(e.tripId) });
      };
      const onCircle: Parameters<typeof socket.on<'circle.updated'>>[1] = () => void useFamilyStore.getState().load();
      const onPresence: Parameters<typeof socket.on<'presence.updated'>>[1] = (e) => usePresenceStore.getState().onEvent(idOf(e.tripId), e);
      const onCheckin: Parameters<typeof socket.on<'checkin.created'>>[1] = (c: any) => {
        const tripId = idOf(c.tripId);
        live().onCheckinCreated({ ...c, tripId });
        const trip = useFamilyStore.getState().trips.find((t) => t.id === tripId);
        if (c.kind === 'sos' && c.userId !== userId && trip?.role === 'circle') {
          const followed = useFamilyStore.getState().following.find((f) => f.trip.id === tripId);
          const name = followed?.circle?.travellers.find((t) => t.userId === c.userId)?.name ?? 'A traveller';
          live().raiseSos({ tripId, checkinId: c.id, name, lat: null, lng: null, capturedAt: c.capturedAt });
          void live().loadLast(tripId).catch(() => undefined);
        }
      };
      const onSeen: Parameters<typeof socket.on<'checkin.seen'>>[1] = (e: any) => live().onCheckinSeen(e);
      const onMessage: Parameters<typeof socket.on<'message.created'>>[1] = (m: any) => live().onMessageCreated({ ...m, tripId: idOf(m.tripId) });

      const refreshTrips = () => void Promise.all([useFamilyStore.getState().load(), useTripLifecycle.getState().loadTravelMap()]);
      // The server also sends location.updated { enabled: false } when a trip is finished.
      const onCompleted = refreshTrips;
      const onDeleted: Parameters<typeof socket.on<'trip.deleted'>>[1] = (e) => {
        if (e.by.userId === userId) return;
        useTripLifecycle.getState().onRemoteDelete(e.tripId, e.by.name);
        void useFamilyStore.getState().load();
      };

      socket.on('trip.completed', onCompleted);
      socket.on('trip.reopened', refreshTrips);
      socket.on('trip.deleted', onDeleted);
      socket.on('trip.restored', refreshTrips);
      socket.on('location.updated', onLocation);
      socket.on('circle.updated', onCircle);
      socket.on('presence.updated', onPresence);
      socket.on('checkin.created', onCheckin);
      socket.on('checkin.seen', onSeen);
      socket.on('message.created', onMessage);
      detach = () => {
        socket.off('trip.completed', onCompleted);
        socket.off('trip.reopened', refreshTrips);
        socket.off('trip.deleted', onDeleted);
        socket.off('trip.restored', refreshTrips);
        socket.off('location.updated', onLocation);
        socket.off('circle.updated', onCircle);
        socket.off('presence.updated', onPresence);
        socket.off('checkin.created', onCheckin);
        socket.off('checkin.seen', onSeen);
        socket.off('message.created', onMessage);
      };
    })().catch(() => undefined);
    return () => detach?.();
  }, [userId, tripIds]);
}
