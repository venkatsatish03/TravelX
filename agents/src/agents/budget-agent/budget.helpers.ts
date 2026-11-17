import {
  ExpenseItem,
  BudgetAgentResult
} from '../../shared/contracts/domain-payloads.schema.js';
import { AgentWarning } from '../../shared/contracts/agent-response.schema.js';
import { IBooking } from '../../data/models/booking.types.js';
import { IExpense } from '../../data/models/expense.types.js';
import { IBudget } from '../../data/models/budget.types.js';
import { sha256 } from '../../shared/utils/crypto.js';
import { ValidationError } from '../../shared/errors/agent.error.js';

export type ExpenseCategory = ExpenseItem['category'];

export const VALID_SPLIT_MODES = ['EQUAL', 'CUSTOM'] as const;
export type SplitMode = (typeof VALID_SPLIT_MODES)[number];

const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW',
  'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'
]);
const THREE_DECIMAL_CURRENCIES = new Set([
  'BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'
]);
const FOUR_DECIMAL_CURRENCIES = new Set(['CLF', 'UYW']);

const FALLBACK_ISO_CURRENCIES = new Set([
  'INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'THB', 'AUD', 'CAD',
  'CHF', 'CNY', 'HKD', 'NZD', 'KRW', 'MYR', 'IDR', 'PHP', 'VND', 'LKR',
  'NPR', 'BDT', 'SAR', 'QAR', 'KWD', 'BHD', 'OMR', 'ZAR', 'BRL', 'MXN'
]);

const SUPPORTED_ISO_CURRENCIES: Set<string> = (() => {
  try {
    const intlSupported = typeof (Intl as any).supportedValuesOf === 'function'
      ? ((Intl as any).supportedValuesOf('currency') as string[])
      : [];
    if (intlSupported.length > 0) {
      return new Set(intlSupported.map((c) => c.toUpperCase()));
    }
  } catch {
    // Fallback if Intl.supportedValuesOf('currency') is unavailable
  }
  return FALLBACK_ISO_CURRENCIES;
})();

const MINOR_UNIT_CACHE = new Map<string, number>();

/**
 * Validates whether a raw value is a valid 3-letter ISO-4217 currency code.
 */
export function isValidCurrencyCode(currency: unknown): currency is string {
  if (typeof currency !== 'string') return false;
  const normalized = currency.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalized)) return false;
  return SUPPORTED_ISO_CURRENCIES.has(normalized);
}

/**
 * Returns the ISO-4217 decimal minor-unit precision for a currency (e.g. JPY=0, INR/USD=2, KWD=3).
 * Defaults to 2 decimal places when currency is omitted for internal neutral rounding;
 * throws ValidationError if a non-empty invalid currency code is explicitly passed.
 */
export function getCurrencyMinorUnits(currency?: string): number {
  if (currency === undefined) return 2;
  if (!isValidCurrencyCode(currency)) {
    throw new ValidationError(`Invalid or unsupported ISO-4217 currency code '${String(currency)}'.`);
  }
  const code = currency.trim().toUpperCase();
  const cached = MINOR_UNIT_CACHE.get(code);
  if (cached !== undefined) return cached;

  let decimals: number | undefined;
  if (ZERO_DECIMAL_CURRENCIES.has(code)) {
    decimals = 0;
  } else if (THREE_DECIMAL_CURRENCIES.has(code)) {
    decimals = 3;
  } else if (FOUR_DECIMAL_CURRENCIES.has(code)) {
    decimals = 4;
  } else {
    try {
      decimals = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: code
      }).resolvedOptions().maximumFractionDigits;
    } catch {
      decimals = 2;
    }
  }

  const safeDecimals = typeof decimals === 'number' && Number.isInteger(decimals) && decimals >= 0 ? decimals : 2;
  MINOR_UNIT_CACHE.set(code, safeDecimals);
  return safeDecimals;
}

/**
 * Generates a deterministic RFC-compliant UUID string from an arbitrary seed string
 * so repeated reconciliations yield identical expenseIds.
 */
