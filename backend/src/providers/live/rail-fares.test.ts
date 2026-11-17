import { describe, expect, it } from 'vitest';
import { RAIL_FARES, isSuperfast, railFare, usesSeparateTable } from './rail-fares.js';

describe('RAIL_FARES table', () => {
  it('covers 1 to 2500 km for every class with contiguous, non-decreasing slabs', () => {
    for (const slabs of Object.values(RAIL_FARES.slabs)) {
      expect(slabs[0]?.[0]).toBe(1);
      expect(slabs[slabs.length - 1]?.[1]).toBe(2500);
      slabs.forEach((slab, i) => {
        const prev = slabs[i - 1];
        if (prev) {
          expect(slab[0]).toBe(prev[1] + 1);
          expect(slab[2]).toBeGreaterThanOrEqual(prev[2]);
        }
        expect(Number.isInteger(slab[2])).toBe(true);
      });
    }
  });

  it('matches the minimum-distance fares confirmed in the TAG-25 notes', () => {
    expect(railFare({ cls: 'SL', distanceKm: 200, superfast: false })?.baseRupees).toBe(124);
    expect(railFare({ cls: '3A', distanceKm: 300, superfast: false })?.baseRupees).toBe(440);
    expect(railFare({ cls: '2A', distanceKm: 300, superfast: false })?.baseRupees).toBe(625);
    expect(railFare({ cls: '1A', distanceKm: 300, superfast: false })?.baseRupees).toBe(1059);
  });
});

describe('railFare', () => {
  it('charges the class minimum distance', () => {
    expect(railFare({ cls: 'SL', distanceKm: 80, superfast: false })?.chargedKm).toBe(200);
    expect(railFare({ cls: '3A', distanceKm: 150, superfast: false })?.chargedKm).toBe(300);
  });

  it('SL: base + reservation, no GST, rounded up to the next ₹5', () => {
    expect(railFare({ cls: 'SL', distanceKm: 200, superfast: false, applyDec2025Revision: false })).toMatchObject({ gstRupees: 0, totalRupees: 145 });
  });

  it('3A: 5% GST on base + reservation, rounded up', () => {
    expect(railFare({ cls: '3A', distanceKm: 300, superfast: false, applyDec2025Revision: false })).toMatchObject({ gstRupees: 24, totalRupees: 505 });
  });

  it('1A superfast: adds the superfast charge before GST', () => {
    expect(railFare({ cls: '1A', distanceKm: 300, superfast: true, applyDec2025Revision: false })).toMatchObject({ superfastRupees: 75, totalRupees: 1255 });
  });

  it('adds 2 paise per charged km (rounded to rupees in the breakdown) only when the Dec 2025 revision is applied', () => {
    const without = railFare({ cls: '3A', distanceKm: 300, superfast: false, applyDec2025Revision: false });
    const withRevision = railFare({ cls: '3A', distanceKm: 300, superfast: false, applyDec2025Revision: true });
    expect(without?.revisionRupees).toBe(0);
    expect(withRevision?.revisionRupees).toBe(6);
    expect(withRevision?.totalRupees).toBe(515);
    expect(railFare({ cls: '3A', distanceKm: 300, superfast: false })?.revisionRupees).toBe(6);
  });

  it('applies the Dec 2025 revision by default (confirmed against IRCTC)', () => {
    expect(railFare({ cls: '1A', distanceKm: 796.6, superfast: true })?.totalRupees).toBe(2800);
    expect(railFare({ cls: '3A', distanceKm: 796.6, superfast: true })?.totalRupees).toBe(1190);
  });

  it('does not invent a fare beyond the table', () => {
    expect(railFare({ cls: '3A', distanceKm: 2501, superfast: false })).toBeNull();
  });

  it('never rounds up an exact multiple of ₹5 because of float error', () => {
    const fare = railFare({ cls: 'SL', distanceKm: 200, superfast: true, applyDec2025Revision: false });
    expect(fare?.totalRupees).toBe(175);
  });
});

describe('train type rules', () => {
  it('superfast comes from the RailRadar train type', () => {
    expect(isSuperfast('superfast')).toBe(true);
    expect(isSuperfast('Superfast')).toBe(true);
    expect(isSuperfast('Superfast Express')).toBe(true);
    expect(isSuperfast('Mail/Express')).toBe(false);
    expect(isSuperfast(undefined)).toBe(false);
  });

  it('flags trains that need a separate fare table by type or name', () => {
    expect(usesSeparateTable('rajdhani', 'Secunderabad Rajdhani')).toBe(true);
    expect(usesSeparateTable('vande-bharat', 'Vande Bharat Express')).toBe(true);
    expect(usesSeparateTable('Mail/Express', 'Garib Rath Express')).toBe(true);
    expect(usesSeparateTable('superfast', 'Tambaram CHARMINAR SF EXP')).toBe(false);
    expect(usesSeparateTable('express', 'Puducherry Express')).toBe(false);
  });
});
