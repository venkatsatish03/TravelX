import { afterEach, describe, expect, it, vi } from 'vitest';
import { isClockPinned, now, nowMs, pinClock, resetClock } from './clock.js';

const saved = { ...process.env };

afterEach(() => {
  for (const key of ['E2E_FAKE_NOW', 'E2E_FAKE_NOW_SET_AT', 'NODE_ENV']) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  resetClock();
  vi.useRealTimers();
});

describe('clock', () => {
  it('is the real clock when E2E_FAKE_NOW is not set', () => {
    delete process.env['E2E_FAKE_NOW'];
    resetClock();
    expect(isClockPinned()).toBe(false);
    expect(Math.abs(nowMs() - Date.now())).toBeLessThan(50);
  });

  it('E2E_FAKE_NOW pins it, and it advances with real elapsed time', () => {
    vi.useFakeTimers({ now: Date.parse('2026-11-14T18:00:00Z') });
    process.env['E2E_FAKE_NOW'] = '2026-11-14T10:00:00+05:30';
    delete process.env['E2E_FAKE_NOW_SET_AT'];
    resetClock();
    expect(now().toISOString()).toBe('2026-11-14T04:30:00.000Z');
    vi.advanceTimersByTime(90_000);
    expect(now().toISOString()).toBe('2026-11-14T04:31:30.000Z');
    expect(isClockPinned()).toBe(true);
  });

  it('E2E_FAKE_NOW_SET_AT gives every process the same offset (as the e2e children get it)', () => {
    vi.useFakeTimers({ now: Date.parse('2026-11-14T18:00:10Z') });
    process.env['E2E_FAKE_NOW'] = '2026-11-14T10:00:00+05:30';
    process.env['E2E_FAKE_NOW_SET_AT'] = String(Date.parse('2026-11-14T18:00:00Z'));
    resetClock();
    expect(now().toISOString()).toBe('2026-11-14T04:30:10.000Z');
  });

  it('pinClock sets this process and returns the env for children', () => {
    vi.useFakeTimers({ now: Date.parse('2026-11-14T18:00:00Z') });
    const env = pinClock('2026-11-14T10:00:00+05:30');
    expect(env).toEqual({ E2E_FAKE_NOW: '2026-11-14T10:00:00+05:30', E2E_FAKE_NOW_SET_AT: String(Date.parse('2026-11-14T18:00:00Z')) });
    expect(now().toISOString()).toBe('2026-11-14T04:30:00.000Z');
  });

  it('is never pinned in production', () => {
    process.env['NODE_ENV'] = 'production';
    process.env['E2E_FAKE_NOW'] = '2020-01-01T00:00:00Z';
    resetClock();
    expect(isClockPinned()).toBe(false);
    expect(Math.abs(nowMs() - Date.now())).toBeLessThan(50);
  });

  it('a bad E2E_FAKE_NOW fails loudly', () => {
    process.env['E2E_FAKE_NOW'] = 'teatime';
    resetClock();
    expect(() => now()).toThrow(/E2E_FAKE_NOW is not a valid time/);
  });
});