export function deterministicUuid(seed: string): string {
  const hash = sha256(seed);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/**
 * Rounds numeric monetary values deterministically according to currency minor-unit precision.
 */
export function roundCurrency(amount: number, currency?: string): number {
  const decimals = getCurrencyMinorUnits(currency);
  const factor = 10 ** decimals;
  return Math.round((amount + Number.EPSILON) * factor) / factor;
}

/**
 * Maps Booking segment types and Itinerary transit modes into authoritative ExpenseItem categories.
 */
export function mapBookingCategory(segmentType: IBooking['segmentType'] | 'WALK'): ExpenseCategory {
  switch (segmentType) {
    case 'STAY':
      return 'ACCOMMODATION';
    case 'FLIGHT':
    case 'TRAIN':
    case 'RTC_BUS':
      return 'TRANSIT_INTERCITY';
    case 'CAB':
    case 'AUTO':
      return 'TRANSIT_LOCAL_CAB_AUTO';
    case 'METRO':
      return 'TRANSIT_LOCAL_METRO_BUS';
    case 'WALK':
    default:
      return 'MISCELLANEOUS';
  }
}

/**
 * Analyzes trip dateRange and computes inclusive calendar days (minimum 1 day).
 * Reports invalid or inverted date ranges cleanly rather than silent fallback.
 */
export function analyzeTripDateRange(
  startDate?: string,
  endDate?: string
): { days: number; invalidReason?: string } {
  if (!startDate || !endDate) {
    return { days: 1 };
  }
  const startMs = Date.parse(startDate);
  const endMs = Date.parse(endDate);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return {
      days: 1,
      invalidReason: `Malformed trip dateRange ('${startDate}' -> '${endDate}'); defaulted to 1-day denominator.`
    };
  }
  if (endMs < startMs) {
    return {
      days: 1,
      invalidReason: `Inverted trip dateRange (endDate '${endDate}' precedes startDate '${startDate}'); defaulted to 1-day denominator.`
    };
  }
  const diffDays = Math.round((endMs - startMs) / (24 * 60 * 60 * 1000));
  return { days: Math.max(1, diffDays + 1) };
}

/**
 * Computes inclusive calendar days between startDate and endDate (minimum 1 day).
 */
export function computeTripDurationDays(startDate?: string, endDate?: string): number {
  return analyzeTripDateRange(startDate, endDate).days;
}

/**
 * Re-allocates an existing split breakdown proportionally to a new totalBaseAmount
 * using exact currency minor-unit Hamilton (largest remainder) rounding so sum(shares) === newTotalBaseAmount
 * according to the currency's ISO-4217 minor-unit precision (e.g. 0 decimals for JPY, 2 for INR/USD, 3 for KWD).
 */
export function scaleSplitBreakdownToAmount(
  existingSplit: Record<string, number>,
  newTotalBaseAmount: number,
  currency?: string
): Record<string, number> {
  const decimals = getCurrencyMinorUnits(currency);
  const factor = 10 ** decimals;

  const entries = Object.entries(existingSplit).sort((a, b) => a[0].localeCompare(b[0]));
  if (entries.length === 0) return {};

  const targetTotalMinor = Math.round(roundCurrency(newTotalBaseAmount, currency) * factor);
  if (targetTotalMinor <= 0) {
    const zeroMap: Record<string, number> = {};
    for (const [uid] of entries) zeroMap[uid] = 0;
    return zeroMap;
  }

  const rawSum = entries.reduce((acc, [, v]) => acc + Math.max(0, v), 0);
  if (rawSum <= 0) {
    // Fallback to equal minor-unit distribution across existing keys
    const baseMinor = Math.floor(targetTotalMinor / entries.length);
    let rem = targetTotalMinor % entries.length;
    const eqMap: Record<string, number> = {};
    for (const [uid] of entries) {
      const extra = rem > 0 ? 1 : 0;
      if (rem > 0) rem--;
      eqMap[uid] = (baseMinor + extra) / factor;
    }
    return eqMap;
  }

  const allocations = entries.map(([uid, weight]) => {
    const exactMinor = (Math.max(0, weight) / rawSum) * targetTotalMinor;
    const floored = Math.floor(exactMinor);
    return { uid, floored, remainder: exactMinor - floored };
  });

  const allocatedMinor = allocations.reduce((s, a) => s + a.floored, 0);
  let remainingMinor = targetTotalMinor - allocatedMinor;

  // Distribute remaining minor units deterministically by largest remainder, tie-breaking alphabetically by uid
  const byRemainder = [...allocations].sort((a, b) => {
    const diff = b.remainder - a.remainder;
    if (Math.abs(diff) > 1e-12) return diff;
    return a.uid.localeCompare(b.uid);
  });

  for (let i = 0; i < byRemainder.length && remainingMinor > 0; i++) {
    byRemainder[i]!.floored += 1;
    remainingMinor -= 1;
  }

  const result: Record<string, number> = {};
  for (const alloc of allocations) {
    result[alloc.uid] = alloc.floored / factor;
  }
  return result;
}

