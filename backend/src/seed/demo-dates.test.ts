import { describe, expect, it } from 'vitest';
import { demoDates, nextFriday } from './demo-dates.js';

describe('demo dates', () => {
  it('chennai: interview today + 2 days at 10:00 IST, trip starts the day before', () => {
    expect(demoDates('2026-11-12').chennai).toEqual({ startDate: '2026-11-13', endDate: '2026-11-14', deadline: '2026-11-14T10:00:00+05:30' });
  });

  it('araku: the next Friday to Sunday', () => {
    expect(demoDates('2026-11-12').araku).toEqual({ startDate: '2026-11-13', endDate: '2026-11-15' });
  });

  it('next Friday is always after today, never today', () => {
    expect(nextFriday('2026-11-13')).toBe('2026-11-20');
    expect(nextFriday('2026-11-14')).toBe('2026-11-20');
    expect(nextFriday('2026-11-15')).toBe('2026-11-20');
    expect(nextFriday('2026-11-19')).toBe('2026-11-20');
  });

  it('crosses month and year ends', () => {
    expect(demoDates('2026-12-30')).toEqual({
      chennai: { startDate: '2026-12-31', endDate: '2027-01-01', deadline: '2027-01-01T10:00:00+05:30' },
      araku: { startDate: '2027-01-01', endDate: '2027-01-03' },
    });
  });
});
