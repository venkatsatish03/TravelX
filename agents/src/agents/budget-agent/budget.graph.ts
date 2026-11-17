import { StateGraph, END, START } from '@langchain/langgraph';
import crypto from 'crypto';
import {
  BudgetAgentStateAnnotation,
  BudgetAgentState,
  BudgetIntent
} from './budget.state.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import {
  IFxRateProvider,
  FxRateResult
} from './providers/fx-provider.interface.js';
import { MockFxRateProvider } from './providers/mock-fx-provider.js';
import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { repositoryContainer } from '../../data/container/container.js';
import { RsiEvaluator } from '../../runtime/rsi/rsi-evaluator.js';
import { RsiLoopController } from '../../runtime/rsi/rsi-loop.js';
import { BudgetDomainValidator } from './budget.evaluator.js';
import {
  BudgetAgentResult,
  ExpenseItem,
  ExpenseItemSchema,
  ExpenseState
} from '../../shared/contracts/domain-payloads.schema.js';
import {
  AgentResponse,
  AgentWarning,
  SourceReference,
  ExecutionStatus
} from '../../shared/contracts/agent-response.schema.js';
import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';
import { IBudget } from '../../data/models/budget.types.js';
import { IExpense, ExpenseSchema } from '../../data/models/expense.types.js';
import { IBooking, BookingSchema } from '../../data/models/booking.types.js';
import { IItinerary, ItinerarySchema } from '../../data/models/itinerary.types.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { IPreference } from '../../data/models/preference.types.js';
import { OwnershipError } from '../../shared/errors/agent.error.js';
import { logger } from '../../shared/logger/logger.js';
import {
  ExpenseCategory,
  SplitMode,
  VALID_SPLIT_MODES,
  isValidCurrencyCode,
  getCurrencyMinorUnits,
  roundCurrency,
  mapBookingCategory,
  analyzeTripDateRange,
  computeSplitShares,
  scaleSplitBreakdownToAmount,
  findMatchingBookingExpense,
  findDuplicateExpense,
  buildBudgetMetricsAndResult,
  deterministicUuid
} from './budget.helpers.js';
import { budgetWriteCoordinator } from './budget.concurrency.js';

export interface BudgetGraphDependencies {
  fxProvider: IFxRateProvider;
  aiProvider?: GeminiProvider;
}

interface PendingSplitRequest {
  splitMode: SplitMode;
  participants: string[];
  customShares?: Record<string, number>;
}

interface PendingExpenseRequest {
  expenseId?: string;
  category: ExpenseCategory;
  state: ExpenseState;
  originalAmount: number;
  originalCurrency: string;
  description: string;
  date: string;
  paidByUserId?: string;
  sourceRefId?: string;
  relatedExpenseId?: string;
  splitConfig?: PendingSplitRequest;
}

const VALID_EXPENSE_CATEGORIES = new Set<string>(ExpenseItemSchema.shape.category.options);

function detectBudgetIntent(request: AgentRequest): BudgetIntent {
  const metaAction = (request.metadata?.action as string | undefined)?.toUpperCase();
  if (
    metaAction === 'CREATE_BUDGET' ||
    metaAction === 'RECORD_EXPENSE' ||
    metaAction === 'RECORD_PLANNED' ||
    metaAction === 'RECORD_REFUND' ||
    metaAction === 'RECORD_CANCELLATION' ||
    metaAction === 'SPLIT_EXPENSE' ||
    metaAction === 'ANALYZE_BUDGET'
  ) {
    return metaAction;
  }

  const msg = (request.userMessage || '').toLowerCase();
  if (msg.includes('refund')) return 'RECORD_REFUND';
  if (msg.includes('record cancellation') || msg.includes('cancel booking') || msg.includes('cancel expense')) {
    return 'RECORD_CANCELLATION';
  }
  if (msg.includes('create budget') || msg.includes('set budget')) return 'CREATE_BUDGET';
  if (msg.includes('split')) return 'SPLIT_EXPENSE';
  if (msg.includes('plan expense') || msg.includes('planned expense')) return 'RECORD_PLANNED';
  if (msg.includes('record expense') || msg.includes('log expense') || msg.includes('add expense')) {
    return 'RECORD_EXPENSE';
  }
  return 'ANALYZE_BUDGET';
}

function validateAndExtractPendingExpense(
  request: AgentRequest,
  intent: BudgetIntent,
  defaultCurrency: string,
  activeTripId: string
): { pending?: PendingExpenseRequest; validationError?: string } {
  const raw =
    (request.metadata?.expense as Record<string, unknown> | undefined) ??
    (request.metadata?.refund as Record<string, unknown> | undefined) ??
    (request.metadata?.cancellation as Record<string, unknown> | undefined);

  const isWriteIntent =
    intent === 'RECORD_EXPENSE' ||
    intent === 'RECORD_PLANNED' ||
    intent === 'RECORD_REFUND' ||
    intent === 'RECORD_CANCELLATION' ||
    intent === 'SPLIT_EXPENSE';

  if (!isWriteIntent && !raw) {
    return {};
  }

  const source = raw ?? (request.metadata as Record<string, unknown> | undefined);
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return { validationError: `Write intent '${intent}' requires an expense, refund, or cancellation payload.` };
  }

  // Enforce inline ownership metadata congruence if supplied inside payload object
  if (typeof source.userId === 'string' && source.userId !== request.userId) {
    return {
      validationError: `Inline expense userId '${source.userId}' does not match authenticated user '${request.userId}'.`
    };
  }
  if (typeof source.tripId === 'string' && source.tripId !== activeTripId) {
    return {
      validationError: `Inline expense tripId '${source.tripId}' does not match active trip '${activeTripId}'.`
    };
  }

  const amountRaw = source.originalAmount ?? source.amount ?? source.refundAmount ?? source.cancellationAmount;
  if (typeof amountRaw !== 'number' || !Number.isFinite(amountRaw) || amountRaw < 0) {
    return {
      validationError: `Invalid expense, cancellation, or refund amount (${String(amountRaw)}): amount must be finite and >= 0.`
    };
  }

  let rawCurrency: string;
  if (Object.prototype.hasOwnProperty.call(source, 'originalCurrency') && source.originalCurrency !== undefined) {
    if (!isValidCurrencyCode(source.originalCurrency)) {
      return {
        validationError: `Invalid ISO-4217 currency code '${String(source.originalCurrency)}'.`
      };
    }
    rawCurrency = source.originalCurrency.trim().toUpperCase();
  } else if (Object.prototype.hasOwnProperty.call(source, 'currency') && source.currency !== undefined) {
    if (!isValidCurrencyCode(source.currency)) {
      return {
        validationError: `Invalid ISO-4217 currency code '${String(source.currency)}'.`
      };
    }
    rawCurrency = source.currency.trim().toUpperCase();
  } else {
    rawCurrency = defaultCurrency;
  }

  if (!isValidCurrencyCode(rawCurrency)) {
    return { validationError: `Invalid ISO-4217 currency code '${rawCurrency}'.` };
  }

  const categoryStr = typeof source.category === 'string' ? source.category : 'MISCELLANEOUS';
  if (!VALID_EXPENSE_CATEGORIES.has(categoryStr)) {
    return { validationError: `Unsupported expense category '${categoryStr}'.` };
  }
  const category = categoryStr as ExpenseCategory;

  let state: ExpenseState = 'SETTLED_EXPENSE';
  if (intent === 'RECORD_PLANNED') {
    state = 'ESTIMATE';
  } else if (intent === 'RECORD_REFUND') {
    if (source.state !== undefined && source.state !== 'REFUNDED') {
      return { validationError: `Invalid state '${String(source.state)}' for RECORD_REFUND action.` };
    }
    state = 'REFUNDED';
  } else if (intent === 'RECORD_CANCELLATION') {
    if (source.state !== undefined && source.state !== 'CANCELLED') {
      return { validationError: `Invalid state '${String(source.state)}' for RECORD_CANCELLATION action.` };
    }
    state = 'CANCELLED';
  } else if (source.state !== undefined) {
    if (typeof source.state !== 'string') {
      return { validationError: `Invalid expense state '${String(source.state)}'.` };
    }
    // Disallow creating direct CANCELLED entries through ordinary RECORD_EXPENSE / SPLIT_EXPENSE
    if (source.state === 'CANCELLED') {
      return {
        validationError:
          "Direct creation of 'CANCELLED' expenses via RECORD_EXPENSE is disallowed; use RECORD_CANCELLATION or booking cancellation lifecycle linked to an eligible booking."
      };
    }
    const validWriteStates = ['ESTIMATE', 'LIVE_QUOTE', 'COMMITTED_BOOKING', 'SETTLED_EXPENSE', 'REFUNDED'];
    if (!validWriteStates.includes(source.state)) {
      return { validationError: `Invalid expense state '${source.state}'.` };
    }
    state = source.state as ExpenseState;
  }

  const splitRaw = source.splitConfig ?? request.metadata?.splitConfig;
  let splitConfig: PendingSplitRequest | undefined;
  if (splitRaw !== undefined) {
    if (!splitRaw || typeof splitRaw !== 'object' || Array.isArray(splitRaw)) {
      return { validationError: 'Invalid splitConfig payload: expected an object.' };
    }
    const splitObj = splitRaw as Record<string, unknown>;
    const rawMode = splitObj.splitMode;
    if (typeof rawMode !== 'string' || !VALID_SPLIT_MODES.includes(rawMode as SplitMode)) {
      return {
        validationError: `Unsupported splitMode '${String(rawMode)}'. Supported split modes are: ${VALID_SPLIT_MODES.join(', ')}.`
      };
    }
    const participants = Array.isArray(splitObj.participants)
      ? splitObj.participants.map(String)
      : [];
    const customShares = splitObj.customShares as Record<string, number> | undefined;
    splitConfig = { splitMode: rawMode as SplitMode, participants, customShares };
  }

  return {
    pending: {
      expenseId: typeof source.expenseId === 'string' ? source.expenseId : undefined,
      category,
      state,
      originalAmount: amountRaw,
      originalCurrency: rawCurrency,
      description: typeof source.description === 'string' ? source.description : request.userMessage,
      date: typeof source.date === 'string'
        ? source.date
        : request.relevantTripContext?.dateRange?.startDate ?? new Date().toISOString().slice(0, 10),
      paidByUserId: typeof source.paidByUserId === 'string' ? source.paidByUserId : request.userId,
      sourceRefId: typeof source.sourceRefId === 'string' ? source.sourceRefId : undefined,
      relatedExpenseId: typeof source.relatedExpenseId === 'string' ? source.relatedExpenseId : undefined,
      splitConfig
    }
  };
}

