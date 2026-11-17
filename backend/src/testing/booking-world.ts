import type { Leg, TripPlans } from '../shared/contracts/plan.js';
import { samplePlans } from './plans.js';

export const STAY_OPTIONS = [
  { label: 'Standard room', amount: 3000 },
  { label: 'Deluxe room', amount: 4500 },
];

export function bookablePlans(tripId: string): TripPlans {
  const legs: Leg[] = [
    { id: 'first-mile', kind: 'road', title: 'To the station', subtitle: '12 km', state: 'Pay at gate', amount: null },
    { id: 'main', kind: 'train', title: '12760 Charminar Exp', subtitle: '18:10 → 07:00 · 2A', state: 'Estimate', amount: 1675 },
    { id: 'stay', kind: 'stay', title: 'Sample Hotel', subtitle: '1 night', state: 'Quote', amount: 3000, options: STAY_OPTIONS },
  ];
  const base = samplePlans(tripId);
  return {
    ...base,
    travellers: 2,
    plans: base.plans.map((plan) => {
      const total = 1675 + 3000;
      return { ...plan, total, costs: [{ label: 'Train', amount: 1675 }, { label: 'Hotel', amount: 3000 }], legs };
    }),
  };
}