/**
 * Splits a baseCurrency expense equally or by custom shares among participants.
 * Rejects unsupported split modes, invalid currency codes, duplicate participants,
 * enforces explicit participant constraints in CUSTOM mode, and guarantees exact
 * currency minor-unit reconciliation.
 */
export function computeSplitShares(options: {
  totalBaseAmount: number;
  participantIds: string[];
  splitMode: SplitMode | string;
  customShares?: Record<string, number>;
  currency?: string;
}): { splitBreakdown?: Record<string, number>; error?: string } {
  if (typeof options.splitMode !== 'string' || !VALID_SPLIT_MODES.includes(options.splitMode as SplitMode)) {
    return {
      error: `Unsupported splitMode '${String(options.splitMode)}'. Supported split modes are: ${VALID_SPLIT_MODES.join(', ')}.`
    };
  }

  if (options.currency !== undefined && !isValidCurrencyCode(options.currency)) {
    return {
      error: `Invalid currency code '${String(options.currency)}' for group expense split.`
    };
  }

  if (typeof options.totalBaseAmount !== 'number' || !Number.isFinite(options.totalBaseAmount) || options.totalBaseAmount < 0) {
    return { error: `Invalid totalBaseAmount (${options.totalBaseAmount}) for split` };
  }

  const decimals = getCurrencyMinorUnits(options.currency);
  const factor = 10 ** decimals;
  const totalAmount = roundCurrency(options.totalBaseAmount, options.currency);
  const cleanedParticipants = options.participantIds.map((p) => p.trim()).filter((p) => p.length > 0);
  const uniqueSet = new Set(cleanedParticipants);

  if (cleanedParticipants.length !== uniqueSet.size) {
    return { error: 'Duplicate participant entries detected in split configuration' };
  }

  if (options.splitMode === 'CUSTOM') {
    if (!options.customShares || typeof options.customShares !== 'object' || Array.isArray(options.customShares)) {
      return { error: 'Custom split mode requires explicit customShares map' };
    }

    const entries = Object.entries(options.customShares).filter(([uid]) => uid.trim().length > 0);
    if (entries.length === 0) {
      return { error: 'Custom split provided with zero participants' };
    }

    // Enforce permitted participant constraints when participantIds list is specified
    if (uniqueSet.size > 0) {
      for (const [uid] of entries) {
        if (!uniqueSet.has(uid)) {
          return {
            error: `Custom split participant '${uid}' is not listed in permitted participants [${cleanedParticipants.join(', ')}]`
          };
        }
      }
      for (const reqUid of uniqueSet) {
        if (!Object.prototype.hasOwnProperty.call(options.customShares, reqUid)) {
          return {
            error: `Required participant '${reqUid}' is missing an explicit share in customShares`
          };
        }
      }
    }

    const breakdown: Record<string, number> = {};
    let sum = 0;

    for (const [uid, rawShare] of entries) {
      if (typeof rawShare !== 'number' || !Number.isFinite(rawShare) || rawShare < 0) {
        return { error: `Invalid negative or non-finite custom share for user '${uid}'` };
      }
      const rounded = roundCurrency(rawShare, options.currency);
      if (decimals === 0 && Math.abs(rawShare - rounded) > 1e-6) {
        return {
          error: `Custom share (${rawShare}) for user '${uid}' has unsupported fractional precision for zero-decimal currency '${options.currency}'.`
        };
      }
      breakdown[uid] = rounded;
      sum = roundCurrency(sum + rounded, options.currency);
    }

    const driftTolerance = decimals === 0 ? 0 : roundCurrency(2 / factor, options.currency);
    if (Math.abs(sum - totalAmount) > driftTolerance + 1e-9) {
      return {
        error: `Custom split shares total (${sum}) does not reconcile with expense amount (${totalAmount})`
      };
    }

    // Reconcile minor rounding drift within tolerance using proportional minor-unit scaling
    if (sum !== totalAmount) {
      return { splitBreakdown: scaleSplitBreakdownToAmount(breakdown, totalAmount, options.currency) };
    }

    return { splitBreakdown: breakdown };
  }

  // Equal split across participants
  if (cleanedParticipants.length === 0) {
    return { error: 'Cannot split expense across zero participants' };
  }

  const totalMinor = Math.round(totalAmount * factor);
  const count = cleanedParticipants.length;
  const baseShareMinor = Math.floor(totalMinor / count);
  const remainderMinor = totalMinor % count;

  const breakdown: Record<string, number> = {};
  for (let i = 0; i < count; i++) {
    const participantId = cleanedParticipants[i]!;
    const extraMinor = i < remainderMinor ? 1 : 0;
    breakdown[participantId] = (baseShareMinor + extraMinor) / factor;
  }

  return { splitBreakdown: breakdown };
}