function buildFxKey(fromCurrency: string, toCurrency: string): string {
  return `${fromCurrency.trim().toUpperCase()}:${toCurrency.trim().toUpperCase()}`;
}

function convertItemWithFx(
  item: ExpenseItem,
  targetBaseCurrency: string,
  fxRatesMap: Record<string, FxRateResult>,
  options?: { isHistoricalLocked?: boolean }
): {
  converted: ExpenseItem;
  unconverted?: { expenseId: string; originalAmount: number; originalCurrency: string; reason: string };
} {
  const origCurr = item.originalCurrency.trim().toUpperCase();
  const baseCurr = targetBaseCurrency.trim().toUpperCase();
  const itemBaseCurr = item.baseCurrency.trim().toUpperCase();

  // Preserve historical FX conversion for finalized settled/committed/refund/cancel records
  if (
    options?.isHistoricalLocked &&
    !item.fxRateUnavailable &&
    itemBaseCurr === baseCurr &&
    typeof item.exchangeRateUsed === 'number' &&
    Number.isFinite(item.exchangeRateUsed) &&
    item.exchangeRateUsed > 0 &&
    typeof item.baseAmount === 'number' &&
    Number.isFinite(item.baseAmount)
  ) {
    return {
      converted: {
        ...item,
        originalCurrency: origCurr,
        baseCurrency: itemBaseCurr
      }
    };
  }

  if (origCurr === baseCurr) {
    return {
      converted: {
        ...item,
        originalCurrency: origCurr,
        exchangeRateUsed: 1.0,
        baseAmount: roundCurrency(item.originalAmount, baseCurr),
        baseCurrency: baseCurr,
        fxSourceType: 'SAME_CURRENCY',
        isStaleRate: false,
        fxRateUnavailable: false
      }
    };
  }

  const fx = fxRatesMap[buildFxKey(origCurr, baseCurr)];
  if (
    !fx ||
    !fx.success ||
    fx.rate === null ||
    typeof fx.rate !== 'number' ||
    !Number.isFinite(fx.rate) ||
    fx.rate <= 0
  ) {
    const safeOrigCurr = isValidCurrencyCode(origCurr) ? origCurr : undefined;
    // Never fabricate an exchange rate! Preserve original currency and flag unavailable.
    return {
      converted: {
        ...item,
        originalCurrency: origCurr,
        exchangeRateUsed: 1.0,
        baseAmount: roundCurrency(item.originalAmount, safeOrigCurr),
        baseCurrency: origCurr,
        fxRateTimestamp: fx?.rateTimestamp ?? new Date().toISOString(),
        fxSourceType: 'UNAVAILABLE',
        isStaleRate: false,
        fxRateUnavailable: true
      },
      unconverted: {
        expenseId: item.expenseId,
        originalAmount: item.originalAmount,
        originalCurrency: origCurr,
        reason: fx?.error ?? `Exchange rate ${origCurr}->${baseCurr} unavailable`
      }
    };
  }

  const convertedAmount = roundCurrency(item.originalAmount * fx.rate, baseCurr);
  if (!Number.isFinite(convertedAmount) || convertedAmount < 0) {
    const safeOrigCurr = isValidCurrencyCode(origCurr) ? origCurr : undefined;
    return {
      converted: {
        ...item,
        originalCurrency: origCurr,
        exchangeRateUsed: 1.0,
        baseAmount: roundCurrency(item.originalAmount, safeOrigCurr),
        baseCurrency: origCurr,
        fxRateTimestamp: fx.rateTimestamp,
        fxSourceType: 'UNAVAILABLE',
        isStaleRate: false,
        fxRateUnavailable: true
      },
      unconverted: {
        expenseId: item.expenseId,
        originalAmount: item.originalAmount,
        originalCurrency: origCurr,
        reason: `Converted amount overflow/invalid for ${origCurr}->${baseCurr}`
      }
    };
  }

  return {
    converted: {
      ...item,
      originalCurrency: origCurr,
      exchangeRateUsed: fx.rate,
      baseAmount: convertedAmount,
      baseCurrency: baseCurr,
      fxRateTimestamp: fx.rateTimestamp,
      fxSourceType: fx.sourceType,
      isStaleRate: fx.isStale,
      fxRateUnavailable: false
    }
  };
}

interface ReversalValidationContext {
  pendingReq: PendingExpenseRequest;
  tripId: string;
  userId: string;
  targetBase: string;
  workingPersisted: IExpense[];
  fxRatesMap: Record<string, FxRateResult>;
  authOpts: { authContext: AgentRequest['authenticatedUserContext'] };
}

function getReversalMinorTolerance(currency: string): number {
  const decimals = isValidCurrencyCode(currency) ? getCurrencyMinorUnits(currency) : 2;
  return decimals === 0 ? 0 : 0.005;
}

/**
 * Computes cancellation policy penalty and net reversible amount for a cancelled booking.
 */
function computeBookingReversibleAmount(
  booking: IBooking,
  originalAmount: number,
  currency: string
): { reversibleAmount: number; forfeitedPenalty: number } {
  const safeCurr = isValidCurrencyCode(currency) ? currency : undefined;
  const policy = booking.offerSnapshot.cancellationPolicy;
  const cancelRefMs = booking.updatedAt ? Date.parse(booking.updatedAt) : Date.now();
  const freeUntilMs = policy?.freeCancellationUntil ? Date.parse(policy.freeCancellationUntil) : undefined;
  const isWithinFreeWindow =
    freeUntilMs !== undefined && !Number.isNaN(freeUntilMs) && cancelRefMs <= freeUntilMs;

  let forfeitedPenalty = 0;
  if (!isWithinFreeWindow) {
    if (typeof policy?.penaltyAmount === 'number' && Number.isFinite(policy.penaltyAmount) && policy.penaltyAmount > 0) {
      forfeitedPenalty = Math.min(originalAmount, roundCurrency(policy.penaltyAmount, safeCurr));
    } else if (policy?.refundable === false) {
      forfeitedPenalty = originalAmount;
    }
  }

  return {
    reversibleAmount: roundCurrency(Math.max(0, originalAmount - forfeitedPenalty), safeCurr),
    forfeitedPenalty
  };
}

/**
 * Validates and builds a linked REFUNDED or CANCELLED reversal against an eligible existing
 * transaction without allowing category fallback, cross-user access, concurrency double-spend,
 * or unverified FX acceptance.
 */
