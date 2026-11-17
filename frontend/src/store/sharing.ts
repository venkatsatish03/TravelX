import { create } from 'zustand';
import { api, ApiError } from '../api/client';
import type { LocationSharingView, SharedPoint, SharingEvent } from '../api/types';

export interface TripSharing {
  view: LocationSharingView | null;
  loading: boolean;
  saving: boolean;
  error: string | null;
}

interface SharingState {
  byTrip: Record<string, TripSharing>;
  load: (tripId: string) => Promise<void>;
  setEnabled: (tripId: string, enabled: boolean) => Promise<boolean>;
  sendPoint: (tripId: string, point: SharedPoint) => Promise<void>;
  onEvent: (tripId: string, e: SharingEvent) => void;
  reset: () => void;
}

const blank: TripSharing = { view: null, loading: false, saving: false, error: null };
const message = (e: unknown) => (e instanceof Error ? e.message : 'Could not update location sharing.');

export const useSharingStore = create<SharingState>()((set, get) => {
  const patch = (tripId: string, next: Partial<TripSharing>) =>
    set((s) => ({ byTrip: { ...s.byTrip, [tripId]: { ...(s.byTrip[tripId] ?? blank), ...next } } }));

  return {
    byTrip: {},

    load: async (tripId) => {
      patch(tripId, { loading: true });
      try {
        patch(tripId, { view: await api.getSharing(tripId), loading: false, error: null });
      } catch (e) {
        patch(tripId, { loading: false, error: message(e) });
      }
    },

    setEnabled: async (tripId, enabled) => {
      patch(tripId, { saving: true, error: null });
      try {
        patch(tripId, { view: await api.setSharing(tripId, enabled), saving: false });
        return true;
      } catch (e) {
        patch(tripId, { saving: false, error: message(e) });
        return false;
      }
    },

    sendPoint: async (tripId, point) => {
      try {
        patch(tripId, { view: await api.sharePoint(tripId, point) });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'LOCATION_SHARING_OFF') patch(tripId, { view: { enabled: false } });
      }
    },

    onEvent: (tripId, e) => {
      if (!e.enabled) return patch(tripId, { view: { enabled: false } });
      const current = get().byTrip[tripId]?.view;
      const prevAt = current?.enabled && current.point ? Date.parse(current.point.capturedAt) : 0;
      if (Date.parse(e.capturedAt) < prevAt) return;
      patch(tripId, {
        view: { enabled: true, userId: e.userId, point: { lat: e.lat, lng: e.lng, accuracyM: e.accuracyM, capturedAt: e.capturedAt }, updatedAt: new Date().toISOString() },
      });
    },

    reset: () => set({ byTrip: {} }),
  };
});

export const useTripSharing = (tripId: string | null): TripSharing => useSharingStore((s) => (tripId ? s.byTrip[tripId] : undefined)) ?? blank;

export const isSharingOn = (t: TripSharing) => t.view?.enabled === true;
