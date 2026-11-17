/**
 * Commute rate calculations and estimates according to shared contracts.
 * Base fares and per-km formulas for Indian metropolitan areas.
 */

export interface CommuteCostResult {
  amount: number | null;
  minutes: number;
}

export function computeCommuteCost(
  mode: 'cab' | 'auto' | 'metro' | 'walk',
  km: number,
): CommuteCostResult {
  const roundedKm = Math.max(0.1, km);

  switch (mode) {
    case 'cab': {
      // Base ₹50 + ₹19.5/km, minimum ₹120, rounded to nearest 10
      const durationMin = Math.max(5, Math.round((roundedKm / 40) * 60));
      const rawCost = 50 + roundedKm * 19.5;
      const amount = Math.max(120, Math.round(rawCost / 10) * 10);
      return { amount, minutes: durationMin };
    }

    case 'auto': {
      // Autos typically do not operate long distance (> 15 km)
      if (roundedKm > 15) {
        const durationMin = Math.max(8, Math.round((roundedKm / 30) * 60));
        return { amount: null, minutes: durationMin };
      }
      const durationMin = Math.max(5, Math.round((roundedKm / 30) * 60));
      const rawCost = 30 + roundedKm * 15;
      const amount = Math.max(50, Math.round(rawCost / 5) * 5);
      return { amount, minutes: durationMin };
    }

    case 'metro': {
      // Metro duration ~30 km/h + 5 min station buffer
      const durationMin = Math.max(10, Math.round((roundedKm / 35) * 60 + 5));
      const flatFare = process.env.METRO_FLAT_FARE ? parseInt(process.env.METRO_FLAT_FARE, 10) : null;
      return { amount: flatFare, minutes: durationMin };
    }

    case 'walk': {
      // Walk speed ~4.5 km/h
      const durationMin = Math.round((roundedKm / 4.5) * 60);
      return { amount: null, minutes: durationMin };
    }

    default: {
      return { amount: null, minutes: Math.round(roundedKm * 2) };
    }
  }
}