async function validateAndProcessReversal(ctx: ReversalValidationContext): Promise<{
  saved?: IExpense;
  duplicateWarning?: AgentWarning;
  infoWarning?: AgentWarning;
  error?: { code: string; message: string };
  extraWarnings?: AgentWarning[];
}> {
  const { pendingReq, tripId, userId, targetBase, workingPersisted, fxRatesMap, authOpts } = ctx;
  const isCancel = pendingReq.state === 'CANCELLED';

  if (!isCancel && !pendingReq.relatedExpenseId) {
    return {
      error: {
        code: 'REFUND_TARGET_NOT_FOUND',
        message: 'Refund recording requires an explicit relatedExpenseId pointing to the original expense.'
      }
    };
  }
  if (isCancel && !pendingReq.relatedExpenseId && !pendingReq.sourceRefId) {
    return {
      error: {
        code: 'CANCELLATION_TARGET_NOT_FOUND',
        message: 'Cancellation recording requires an explicit relatedExpenseId or sourceRefId referencing the original booking transaction.'
      }
    };
  }

  let targetExp: IExpense | null = null;
  if (pendingReq.relatedExpenseId) {
    try {
      targetExp = await repositoryContainer.expenseRepository.getById(pendingReq.relatedExpenseId, authOpts);
    } catch (err) {
      if (err instanceof OwnershipError) {
        return { error: { code: 'OWNERSHIP_ACCESS_DENIED', message: err.message } };
      }
    }
    if (!targetExp || targetExp.tripId !== tripId) {
      const code = isCancel ? 'CANCELLATION_TARGET_NOT_FOUND' : 'REFUND_TARGET_NOT_FOUND';
      return {
        error: {
          code,
          message: `Referenced expense '${pendingReq.relatedExpenseId}' does not exist in trip '${tripId}'.`
        }
      };
    }
    if (
      pendingReq.sourceRefId &&
      targetExp.sourceRefId &&
      pendingReq.sourceRefId !== targetExp.sourceRefId
    ) {
      const code = isCancel ? 'CANCELLATION_TARGET_NOT_FOUND' : 'REFUND_TARGET_NOT_FOUND';
      return {
        error: {
          code,
          message: `Source reference '${pendingReq.sourceRefId}' does not match referenced expense '${targetExp.expenseId}'.`
        }
      };
    }
  } else if (pendingReq.sourceRefId) {
    // Strictly user- and trip-scoped search inside workingPersisted
    targetExp =
      workingPersisted.find(
        (e) =>
          e.tripId === tripId &&
          e.sourceRefId === pendingReq.sourceRefId &&
          e.state === 'COMMITTED_BOOKING'
      ) ?? null;

    if (!targetExp) {
      return {
        error: {
          code: 'CANCELLATION_TARGET_NOT_FOUND',
          message: `No eligible committed booking with sourceRefId '${pendingReq.sourceRefId}' exists in trip '${tripId}'.`
        }
      };
    }
  }

  if (!targetExp) {
    const code = isCancel ? 'CANCELLATION_TARGET_NOT_FOUND' : 'REFUND_TARGET_NOT_FOUND';
    return { error: { code, message: 'Referenced reversal target transaction not found.' } };
  }

  if (isCancel) {
    if (targetExp.state !== 'COMMITTED_BOOKING') {
      return {
        error: {
          code: 'CANCELLATION_TARGET_NOT_CANCELLABLE',
          message: `Cannot record cancellation against expense '${targetExp.expenseId}' in state '${targetExp.state}'. Only COMMITTED_BOOKING transactions can be cancelled.`
        }
      };
    }
  } else if (targetExp.state !== 'SETTLED_EXPENSE' && targetExp.state !== 'COMMITTED_BOOKING') {
    return {
      error: {
        code: 'REFUND_TARGET_NOT_REFUNDABLE',
        message: `Cannot refund expense '${targetExp.expenseId}' in non-refundable state '${targetExp.state}'.`
      }
    };
  }

  if (pendingReq.originalAmount <= 0) {
    return {
      error: {
        code: isCancel ? 'INVALID_CANCELLATION_AMOUNT' : 'INVALID_REFUND_AMOUNT',
        message: `${isCancel ? 'Cancellation' : 'Refund'} amount must be strictly greater than zero.`
      }
    };
  }

  const effectiveSourceRefId = pendingReq.sourceRefId ?? (isCancel ? targetExp.sourceRefId : undefined);
  const duplicateCheck = findDuplicateExpense(
    {
      ...pendingReq,
      sourceRefId: effectiveSourceRefId,
      relatedExpenseId: targetExp.expenseId
    },
    workingPersisted
  );

  // Also ensure exact duplicate cancellation targeting same committed expense is idempotent
  const exactCancelDup = isCancel
    ? workingPersisted.find(
        (e) =>
          e.state === 'CANCELLED' &&
          (e.relatedExpenseId === targetExp!.expenseId ||
            (effectiveSourceRefId !== undefined && e.sourceRefId === effectiveSourceRefId)) &&
          Math.abs(e.originalAmount - pendingReq.originalAmount) < 0.01 &&
          e.originalCurrency.toUpperCase() === pendingReq.originalCurrency.toUpperCase() &&
          e.description.trim().toLowerCase() === pendingReq.description.trim().toLowerCase()
      )
    : undefined;

  if (duplicateCheck || exactCancelDup) {
    return {
      duplicateWarning: {
        code: 'DUPLICATE_EXPENSE_PREVENTED',
        message: `Prevented duplicate ${isCancel ? 'cancellation' : 'refund'} recording for '${pendingReq.description}'.`,
        severity: 'WARNING'
      }
    };
  }

  // Gather ALL prior reversals (CANCELLED and REFUNDED) against this target to enforce single obligation ceiling
  const priorReversals = workingPersisted.filter(
    (e) =>
      (e.state === 'REFUNDED' || e.state === 'CANCELLED') &&
      (e.relatedExpenseId === targetExp!.expenseId ||
        (targetExp!.sourceRefId !== undefined && e.sourceRefId === targetExp!.sourceRefId))
  );

  const pendingCurr = pendingReq.originalCurrency.trim().toUpperCase();
  const targetOrigCurr = targetExp.originalCurrency.trim().toUpperCase();
  const requestedItem: ExpenseItem = {
    expenseId: pendingReq.expenseId ?? crypto.randomUUID(),
    category: pendingReq.category,
    state: pendingReq.state,
    originalAmount: pendingReq.originalAmount,
    originalCurrency: pendingCurr,
    exchangeRateUsed: 1.0,
    baseAmount: pendingReq.originalAmount,
    baseCurrency: pendingCurr,
    paidByUserId: pendingReq.paidByUserId ?? targetExp.paidByUserId,
    sourceRefId: effectiveSourceRefId,
    relatedExpenseId: targetExp.expenseId
  };

  const refundInBase = convertItemWithFx(requestedItem, targetBase, fxRatesMap);
  const targetInBase = convertItemWithFx(targetExp, targetBase, fxRatesMap, { isHistoricalLocked: true });

  const allPriorSameOrigCurr = priorReversals.every(
    (e) => e.originalCurrency.trim().toUpperCase() === targetOrigCurr
  );

  if (pendingCurr === targetOrigCurr && allPriorSameOrigCurr) {
    // Path A: Exact validation in target's original currency (independent of reporting FX availability)
    const priorSumOrig = priorReversals.reduce(
      (acc, e) => roundCurrency(acc + e.originalAmount, targetOrigCurr),
      0
    );
    const remainingOrig = roundCurrency(targetExp.originalAmount - priorSumOrig, targetOrigCurr);
    const tolOrig = getReversalMinorTolerance(targetOrigCurr);
    if (pendingReq.originalAmount > remainingOrig + tolOrig) {
      const code = isCancel ? 'CANCELLATION_EXCEEDS_ORIGINAL_BOOKING' : 'REFUND_EXCEEDS_ORIGINAL_EXPENSE';
      return {
        error: {
          code,
          message: `${isCancel ? 'Cancellation' : 'Refund'} amount (${pendingReq.originalAmount} ${pendingCurr}) exceeds remaining reversible balance (${Math.max(0, remainingOrig)} ${targetOrigCurr}) for expense '${targetExp.expenseId}'.`
        }
      };
    }
  } else {
    // Path B: Direct cross-currency rate pendingCurr -> targetOrigCurr if available & all priors share targetOrigCurr
    const directFx = fxRatesMap[buildFxKey(pendingCurr, targetOrigCurr)];
    const hasValidDirectFx =
      allPriorSameOrigCurr &&
      directFx !== undefined &&
      directFx.success === true &&
      typeof directFx.rate === 'number' &&
      Number.isFinite(directFx.rate) &&
      directFx.rate > 0;

    if (hasValidDirectFx) {
      const priorSumOrig = priorReversals.reduce(
        (acc, e) => roundCurrency(acc + e.originalAmount, targetOrigCurr),
        0
      );
      const remainingOrig = roundCurrency(targetExp.originalAmount - priorSumOrig, targetOrigCurr);
      const requestedInOrig = roundCurrency(pendingReq.originalAmount * directFx!.rate!, targetOrigCurr);
      const tolOrig = getReversalMinorTolerance(targetOrigCurr) * 2;
      if (requestedInOrig > remainingOrig + tolOrig) {
        const code = isCancel ? 'CANCELLATION_EXCEEDS_ORIGINAL_BOOKING' : 'REFUND_EXCEEDS_ORIGINAL_EXPENSE';
        return {
          error: {
            code,
            message: `${isCancel ? 'Cancellation' : 'Refund'} equivalent (${requestedInOrig} ${targetOrigCurr}) exceeds remaining reversible balance (${Math.max(0, remainingOrig)} ${targetOrigCurr}) for expense '${targetExp.expenseId}'.`
          }
        };
      }
    } else {
      // Path C: Common reporting baseCurrency comparison
      const priorBaseConversions = priorReversals.map((e) =>
        convertItemWithFx(e, targetBase, fxRatesMap, { isHistoricalLocked: true })
      );
      const allConvertible =
        !targetInBase.unconverted &&
        !refundInBase.unconverted &&
        priorBaseConversions.every((c) => !c.unconverted);

      if (!allConvertible) {
        // Fail closed! Never persist an unverified cross-currency reversal when FX comparison is unavailable.
        const pendingCode = isCancel ? 'CANCELLATION_PENDING_VALIDATION' : 'REFUND_PENDING_VALIDATION';
        return {
          error: {
            code: pendingCode,
            message: `[PENDING_VALIDATION] Cannot verify cross-currency ${isCancel ? 'cancellation' : 'refund'} (${pendingReq.originalAmount} ${pendingCurr}) against expense '${targetExp.expenseId}' (${targetExp.originalAmount} ${targetOrigCurr}) while FX rates are unavailable; transaction quarantined and not persisted.`
          },
          extraWarnings: [
            {
              code: 'FX_RATE_UNAVAILABLE',
              message: `FX validation unavailable for cross-currency ${isCancel ? 'cancellation' : 'refund'} ${pendingCurr}->${targetOrigCurr}/${targetBase}.`,
              severity: 'CRITICAL'
            }
          ]
        };
      }

      const priorSumBase = priorBaseConversions.reduce(
        (acc, c) => roundCurrency(acc + c.converted.baseAmount, targetBase),
        0
      );
      const remainingBase = roundCurrency(targetInBase.converted.baseAmount - priorSumBase, targetBase);
      const tolBase = getReversalMinorTolerance(targetBase) * 4;
      if (refundInBase.converted.baseAmount > remainingBase + tolBase) {
        const code = isCancel ? 'CANCELLATION_EXCEEDS_ORIGINAL_BOOKING' : 'REFUND_EXCEEDS_ORIGINAL_EXPENSE';
        return {
          error: {
            code,
            message: `${isCancel ? 'Cancellation' : 'Refund'} amount (${refundInBase.converted.baseAmount} ${targetBase}) exceeds remaining reversible balance (${Math.max(0, remainingBase)} ${targetBase}) for expense '${targetExp.expenseId}'.`
          }
        };
      }
    }
  }

  const recordToPersist = validateExpenseForPersistence({
    ...refundInBase.converted,
    splitBreakdown: isCancel ? targetExp.splitBreakdown : undefined,
    tripId,
    userId,
    description: pendingReq.description,
    date: pendingReq.date,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });

  const saved = await repositoryContainer.expenseRepository.save(recordToPersist, authOpts);
  return {
    saved,
    infoWarning: {
      code: isCancel ? 'CANCELLATION_ACCEPTED' : 'REFUND_ACCEPTED',
      message: `${isCancel ? 'Cancellation' : 'Refund'} of ${pendingReq.originalAmount} ${pendingCurr} verified and recorded against '${targetExp.expenseId}'.`,
      severity: 'INFO'
    }
  };
}

