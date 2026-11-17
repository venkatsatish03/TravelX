import type { TripPlans } from '../shared/contracts/plan.js';

export function samplePlans(tripId: string): TripPlans {
  const plan = (tab: 'recommended' | 'budget' | 'comfort', total: number) => ({
    id: `${tripId}-${tab}`,
    tab,
    tabLabel: tab,
    badge: tab,
    badgeTone: 'ink' as const,
    title: `${tab} plan`,
    subtitle: 'Door to door',
    total,
    stats: [
      { value: '12h', label: 'time' },
      { value: '2', label: 'changes' },
      { value: 'Low', label: 'risk' },
    ],
    costs: [{ label: 'Train', amount: total }],
    why: 'Arrives before the interview',
    legs: [{ id: 'leg-1', kind: 'train' as const, title: 'Train', subtitle: 'Overnight', state: 'Estimate' as const, amount: total }],
  });
  return {
    tripId,
    title: 'Chennai',
    subtitle: 'Visa interview',
    perLabel: 'per person',
    travellers: 1,
    backup: { title: 'Backup', subtitle: 'Morning flight' },
    ctaNote: 'Prices are estimates',
    plans: [plan('recommended', 2500), plan('budget', 1800), plan('comfort', 6000)],
  };
}
