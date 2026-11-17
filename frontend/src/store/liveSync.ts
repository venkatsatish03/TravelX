import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from '../lib/uuid';
import {
  api,
  ApiError,
  type CheckInInput,
  type CheckInKind,
  type CheckInView,
  type ConsentPurpose,
  type LastLocationEntry,
  type PointView,
} from '../api/client';
import { applyAck, type QueuedPoint } from '../lib/live';

const MAX_BATCH = 500;

export interface PendingCheckin {
  /** The account that made it; only that account ever sees or sends it. */
  userId: string;
  tripId: string;
  body: CheckInInput;
}

export interface SosAlert {
  tripId: string;
  checkinId: string;
  name: string;
  lat: number | null;
  lng: number | null;
  capturedAt: string;
}

interface LiveState {
  /** The signed-in account (set by the live driver). Queues of other accounts stay stored but unused. */
  userId: string | null;
  consents: { location_tracking: boolean | null; family_sharing: boolean | null };
  /** GPS readings not yet accepted by the backend (persisted, so they survive restarts and offline). */
  queue: QueuedPoint[];
  /** Check-ins (including SOS) not yet accepted by the backend (persisted). */
  pendingCheckins: PendingCheckin[];
  /** Capture time of the newest synced point, by `${userId}:${tripId}`. */
  lastSharedAt: Record<string, string>;
  checkins: Record<string, CheckInView[]>;
  last: Record<string, LastLocationEntry[]>;
  trails: Record<string, PointView[]>;
  sosAlert: SosAlert | null;
  lastMessage: Record<string, { senderId: string; body: string; sentAt: string }>;
  flushing: boolean;

  /** Switches the account: clears what is shown, keeps every account's queues, then sends this account's items. */
  setUser: (userId: string | null) => Promise<void>;
  loadConsents: () => Promise<void>;
  setConsent: (purpose: Extract<ConsentPurpose, 'location_tracking' | 'family_sharing'>, granted: boolean) => Promise<void>;
  enqueuePoint: (tripId: string, reading: { lat: number; lng: number; accuracyM: number; speed?: number | null; heading?: number | null; capturedAt: string }) => void;
  /** Queues a check-in and tries to send it now. 'sent' when the backend accepted it, 'queued' when it waits for the network. */
  checkIn: (tripId: string, kind: CheckInKind, at?: { lat: number; lng: number } | null) => Promise<'sent' | 'queued' | 'failed'>;
  /** Sends what is queued. Network failures keep items queued; rejected items are dropped and logged. */
  flush: () => Promise<void>;
  loadCheckins: (tripId: string) => Promise<void>;
  markSeen: (tripId: string, checkinId: string) => Promise<void>;
  loadLast: (tripId: string) => Promise<void>;
  loadTrail: (tripId: string, userId: string) => Promise<void>;
  // socket events
  onLocationUpdated: (e: { tripId: string; userId: string; lat: number; lng: number; capturedAt: string }) => void;
  onCheckinCreated: (c: CheckInView) => void;
  onCheckinSeen: (e: { checkinId: string; userId: string; name: string; seenAt: string }) => void;
  onMessageCreated: (m: { tripId: string; senderId: string; body: string; sentAt: string }) => void;
  raiseSos: (alert: SosAlert) => void;
  dismissSos: () => void;
  reset: () => void;
}

const isNetwork = (err: unknown) => err instanceof ApiError && (err.code === 'NETWORK' || (err.status ?? 0) >= 500);
const uuid = () => Crypto.randomUUID();

/** What is shown on screen; cleared when the account changes. Queues are not in here. */
const viewState = {
  consents: { location_tracking: null, family_sharing: null },
  checkins: {},
  last: {},
  trails: {},
  sosAlert: null,
  lastMessage: {},
};

export const sharedKey = (userId: string, tripId: string) => `${userId}:${tripId}`;

const initial = {
  userId: null,
  consents: { location_tracking: null, family_sharing: null },
  queue: [],
  pendingCheckins: [],
  lastSharedAt: {},
  checkins: {},
  last: {},
  trails: {},
  sosAlert: null,
  lastMessage: {},
  flushing: false,
};