export function buildBudgetAgentGraph(deps?: Partial<BudgetGraphDependencies>) {
  const fxProvider = deps?.fxProvider ?? new MockFxRateProvider();
  const ai = deps?.aiProvider ?? geminiProvider;
  const evaluator = new RsiEvaluator(ai, 0.85);
  const rsiController = new RsiLoopController(evaluator);
  const domainValidator = new BudgetDomainValidator();

  const graph = new StateGraph(BudgetAgentStateAnnotation);

  // Node 1: Retrieve Trip, Budget Config, Preferences, and RSL Context
  graph.addNode(
    'retrieveContext',
    SharedGraphBuilder.wrapNode<BudgetAgentState>('retrieveContext', async (state) => {
      const request = state.request;
      const tripContext = request.relevantTripContext ?? {};
      // Never allow metadata to override authenticated userId or request tripId
      const userId = request.userId;
      const tripId = request.tripId ?? tripContext.tripId ?? 'trp_default_budget';
      const intent = detectBudgetIntent(request);
      const authOpts = { authContext: request.authenticatedUserContext };
      const warnings: AgentWarning[] = [];

      let trip = null;
      let accessDenied = false;
      try {
        trip = await repositoryContainer.tripRepository.getById(tripId, authOpts);
      } catch (err) {
        if (err instanceof OwnershipError) {
          accessDenied = true;
          warnings.push({
            code: 'OWNERSHIP_ACCESS_DENIED',
            message: err.message,
            severity: 'CRITICAL'
          });
        } else {
          logger.debug({ tripId }, 'Trip lookup skipped or unavailable');
        }
      }

      let budgetConfig: IBudget | null = null;
      if (!accessDenied) {
        try {
          budgetConfig = await repositoryContainer.budgetRepository.getByTripId(tripId, authOpts);
        } catch (err) {
          if (err instanceof OwnershipError) {
            accessDenied = true;
            warnings.push({
              code: 'OWNERSHIP_ACCESS_DENIED',
              message: err.message,
              severity: 'CRITICAL'
            });
          }
        }
      }

      if (accessDenied) {
        return {
          tripId,
          userId,
          intent,
          error: { code: 'OWNERSHIP_ACCESS_DENIED', message: warnings[0]?.message ?? 'Access denied' },
          warnings
        };
      }

      const hasExplicitMetaCurrency =
        request.metadata !== undefined &&
        Object.prototype.hasOwnProperty.call(request.metadata, 'baseCurrency') &&
        request.metadata.baseCurrency !== undefined;

      let baseCurrency: string;
      if (hasExplicitMetaCurrency) {
        const rawMetaCurr = request.metadata!.baseCurrency;
        if (typeof rawMetaCurr !== 'string' || !isValidCurrencyCode(rawMetaCurr)) {
          const msg = `Invalid reporting baseCurrency '${String(rawMetaCurr)}': expected a valid 3-letter ISO-4217 currency code.`;
          warnings.push({ code: 'INVALID_BASE_CURRENCY', message: msg, severity: 'CRITICAL' });
          return {
            tripId,
            userId,
            intent,
            error: { code: 'INVALID_BASE_CURRENCY', message: msg },
            warnings
          };
        }
        baseCurrency = rawMetaCurr.trim().toUpperCase();
      } else {
        const fallbackCurrCandidate =
          budgetConfig?.baseCurrency ??
          tripContext.constraints?.currency ??
          trip?.constraints?.currency ??
          request.authenticatedUserContext.preferredCurrency ??
          'INR';
        if (typeof fallbackCurrCandidate !== 'string' || !isValidCurrencyCode(fallbackCurrCandidate)) {
          const msg = `Invalid reporting baseCurrency '${String(fallbackCurrCandidate)}'.`;
          warnings.push({ code: 'INVALID_BASE_CURRENCY', message: msg, severity: 'CRITICAL' });
          return {
            tripId,
            userId,
            intent,
            error: { code: 'INVALID_BASE_CURRENCY', message: msg },
            warnings
          };
        }
        baseCurrency = fallbackCurrCandidate.trim().toUpperCase();
      }

      // Create or update budget if CREATE_BUDGET or explicit limit provided (fail closed on negative/non-finite limits)
      const metaBudgetLimit = request.metadata?.totalBudgetLimit ?? request.metadata?.budgetLimit;
      const rawMetaAllocations = request.metadata?.categoryAllocations;

      if (metaBudgetLimit !== undefined) {
        if (typeof metaBudgetLimit !== 'number' || !Number.isFinite(metaBudgetLimit) || metaBudgetLimit < 0) {
          const msg = `Invalid budget limit (${String(metaBudgetLimit)}): totalBudgetLimit must be finite and >= 0.`;
          warnings.push({ code: 'INVALID_BUDGET_LIMIT', message: msg, severity: 'CRITICAL' });
          return {
            tripId,
            userId,
            intent,
            error: { code: 'INVALID_BUDGET_LIMIT', message: msg },
            warnings
          };
        }
      }

      let metaAllocations: Record<string, number> | undefined;
      if (rawMetaAllocations !== undefined) {
        if (!rawMetaAllocations || typeof rawMetaAllocations !== 'object' || Array.isArray(rawMetaAllocations)) {
          const msg = 'Invalid categoryAllocations: expected a map of expense categories to finite amounts >= 0.';
          warnings.push({ code: 'INVALID_BUDGET_LIMIT', message: msg, severity: 'CRITICAL' });
          return {
            tripId,
            userId,
            intent,
            error: { code: 'INVALID_BUDGET_LIMIT', message: msg },
            warnings
          };
        }
        metaAllocations = {};
        for (const [cat, alloc] of Object.entries(rawMetaAllocations as Record<string, unknown>)) {
          if (!VALID_EXPENSE_CATEGORIES.has(cat)) {
            const msg = `Unsupported category allocation key '${cat}'.`;
            warnings.push({ code: 'INVALID_BUDGET_LIMIT', message: msg, severity: 'CRITICAL' });
            return {
              tripId,
              userId,
              intent,
              error: { code: 'INVALID_BUDGET_LIMIT', message: msg },
              warnings
            };
          }
          if (typeof alloc !== 'number' || !Number.isFinite(alloc) || alloc < 0) {
            const msg = `Invalid category allocation for '${cat}': ${String(alloc)} must be finite and >= 0.`;
            warnings.push({ code: 'INVALID_BUDGET_LIMIT', message: msg, severity: 'CRITICAL' });
            return {
              tripId,
              userId,
              intent,
              error: { code: 'INVALID_BUDGET_LIMIT', message: msg },
              warnings
            };
          }
          metaAllocations[cat] = roundCurrency(alloc, baseCurrency);
        }
      }

      if (
        intent === 'CREATE_BUDGET' ||
        (!budgetConfig && (typeof metaBudgetLimit === 'number' || typeof tripContext.constraints?.budgetCap === 'number'))
      ) {
        const limitValue = typeof metaBudgetLimit === 'number'
          ? metaBudgetLimit
          : tripContext.constraints?.budgetCap ?? trip?.constraints?.budgetCap ?? 0;

        if (!Number.isFinite(limitValue) || limitValue < 0) {
          const msg = `Invalid budget cap (${limitValue}): must be >= 0.`;
          warnings.push({ code: 'INVALID_BUDGET_LIMIT', message: msg, severity: 'CRITICAL' });
          return {
            tripId,
            userId,
            intent,
            error: { code: 'INVALID_BUDGET_LIMIT', message: msg },
            warnings
          };
        }

        const newOrUpdatedBudget: IBudget = {
          budgetId: budgetConfig?.budgetId ?? `bdg_${tripId}`,
          tripId,
          userId,
          baseCurrency,
          totalBudgetLimit: roundCurrency(limitValue, baseCurrency),
          categoryAllocations: metaAllocations ?? budgetConfig?.categoryAllocations ?? {},
          alertThresholds: budgetConfig?.alertThresholds ?? { warningPercent: 80, criticalPercent: 100 },
          createdAt: budgetConfig?.createdAt ?? new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };

        budgetConfig = await repositoryContainer.budgetRepository.save(newOrUpdatedBudget, authOpts);
      }

      // Compute trip duration & validate dateRange ordering
      const startDate = tripContext.dateRange?.startDate ?? trip?.dateRange?.startDate;
      const endDate = tripContext.dateRange?.endDate ?? trip?.dateRange?.endDate;
      const dateAnalysis = analyzeTripDateRange(startDate, endDate);
      if (dateAnalysis.invalidReason) {
        warnings.push({
          code: 'INVALID_DATE_RANGE',
          message: dateAnalysis.invalidReason,
          affectedField: 'relevantTripContext.dateRange',
          severity: 'WARNING'
        });
      }

      const hasExplicitElapsed =
        request.metadata !== undefined &&
        Object.prototype.hasOwnProperty.call(request.metadata, 'elapsedDays') &&
        request.metadata.elapsedDays !== undefined;
      const rawElapsed = request.metadata?.elapsedDays;
      const elapsedDays =
        typeof rawElapsed === 'number' && Number.isFinite(rawElapsed) && rawElapsed > 0
          ? rawElapsed
          : null;
      if (hasExplicitElapsed && elapsedDays === null) {
        warnings.push({
          code: 'INVALID_ELAPSED_DAYS',
          message: `Ignoring non-positive or invalid elapsedDays (${String(rawElapsed)}); falling back to full trip duration.`,
          affectedField: 'metadata.elapsedDays',
          severity: 'WARNING'
        });
      }

      // Retrieve user preferences and RSL active learning patterns
      let userPreferences: IPreference[] = [];
      let learnedPatterns: ILearningRecord[] = [];
      try {
        userPreferences = await repositoryContainer.preferenceRepository.getUserPreferences(userId, undefined, authOpts);
        learnedPatterns = await repositoryContainer.learningRepository.getActiveRecordsForUser(
          userId,
          'budget_agent',
          authOpts
        );
      } catch (err) {
        logger.debug({ userId, err }, 'Preference/learning lookup partially skipped');
      }

      for (const pref of userPreferences) {
        if (pref.source === 'LEARNED_INFERENCE') {
          warnings.push({
            code: 'INFERRED_PREFERENCE_ADVISORY',
            message: `Inferred spending preference '${pref.key}' (${String(pref.value)}, confidence: ${pref.confidence}) observed; not treated as permanent hard cap.`,
            severity: 'INFO'
          });
        }
      }
      for (const lr of learnedPatterns) {
        warnings.push({
          code: 'RSL_PATTERN_PROVENANCE',
          message: `Applied active RSL pattern '${lr.patternKey}' (${lr.scope}, provenance: ${lr.provenance.source}).`,
          severity: 'INFO'
        });
      }

      return {
        tripId,
        userId,
        intent,
        baseCurrency,
        tripDurationDays: dateAnalysis.days,
        elapsedDays,
        trip,
        budgetConfig,
        userPreferences,
        learnedPatterns,
        warnings
      };
    })
  );

  // Node 2: Retrieve Planned Itinerary Costs
  graph.addNode(
    'retrieveItineraryCosts',
    SharedGraphBuilder.wrapNode<BudgetAgentState>('retrieveItineraryCosts', async (state) => {
      if (state.error) return {};

      const authOpts = { authContext: state.request.authenticatedUserContext };
      const warnings: AgentWarning[] = [];
      const itineraries: IItinerary[] = [];

      const rawInlineItin = state.request.metadata?.itinerary;
      if (rawInlineItin !== undefined) {
        const parsedItin = ItinerarySchema.safeParse(rawInlineItin);
        if (!parsedItin.success) {
          warnings.push({
            code: 'INLINE_OWNERSHIP_REJECTED',
            message: 'Inline metadata.itinerary rejected: missing required schema/ownership fields.',
            severity: 'CRITICAL'
          });
        } else if (parsedItin.data.userId !== state.userId || parsedItin.data.tripId !== state.tripId) {
          warnings.push({
            code: 'INLINE_OWNERSHIP_REJECTED',
            message: `Cross-user/cross-trip inline itinerary rejected (itinerary belongs to user '${parsedItin.data.userId}', trip '${parsedItin.data.tripId}').`,
            severity: 'CRITICAL'
          });
        } else {
          itineraries.push(parsedItin.data);
        }
      } else {
        try {
          const latest = await repositoryContainer.itineraryRepository.getByTripId(state.tripId, authOpts);
          if (latest) itineraries.push(latest);
        } catch (err) {
          logger.debug({ tripId: state.tripId }, 'No itinerary found for budget cost estimation');
        }
      }

      const cabSurgePattern = state.learnedPatterns.find(
        (p) => p.patternKey === 'GOA_CAB_SURGE' && p.status === 'ACTIVE'
      );
      const cabMultiplier =
        cabSurgePattern &&
        typeof (cabSurgePattern.patternValue as Record<string, unknown>)?.localCabMultiplier === 'number' &&
        (state.trip?.destination?.name?.toLowerCase().includes('goa') ||
          state.request.relevantTripContext?.destination?.name?.toLowerCase().includes('goa'))
          ? Number((cabSurgePattern.patternValue as Record<string, unknown>).localCabMultiplier)
          : 1.0;

      const itineraryEstimatedItems: ExpenseItem[] = [];
      const includeItineraryEstimates = state.request.metadata?.includeItineraryEstimates !== false;

      if (includeItineraryEstimates) {
        for (const itin of itineraries) {
          for (const day of itin.days) {
            for (const leg of day.routeLegs) {
              const rawFare = roundCurrency((leg.estimatedFare.min + leg.estimatedFare.max) / 2);
              if (rawFare <= 0) continue;

              const adjustedFare = leg.mode === 'CAB' || leg.mode === 'AUTO'
                ? roundCurrency(rawFare * cabMultiplier)
                : rawFare;

              itineraryEstimatedItems.push({
                expenseId: deterministicUuid(`itin_leg:${state.tripId}:${leg.legId}`),
                category: mapBookingCategory(leg.mode),
                state: 'ESTIMATE',
                originalAmount: adjustedFare,
                originalCurrency: leg.estimatedFare.currency,
                exchangeRateUsed: 1.0,
                baseAmount: adjustedFare,
                baseCurrency: leg.estimatedFare.currency,
                description: `Planned ${leg.mode} transit: ${leg.originName} -> ${leg.destinationName}`,
                date: day.date,
                sourceRefId: leg.legId
              });
            }

            for (const act of day.activities) {
              if (act.admissionRequired && !act.isLockedBooking) {
                warnings.push({
                  code: 'MISSING_ADMISSION_ESTIMATE',
                  message: `Itinerary activity '${act.name}' requires admission, but no exact ticket price is recorded; cost is not fabricated.`,
                  affectedField: `itinerary.activities[${act.activityId}]`,
                  severity: 'INFO'
                });
              }
            }
          }
        }
      }

      return {
        itineraries,
        itineraryEstimatedItems,
        warnings
      };
    })
  );

  // Node 3: Retrieve Booking Commitments & Unconfirmed Quotes
  graph.addNode(
    'retrieveBookingCommitments',
    SharedGraphBuilder.wrapNode<BudgetAgentState>('retrieveBookingCommitments', async (state) => {
      if (state.error) return {};

      const authOpts = { authContext: state.request.authenticatedUserContext };
      const warnings: AgentWarning[] = [];
      let bookings: IBooking[] = [];

      try {
        bookings = await repositoryContainer.bookingRepository.listByTripId(state.tripId, authOpts);
      } catch (err) {
        logger.debug({ tripId: state.tripId }, 'No bookings found for trip');
      }

      const rawAdditional = state.request.metadata?.additionalBookings;
      if (rawAdditional !== undefined) {
        if (!Array.isArray(rawAdditional)) {
          warnings.push({
            code: 'INLINE_OWNERSHIP_REJECTED',
            message: 'Inline metadata.additionalBookings rejected: expected an array.',
            severity: 'CRITICAL'
          });
        } else {
          for (const candidateBkg of rawAdditional) {
            const parsed = BookingSchema.safeParse(candidateBkg);
            if (!parsed.success) {
              warnings.push({
                code: 'INLINE_OWNERSHIP_REJECTED',
                message: 'Inline booking item rejected: missing required schema/ownership metadata.',
                severity: 'CRITICAL'
              });
              continue;
            }
            if (parsed.data.userId !== state.userId || parsed.data.tripId !== state.tripId) {
              warnings.push({
                code: 'INLINE_OWNERSHIP_REJECTED',
                message: `Cross-user/cross-trip inline booking '${parsed.data.bookingId}' rejected (belongs to user '${parsed.data.userId}', trip '${parsed.data.tripId}').`,
                severity: 'CRITICAL'
              });
              continue;
            }
            bookings.push(parsed.data);
          }
        }
      }

      const bookingLedgerItems: ExpenseItem[] = [];

      for (const bkg of bookings) {
        const amount = bkg.confirmation?.totalPaid ?? bkg.offerSnapshot.totalPrice;
        const currency = bkg.confirmation?.currency ?? bkg.offerSnapshot.currency;
        const category = mapBookingCategory(bkg.segmentType);
        const dateStr = bkg.offerSnapshot.departureTime.slice(0, 10);

        if (bkg.status === 'CONFIRMED') {
          bookingLedgerItems.push({
            expenseId: deterministicUuid(`bkg_commit:${bkg.bookingId}`),
            category,
            state: 'COMMITTED_BOOKING',
            originalAmount: amount,
            originalCurrency: currency,
            exchangeRateUsed: 1.0,
            baseAmount: amount,
            baseCurrency: currency,
            paidByUserId: bkg.userId,
            description: `Confirmed ${bkg.segmentType} booking: ${bkg.providerName} (${bkg.confirmation?.pnrOrReference ?? bkg.bookingId})`,
            date: dateStr,
            sourceRefId: bkg.bookingId
          });
        } else if (bkg.status === 'CANCELLED') {
          bookingLedgerItems.push({
            expenseId: deterministicUuid(`bkg_cancel:${bkg.bookingId}`),
            category,
            state: 'CANCELLED',
            originalAmount: amount,
            originalCurrency: currency,
            exchangeRateUsed: 1.0,
            baseAmount: amount,
            baseCurrency: currency,
            paidByUserId: bkg.userId,
            description: `Cancelled ${bkg.segmentType} booking: ${bkg.providerName} (${bkg.bookingId})`,
            date: dateStr,
            sourceRefId: bkg.bookingId
          });
        } else if (
          bkg.status === 'HOLD_RESERVED' ||
          bkg.status === 'REQUIRES_APPROVAL' ||
          bkg.status === 'INITIATED' ||
          bkg.status === 'PENDING_CONFIRMATION' ||
          bkg.status === 'RECONCILING'
        ) {
          bookingLedgerItems.push({
            expenseId: deterministicUuid(`bkg_quote:${bkg.bookingId}`),
            category,
            state: 'LIVE_QUOTE',
            originalAmount: amount,
            originalCurrency: currency,
            exchangeRateUsed: 1.0,
            baseAmount: amount,
            baseCurrency: currency,
            description: `Unconfirmed ${bkg.status} quote: ${bkg.providerName} (${bkg.bookingId})`,
            date: dateStr,
            sourceRefId: bkg.bookingId
          });

          if (bkg.status === 'RECONCILING') {
            warnings.push({
              code: 'BOOKING_RECONCILING_EXCLUDED_FROM_COMMITTED',
              message: `Booking '${bkg.bookingId}' is in RECONCILING state; treated as LIVE_QUOTE and excluded from committed spend until verified.`,
              severity: 'WARNING'
            });
          }
        }
      }

      return {
        bookings,
        bookingLedgerItems,
        warnings
      };
    })
  );

  // Node 4: Retrieve Recorded Expenses & Validate Write Request Inputs
  graph.addNode(
    'retrieveRecordedExpenses',
    SharedGraphBuilder.wrapNode<BudgetAgentState>('retrieveRecordedExpenses', async (state) => {
      if (state.error) return {};

      const validationCheck = validateAndExtractPendingExpense(
        state.request,
        state.intent,
        state.baseCurrency,
        state.tripId
      );

      if (validationCheck.validationError) {
        return {
          error: {
            code: 'INVALID_EXPENSE_INPUT',
            message: validationCheck.validationError
          },
          warnings: [
            {
              code: 'INVALID_EXPENSE_INPUT',
              message: validationCheck.validationError,
              severity: 'CRITICAL'
            }
          ]
        };
      }

      const authOpts = { authContext: state.request.authenticatedUserContext };
      const persistedExpenses = await repositoryContainer.expenseRepository.listByTripId(state.tripId, authOpts);

      return {
        persistedExpenses
      };
    })
  );

  // Node 5: Fetch FX Rates
  graph.addNode(
    'fetchFxRates',
    SharedGraphBuilder.wrapNode<BudgetAgentState>('fetchFxRates', async (state) => {
      if (state.error) return {};

      const targetBase = state.baseCurrency;
      const currencies = new Set<string>();

      for (const e of state.persistedExpenses) {
        // Historical locked records in matching baseCurrency do not require re-fetching FX
        const isLockedHistorical =
          (e.state === 'SETTLED_EXPENSE' ||
            e.state === 'COMMITTED_BOOKING' ||
            e.state === 'REFUNDED' ||
            e.state === 'CANCELLED') &&
          !e.fxRateUnavailable &&
          e.baseCurrency.toUpperCase() === targetBase;
        if (!isLockedHistorical) {
          currencies.add(e.originalCurrency.toUpperCase());
        }
      }
      for (const b of state.bookingLedgerItems) currencies.add(b.originalCurrency.toUpperCase());
      for (const i of state.itineraryEstimatedItems) currencies.add(i.originalCurrency.toUpperCase());

      const { pending } = validateAndExtractPendingExpense(state.request, state.intent, targetBase, state.tripId);
      if (pending) {
        currencies.add(pending.originalCurrency.toUpperCase());
      }

      const fxRatesMap: Record<string, FxRateResult> = {};
      const sources: SourceReference[] = [];
      const warnings: AgentWarning[] = [];

      const safeFetchPair = async (fromCurr: string, toCurr: string): Promise<FxRateResult> => {
        const key = buildFxKey(fromCurr, toCurr);
        if (fxRatesMap[key]) return fxRatesMap[key]!;

        if (fromCurr === toCurr) {
          const sameRes: FxRateResult = {
            success: true,
            fromCurrency: fromCurr,
            toCurrency: toCurr,
            rate: 1.0,
            rateTimestamp: new Date().toISOString(),
            isStale: false,
            provider: 'internal_currency_identity',
            sourceType: 'SAME_CURRENCY'
          };
          fxRatesMap[key] = sameRes;
          return sameRes;
        }

        let res: FxRateResult;
        try {
          res = await fxProvider.getExchangeRate(fromCurr, toCurr);
        } catch (err) {
          res = {
            success: false,
            fromCurrency: fromCurr,
            toCurrency: toCurr,
            rate: null,
            rateTimestamp: new Date().toISOString(),
            isStale: false,
            provider: fxProvider.providerId,
            sourceType: 'UNAVAILABLE',
            error: (err as Error).message
          };
        }

        // Normalize malformed provider responses (NaN, Infinity, <= 0, invalid types) as unavailable
        const hasValidRate =
          res &&
          res.success === true &&
          typeof res.rate === 'number' &&
          Number.isFinite(res.rate) &&
          res.rate > 0;

        const safeRes: FxRateResult = hasValidRate
          ? res
          : {
              success: false,
              fromCurrency: fromCurr,
              toCurrency: toCurr,
              rate: null,
              rateTimestamp: res?.rateTimestamp ?? new Date().toISOString(),
              isStale: false,
              provider: res?.provider ?? fxProvider.providerId,
              sourceType: 'UNAVAILABLE',
              error: res?.error ?? `Invalid or unavailable exchange rate (${String(res?.rate)}) for ${fromCurr}->${toCurr}`
            };

        fxRatesMap[key] = safeRes;
        return safeRes;
      };

      for (const curr of currencies) {
        const safeRes = await safeFetchPair(curr, targetBase);
        if (curr === targetBase) {
          continue;
        }

        // Only emit factual provenance (never stamp UNAVAILABLE/SAME_CURRENCY as DATABASE_CACHE)
        if (safeRes.success) {
          const validSourceType =
            safeRes.sourceType === 'SAME_CURRENCY' || safeRes.sourceType === 'UNAVAILABLE'
              ? 'SIMULATED_MOCK'
              : safeRes.sourceType;

          sources.push({
            provider: safeRes.provider,
            sourceType: validSourceType,
            retrievedAt: safeRes.rateTimestamp,
            freshnessSeconds: safeRes.isStale ? 259200 : 0,
            confidence: safeRes.isStale ? 0.7 : 1.0
          });
        }

        if (!safeRes.success || safeRes.rate === null) {
          warnings.push({
            code: 'FX_RATE_UNAVAILABLE',
            message: `Exchange rate unavailable for ${curr} -> ${targetBase}; original amount preserved without fabricated conversion.`,
            severity: 'CRITICAL'
          });
        } else if (safeRes.isStale) {
          warnings.push({
            code: 'FX_RATE_STALE',
            message: `Using stale cached FX rate for ${curr} -> ${targetBase} (retrieved ${safeRes.rateTimestamp}).`,
            severity: 'WARNING'
          });
        } else if (safeRes.sourceType === 'SIMULATED_MOCK') {
          warnings.push({
            code: 'FX_RATE_SIMULATED',
            message: `Applied simulated FX benchmark rate 1 ${curr} = ${safeRes.rate} ${targetBase}.`,
            severity: 'INFO'
          });
        }
      }

      // Also fetch direct cross-currency pair pendingCurr -> targetOrigCurr when reversing a foreign-currency target
      if (pending && (pending.state === 'REFUNDED' || pending.state === 'CANCELLED') && pending.relatedExpenseId) {
        const targetMatch = state.persistedExpenses.find((e) => e.expenseId === pending.relatedExpenseId);
        if (targetMatch) {
          const pCurr = pending.originalCurrency.toUpperCase();
          const tOrigCurr = targetMatch.originalCurrency.toUpperCase();
          if (pCurr !== tOrigCurr && tOrigCurr !== targetBase) {
            await safeFetchPair(pCurr, tOrigCurr);
          }
        }
      }

      return {
        fxRatesMap,
        sources,
        warnings
      };
    })
  );

  // Node 6 & 7: Normalize Financial Data and Reconcile Expense Ledger
  graph.addNode(
    'normalizeAndReconcileLedger',
    SharedGraphBuilder.wrapNode<BudgetAgentState>('normalizeAndReconcileLedger', async (state) => {
      if (state.error) return {};

      const authOpts = { authContext: state.request.authenticatedUserContext };
      const targetBase = state.baseCurrency;
      const warnings: AgentWarning[] = [];

      const { pending: pendingReq, validationError } = validateAndExtractPendingExpense(
        state.request,
        state.intent,
        targetBase,
        state.tripId
      );

      if (validationError) {
        warnings.push({
          code: 'INVALID_EXPENSE_INPUT',
          message: validationError,
          severity: 'CRITICAL'
        });
        return {
          error: { code: 'INVALID_EXPENSE_INPUT', message: validationError },
          warnings
        };
      }

      // Acquire exclusive in-process per-trip mutex to prevent concurrent TOCTOU write races
      const releaseTripLock = await budgetWriteCoordinator.acquireTripLock(state.tripId);
      let reservationHeld = false;

      try {
        // Re-read authoritative persisted ledger inside the lock (never trust stale pre-lock snapshots)
        const workingPersisted = await repositoryContainer.expenseRepository.listByTripId(state.tripId, authOpts);
        const existingPersistedIds = new Set(workingPersisted.map((e) => e.expenseId));

        // 1. Reconcile Confirmed Bookings & Cancellations with strict 1:1 matching first
        // so subsequent refund/cancellation writes see up-to-date booking commitment & cancellation state.
        const matchedExpenseIds = new Set<string>();
        for (const bkg of state.bookings) {
          const matchedCommit = findMatchingBookingExpense(bkg, workingPersisted, matchedExpenseIds);
          if (matchedCommit) {
            matchedExpenseIds.add(matchedCommit.expenseId);
          }

          if (bkg.status === 'CONFIRMED') {
            if (!matchedCommit) {
              const bookingItem = state.bookingLedgerItems.find(
                (b) => b.sourceRefId === bkg.bookingId && b.state === 'COMMITTED_BOOKING'
              );
              if (bookingItem) {
                const conv = convertItemWithFx(bookingItem, targetBase, state.fxRatesMap);
                const record = validateExpenseForPersistence({
                  ...conv.converted,
                  tripId: state.tripId,
                  userId: state.userId,
                  description: bookingItem.description ?? `Confirmed ${bkg.providerName} booking`,
                  date: bookingItem.date ?? new Date().toISOString().slice(0, 10),
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString()
                });
                const saved = await repositoryContainer.expenseRepository.save(record, authOpts);
                workingPersisted.push(saved);
                matchedExpenseIds.add(saved.expenseId);
              }
            }
          } else if (bkg.status === 'CANCELLED') {
            const alreadyCancelled = workingPersisted.some(
              (e) =>
                e.state === 'CANCELLED' &&
                (e.sourceRefId === bkg.bookingId || (matchedCommit && e.relatedExpenseId === matchedCommit.expenseId))
            );

            if (!alreadyCancelled) {
              const cancelBookingItem = state.bookingLedgerItems.find(
                (b) => b.sourceRefId === bkg.bookingId && b.state === 'CANCELLED'
              );
              if (cancelBookingItem) {
                const baseAmountToReverse = matchedCommit ? matchedCommit.originalAmount : cancelBookingItem.originalAmount;
                const currencyToReverse = matchedCommit ? matchedCommit.originalCurrency : cancelBookingItem.originalCurrency;
                const { reversibleAmount, forfeitedPenalty } = computeBookingReversibleAmount(
                  bkg,
                  baseAmountToReverse,
                  currencyToReverse
                );

                // Subtract any supplier refunds already recorded against matchedCommit so combined reversals <= eligible amount
                const priorReversalsOrig = matchedCommit
                  ? workingPersisted
                      .filter(
                        (e) =>
                          (e.state === 'REFUNDED' || e.state === 'CANCELLED') &&
                          (e.relatedExpenseId === matchedCommit.expenseId ||
                            e.sourceRefId === bkg.bookingId) &&
                          e.originalCurrency.toUpperCase() === currencyToReverse.toUpperCase()
                      )
                      .reduce(
                        (acc, e) => roundCurrency(acc + e.originalAmount, isValidCurrencyCode(currencyToReverse) ? currencyToReverse : undefined),
                        0
                      )
                  : 0;

                const finalReversalAmount = roundCurrency(
                  Math.max(0, reversibleAmount - priorReversalsOrig),
                  isValidCurrencyCode(currencyToReverse) ? currencyToReverse : undefined
                );

                if (forfeitedPenalty > 0) {
                  warnings.push({
                    code: 'CANCELLATION_PENALTY_APPLIED',
                    message: `Booking '${bkg.bookingId}' cancelled with supplier penalty of ${forfeitedPenalty} ${currencyToReverse}; reversible amount adjusted to ${finalReversalAmount} ${currencyToReverse}.`,
                    severity: 'INFO'
                  });
                }

                const conv = convertItemWithFx(
                  {
                    ...cancelBookingItem,
                    originalAmount: finalReversalAmount,
                    originalCurrency: currencyToReverse,
                    relatedExpenseId: matchedCommit?.expenseId,
                    splitBreakdown: matchedCommit?.splitBreakdown
                  },
                  targetBase,
                  state.fxRatesMap
                );

                const reversalRecord = validateExpenseForPersistence({
                  ...conv.converted,
                  tripId: state.tripId,
                  userId: state.userId,
                  description: cancelBookingItem.description ?? `Cancelled booking ${bkg.bookingId}`,
                  date: cancelBookingItem.date ?? new Date().toISOString().slice(0, 10),
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString()
                });
                const saved = await repositoryContainer.expenseRepository.save(reversalRecord, authOpts);
                workingPersisted.push(saved);
              }
            }
          }
        }

        // 2. Handle newly requested expense, planned item, split, refund, or cancellation mutation
        if (pendingReq) {
          const reservation = budgetWriteCoordinator.tryReserveRequest(
            state.request.requestId,
            existingPersistedIds
          );

          if (!reservation.reserved) {
            warnings.push({
              code: 'DUPLICATE_EXPENSE_PREVENTED',
              message: `Prevented duplicate write execution for requestId '${state.request.requestId}'.`,
              severity: 'WARNING'
            });
          } else {
            reservationHeld = true;

            if (pendingReq.state === 'REFUNDED' || pendingReq.state === 'CANCELLED') {
              const reversalOutcome = await validateAndProcessReversal({
                pendingReq,
                tripId: state.tripId,
                userId: state.userId,
                targetBase,
                workingPersisted,
                fxRatesMap: state.fxRatesMap,
                authOpts
              });

              if (reversalOutcome.extraWarnings) {
                warnings.push(...reversalOutcome.extraWarnings);
              }
              if (reversalOutcome.error) {
                warnings.push({
                  code: reversalOutcome.error.code,
                  message: reversalOutcome.error.message,
                  severity: 'CRITICAL'
                });
                return {
                  error: reversalOutcome.error,
                  warnings
                };
              }
              if (reversalOutcome.duplicateWarning) {
                warnings.push(reversalOutcome.duplicateWarning);
              } else if (reversalOutcome.saved) {
                workingPersisted.push(reversalOutcome.saved);
                budgetWriteCoordinator.commitRequest(
                  state.request.requestId,
                  state.tripId,
                  reversalOutcome.saved.expenseId
                );
                reservationHeld = false;
                if (reversalOutcome.infoWarning) {
                  warnings.push(reversalOutcome.infoWarning);
                }
              }
            } else {
              const duplicate = findDuplicateExpense(pendingReq, workingPersisted);
              if (duplicate) {
                warnings.push({
                  code: 'DUPLICATE_EXPENSE_PREVENTED',
                  message: `Prevented duplicate expense recording for '${pendingReq.description}' (${pendingReq.originalAmount} ${pendingReq.originalCurrency}).`,
                  severity: 'WARNING'
                });
              } else {
                const baseItem: ExpenseItem = {
                  expenseId: pendingReq.expenseId ?? crypto.randomUUID(),
                  category: pendingReq.category,
                  state: pendingReq.state,
                  originalAmount: pendingReq.originalAmount,
                  originalCurrency: pendingReq.originalCurrency,
                  exchangeRateUsed: 1.0,
                  baseAmount: pendingReq.originalAmount,
                  baseCurrency: pendingReq.originalCurrency,
                  paidByUserId: pendingReq.paidByUserId,
                  description: pendingReq.description,
                  date: pendingReq.date,
                  sourceRefId: pendingReq.sourceRefId,
                  relatedExpenseId: pendingReq.relatedExpenseId
                };

                const convResult = convertItemWithFx(baseItem, targetBase, state.fxRatesMap);

                let splitBreakdown: Record<string, number> | undefined;
                if (pendingReq.splitConfig) {
                  const splitRes = computeSplitShares({
                    totalBaseAmount: convResult.converted.baseAmount,
                    participantIds: pendingReq.splitConfig.participants,
                    splitMode: pendingReq.splitConfig.splitMode,
                    customShares: pendingReq.splitConfig.customShares,
                    currency: convResult.converted.baseCurrency
                  });

                  if (splitRes.error) {
                    warnings.push({
                      code: 'INVALID_SPLIT_SHARES',
                      message: splitRes.error,
                      severity: 'CRITICAL'
                    });
                    return {
                      error: { code: 'INVALID_SPLIT_SHARES', message: splitRes.error },
                      warnings
                    };
                  }
                  splitBreakdown = splitRes.splitBreakdown;
                }

                const newRecord = validateExpenseForPersistence({
                  ...convResult.converted,
                  splitBreakdown,
                  tripId: state.tripId,
                  userId: state.userId,
                  description: pendingReq.description,
                  date: pendingReq.date,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString()
                });

                const saved = await repositoryContainer.expenseRepository.save(newRecord, authOpts);
                workingPersisted.push(saved);
                budgetWriteCoordinator.commitRequest(
                  state.request.requestId,
                  state.tripId,
                  saved.expenseId
                );
                reservationHeld = false;
              }
            }
          }
        }

        // 3. Build final normalizedLedger preserving locked historical FX rates
        const normalizedLedger: ExpenseItem[] = [];
        const seenIds = new Set<string>();
        const seenUnconvertedIds = new Set<string>();
        const unconvertedItems: Array<{
          expenseId: string;
          originalAmount: number;
          originalCurrency: string;
          reason: string;
        }> = [];

        const recordUnconverted = (u?: { expenseId: string; originalAmount: number; originalCurrency: string; reason: string }) => {
          if (u && !seenUnconvertedIds.has(u.expenseId)) {
            seenUnconvertedIds.add(u.expenseId);
            unconvertedItems.push(u);
          }
        };

        for (const exp of workingPersisted) {
          const isFinalizedHistorical =
            exp.state === 'SETTLED_EXPENSE' ||
            exp.state === 'COMMITTED_BOOKING' ||
            exp.state === 'REFUNDED' ||
            exp.state === 'CANCELLED';

          const conv = convertItemWithFx(exp, targetBase, state.fxRatesMap, {
            isHistoricalLocked: isFinalizedHistorical
          });
          recordUnconverted(conv.unconverted);

          // Scale pre-existing splitBreakdown cleanly for any participant count using exact currency minor-unit allocation
          let normalizedSplit = conv.converted.splitBreakdown;
          if (
            normalizedSplit &&
            !conv.unconverted &&
            exp.baseCurrency.toUpperCase() !== conv.converted.baseCurrency.toUpperCase()
          ) {
            normalizedSplit = scaleSplitBreakdownToAmount(
              normalizedSplit,
              conv.converted.baseAmount,
              conv.converted.baseCurrency
            );
          }

          const finalItem: ExpenseItem = {
            ...conv.converted,
            splitBreakdown: normalizedSplit
          };
          if (!seenIds.has(finalItem.expenseId)) {
            seenIds.add(finalItem.expenseId);
            normalizedLedger.push(finalItem);
          }
        }

        // Append unconfirmed quotes (LIVE_QUOTE) in-memory only
        for (const quoteItem of state.bookingLedgerItems) {
          if (quoteItem.state !== 'LIVE_QUOTE') continue;
          const conv = convertItemWithFx(quoteItem, targetBase, state.fxRatesMap);
          recordUnconverted(conv.unconverted);
          if (!seenIds.has(conv.converted.expenseId)) {
            seenIds.add(conv.converted.expenseId);
            normalizedLedger.push(conv.converted);
          }
        }

        // Append unmatched itinerary planned estimates (ESTIMATE)
        for (const estItem of state.itineraryEstimatedItems) {
          const coveredByPersisted = workingPersisted.some(
            (e) => e.sourceRefId && estItem.sourceRefId && e.sourceRefId === estItem.sourceRefId
          );
          if (coveredByPersisted || seenIds.has(estItem.expenseId)) continue;

          const conv = convertItemWithFx(estItem, targetBase, state.fxRatesMap);
          recordUnconverted(conv.unconverted);
          seenIds.add(conv.converted.expenseId);
          normalizedLedger.push(conv.converted);
        }

        return {
          persistedExpenses: workingPersisted,
          normalizedLedger,
          unconvertedItems,
          warnings
        };
      } finally {
        if (reservationHeld) {
          budgetWriteCoordinator.releaseRequestReservation(state.request.requestId);
        }
        releaseTripLock();
      }
    })
  );

  // Node 8: Calculate Budget Metrics, Forecasts, Group Balances, and Alerts
  graph.addNode(
    'calculateMetricsAndAlerts',
    SharedGraphBuilder.wrapNode<BudgetAgentState>('calculateMetricsAndAlerts', async (state) => {
      if (state.error) return {};

      const fallbackCap =
        state.request.relevantTripContext?.constraints?.budgetCap ??
        state.trip?.constraints?.budgetCap ??
        0;

      const { result, warnings } = buildBudgetMetricsAndResult({
        tripId: state.tripId,
        baseCurrency: state.baseCurrency,
        budgetConfig: state.budgetConfig,
        fallbackBudgetCap: fallbackCap,
        ledger: state.normalizedLedger,
        tripDurationDays: state.tripDurationDays,
        elapsedDays: state.elapsedDays,
        unconvertedItems: state.unconvertedItems
      });

      return {
        budgetResult: result,
        candidateResult: result as unknown as Record<string, unknown>,
        warnings
      };
    })
  );

  // Node 9a: RSI Evaluation Node
  graph.addNode(
    'rsiEvaluation',
    SharedGraphBuilder.wrapNode<BudgetAgentState>('rsiEvaluation', async (state) => {
      if (state.error) {
        return {
          rsiDecision: 'TERMINATE_SUCCESS',
          isTerminated: true
        };
      }

      const decisionResult = await rsiController.evaluateIteration<BudgetAgentResult>(
        'budget_agent',
        state,
        [domainValidator]
      );

      return {
        ...decisionResult.nextState,
        rsiDecision: decisionResult.decision,
        iterationCount: state.iterationCount + 1
      };
    })
  );

  // Node 9b: RSI Refinement Node (Recomputes ALL derived summaries consistently; never mutates transactions)
  graph.addNode(
    'refineCandidate',
    SharedGraphBuilder.wrapNode<BudgetAgentState>('refineCandidate', async (state) => {
      const prev = state.candidateResult as BudgetAgentResult;
      const ledger = prev.ledger ?? [];

      const { result: refined, warnings } = buildBudgetMetricsAndResult({
        tripId: state.tripId,
        baseCurrency: prev.baseCurrency,
        budgetConfig: state.budgetConfig,
        fallbackBudgetCap: prev.budgetLimit,
        ledger,
        tripDurationDays: state.tripDurationDays,
        elapsedDays: state.elapsedDays,
        unconvertedItems: prev.unconvertedItems ?? state.unconvertedItems
      });

      return {
        budgetResult: refined,
        candidateResult: refined as unknown as Record<string, unknown>,
        warnings
      };
    })
  );

  // Node 10: Format Response Node
  graph.addNode(
    'formatResponse',
    SharedGraphBuilder.wrapNode<BudgetAgentState>('formatResponse', async (state) => {
      const request = state.request;
      const now = new Date().toISOString();
      const elapsedMs = Math.max(0, Date.now() - (state.startedAtMs || Date.now()));

      if (state.error) {
        const emptyResult: BudgetAgentResult = {
          tripId: state.tripId,
          baseCurrency: state.baseCurrency,
          budgetLimit: 0,
          totalEstimatedSpend: 0,
          totalQuotedSpend: 0,
          totalCommittedSpend: 0,
          totalSettledSpend: 0,
          totalRefundedAmount: 0,
          totalCancelledAmount: 0,
          remainingUncommittedBudget: 0,
          dailyAverageBurn: 0,
          projectedTotalSpend: 0,
          projectedOverspend: 0,
          categoryBreakdown: {},
          ledger: [],
          thresholdAlerts: []
        };

        const failedResp: AgentResponse<BudgetAgentResult> = {
          requestId: request.requestId,
          agent: 'budget_agent',
          agentVersion: '1.0.0',
          status: 'failed',
          structuredResult: emptyResult,
          naturalLanguageResponse: `Budget calculation halted: ${state.error.message}`,
          warnings: state.warnings,
          sources: state.sources,
          timestamps: { receivedAt: now, processedAt: now, completedAt: now },
          schemaVersion: '2.0',
          trace: {
            traceId: request.requestId,
            spanId: crypto.randomUUID(),
            executionDurationMs: elapsedMs,
            rsiIterations: state.iterationCount
          }
        };

        return { finalResponse: failedResp, naturalLanguageResponse: failedResp.naturalLanguageResponse };
      }

      // Retain the highest-scoring validated candidate recorded by the RSI loop controller
      const hasBestCandidate =
        state.bestCandidateResult !== undefined &&
        state.bestCandidateResult !== null &&
        Object.keys(state.bestCandidateResult).length > 0 &&
        typeof (state.bestCandidateResult as BudgetAgentResult).tripId === 'string';
      const result = hasBestCandidate
        ? (state.bestCandidateResult as BudgetAgentResult)
        : (state.candidateResult as BudgetAgentResult);
      const hasIncompleteFx = state.unconvertedItems.length > 0;
      const hasStaleFx =
        Object.values(state.fxRatesMap).some((r) => r.success && r.isStale) ||
        result.ledger.some((i) => i.isStaleRate === true);

      let executionStatus: ExecutionStatus = 'success';
      if (hasIncompleteFx || hasStaleFx || state.warnings.some((w) => w.severity === 'CRITICAL')) {
        executionStatus = 'partial';
      }

      const nlLines = [
        `### 💰 Trip Budget Summary (${result.tripId})`,
        `- **Budget Limit:** ${result.budgetLimit} ${result.baseCurrency}`,
        `- **Committed Bookings:** ${result.totalCommittedSpend} ${result.baseCurrency}`,
        `- **Settled Actuals:** ${result.totalSettledSpend} ${result.baseCurrency}`,
        `- **Planned Estimates:** ${result.totalEstimatedSpend} ${result.baseCurrency}`,
        `- **Unconfirmed Quotes:** ${result.totalQuotedSpend} ${result.baseCurrency}`,
        `- **Remaining Budget:** ${result.remainingUncommittedBudget} ${result.baseCurrency}`,
        `- **Daily Average Burn:** ${result.dailyAverageBurn} ${result.baseCurrency}/day`,
        `- **Projected Total Spend:** ${result.projectedTotalSpend} ${result.baseCurrency}`
      ];

      if (result.totalRefundedAmount > 0 || result.totalCancelledAmount > 0) {
        nlLines.push(
          `- **Refunded / Cancelled Reversals:** ${result.totalRefundedAmount} refunded, ${result.totalCancelledAmount} cancelled (${result.baseCurrency})`
        );
      }

      if (result.thresholdAlerts.length > 0) {
        nlLines.push('', '**Alerts:**', ...result.thresholdAlerts.map((a) => `- [${a.level}] ${a.message}`));
      }

      if (result.groupBalances && result.groupBalances.length > 0) {
        nlLines.push(
          '',
          '**Group Settlements:**',
          ...result.groupBalances.map((g) => `- ${g.fromUserId} owes ${g.toUserId}: ${g.amount} ${g.currency}`)
        );
      }

      const naturalLanguageResponse = nlLines.join('\n');

      const response: AgentResponse<BudgetAgentResult> = {
        requestId: request.requestId,
        agent: 'budget_agent',
        agentVersion: '1.0.0',
        status: executionStatus,
        structuredResult: result,
        naturalLanguageResponse,
        warnings: state.warnings,
        sources: state.sources,
        timestamps: { receivedAt: now, processedAt: now, completedAt: now },
        schemaVersion: '2.0',
        trace: {
          traceId: request.requestId,
          spanId: crypto.randomUUID(),
          executionDurationMs: elapsedMs,
          rsiIterations: state.iterationCount
        }
      };

      return { finalResponse: response, naturalLanguageResponse };
    })
  );

  // Graph Edges
  (graph as any).addEdge(START, 'retrieveContext');
  (graph as any).addEdge('retrieveContext', 'retrieveItineraryCosts');
  (graph as any).addEdge('retrieveItineraryCosts', 'retrieveBookingCommitments');
  (graph as any).addEdge('retrieveBookingCommitments', 'retrieveRecordedExpenses');
  (graph as any).addEdge('retrieveRecordedExpenses', 'fetchFxRates');
  (graph as any).addEdge('fetchFxRates', 'normalizeAndReconcileLedger');
  (graph as any).addEdge('normalizeAndReconcileLedger', 'calculateMetricsAndAlerts');
  (graph as any).addEdge('calculateMetricsAndAlerts', 'rsiEvaluation');

  (graph as any).addConditionalEdges('rsiEvaluation', (state: BudgetAgentState) => {
    if (state.rsiDecision === 'REFINE' && state.iterationCount < state.maxIterations) {
      return 'refineCandidate';
    }
    return 'formatResponse';
  });

  (graph as any).addEdge('refineCandidate', 'rsiEvaluation');
  (graph as any).addEdge('formatResponse', END);

  return SharedGraphBuilder.compileGraph<BudgetAgentState>(graph as any);
}

function validateExpenseForPersistence(raw: IExpense): IExpense {
  return ExpenseSchema.parse(raw);
}
