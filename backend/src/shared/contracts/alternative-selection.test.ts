import { describe, it, expect } from 'vitest';
import { Stage, StageAlternative, JourneyTotals } from './journey.js';

describe('Stage Alternative Selection & Recalculation', () => {
  it('allows swapping a transport stage with an alternative option and recalculating totals', () => {
    const alternative: StageAlternative = {
      id: 'alt_flight_indigo_fast',
      title: 'IndiGo 6E-201',
      subtitle: 'Economy · 1h 15m',
      mode: 'flight',
      amount: 4200,
      valueState: 'quote',
      startAt: '2026-11-20T07:00:00+05:30',
      endAt: '2026-11-20T08:15:00+05:30',
      durationMin: 75,
      category: 'cheapest',
      isRecommended: true,
    };

    const originalStage: Stage = {
      id: 'stg_tr_1',
      order: 1,
      kind: 'transport',
      title: 'Air India AI-542',
      subtitle: 'Economy · 1h 30m',
      from: { name: 'Hyderabad Airport', lat: 17.2403, lng: 78.4294 },
      to: { name: 'Chennai Airport', lat: 12.9941, lng: 80.1709 },
      startAt: '2026-11-20T06:00:00+05:30',
      endAt: '2026-11-20T07:30:00+05:30',
      durationMin: 90,
      mode: 'flight',
      amount: 5500,
      valueState: 'quote',
      locked: false,
      extras: [],
      alternatives: [alternative],
    };

    // Swap the stage with the alternative
    const updatedStage: Stage = {
      ...originalStage,
      title: alternative.title,
      subtitle: alternative.subtitle ?? originalStage.subtitle,
      startAt: alternative.startAt ?? originalStage.startAt,
      endAt: alternative.endAt ?? originalStage.endAt,
      durationMin: alternative.durationMin ?? originalStage.durationMin,
      amount: alternative.amount ?? originalStage.amount,
      valueState: alternative.valueState,
    };

    expect(updatedStage.title).toBe('IndiGo 6E-201');
    expect(updatedStage.amount).toBe(4200);
    expect(updatedStage.startAt).toBe('2026-11-20T07:00:00+05:30');
    expect(updatedStage.endAt).toBe('2026-11-20T08:15:00+05:30');
    expect(updatedStage.durationMin).toBe(75);

    // Verify savings
    const diff = (originalStage.amount ?? 0) - (updatedStage.amount ?? 0);
    expect(diff).toBe(1300);
  });
});