export const useLiveStore = create<LiveState>()(
  persist(
    (set, get) => ({
      ...initial,

      setUser: async (userId) => {
        if (get().userId === userId) return;
        set({ ...viewState, userId });
        if (userId) await get().flush();
      },

      loadConsents: async () => {
        const list = await api.getConsents();
        const granted = (p: string) => list.find((c) => c.purpose === p)?.granted ?? false;
        set({ consents: { location_tracking: granted('location_tracking'), family_sharing: granted('family_sharing') } });
      },

      setConsent: async (purpose, granted) => {
        const view = await api.putConsent(purpose, granted);
        set((s) => ({ consents: { ...s.consents, [purpose]: view.granted } }));
        // Revoking tracking discards readings that were waiting to be shared.
        if (purpose === 'location_tracking' && !view.granted) set((s) => ({ queue: s.queue.filter((q) => q.userId !== s.userId) }));
      },

      enqueuePoint: (tripId, reading) => {
        const userId = get().userId;
        if (!userId || get().consents.location_tracking !== true) return;
        set((s) => ({ queue: [...s.queue, { userId, tripId, point: { clientPointId: uuid(), ...reading } }] }));
      },

      checkIn: async (tripId, kind, at) => {
        const userId = get().userId;
        if (!userId) return 'failed';
        const body: CheckInInput = { clientId: uuid(), kind, capturedAt: new Date().toISOString(), ...(at ? { lat: at.lat, lng: at.lng } : {}) };
        set((s) => ({ pendingCheckins: [...s.pendingCheckins, { userId, tripId, body }] }));
        await get().flush();
        const stillQueued = get().pendingCheckins.some((p) => p.body.clientId === body.clientId);
        if (stillQueued) return 'queued';
        return get().checkins[tripId]?.some((c) => c.clientId === body.clientId) ? 'sent' : 'failed';
      },

      flush: async () => {
        const userId = get().userId;
        if (!userId || get().flushing) return;
        set({ flushing: true });
        try {
          // Check-ins first (SOS matters most).
          for (const pending of get().pendingCheckins.filter((p) => p.userId === userId)) {
            try {
              const view = await api.postCheckin(pending.tripId, pending.body);
              set((s) => ({
                pendingCheckins: s.pendingCheckins.filter((p) => p.body.clientId !== pending.body.clientId),
                checkins: { ...s.checkins, [pending.tripId]: [view, ...(s.checkins[pending.tripId] ?? []).filter((c) => c.id !== view.id)] },
              }));
            } catch (err) {
              if (isNetwork(err)) return; // offline: keep everything queued
              console.warn('Check-in dropped', pending.body.kind, err instanceof ApiError ? `${err.code}: ${err.message}` : err);
              set((s) => ({ pendingCheckins: s.pendingCheckins.filter((p) => p.body.clientId !== pending.body.clientId) }));
            }
          }

          // Location points, per trip, up to 500 per batch.
          for (;;) {
            if (get().userId !== userId) return; // account changed mid-flush
            const queue = get().queue.filter((q) => q.userId === userId);
            if (!queue.length) break;
            const tripId = queue[0]!.tripId;
            const batch = queue.filter((q) => q.tripId === tripId).slice(0, MAX_BATCH);
            const sentIds = new Set(batch.map((q) => q.point.clientPointId));
            try {
              const ack = await api.postLocations(tripId, batch.map((q) => q.point));
              const { syncedIds, newestSyncedAt, rejected } = applyAck(batch, ack);
              for (const r of rejected) console.warn('Location point rejected', r.id, r.reason);
              set((s) => ({
                // Every sent point is settled: accepted/duplicates are synced, rejected ones are dropped.
                queue: s.queue.filter((q) => !sentIds.has(q.point.clientPointId)),
                lastSharedAt:
                  newestSyncedAt && (!s.lastSharedAt[sharedKey(userId, tripId)] || newestSyncedAt > s.lastSharedAt[sharedKey(userId, tripId)]!)
                    ? { ...s.lastSharedAt, [sharedKey(userId, tripId)]: newestSyncedAt }
                    : s.lastSharedAt,
              }));
            } catch (err) {
              if (isNetwork(err)) return;
              console.warn('Location batch dropped', err instanceof ApiError ? `${err.code}: ${err.message}` : err);
              set((s) => ({ queue: s.queue.filter((q) => !sentIds.has(q.point.clientPointId)) }));
            }
          }
        } finally {
          set({ flushing: false });
        }
      },

      loadCheckins: async (tripId) => {
        const list = await api.listCheckins(tripId);
        set((s) => ({ checkins: { ...s.checkins, [tripId]: list } }));
      },

      markSeen: async (tripId, checkinId) => {
        const view = await api.markCheckinSeen(tripId, checkinId);
        set((s) => ({ checkins: { ...s.checkins, [tripId]: (s.checkins[tripId] ?? []).map((c) => (c.id === view.id ? view : c)) } }));
      },

      loadLast: async (tripId) => {
        const entries = await api.lastLocations(tripId);
        set((s) => ({ last: { ...s.last, [tripId]: entries } }));
      },

      loadTrail: async (tripId, userId) => {
        const trail = await api.trail(tripId, userId);
        set((s) => ({ trails: { ...s.trails, [`${tripId}:${userId}`]: trail.points } }));
      },

      onLocationUpdated: (e) =>
        set((s) => {
          const entries = s.last[e.tripId];
          if (!entries) return s;
          return {
            last: {
              ...s.last,
              [e.tripId]: entries.map((x) =>
                x.userId === e.userId && x.shared
                  ? { ...x, point: { lat: e.lat, lng: e.lng, accuracyM: x.point?.accuracyM ?? 0, capturedAt: e.capturedAt }, ageSec: Math.max(0, Math.round((Date.now() - Date.parse(e.capturedAt)) / 1000)), stale: false }
                  : x,
              ),
            },
          };
        }),

      onCheckinCreated: (c) =>
        set((s) => ({ checkins: { ...s.checkins, [c.tripId]: [c, ...(s.checkins[c.tripId] ?? []).filter((x) => x.id !== c.id)] } })),

      onCheckinSeen: (e) =>
        set((s) => ({
          checkins: Object.fromEntries(
            Object.entries(s.checkins).map(([trip, list]) => [
              trip,
              list.map((c) => (c.id === e.checkinId && !c.seenBy.some((b) => b.userId === e.userId) ? { ...c, seenBy: [...c.seenBy, { userId: e.userId, name: e.name, seenAt: e.seenAt }] } : c)),
            ]),
          ),
        })),

      onMessageCreated: (m) => set((s) => ({ lastMessage: { ...s.lastMessage, [m.tripId]: { senderId: m.senderId, body: m.body, sentAt: m.sentAt } } })),

      raiseSos: (sosAlert) => set({ sosAlert }),
      dismissSos: () => set({ sosAlert: null }),
      /** Sign-out: hide everything; every account's queues stay stored for its next sign-in. */
      reset: () => set({ ...viewState, userId: null }),
    }),
    {
      name: 'tavira-live-sync-v2',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (s) => ({ queue: s.queue, pendingCheckins: s.pendingCheckins, lastSharedAt: s.lastSharedAt, consents: s.consents }),
    },
  ),
);