/**
 * Internal helper attributing net remaining obligation per active ledger item after applying
 * CANCELLED booking reversals and REFUNDED credits chronologically from the same remaining pool,
 * strictly bounded by the original obligation with zero category fallback or spillover.
 */
function reconcileLedgerItemBalances(
  ledger: ExpenseItem[],
  baseCurrency: string
): {
  committedRemaining: Map<string, { item: ExpenseItem; remaining: number }>;
  settledRemaining: Map<string, { item: ExpenseItem; remaining: number }>;
  totalEstimatedSpend: number;
  totalQuotedSpend: number;
  totalRefundedAmount: number;
  totalCancelledAmount: number;
} {
  const convertible = ledger.filter(
    (item) => !item.fxRateUnavailable && item.baseCurrency === baseCurrency
  );

  const committedRemaining = new Map<string, { item: ExpenseItem; remaining: number }>();
  const settledRemaining = new Map<string, { item: ExpenseItem; remaining: number }>();

  let totalEstimatedSpend = 0;
  let totalQuotedSpend = 0;
  let totalRefundedAmount = 0;
  let totalCancelledAmount = 0;

  for (const item of convertible) {
    if (item.state === 'ESTIMATE') {
      totalEstimatedSpend = roundCurrency(totalEstimatedSpend + item.baseAmount, baseCurrency);
    } else if (item.state === 'LIVE_QUOTE') {
      totalQuotedSpend = roundCurrency(totalQuotedSpend + item.baseAmount, baseCurrency);
    } else if (item.state === 'COMMITTED_BOOKING') {
      committedRemaining.set(item.expenseId, { item, remaining: item.baseAmount });
    } else if (item.state === 'SETTLED_EXPENSE') {
      settledRemaining.set(item.expenseId, { item, remaining: item.baseAmount });
    }
  }

  // Apply CANCELLED and REFUNDED reversals chronologically against the single original obligation pool
  for (const item of convertible) {
    if (item.state !== 'CANCELLED' && item.state !== 'REFUNDED') continue;

    let targetEntry: { item: ExpenseItem; remaining: number } | undefined;

    if (item.state === 'CANCELLED') {
      if (item.relatedExpenseId) {
        targetEntry = committedRemaining.get(item.relatedExpenseId);
      } else if (item.sourceRefId) {
        targetEntry =
          Array.from(committedRemaining.values()).find(
            (e) => e.item.sourceRefId === item.sourceRefId && e.remaining > 0
          ) ??
          Array.from(committedRemaining.values()).find(
            (e) => e.item.sourceRefId === item.sourceRefId
          );
      }
    } else {
      if (item.relatedExpenseId) {
        targetEntry =
          committedRemaining.get(item.relatedExpenseId) ??
          settledRemaining.get(item.relatedExpenseId);
      } else if (item.sourceRefId) {
        targetEntry =
          Array.from(settledRemaining.values()).find(
            (e) => e.item.sourceRefId === item.sourceRefId && e.remaining > 0
          ) ??
          Array.from(committedRemaining.values()).find(
            (e) => e.item.sourceRefId === item.sourceRefId && e.remaining > 0
          ) ??
          Array.from(settledRemaining.values()).find((e) => e.item.sourceRefId === item.sourceRefId) ??
          Array.from(committedRemaining.values()).find((e) => e.item.sourceRefId === item.sourceRefId);
      }
    }

    // Never fall back across categories; never reverse beyond the target's remaining obligation
    if (targetEntry && targetEntry.remaining > 0 && item.baseAmount > 0) {
      const deducted = roundCurrency(Math.min(targetEntry.remaining, item.baseAmount), baseCurrency);
      targetEntry.remaining = roundCurrency(targetEntry.remaining - deducted, baseCurrency);
      if (item.state === 'CANCELLED') {
        totalCancelledAmount = roundCurrency(totalCancelledAmount + deducted, baseCurrency);
      } else {
        totalRefundedAmount = roundCurrency(totalRefundedAmount + deducted, baseCurrency);
      }
    }
  }

  return {
    committedRemaining,
    settledRemaining,
    totalEstimatedSpend,
    totalQuotedSpend,
    totalRefundedAmount,
    totalCancelledAmount
  };
}

