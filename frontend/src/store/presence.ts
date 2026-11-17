import { create } from 'zustand';

/** A traveller's app presence, from GET …/circle (`travellers[].presence`) and the `presence.updated` event. */
export type PresenceKind = 'online' | 'away' | 'offline';

export interface PresenceView {
  /** Missing from older servers; derive it with stateOf(). */
  state?: PresenceKind;
  online: boolean;
  lastSeenAt: string | null;
}

const key = (tripId: string, userId: string) => `${tripId}|${userId}`;

interface PresenceState {
  /** Live updates by trip and user; they win over the presence in the last circle fetch until the next fetch. */
  byKey: Record<string, PresenceView>;
  onEvent: (tripId: string, e: { userId: string; state?: PresenceKind; online: boolean; lastSeenAt: string | null }) => void;
  /** A fresh circle fetch replaces earlier live values for its travellers. */
  hydrate: (tripId: string, travellers: { userId: string; presence?: PresenceView }[]) => void;
  reset: () => void;
}

export const usePresenceStore = create<PresenceState>((set) => ({
  byKey: {},
  onEvent: (tripId, e) => set((s) => ({ byKey: { ...s.byKey, [key(tripId, e.userId)]: { state: e.state, online: e.online, lastSeenAt: e.lastSeenAt } } })),
  hydrate: (tripId, travellers) =>
    set((s) => {
      const byKey = { ...s.byKey };
      for (const t of travellers) if (t.presence) byKey[key(tripId, t.userId)] = t.presence;
      return { byKey };
    }),
  reset: () => set({ byKey: {} }),
}));

export function stateOf(p: PresenceView): PresenceKind {
  return p.state ?? (p.online ? 'online' : 'offline');
}

export function usePresence(tripId: string | null | undefined, userId: string | null | undefined): PresenceView | null {
  return usePresenceStore((s) => (tripId && userId ? (s.byKey[key(tripId, userId)] ?? null) : null));
}
