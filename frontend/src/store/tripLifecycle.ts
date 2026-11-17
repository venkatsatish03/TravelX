import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { api, ApiError, type TravelMapTrip, type TripListItem } from '../api/client';
import { useFamilyStore } from './family';

export const UNDO_SNACK_MS = 8000;
export const UNDO_FINISH_MS = 24 * 3600000;
export const NOT_YET_MS = 24 * 3600000;
const NOT_YET_KEY = 'tavira.finishPrompt.notYet';

/** Per trip: when "Not yet" was tapped. Entries older than 24 h are dropped. */
function freshNotYet(all: Record<string, number>, now = Date.now()): Record<string, number> {
  return Object.fromEntries(Object.entries(all).filter(([, at]) => now - at < NOT_YET_MS));
}

export interface Snack {
  id: number;
  text: string;
  error?: boolean;
  /** Shown as an "Undo" button while the snack is up. */
  undo?: () => Promise<void>;
}

/** What the delete dialog needs to say for one trip. */
export interface DeleteRequest {
  trip: TripListItem;
  destination: string | null;
  draft: boolean;
  bookingsWithPnr: number;
  communityPublished: boolean;
  /** Called after the trip is deleted (e.g. to leave the journey screen). */
  onDeleted?: () => void;
}

interface LifecycleState {
  snack: Snack | null;
  confirmDelete: DeleteRequest | null;
  /** Trips the user answered "Not yet" for, with the time; remembered for 24 h. */
  notYet: Record<string, number>;
  loadNotYet: () => Promise<void>;
  travelMap: TravelMapTrip[] | null;

  showSnack: (text: string, opts?: { error?: boolean; undo?: () => Promise<void> }) => void;
  clearSnack: (id?: number) => void;

  loadTravelMap: () => Promise<void>;
  finish: (tripId: string) => Promise<{ ok: boolean; message?: string }>;
  undoFinish: (tripId: string) => Promise<{ ok: boolean; message?: string }>;
  dismissFinishPrompt: (tripId: string) => void;

  askDelete: (trip: TripListItem, opts?: { destination?: string | null; draft?: boolean; onDeleted?: () => void }) => Promise<void>;
  cancelDelete: () => void;
  deleteTrip: (unpublish: boolean) => Promise<void>;
  leave: (trip: TripListItem) => Promise<void>;
  clearDrafts: () => Promise<void>;
  /** A followed trip was deleted by its owner (socket). */
  onRemoteDelete: (tripKey: string, byName: string) => void;
}

let snackSeq = 0;

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** Drops trips from the list at once, without waiting for the reload. */
function hideLocally(ids: string[]) {
  const family = useFamilyStore.getState();
  useFamilyStore.setState({
    trips: family.trips.filter((t) => !ids.includes(t.id) && !ids.includes(t.slug ?? '')),
    following: family.following.filter((f) => !ids.includes(f.trip.id) && !ids.includes(f.trip.slug ?? '')),
  });
}

const reload = () => Promise.all([useFamilyStore.getState().load(), useTripLifecycle.getState().loadTravelMap()]).then(() => undefined);