/**
 * Computes net participant settlement balances from shared expenses in baseCurrency,
 * reconciling group obligations after booking cancellations and partial/full refunds.
 */
export function computeGroupBalances(
  ledger: ExpenseItem[],
  baseCurrency: string
): Array<{ fromUserId: string; toUserId: string; amount: number; currency: string }> {
  const reconciled = reconcileLedgerItemBalances(ledger, baseCurrency);
  const netBalances = new Map<string, number>();
  const decimals = isValidCurrencyCode(baseCurrency) ? getCurrencyMinorUnits(baseCurrency) : 2;
  const minorThreshold = 0.5 / 10 ** decimals;

  const activeEntries = [
    ...Array.from(reconciled.committedRemaining.values()),
    ...Array.from(reconciled.settledRemaining.values())
  ];

  for (const { item, remaining } of activeEntries) {
    if (remaining <= minorThreshold) continue; // Cancelled or 100% refunded obligations create zero debt
    if (!item.paidByUserId || !item.splitBreakdown || Object.keys(item.splitBreakdown).length === 0) {
      continue;
    }

    const effectiveSplit =
      Math.abs(remaining - item.baseAmount) > minorThreshold
        ? scaleSplitBreakdownToAmount(item.splitBreakdown, remaining, baseCurrency)
        : item.splitBreakdown;

    const prevPayer = netBalances.get(item.paidByUserId) ?? 0;
    netBalances.set(item.paidByUserId, roundCurrency(prevPayer + remaining, baseCurrency));

    for (const [participantId, share] of Object.entries(effectiveSplit)) {
      const prevParticipant = netBalances.get(participantId) ?? 0;
      netBalances.set(participantId, roundCurrency(prevParticipant - share, baseCurrency));
    }
  }

  const debtors: Array<{ userId: string; amount: number }> = [];
  const creditors: Array<{ userId: string; amount: number }> = [];

  for (const [userId, balance] of Array.from(netBalances.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    const rounded = roundCurrency(balance, baseCurrency);
    if (rounded < -minorThreshold) {
      debtors.push({ userId, amount: Math.abs(rounded) });
    } else if (rounded > minorThreshold) {
      creditors.push({ userId, amount: rounded });
    }
  }

  const settlements: Array<{ fromUserId: string; toUserId: string; amount: number; currency: string }> = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i]!;
    const creditor = creditors[j]!;
    const settleAmount = roundCurrency(Math.min(debtor.amount, creditor.amount), baseCurrency);

    if (settleAmount > 0) {
      settlements.push({
        fromUserId: debtor.userId,
        toUserId: creditor.userId,
        amount: settleAmount,
        currency: baseCurrency
      });
    }

    debtor.amount = roundCurrency(debtor.amount - settleAmount, baseCurrency);
    creditor.amount = roundCurrency(creditor.amount - settleAmount, baseCurrency);

    if (debtor.amount <= minorThreshold) i++;
    if (creditor.amount <= minorThreshold) j++;
  }

  return settlements;
}

/**
 * Checks whether a booking already has a corresponding expense record in the persisted ledger
 * without false-positive merging across distinct source references or same-day bookings.
 */
