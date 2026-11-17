import { DomainValidator } from '../../runtime/rsi/rsi-evaluator.js';
import { IDeficiency } from '../../data/models/rsi-evaluation.types.js';
import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';
import { BudgetAgentResult } from '../../shared/contracts/domain-payloads.schema.js';
import { repositoryContainer } from '../../data/container/container.js';
import {
  roundCurrency,
  isValidCurrencyCode,
  getCurrencyMinorUnits,
  computeTripDurationDays,
  computeLedgerRollups,
  computeCategoryBreakdown,
  computeBudgetForecasts,
  computeGroupBalances
} from './budget.helpers.js';

export class BudgetDomainValidator implements DomainValidator<BudgetAgentResult> {
  public readonly validatorName = 'BudgetDomainValidator';

  public async validate(
    candidate: BudgetAgentResult,
    request: AgentRequest
  ): Promise<IDeficiency[]> {
    const deficiencies: IDeficiency[] = [];

    if (!candidate || !Array.isArray(candidate.ledger)) {
      deficiencies.push({
        category: 'FACTUAL',
        description: 'Budget result is missing a valid expense ledger array.',
        fieldPath: 'ledger',
        severity: 'BLOCKING'
      });
      return deficiencies;
    }

    const baseCurrency = candidate.baseCurrency;
    const validBaseCurr = isValidCurrencyCode(baseCurrency);
    if (!validBaseCurr) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: `Invalid reporting baseCurrency '${String(baseCurrency)}' in budget result.`,
        fieldPath: 'baseCurrency',
        severity: 'BLOCKING'
      });
      return deficiencies;
    }

    const seenExpenseIds = new Set<string>();
    const seenCommittedSourceRefs = new Set<string>();

    for (let i = 0; i < candidate.ledger.length; i++) {
      const item = candidate.ledger[i]!;

      // 1. Unique expenseId check
      if (seenExpenseIds.has(item.expenseId)) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `Duplicate expenseId '${item.expenseId}' detected in ledger.`,
          fieldPath: `ledger[${i}].expenseId`,
          severity: 'BLOCKING'
        });
      } else {
        seenExpenseIds.add(item.expenseId);
      }

      // 2. Duplicate confirmed booking commitment check
      if (item.sourceRefId && item.state === 'COMMITTED_BOOKING') {
        if (seenCommittedSourceRefs.has(item.sourceRefId)) {
          deficiencies.push({
            category: 'LOGICAL',
            description: `Duplicate committed booking reference '${item.sourceRefId}' detected in ledger.`,
            fieldPath: `ledger[${i}].sourceRefId`,
            severity: 'BLOCKING'
          });
        } else {
          seenCommittedSourceRefs.add(item.sourceRefId);
        }
      }

      // 3. Currency conversion arithmetic verification
      if (!item.fxRateUnavailable && item.baseCurrency === baseCurrency) {
        const expectedBase = roundCurrency(item.originalAmount * item.exchangeRateUsed, baseCurrency);
        if (Math.abs(expectedBase - item.baseAmount) > 0.05) {
          deficiencies.push({
            category: 'LOGICAL',
            description: `FX arithmetic mismatch for item '${item.expenseId}': ${item.originalAmount} * ${item.exchangeRateUsed} = ${expectedBase}, but baseAmount is ${item.baseAmount}.`,
            fieldPath: `ledger[${i}].baseAmount`,
            severity: 'BLOCKING'
          });
        }
      } else if (item.baseCurrency !== baseCurrency && !item.fxRateUnavailable) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Item '${item.expenseId}' has currency '${item.baseCurrency}' differing from budget baseCurrency '${baseCurrency}' without fxRateUnavailable flag.`,
          fieldPath: `ledger[${i}].baseCurrency`,
          severity: 'BLOCKING'
        });
      }

      // 4. Group expense split reconciliation (including zero-decimal precision check)
      if (item.splitBreakdown && Object.keys(item.splitBreakdown).length > 0) {
        const splitCurr = item.fxRateUnavailable && isValidCurrencyCode(item.baseCurrency)
          ? item.baseCurrency
          : baseCurrency;
        const splitDecimals = getCurrencyMinorUnits(splitCurr);
        let splitSum = 0;
        let hasInvalidShare = false;
        for (const [uid, share] of Object.entries(item.splitBreakdown)) {
          if (typeof share !== 'number' || !Number.isFinite(share) || share < 0) {
            hasInvalidShare = true;
            deficiencies.push({
              category: 'LOGICAL',
              description: `Invalid negative or non-finite split share (${share}) for user '${uid}' in expense '${item.expenseId}'.`,
              fieldPath: `ledger[${i}].splitBreakdown.${uid}`,
              severity: 'BLOCKING'
            });
          } else if (splitDecimals === 0 && !item.fxRateUnavailable && Math.abs(share - Math.round(share)) > 1e-6) {
            hasInvalidShare = true;
            deficiencies.push({
              category: 'LOGICAL',
              description: `Fractional split share (${share}) for user '${uid}' invalid in zero-decimal currency '${splitCurr}'.`,
              fieldPath: `ledger[${i}].splitBreakdown.${uid}`,
              severity: 'BLOCKING'
            });
          }
          splitSum += share;
        }

        const splitTol = splitDecimals === 0 ? 0.001 : 0.02;
        if (!hasInvalidShare && Math.abs(roundCurrency(splitSum, splitCurr) - item.baseAmount) > splitTol) {
          deficiencies.push({
            category: 'LOGICAL',
            description: `Group split total (${roundCurrency(splitSum, splitCurr)}) does not match expense baseAmount (${item.baseAmount}) for '${item.expenseId}'.`,
            fieldPath: `ledger[${i}].splitBreakdown`,
            severity: 'BLOCKING'
          });
        }
      }
    }

    const rollups = computeLedgerRollups(candidate.ledger, baseCurrency);
    const expectedCommitted = rollups.totalCommittedSpend;
    const expectedSettled = rollups.totalSettledSpend;
    const expectedEstimated = rollups.totalEstimatedSpend;

    // 5. Verify primary summary rollups match ledger arithmetic
    if (Math.abs(expectedCommitted - candidate.totalCommittedSpend) > 0.05) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `totalCommittedSpend (${candidate.totalCommittedSpend}) does not match ledger net committed total (${expectedCommitted}).`,
        fieldPath: 'totalCommittedSpend',
        severity: 'BLOCKING'
      });
    }

    if (Math.abs(expectedSettled - candidate.totalSettledSpend) > 0.05) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `totalSettledSpend (${candidate.totalSettledSpend}) does not match ledger net settled total (${expectedSettled}).`,
        fieldPath: 'totalSettledSpend',
        severity: 'BLOCKING'
      });
    }

    if (Math.abs(expectedEstimated - candidate.totalEstimatedSpend) > 0.05) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `totalEstimatedSpend (${candidate.totalEstimatedSpend}) does not match ledger estimate total (${expectedEstimated}).`,
        fieldPath: 'totalEstimatedSpend',
        severity: 'BLOCKING'
      });
    }

    if (Math.abs(rollups.totalQuotedSpend - candidate.totalQuotedSpend) > 0.05) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `totalQuotedSpend (${candidate.totalQuotedSpend}) does not match ledger live quote total (${rollups.totalQuotedSpend}).`,
        fieldPath: 'totalQuotedSpend',
        severity: 'BLOCKING'
      });
    }

    if (Math.abs(rollups.totalRefundedAmount - candidate.totalRefundedAmount) > 0.05) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `totalRefundedAmount (${candidate.totalRefundedAmount}) does not match ledger net refunded total (${rollups.totalRefundedAmount}).`,
        fieldPath: 'totalRefundedAmount',
        severity: 'BLOCKING'
      });
    }

    if (Math.abs(rollups.totalCancelledAmount - candidate.totalCancelledAmount) > 0.05) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `totalCancelledAmount (${candidate.totalCancelledAmount}) does not match ledger net cancelled total (${rollups.totalCancelledAmount}).`,
        fieldPath: 'totalCancelledAmount',
        severity: 'BLOCKING'
      });
    }

    const activeSpend = roundCurrency(expectedCommitted + expectedSettled, baseCurrency);
    const expectedRemaining = roundCurrency(candidate.budgetLimit - activeSpend, baseCurrency);
    if (Math.abs(expectedRemaining - candidate.remainingUncommittedBudget) > 0.05) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `remainingUncommittedBudget (${candidate.remainingUncommittedBudget}) does not match budgetLimit - (committed + settled) = ${expectedRemaining}.`,
        fieldPath: 'remainingUncommittedBudget',
        severity: 'BLOCKING'
      });
    }

    // 6. Verify secondary derived metrics using the exact shared calculation helpers
    const authOpts = request.authenticatedUserContext
      ? { authContext: request.authenticatedUserContext }
      : undefined;

    let tripConfig = null;
    let savedBudgetConfig = null;
    try {
      tripConfig = await repositoryContainer.tripRepository.getById(candidate.tripId, authOpts);
    } catch {
      tripConfig = null;
    }
    try {
      savedBudgetConfig = await repositoryContainer.budgetRepository.getByTripId(candidate.tripId, authOpts);
    } catch {
      savedBudgetConfig = null;
    }

    // 6a. categoryBreakdown consistency
    const fallbackAllocations: Record<string, number> = {};
    for (const [cat, entry] of Object.entries(candidate.categoryBreakdown ?? {})) {
      if (entry && typeof entry.allocated === 'number' && Number.isFinite(entry.allocated) && entry.allocated > 0) {
        fallbackAllocations[cat] = entry.allocated;
      }
    }
    const authoritativeAllocations = savedBudgetConfig?.categoryAllocations ?? fallbackAllocations;
    const expectedCategories = computeCategoryBreakdown(
      authoritativeAllocations,
      rollups.categorySpent,
      baseCurrency
    );

    const observedCategories = candidate.categoryBreakdown ?? {};
    for (const [cat, expectedCat] of Object.entries(expectedCategories)) {
      const actualCat = observedCategories[cat];
      if (!actualCat) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `categoryBreakdown is missing expected category '${cat}' (spent: ${expectedCat.spent}).`,
          fieldPath: `categoryBreakdown.${cat}`,
          severity: 'BLOCKING'
        });
        continue;
      }
      if (
        Math.abs(actualCat.allocated - expectedCat.allocated) > 0.05 ||
        Math.abs(actualCat.spent - expectedCat.spent) > 0.05 ||
        Math.abs(actualCat.percentUsed - expectedCat.percentUsed) > 0.05
      ) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `categoryBreakdown['${cat}'] mismatch: got {allocated:${actualCat.allocated}, spent:${actualCat.spent}, percentUsed:${actualCat.percentUsed}}, expected {allocated:${expectedCat.allocated}, spent:${expectedCat.spent}, percentUsed:${expectedCat.percentUsed}}.`,
          fieldPath: `categoryBreakdown.${cat}`,
          severity: 'BLOCKING'
        });
      }
    }
    for (const [cat, actualCat] of Object.entries(observedCategories)) {
      if (!expectedCategories[cat] && (actualCat.spent > 0.01 || actualCat.allocated > 0.01)) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `categoryBreakdown contains stale or ungrounded category '${cat}' (spent: ${actualCat.spent}).`,
          fieldPath: `categoryBreakdown.${cat}`,
          severity: 'BLOCKING'
        });
      }
    }

    // 6b. dailyAverageBurn, projectedTotalSpend, projectedOverspend consistency
    const startDate = request.relevantTripContext?.dateRange?.startDate ?? tripConfig?.dateRange?.startDate;
    const endDate = request.relevantTripContext?.dateRange?.endDate ?? tripConfig?.dateRange?.endDate;
    const tripDurationDays = computeTripDurationDays(startDate, endDate);
    const rawElapsed = request.metadata?.elapsedDays;
    const elapsedDays = typeof rawElapsed === 'number' && Number.isFinite(rawElapsed) && rawElapsed > 0
      ? rawElapsed
      : null;

    const expectedForecasts = computeBudgetForecasts({
      activeSpend,
      estimatedSpend: expectedEstimated,
      budgetLimit: candidate.budgetLimit,
      tripDurationDays,
      elapsedDays,
      baseCurrency
    });

    if (Math.abs(expectedForecasts.dailyAverageBurn - candidate.dailyAverageBurn) > 0.05) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `dailyAverageBurn (${candidate.dailyAverageBurn}) does not match expected burn (${expectedForecasts.dailyAverageBurn}).`,
        fieldPath: 'dailyAverageBurn',
        severity: 'BLOCKING'
      });
    }

    if (Math.abs(expectedForecasts.projectedTotalSpend - candidate.projectedTotalSpend) > 0.05) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `projectedTotalSpend (${candidate.projectedTotalSpend}) does not match expected forecast (${expectedForecasts.projectedTotalSpend}).`,
        fieldPath: 'projectedTotalSpend',
        severity: 'BLOCKING'
      });
    }

    if (Math.abs(expectedForecasts.projectedOverspend - candidate.projectedOverspend) > 0.05) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `projectedOverspend (${candidate.projectedOverspend}) does not match expected overspend (${expectedForecasts.projectedOverspend}).`,
        fieldPath: 'projectedOverspend',
        severity: 'BLOCKING'
      });
    }

    // 6c. groupBalances settlement consistency
    const expectedGroupBalances = computeGroupBalances(candidate.ledger, baseCurrency);
    const actualGroupBalances = candidate.groupBalances ?? [];
    const normalizeBalances = (
      arr: Array<{ fromUserId: string; toUserId: string; amount: number; currency: string }>
    ) =>
      [...arr].sort((a, b) =>
        `${a.fromUserId}:${a.toUserId}:${a.currency}`.localeCompare(
          `${b.fromUserId}:${b.toUserId}:${b.currency}`
        )
      );

    const normExpected = normalizeBalances(expectedGroupBalances);
    const normActual = normalizeBalances(actualGroupBalances);
    let groupMismatch = normExpected.length !== normActual.length;
    if (!groupMismatch) {
      for (let i = 0; i < normExpected.length; i++) {
        const expRow = normExpected[i]!;
        const actRow = normActual[i]!;
        if (
          expRow.fromUserId !== actRow.fromUserId ||
          expRow.toUserId !== actRow.toUserId ||
          expRow.currency !== actRow.currency ||
          Math.abs(expRow.amount - actRow.amount) > 0.02
        ) {
          groupMismatch = true;
          break;
        }
      }
    }
    if (groupMismatch) {
      deficiencies.push({
        category: 'LOGICAL',
        description: `groupBalances settlement ledger mismatch: got ${JSON.stringify(normActual)}, expected ${JSON.stringify(normExpected)}.`,
        fieldPath: 'groupBalances',
        severity: 'BLOCKING'
      });
    }

    // 7. Verify threshold alert completeness when overspent
    if (candidate.budgetLimit > 0 && activeSpend > candidate.budgetLimit) {
      const hasExceededAlert = candidate.thresholdAlerts.some((a) => a.level === 'EXCEEDED_100_PERCENT');
      if (!hasExceededAlert) {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `Budget overspend (${activeSpend} > ${candidate.budgetLimit}) detected without mandatory EXCEEDED_100_PERCENT alert.`,
          fieldPath: 'thresholdAlerts',
          severity: 'BLOCKING'
        });
      }
    }

    // 8. PCI-DSS check: verify no card numbers or CVVs leaked into ledger descriptions
    const serialized = JSON.stringify(candidate);
    const cardPanRegex = /\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13})\b/;
    if (cardPanRegex.test(serialized)) {
      deficiencies.push({
        category: 'CONSTRAINT',
        description: 'Sensitive card number pattern detected in budget response payload.',
        fieldPath: 'ledger',
        severity: 'BLOCKING'
      });
    }

    return deficiencies;
  }
}
