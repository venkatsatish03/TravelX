import { travellerTrip, useFamilyStore } from '../store/family';

export function useCurrentTripId(): string | null {
  const trips = useFamilyStore((s) => s.trips);
  const selectedTripId = useFamilyStore((s) => s.selectedTripId);
  const plans = useFamilyStore((s) => s.plans);
  return travellerTrip(trips, selectedTripId, plans)?.id ?? null;
}