export function findMatchingBookingExpense(
  booking: IBooking,
  existingExpenses: IExpense[],
  alreadyMatchedExpenseIds?: Set<string>
): IExpense | undefined {
  // 1. Exact stable reference match first
  const exactMatch = existingExpenses.find((exp) => {
    if (exp.state !== 'COMMITTED_BOOKING' && exp.state !== 'SETTLED_EXPENSE') {
      return false;
    }
    if (!exp.sourceRefId) return false;
    return (
      exp.sourceRefId === booking.bookingId ||
      (booking.confirmation?.bookingId !== undefined && exp.sourceRefId === booking.confirmation.bookingId)
    );
  });

  if (exactMatch) return exactMatch;

  // 2. Conservative fallback strictly ONLY for legacy/fixture expenses lacking sourceRefId
  const category = mapBookingCategory(booking.segmentType);
  const amount = booking.confirmation?.totalPaid ?? booking.offerSnapshot.totalPrice;
  const currency = booking.confirmation?.currency ?? booking.offerSnapshot.currency;
  const dateStr = booking.offerSnapshot.departureTime.slice(0, 10);
  const providerFirstToken = (booking.providerName.toLowerCase().split(' ')[0] ?? booking.providerName.toLowerCase()).trim();

  return existingExpenses.find((exp) => {
    if (alreadyMatchedExpenseIds?.has(exp.expenseId)) return false;
    // Never override an expense that already has a distinct sourceRefId
    if (exp.sourceRefId && exp.sourceRefId.trim().length > 0) return false;

    return (
      (exp.state === 'COMMITTED_BOOKING' || exp.state === 'SETTLED_EXPENSE') &&
      exp.category === category &&
      Math.abs(exp.originalAmount - amount) < 0.01 &&
      exp.originalCurrency.toUpperCase() === currency.toUpperCase() &&
      exp.date === dateStr &&
      providerFirstToken.length > 0 &&
      exp.description.toLowerCase().includes(providerFirstToken)
    );
  });
}

/**
 * Checks if a candidate expense duplicates an already recorded expense.
 */
export function findDuplicateExpense(
  candidate: {
    expenseId?: string;
    sourceRefId?: string;
    relatedExpenseId?: string;
    state: ExpenseItem['state'];
    category: ExpenseCategory;
    originalAmount: number;
    originalCurrency: string;
    date: string;
    description: string;
  },
  existingExpenses: IExpense[]
): IExpense | undefined {
  const descNorm = candidate.description.trim().toLowerCase();
  const currUpper = candidate.originalCurrency.trim().toUpperCase();

  return existingExpenses.find((e) => {
    if (candidate.expenseId && e.expenseId === candidate.expenseId) {
      return true;
    }
    if (candidate.sourceRefId && e.sourceRefId === candidate.sourceRefId && e.state === candidate.state) {
      return true;
    }
    return (
      e.state === candidate.state &&
      e.category === candidate.category &&
      Math.abs(e.originalAmount - candidate.originalAmount) < 0.01 &&
      e.originalCurrency.toUpperCase() === currUpper &&
      e.date === candidate.date &&
      e.description.trim().toLowerCase() === descNorm
    );
  });
}

export interface LedgerRollups {
  totalEstimatedSpend: number;
  totalQuotedSpend: number;
  totalCommittedSpend: number;
  totalSettledSpend: number;
  totalRefundedAmount: number;
  totalCancelledAmount: number;
  categorySpent: Record<string, number>;
}

/**
 * Computes net ledger totals per state and per category in baseCurrency,
 * preserving historical records while accurately reversing matched cancellations and refunds.
 */
export function computeLedgerRollups(
  ledger: ExpenseItem[],
  baseCurrency: string
): LedgerRollups {
  const safeCurrency = isValidCurrencyCode(baseCurrency) ? baseCurrency : undefined;
  const reconciled = reconcileLedgerItemBalances(ledger, baseCurrency);

  let totalCommittedSpend = 0;
  let totalSettledSpend = 0;
  const categorySpent: Record<string, number> = {};

  for (const entry of reconciled.committedRemaining.values()) {
    totalCommittedSpend = roundCurrency(totalCommittedSpend + entry.remaining, safeCurrency);
    categorySpent[entry.item.category] = roundCurrency(
      (categorySpent[entry.item.category] ?? 0) + entry.remaining,
      safeCurrency
    );
  }

  for (const entry of reconciled.settledRemaining.values()) {
    totalSettledSpend = roundCurrency(totalSettledSpend + entry.remaining, safeCurrency);
    categorySpent[entry.item.category] = roundCurrency(
      (categorySpent[entry.item.category] ?? 0) + entry.remaining,
      safeCurrency
    );
  }

  return {
    totalEstimatedSpend: roundCurrency(reconciled.totalEstimatedSpend, safeCurrency),
    totalQuotedSpend: roundCurrency(reconciled.totalQuotedSpend, safeCurrency),
    totalCommittedSpend,
    totalSettledSpend,
    totalRefundedAmount: roundCurrency(reconciled.totalRefundedAmount, safeCurrency),
    totalCancelledAmount: roundCurrency(reconciled.totalCancelledAmount, safeCurrency),
    categorySpent
  };
}

