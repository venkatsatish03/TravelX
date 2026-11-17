import { create } from 'zustand';
import { api, ApiError, type CircleInvite, type CircleMember, type CircleView, type TripListItem } from '../api/client';

/** A person on the live map. Filled from real locations in the live-tab module; empty until then. */
export interface FamilyTrip {
  id: string;
  travelerName: string;
  relation: string;
  avatarInitials: string;
  avatarBg: string;
  tripTitle: string;
  destination: string;
  status: 'Live Now' | 'Scheduled' | 'Completed';
  currentLocationName: string;
  coords: { latitude: number; longitude: number };
  lastSeenAgo: string;
  phone: string;
  isSosActive?: boolean;
  sosMessage?: string;
  checkins: { time: string; title: string; subtitle: string; isVerified: boolean }[];
}

/** A contact to text (location share / invite code). */
export interface FamilyMember {
  id: string;
  name: string;
  phone: string;
}

export { initialsOf, inviteSms, isFullMember, travellerTrip, type CircleEntry } from '../lib/circle';
import { travellerTrip } from '../lib/circle';
import { planOf, type TripPlans } from '../lib/tripPick';
import { usePresenceStore } from './presence';

async function loadPlans(trips: TripListItem[], previous: TripPlans): Promise<TripPlans> {
  const entries = await Promise.all(
    trips.map(async (t) => {
      try {
        return [t.id, planOf(await api.getJourney(t.id))] as const;
      } catch (e) {
        if (e instanceof ApiError && e.code === 'JOURNEY_NOT_READY') return [t.id, { ready: false }] as const;
        return [t.id, previous[t.id]] as const;
      }
    }),
  );
  return Object.fromEntries(entries);
}

interface FamilyState {
  trips: TripListItem[];
  selectedTripId: string | null;
  /** The circle of the user's own trip (traveller view). */
  circle: CircleView | null;
  /** Trips the user follows as an accepted circle member, with their circle view. */
  following: { trip: TripListItem; circle: CircleView | null }[];
  /** Per trip: its journey's dates, whether it has a stage today and its destination, or { ready: false } for a draft with no journey. */
  plans: TripPlans;
  loading: boolean;
  error: string | null;

  load: () => Promise<void>;
  setSelectedTrip: (tripId: string) => void;
  /** POST /v1/trips/:id/circle as family with location sharing. Returns the member with its code. */
  invite: (name: string, phone: string) => Promise<CircleInvite>;
  join: (code: string) => Promise<{ ok: true; tripTitle: string } | { ok: false; message: string }>;
  remove: (tripId: string, memberId: string) => Promise<void>;
  reset: () => void;
}

const empty = { trips: [], selectedTripId: null, circle: null, following: [], plans: {} as TripPlans, loading: false, error: null };

export const useFamilyStore = create<FamilyState>((set, get) => ({
  ...empty,

  load: async () => {
    set({ loading: true, error: null });
    try {
      const trips = await api.listTrips();
      const plans = await loadPlans(trips, get().plans);
      const own = travellerTrip(trips, get().selectedTripId, plans);
      const followed = trips.filter((t) => t.role === 'circle');
      const [circle, ...followedCircles] = await Promise.all([
        own ? api.getCircle(own.id) : Promise.resolve(null),
        ...followed.map((t) => api.getCircle(t.id).catch(() => null)),
      ]);
      const presence = usePresenceStore.getState();
      if (own && circle) presence.hydrate(own.id, circle.travellers);
      followed.forEach((t, i) => {
        const c = followedCircles[i];
        if (c) presence.hydrate(t.id, c.travellers);
      });
      set({
        trips,
        plans,
        circle,
        following: followed.map((trip, i) => ({ trip, circle: followedCircles[i] ?? null })),
        loading: false,
      });
    } catch (err) {
      set({ loading: false, error: err instanceof Error ? err.message : 'Could not load your family circle.' });
    }
  },

  setSelectedTrip: (selectedTripId) => {
    set({ selectedTripId });
    void get().load();
  },

  invite: async (name, phone) => {
    const own = travellerTrip(get().trips, get().selectedTripId, get().plans);
    if (!own) throw new ApiError('NO_TRIP', 'Plan a trip first to invite family');
    const member = await api.inviteToCircle(own.id, { name, phone, role: 'family', canSeeLocation: true });
    await get().load();
    return member;
  },

  join: async (code) => {
    try {
      const member = await api.joinCircle(code.trim().toUpperCase());
      await get().load();
      const trip = get().trips.find((t) => t.id === member.tripId || t.slug === member.tripId);
      return { ok: true, tripTitle: trip?.title ?? 'the trip' };
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.code === 'NOT_FOUND')) {
        return { ok: false, message: "This code isn't valid or wasn't sent to your number" };
      }
      if (err instanceof ApiError && err.code === 'VALIDATION_FAILED') {
        return { ok: false, message: 'Enter the 8-character code from the invite' };
      }
      return { ok: false, message: err instanceof Error ? err.message : 'Could not join. Try again.' };
    }
  },

  remove: async (tripId, memberId) => {
    await api.removeCircleMember(tripId, memberId);
    await get().load();
  },

  reset: () => set(empty),
}));
