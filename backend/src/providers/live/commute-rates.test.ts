import { describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/config.js', () => ({ config: { METRO_FLAT_FARE: 40 } }));

const { cabFare, commuteCost } = await import('./commute-rates.js');

const HYDERABAD = { lat: 17.39, lng: 78.49 };
const NAGPUR = { lat: 21.15, lng: 79.09 };

describe('commute rates', () => {
  it('a configured flat metro fare becomes the metro amount', () => {
    expect(commuteCost('metro', 12, 30, HYDERABAD)).toEqual({ minutes: Math.round((12 / 32) * 60) + 10, amount: 40 });
  });

  it('cab fares: city meter to 60 km, then per km with a minimum, rounded to ₹10', () => {
    expect(cabFare(0.4)).toBe(110);
    expect(cabFare(10)).toBe(280);
    expect(cabFare(60)).toBe(1180);
    expect(cabFare(80)).toBe(1500);
    expect(cabFare(200)).toBe(2800);
  });

  it('autos use the nearest known city meter, else the default meter', () => {
    expect(commuteCost('auto', 5, 15, HYDERABAD).amount).toBe(Math.round((40 + 3.4 * 15) / 10) * 10);
    expect(commuteCost('auto', 5, 15, NAGPUR).amount).toBe(Math.round((30 + 3.5 * 15) / 10) * 10);
  });
});