/**
 * Shared authoritative forecast calculator used by both budget metrics construction and RSI validation.
 */
export function computeBudgetForecasts(params: {
  activeSpend: number;
  estimatedSpend: number;
  budgetLimit: number;
  tripDurationDays: number;
  elapsedDays: number | null;
  baseCurrency: string;
}): {
  dailyAverageBurn: number;
  projectedTotalSpend: number;
  projectedOverspend: number;
} {
  const safeCurrency = isValidCurrencyCode(params.baseCurrency) ? params.baseCurrency : undefined;
  const safeTripDays = Math.max(1, params.tripDurationDays);
  const burnDays = params.elapsedDays !== null && params.elapsedDays > 0 ? params.elapsedDays : safeTripDays;
  const dailyAverageBurn = roundCurrency(params.activeSpend / Math.max(1, burnDays), safeCurrency);

  const burnProjected = roundCurrency(dailyAverageBurn * safeTripDays, safeCurrency);
  const planProjected = roundCurrency(params.activeSpend + params.estimatedSpend, safeCurrency);
  const projectedTotalSpend = params.elapsedDays !== null && params.elapsedDays > 0
    ? Math.max(planProjected, burnProjected)
    : planProjected;
  const projectedOverspend = params.budgetLimit > 0
    ? roundCurrency(Math.max(0, projectedTotalSpend - params.budgetLimit), safeCurrency)
    : 0;

  return {
    dailyAverageBurn,
    projectedTotalSpend,
    projectedOverspend
  };
}

/**
 * Shared authoritative category breakdown calculator used identically by budget calculation and RSI validation.
 */
export function computeCategoryBreakdown(
  allocations: Record<string, number>,
  categorySpent: Record<string, number>,
  baseCurrency: string
): Record<string, { allocated: number; spent: number; percentUsed: number }> {
  const safeCurrency = isValidCurrencyCode(baseCurrency) ? baseCurrency : undefined;
  const allCategories = new Set<string>([
    ...Object.keys(allocations),
    ...Object.keys(categorySpent)
  ]);

  const categoryBreakdown: Record<string, { allocated: number; spent: number; percentUsed: number }> = {};
  for (const cat of allCategories) {
    const allocated = roundCurrency(allocations[cat] ?? 0, safeCurrency);
    const spent = roundCurrency(categorySpent[cat] ?? 0, safeCurrency);
    const percentUsed = allocated > 0 ? roundCurrency((spent / allocated) * 100) : spent > 0 ? 100 : 0;
    categoryBreakdown[cat] = { allocated, spent, percentUsed };
  }

  return categoryBreakdown;
}

/**
 * Shared authoritative computation producing complete derived BudgetAgentResult and alerts
 * from a reconciled ledger. Used identically by Calculate and RSI Refine nodes.
 */
