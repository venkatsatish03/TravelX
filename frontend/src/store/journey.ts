import { create } from 'zustand';
import { api } from '../api/client';
import type {
  BookingStatus,
  BookingUpdated,
  BookingView,
  CircleBooking,
  ExecutionUpdate,
  Journey,
  JourneyAlert,
  JourneyHealed,
  JourneyStage,
  StageStatusUpdated,
} from '../api/types';
import { fetchAndSaveBundle, isNetworkError, readSavedBundle } from '../lib/offlineBundle';
import { progressLine } from '../lib/progressText';
import { replanFailure } from '../lib/runFailure';

export type NoticeVariant = 'healed' | 'minor' | 'failed';

export interface JourneyNotice {
  variant: NoticeVariant;
  title: string;
  reason?: string;
  version: number | null;
  at: number;
}

export interface StageBooking {
  status: BookingStatus;
  title: string;
  reference: string | null;
  handoffUrl: string | null;
}

export interface PendingRun {
  executionId: string;
  stageId: string | null;
  label: string;
  detail: string | null;
  /** What the run does to `stageId`; a remove checks the result and failures show on the stage. */
  action?: 'alternative' | 'remove';
  stage?: JourneyStage;
}

export interface TripJourney {
  aliases: string[];
  journey: Journey | null;
  loading: boolean;
  error: string | null;
  bookings: Record<string, StageBooking>;
  notice: JourneyNotice | null;
  pending: PendingRun | null;
  failure: string | null;
  /** A short message shown on one stage (a failed alternative or remove). */
  stageNote: { stageId: string; text: string } | null;
  changed: { ids: string[]; at: number } | null;
  loadedAt: string | null;
  offlineAt: string | null;
}

const RUN_SILENCE_MS = 120000;
const ENDED = ['failed', 'cancelled', 'timeout'];

const blank = (tripId: string): TripJourney => ({
  aliases: [tripId],
  journey: null,
  loading: false,
  error: null,
  bookings: {},
  notice: null,
  pending: null,
  failure: null,
  stageNote: null,
  changed: null,
  loadedAt: null,
  offlineAt: null,
});

const sameStage = (a: JourneyStage, b: JourneyStage) =>
  a.title === b.title &&
  a.startAt === b.startAt &&
  a.endAt === b.endAt &&
  a.amount === b.amount &&
  (a.extras?.length ?? 0) === (b.extras?.length ?? 0);

function changedIds(prev: Journey | null, next: Journey): string[] {
  if (!prev || prev.version === next.version) return [];
  const before = new Map(prev.stages.map((s) => [s.id, s]));
  return next.stages
    .filter((s) => {
      const old = before.get(s.id);
      return !old || !sameStage(old, s);
    })
    .map((s) => s.id);
}

const rank: Record<BookingStatus, number> = { confirmed: 3, handoff: 2, failed: 1, cancelled: 0 };