export const useTripLifecycle = create<LifecycleState>((set, get) => ({
  snack: null,
  confirmDelete: null,
  notYet: {},
  travelMap: null,

  showSnack: (text, opts = {}) => set({ snack: { id: ++snackSeq, text, error: opts.error, undo: opts.undo } }),
  clearSnack: (id) => {
    if (id === undefined || get().snack?.id === id) set({ snack: null });
  },

  loadTravelMap: async () => {
    try {
      set({ travelMap: await api.travelMap() });
    } catch {
      if (get().travelMap === null) set({ travelMap: [] });
    }
  },

  finish: async (tripId) => {
    try {
      await api.completeTrip(tripId);
      await reload();
      return { ok: true };
    } catch (e) {
      return { ok: false, message: messageOf(e, 'Could not finish this trip. Try again.') };
    }
  },

  undoFinish: async (tripId) => {
    try {
      await api.undoCompleteTrip(tripId);
      await reload();
      return { ok: true };
    } catch (e) {
      return { ok: false, message: messageOf(e, 'Could not reopen this trip.') };
    }
  },

  loadNotYet: async () => {
    try {
      const raw = await AsyncStorage.getItem(NOT_YET_KEY);
      const stored = freshNotYet(raw ? (JSON.parse(raw) as Record<string, number>) : {});
      set({ notYet: { ...stored, ...freshNotYet(get().notYet) } });
    } catch {
      // Unreadable storage: the prompt just shows again.
    }
  },

  dismissFinishPrompt: (tripId) => {
    const notYet = freshNotYet({ ...get().notYet, [tripId]: Date.now() });
    set({ notYet });
    void AsyncStorage.setItem(NOT_YET_KEY, JSON.stringify(notYet)).catch(() => undefined);
  },

  askDelete: async (trip, opts = {}) => {
    const draft = opts.draft ?? (trip.hasJourney === false || trip.status === 'draft');
    const base: DeleteRequest = { trip, destination: opts.destination ?? trip.destination ?? null, draft, bookingsWithPnr: 0, communityPublished: false, onDeleted: opts.onDeleted };
    set({ confirmDelete: base });
    if (draft) return;
    try {
      const detail = await api.getTrip(trip.id);
      if (get().confirmDelete?.trip.id !== trip.id) return;
      set({ confirmDelete: { ...base, destination: base.destination ?? detail.destinations[0]?.city ?? null, ...(detail.deletion ?? {}) } });
    } catch {
      // The dialog still works without the booking and community counts.
    }
  },

  cancelDelete: () => set({ confirmDelete: null }),

  deleteTrip: async (unpublish) => {
    const req = get().confirmDelete;
    if (!req) return;
    set({ confirmDelete: null });
    const id = req.trip.id;
    try {
      await api.deleteTrip(id, unpublish);
    } catch (e) {
      const busy = e instanceof ApiError && e.code === 'TRIP_BUSY';
      get().showSnack(busy ? 'Tavira is still planning this trip. Try again when it’s done.' : messageOf(e, 'Could not delete this trip.'), { error: true });
      return;
    }
    hideLocally([id]);
    req.onDeleted?.();
    get().showSnack(req.draft ? 'Draft deleted' : 'Trip deleted', {
      undo: async () => {
        await api.restoreTrip(id);
        await reload();
      },
    });
    void reload();
  },

  leave: async (trip) => {
    try {
      await api.leaveTrip(trip.id);
      hideLocally([trip.id]);
      get().showSnack('You left this trip');
      void reload();
    } catch (e) {
      get().showSnack(messageOf(e, 'Could not leave this trip.'), { error: true });
    }
  },

  clearDrafts: async () => {
    try {
      const res = await api.deleteDrafts();
      hideLocally(res.tripIds);
      const text = res.deleted ? `${res.deleted} ${res.deleted === 1 ? 'draft' : 'drafts'} deleted` : 'No drafts to clear';
      get().showSnack(res.skipped.length ? `${text} · ${res.skipped.length} still being planned` : text, {
        undo: res.deleted
          ? async () => {
              await Promise.all(res.tripIds.map((t) => api.restoreTrip(t).catch(() => undefined)));
              await reload();
            }
          : undefined,
      });
      void reload();
    } catch (e) {
      get().showSnack(messageOf(e, 'Could not clear your drafts.'), { error: true });
    }
  },

  onRemoteDelete: (tripKey, byName) => {
    const trip = useFamilyStore.getState().trips.find((t) => t.id === tripKey || t.slug === tripKey);
    if (!trip || trip.role !== 'circle') return;
    hideLocally([trip.id]);
    get().showSnack(`${byName} removed this trip`);
  },
}));

/** True once the journey's last stage has ended. */
export const tripHasEnded = (endAt: string | null | undefined, now = Date.now()) => Boolean(endAt) && Date.parse(endAt!) <= now;

export const canUndoFinish = (completedAt: string | null | undefined, now = Date.now()) =>
  Boolean(completedAt) && now - Date.parse(completedAt!) < UNDO_FINISH_MS;

export const saidNotYet = (at: number | undefined, now = Date.now()) => at !== undefined && now - at < NOT_YET_MS;

void useTripLifecycle.getState().loadNotYet();

export const isFinished = (trip: Pick<TripListItem, 'status'> | null | undefined) => trip?.status === 'completed';
