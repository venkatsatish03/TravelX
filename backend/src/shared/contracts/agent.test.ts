import { describe, expect, it } from 'vitest';
import { AgentResponse, HealSignal, ReplanChange } from './agent.js';

const signal = { kind: 'delay', minutes: 90, source: 'live_status' } as const;

describe('ReplanChange for action heal', () => {
  it('takes signal { kind, minutes?, source } and reason', () => {
    expect(ReplanChange.parse({ stageId: 'e1-train', action: 'heal', signal, reason: 'Train 12760 is 90 min late' })).toEqual({ stageId: 'e1-train', action: 'heal', signal, reason: 'Train 12760 is 90 min late' });
  });

  it('needs both signal and reason', () => {
    const noSignal = ReplanChange.safeParse({ stageId: 'e1-train', action: 'heal', reason: 'x' });
    const noReason = ReplanChange.safeParse({ stageId: 'e1-train', action: 'heal', signal });
    expect(noSignal.success || noReason.success).toBe(false);
    expect(noSignal.error?.issues.map((i) => i.path.join('.'))).toEqual(['signal']);
    expect(noReason.error?.issues.map((i) => i.path.join('.'))).toEqual(['reason']);
  });

  it('alternative and remove need neither', () => {
    expect(ReplanChange.safeParse({ stageId: 'x', action: 'alternative' }).success).toBe(true);
    expect(ReplanChange.safeParse({ stageId: 'x', action: 'remove' }).success).toBe(true);
  });
});

describe('HealSignal', () => {
  it('kind and source are the listed values; stageId and detectedAt are optional extras', () => {
    for (const kind of ['delay', 'cancel', 'running_late', 'weather']) for (const source of ['checkin', 'location', 'live_status', 'simulated']) {
      expect(HealSignal.safeParse({ kind, source, minutes: 5 }).success).toBe(true);
    }
    expect(HealSignal.safeParse({ kind: 'flood', source: 'checkin' }).success).toBe(false);
    expect(HealSignal.safeParse({ kind: 'cancel', source: 'radio' }).success).toBe(false);
    expect(HealSignal.safeParse({ kind: 'cancel', source: 'checkin', stageId: 's', detectedAt: '2026-11-14T08:00:00Z' }).success).toBe(true);
  });

  it('minutes is optional for cancel and weather, required for delay and running_late', () => {
    expect(HealSignal.safeParse({ kind: 'cancel', source: 'simulated' }).success).toBe(true);
    expect(HealSignal.safeParse({ kind: 'weather', source: 'simulated' }).success).toBe(true);
    expect(HealSignal.safeParse({ kind: 'delay', source: 'simulated' }).success).toBe(false);
    expect(HealSignal.safeParse({ kind: 'running_late', source: 'checkin' }).success).toBe(false);
  });
});

describe('AgentResponse for a heal', () => {
  it('carries the heal summary in warnings[0]', () => {
    const res = AgentResponse.parse({ requestId: 'r', status: 'success', data: { journey: {} }, warnings: ['Train 12760 is 90 min late. Moved you to IndiGo 6E 6112 to reach your 10:00 interview'], schemaVersion: '2.0' });
    expect(res.warnings[0]).toMatch(/^Train 12760 is 90 min late\./);
  });
});