export function indexBookings(list: (BookingView | CircleBooking)[]): Record<string, StageBooking> {
  const out: Record<string, StageBooking> = {};
  list.forEach((b) => {
    if (!b.stageId) return;
    const current = out[b.stageId];
    if (current && rank[current.status] > rank[b.status]) return;
    out[b.stageId] = {
      status: b.status,
      title: b.title,
      reference: 'reference' in b ? (b.reference ?? null) : null,
      handoffUrl: 'handoffUrl' in b ? b.handoffUrl : null,
    };
  });
  return out;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

interface JourneyState {
  trips: Record<string, TripJourney>;
  load: (tripId: string) => Promise<void>;
  loadBookings: (tripId: string) => Promise<void>;
  saveBundle: (tripId: string) => Promise<void>;
  showOffline: (tripId: string) => Promise<void>;
  applyJourney: (tripId: string, journey: Journey) => void;
  setBooking: (tripId: string, stageId: string, booking: BookingView) => void;
  setStageStatus: (tripId: string, stageId: string, status: JourneyStage['status']) => void;
  startRun: (tripId: string, run: Omit<PendingRun, 'detail'>) => void;
  setFailure: (tripId: string, message: string | null) => void;
  setStageNote: (tripId: string, note: { stageId: string; text: string } | null) => void;
  setNotice: (tripId: string, notice: Omit<JourneyNotice, 'at'> | null) => void;
  keysFor: (eventTripId: string) => string[];
  onJourneyUpdated: (eventTripId: string) => void;
  onHealed: (e: JourneyHealed) => void;
  onAlert: (e: JourneyAlert) => void;
  onStatus: (e: StageStatusUpdated) => void;
  onBooking: (e: BookingUpdated) => void;
  onExecution: (e: ExecutionUpdate) => void;
  reset: () => void;
}

export const useJourneyStore = create<JourneyState>()((set, get) => {
  const patch = (tripId: string, fn: (t: TripJourney) => Partial<TripJourney>) =>
    set((s) => {
      const current = s.trips[tripId] ?? blank(tripId);
      return { trips: { ...s.trips, [tripId]: { ...current, ...fn(current) } } };
    });

  const clearTimer = (tripId: string) => {
    const t = timers.get(tripId);
    if (t) clearTimeout(t);
    timers.delete(tripId);
  };

  const armTimer = (tripId: string) => {
    clearTimer(tripId);
    timers.set(
      tripId,
      setTimeout(() => {
        patch(tripId, (t) => (t.pending ? { pending: null, failure: replanFailure('timeout', null) } : {}));
      }, RUN_SILENCE_MS),
    );
  };

  const settle = (key: string, failure: string | null) => {
    clearTimer(key);
    const run = get().trips[key]?.pending ?? null;
    if (failure && run?.stageId && run.action) {
      patch(key, () => ({ pending: null, failure: null, stageNote: { stageId: run.stageId!, text: failure } }));
    } else {
      patch(key, () => ({ pending: null, failure }));
    }
    return run;
  };

  /** After a remove saved a new version: say whether the stage went, or why it stayed. */
  const afterRemove = (key: string, run: PendingRun | null) => {
    if (run?.action !== 'remove' || !run.stage) return;
    const was = run.stage;
    const journey = get().trips[key]?.journey;
    if (!journey) return;
    const own = journey.stages.find((s) => (s.ownWay === true || s.mode === 'own') && (s.id === was.id || s.to?.name === was.to?.name));
    if (own) {
      get().setNotice(key, { variant: 'healed', title: 'You’ll get there your own way', reason: own.to?.name ? `Tavira isn’t planning a ride to ${own.to.name}.` : undefined, version: journey.version });
      return;
    }
    const kept = journey.stages.find((s) => s.id === was.id || (s.kind === was.kind && s.title === was.title && s.mode === was.mode));
    if (kept) {
      const where = kept.to?.name ? ` to get you to ${kept.to.name}` : '';
      const what = kept.kind === 'commute' ? 'this ride' : 'this stage';
      patch(key, () => ({ stageNote: { stageId: kept.id, text: `Tavira needs ${what}${where}, so it stayed in your journey.` } }));
      return;
    }
    get().setNotice(key, { variant: 'healed', title: `Removed ${was.title}`, version: journey.version });
  };

  return {
    trips: {},

    load: async (tripId) => {
      patch(tripId, () => ({ loading: true, error: null }));
      try {
        const journey = await api.getJourney(tripId);
        get().applyJourney(tripId, journey);
        patch(tripId, () => ({ loading: false, loadedAt: new Date().toISOString(), offlineAt: null }));
      } catch (e) {
        if (isNetworkError(e)) return get().showOffline(tripId);
        patch(tripId, () => ({ loading: false, error: e instanceof Error ? e.message : 'Could not load this journey.' }));
      }
    },

    loadBookings: async (tripId) => {
      try {
        const list = await api.listBookings(tripId);
        patch(tripId, () => ({ bookings: indexBookings(list) }));
      } catch {
        return;
      }
    },

    saveBundle: async (tripId) => {
      try {
        await fetchAndSaveBundle(tripId);
      } catch {
        return;
      }
    },

    showOffline: async (tripId) => {
      const saved = await readSavedBundle(tripId);
      const journey = saved?.bundle.journey ?? null;
      patch(tripId, (t) => {
        if (journey && saved) {
          return {
            journey,
            bookings: indexBookings(Object.values(saved.bundle.bookingsByStage ?? {})),
            aliases: Array.from(new Set([...t.aliases, journey.tripId])),
            loading: false,
            error: null,
            offlineAt: saved.savedAt,
          };
        }
        if (t.journey) return { loading: false, error: null, offlineAt: t.loadedAt ?? new Date().toISOString() };
        return { loading: false, error: 'You’re offline and this journey isn’t saved on your phone yet. Connect once to save it.' };
      });
    },

    applyJourney: (tripId, journey) =>
      patch(tripId, (t) => {
        const ids = changedIds(t.journey, journey);
        return {
          journey,
          error: null,
          aliases: Array.from(new Set([...t.aliases, journey.tripId])),
          changed: ids.length ? { ids, at: Date.now() } : t.changed,
        };
      }),

    setBooking: (tripId, stageId, b) =>
      patch(tripId, (t) => ({
        bookings: { ...t.bookings, [stageId]: { status: b.status, title: b.title, reference: b.reference, handoffUrl: b.handoffUrl } },
      })),

    setStageStatus: (tripId, stageId, status) =>
      patch(tripId, (t) =>
        t.journey ? { journey: { ...t.journey, stages: t.journey.stages.map((s) => (s.id === stageId ? { ...s, status } : s)) } } : {},
      ),

    startRun: (tripId, run) => {
      patch(tripId, () => ({ pending: { ...run, detail: null }, failure: null, stageNote: null }));
      armTimer(tripId);
    },

    setFailure: (tripId, failure) => patch(tripId, () => ({ failure })),

    setStageNote: (tripId, stageNote) => patch(tripId, () => ({ stageNote })),

    setNotice: (tripId, notice) => patch(tripId, () => ({ notice: notice ? { ...notice, at: Date.now() } : null })),

    keysFor: (eventTripId) =>
      Object.entries(get().trips)
        .filter(([key, t]) => key === eventTripId || t.aliases.includes(eventTripId))
        .map(([key]) => key),

    onJourneyUpdated: (eventTripId) =>
      get()
        .keysFor(eventTripId)
        .forEach((key) => {
          const run = settle(key, null);
          void get().load(key).then(() => afterRemove(key, run));
          void get().saveBundle(key);
        }),

    onHealed: (e) =>
      get()
        .keysFor(e.tripId)
        .forEach((key) =>
          get().setNotice(key, { variant: 'healed', title: 'We updated your journey', reason: e.healSummary, version: e.version }),
        ),

    onAlert: (e) =>
      get()
        .keysFor(e.tripId)
        .forEach((key) => {
          if (e.kind === 'healed') {
            const existing = get().trips[key]?.notice;
            if (existing?.variant === 'healed' && existing.version === e.version) return;
            get().setNotice(key, { variant: 'healed', title: 'We updated your journey', reason: e.message, version: e.version });
            return;
          }
          if (e.kind === 'delay_minor') get().setNotice(key, { variant: 'minor', title: e.message, version: e.version });
          else get().setNotice(key, { variant: 'failed', title: 'We couldn’t re-plan around a delay', reason: e.message, version: e.version });
          settle(key, null);
          void get().load(key);
        }),

    onStatus: (e) =>
      get()
        .keysFor(e.tripId)
        .forEach((key) => get().setStageStatus(key, e.stageId, e.status)),

    onBooking: (e) =>
      get()
        .keysFor(e.tripId)
        .forEach((key) => {
          void get().loadBookings(key);
          void get().saveBundle(key);
          if (e.status === 'confirmed') void get().load(key);
        }),

    onExecution: (e) =>
      get()
        .keysFor(e.tripId)
        .forEach((key) => {
          const pending = get().trips[key]?.pending;
          if (!pending || pending.executionId !== e.executionId) return;
          if (ENDED.includes(e.status)) return void settle(key, replanFailure(e.status, e.message ?? null, pending.action));
          if (e.status === 'completed') {
            const run = settle(key, null);
            void get().load(key).then(() => afterRemove(key, run));
            return;
          }
          armTimer(key);
          const line = progressLine(e.step, e.message);
          if (line) patch(key, (t) => (t.pending ? { pending: { ...t.pending, detail: line.text } } : {}));
        }),

    reset: () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
      set({ trips: {} });
    },
  };
});

const EMPTY = blank('');

export const useTripJourneyState = (tripId: string | null): TripJourney =>
  useJourneyStore((s) => (tripId ? s.trips[tripId] : undefined)) ?? EMPTY;
