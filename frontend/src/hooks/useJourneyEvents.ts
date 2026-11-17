import { useEffect } from 'react';
import { getSocket } from '../api/socket';
import type { BookingUpdated, ExecutionUpdate, JourneyAlert, JourneyHealed, JourneyUpdated, StageStatusUpdated } from '../api/types';
import { useJourneyStore } from '../store/journey';
import { useOnboardingStore } from '../store/onboarding';

export function useJourneyEvents(): void {
  const userId = useOnboardingStore((s) => s.user?.id);

  useEffect(() => {
    if (!userId) {
      useJourneyStore.getState().reset();
      return undefined;
    }
    let detach: (() => void) | null = null;
    let alive = true;
    const store = useJourneyStore.getState;
    const onUpdated = (e: JourneyUpdated) => store().onJourneyUpdated(e.tripId);
    const onHealed = (e: JourneyHealed) => store().onHealed(e);
    const onAlert = (e: JourneyAlert) => store().onAlert(e);
    const onStatus = (e: StageStatusUpdated) => store().onStatus(e);
    const onBooking = (e: BookingUpdated) => store().onBooking(e);
    const onExecution = (e: ExecutionUpdate) => store().onExecution(e);
    getSocket()
      .then((socket) => {
        if (!alive) return;
        socket.on('journey.updated', onUpdated);
        socket.on('journey.healed', onHealed);
        socket.on('journey.alert', onAlert);
        socket.on('stage.status.updated', onStatus);
        socket.on('booking.updated', onBooking);
        socket.on('agent.execution.updated', onExecution);
        detach = () => {
          socket.off('journey.updated', onUpdated);
          socket.off('journey.healed', onHealed);
          socket.off('journey.alert', onAlert);
          socket.off('stage.status.updated', onStatus);
          socket.off('booking.updated', onBooking);
          socket.off('agent.execution.updated', onExecution);
        };
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      detach?.();
    };
  }, [userId]);
}
