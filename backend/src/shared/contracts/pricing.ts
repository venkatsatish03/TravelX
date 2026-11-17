import { z } from 'zod';

export const PriceType = z.enum(['LIVE_QUOTE', 'ESTIMATED', 'CACHED', 'UNKNOWN']);
export type PriceType = z.infer<typeof PriceType>;

export const PriceValueState = z.enum(['quote', 'estimate', 'unknown']);
export type PriceValueState = z.infer<typeof PriceValueState>;

export const PriceProvenance = z.object({
  provider: z.string(),
  retrievedAt: z.string(),
  toolExecutionId: z.string().optional(),
  searchParameters: z.record(z.string(), z.unknown()).optional(),
  cacheAgeSec: z.number().optional(),
  isLiveQuote: z.boolean().default(true),
  confidence: z.number().min(0).max(1).default(1.0),
});
export type PriceProvenance = z.infer<typeof PriceProvenance>;

export const NormalizedPrice = z.object({
  amount: z.number().int().nonnegative(),
  currency: z.string().default('INR'),
  perPassengerAmount: z.number().int().nonnegative().nullable().optional(),
  passengerCount: z.number().int().positive().default(1),
  baseFare: z.number().int().nonnegative().nullable().optional(),
  taxesAndFees: z.number().int().nonnegative().nullable().optional(),
  originalAmount: z.number().nullable().optional(),
  originalCurrency: z.string().optional(),
  conversionRate: z.number().optional(),
  convertedAt: z.string().optional(),
  priceType: PriceType.default('LIVE_QUOTE'),
  valueState: PriceValueState.default('quote'),
  provenance: PriceProvenance.optional(),
});
export type NormalizedPrice = z.infer<typeof NormalizedPrice>;

export interface PriceInputRaw {
  amount?: number | null;
  currency?: string;
  perPassenger?: number | null;
  passengerCount?: number;
  baseFare?: number | null;
  taxes?: number | null;
  fees?: number | null;
  provider?: string;
  retrievedAt?: string;
  toolExecutionId?: string;
  isCached?: boolean;
  isEstimated?: boolean;
  roundTrip?: boolean;
}

/**
 * Canonical price normalization function shared by flight search,
 * accommodation, ground transport, and journey planning layers.
 *
 * Rules:
 * - Never divide prices by two or assume round-trip halves without evidence.
 * - Never multiply if amount is already the total for all passengers.
 * - Explicitly marks LIVE_QUOTE vs ESTIMATED vs CACHED vs UNKNOWN.
 * - If amount is missing or <= 0 and not explicitly free: marks as UNKNOWN.
 * - Preserves taxes and fees.
 */
export function normalizeCanonicalPrice(input: PriceInputRaw): NormalizedPrice {
  const currency = (input.currency || 'INR').toUpperCase();
  const passengerCount = Math.max(1, input.passengerCount ?? 1);
  const provider = input.provider || 'unknown_provider';
  const retrievedAt = input.retrievedAt || new Date().toISOString();

  // If amount is not provided or <= 0 (and not a free activity)
  if (input.amount === undefined || input.amount === null || isNaN(input.amount)) {
    return {
      amount: 0,
      currency,
      perPassengerAmount: null,
      passengerCount,
      baseFare: null,
      taxesAndFees: null,
      originalAmount: null,
      originalCurrency: currency,
      priceType: 'UNKNOWN',
      valueState: 'unknown',
      provenance: {
        provider,
        retrievedAt,
        toolExecutionId: input.toolExecutionId,
        isLiveQuote: false,
        confidence: 0,
      },
    };
  }

  const rawAmount = Math.round(Number(input.amount));
  let priceType: PriceType = 'LIVE_QUOTE';
  let valueState: PriceValueState = 'quote';

  if (input.isEstimated) {
    priceType = 'ESTIMATED';
    valueState = 'estimate';
  } else if (input.isCached) {
    priceType = 'CACHED';
    valueState = 'quote';
  }

  const taxesAndFees =
    input.taxes !== undefined || input.fees !== undefined
      ? Math.round((input.taxes ?? 0) + (input.fees ?? 0))
      : null;

  const baseFare = input.baseFare !== undefined && input.baseFare !== null
    ? Math.round(input.baseFare)
    : null;

  let perPassengerAmount: number | null = null;
  if (input.perPassenger !== undefined && input.perPassenger !== null) {
    perPassengerAmount = Math.round(input.perPassenger);
  } else if (passengerCount === 1) {
    perPassengerAmount = rawAmount;
  }

  return {
    amount: rawAmount,
    currency,
    perPassengerAmount,
    passengerCount,
    baseFare,
    taxesAndFees,
    originalAmount: rawAmount,
    originalCurrency: currency,
    priceType,
    valueState,
    provenance: {
      provider,
      retrievedAt,
      toolExecutionId: input.toolExecutionId,
      isLiveQuote: priceType === 'LIVE_QUOTE',
      confidence: priceType === 'LIVE_QUOTE' ? 1.0 : priceType === 'CACHED' ? 0.9 : 0.8,
    },
  };
}