export function buildBudgetMetricsAndResult(params: {
  tripId: string;
  baseCurrency: string;
  budgetConfig: IBudget | null;
  fallbackBudgetCap: number;
  ledger: ExpenseItem[];
  tripDurationDays: number;
  elapsedDays: number | null;
  unconvertedItems: Array<{ expenseId: string; originalAmount: number; originalCurrency: string; reason: string }>;
}): { result: BudgetAgentResult; warnings: AgentWarning[] } {
  const {
    tripId,
    baseCurrency,
    budgetConfig,
    fallbackBudgetCap,
    ledger,
    tripDurationDays,
    elapsedDays,
    unconvertedItems
  } = params;

  const safeCurrency = isValidCurrencyCode(baseCurrency) ? baseCurrency : undefined;
  const rollups = computeLedgerRollups(ledger, baseCurrency);
  const budgetLimit = roundCurrency(budgetConfig?.totalBudgetLimit ?? fallbackBudgetCap ?? 0, safeCurrency);
  const warningPct = budgetConfig?.alertThresholds?.warningPercent ?? 80;
  const criticalPct = budgetConfig?.alertThresholds?.criticalPercent ?? 100;

  const activeSpend = roundCurrency(rollups.totalCommittedSpend + rollups.totalSettledSpend, safeCurrency);
  const remainingUncommittedBudget = roundCurrency(budgetLimit - activeSpend, safeCurrency);

  const { dailyAverageBurn, projectedTotalSpend, projectedOverspend } = computeBudgetForecasts({
    activeSpend,
    estimatedSpend: rollups.totalEstimatedSpend,
    budgetLimit,
    tripDurationDays,
    elapsedDays,
    baseCurrency
  });

  const allocations = budgetConfig?.categoryAllocations ?? {};
  const categoryBreakdown = computeCategoryBreakdown(allocations, rollups.categorySpent, baseCurrency);
  const thresholdAlerts: Array<{ level: 'WARNING_80_PERCENT' | 'EXCEEDED_100_PERCENT'; message: string }> = [];
  const warnings: AgentWarning[] = [];

  for (const [cat, breakdown] of Object.entries(categoryBreakdown)) {
    const { allocated, spent, percentUsed } = breakdown;

    if (allocated > 0 && percentUsed > criticalPct) {
      thresholdAlerts.push({
        level: 'EXCEEDED_100_PERCENT',
        message: `Category '${cat}' exceeded 100% allocation (${spent} / ${allocated} ${baseCurrency}, ${percentUsed}%).`
      });
    } else if (allocated > 0 && percentUsed >= warningPct) {
      thresholdAlerts.push({
        level: 'WARNING_80_PERCENT',
        message: `Category '${cat}' reached ${percentUsed}% of allocated budget (${spent} / ${allocated} ${baseCurrency}).`
      });
    } else if (allocated === 0 && Object.keys(allocations).length > 0 && spent > 0) {
      warnings.push({
        code: 'UNEXPECTED_COMMITTED_EXPENSE',
        message: `Unbudgeted spending of ${spent} ${baseCurrency} detected in unallocated category '${cat}'.`,
        severity: 'WARNING'
      });
    }
  }

  if (budgetLimit > 0) {
    const activePct = (activeSpend / budgetLimit) * 100;
    const projectedPct = (projectedTotalSpend / budgetLimit) * 100;

    if (activeSpend > budgetLimit) {
      thresholdAlerts.push({
        level: 'EXCEEDED_100_PERCENT',
        message: `Actual + committed spend (${activeSpend} ${baseCurrency}) exceeded trip budget limit (${budgetLimit} ${baseCurrency}).`
      });
    } else if (projectedTotalSpend > budgetLimit) {
      thresholdAlerts.push({
        level: 'EXCEEDED_100_PERCENT',
        message: `Projected total spend (${projectedTotalSpend} ${baseCurrency}) exceeds budget limit (${budgetLimit} ${baseCurrency}) by ${projectedOverspend} ${baseCurrency}.`
      });
    } else if (activePct >= warningPct || projectedPct >= warningPct) {
      thresholdAlerts.push({
        level: 'WARNING_80_PERCENT',
        message: `Budget utilization reached ${roundCurrency(Math.max(activePct, projectedPct))}% (${activeSpend} active, ${projectedTotalSpend} projected out of ${budgetLimit} ${baseCurrency}).`
      });
    }
  }

  if (unconvertedItems.length > 0) {
    warnings.push({
      code: 'INCOMPLETE_FX_TOTALS',
      message: `${unconvertedItems.length} item(s) could not be converted to ${baseCurrency} due to missing FX rates and were excluded from ${baseCurrency} totals.`,
      severity: 'WARNING'
    });
  }

  const groupBalances = computeGroupBalances(ledger, baseCurrency);

  const result: BudgetAgentResult = {
    tripId,
    baseCurrency,
    budgetLimit,
    totalEstimatedSpend: rollups.totalEstimatedSpend,
    totalQuotedSpend: rollups.totalQuotedSpend,
    totalCommittedSpend: rollups.totalCommittedSpend,
    totalSettledSpend: rollups.totalSettledSpend,
    totalRefundedAmount: rollups.totalRefundedAmount,
    totalCancelledAmount: rollups.totalCancelledAmount,
    remainingUncommittedBudget,
    dailyAverageBurn,
    projectedTotalSpend,
    projectedOverspend,
    categoryBreakdown,
    ledger,
    unconvertedItems: unconvertedItems.length > 0 ? unconvertedItems : undefined,
    groupBalances: groupBalances.length > 0 ? groupBalances : undefined,
    thresholdAlerts
  };

  return { result, warnings };
}
