import { describe, it, expect, beforeEach, vi } from 'vitest';
import crypto from 'crypto';
import { BudgetAgent } from '../../src/agents/budget-agent/budget.agent.js';
import { MockFxRateProvider } from '../../src/agents/budget-agent/providers/mock-fx-provider.js';
import { IFxRateProvider, FxRateResult } from '../../src/agents/budget-agent/providers/fx-provider.interface.js';
import { BudgetDomainValidator } from '../../src/agents/budget-agent/budget.evaluator.js';
import {
  computeSplitShares,
  scaleSplitBreakdownToAmount,
  computeGroupBalances,
  computeLedgerRollups,
  getCurrencyMinorUnits
} from '../../src/agents/budget-agent/budget.helpers.js';
import { buildBudgetAgentGraph } from '../../src/agents/budget-agent/budget.graph.js';
import { IBooking } from '../../src/data/models/booking.types.js';
import { AgentRequest } from '../../src/shared/contracts/agent-request.schema.js';
import { BudgetAgentResultSchema } from '../../src/shared/contracts/domain-payloads.schema.js';
import { AgentResponseSchema } from '../../src/shared/contracts/agent-response.schema.js';
import { repositoryContainer } from '../../src/data/container/container.js';
import { OwnershipError, ValidationError } from '../../src/shared/errors/agent.error.js';
import { createServer } from '../../src/server.js';

describe('Budget Agent — Unit & Integration Test Suite', () => {
  let fxMock: MockFxRateProvider;
  let agent: BudgetAgent;

  beforeEach(() => {
    repositoryContainer.resetAll();
    fxMock = new MockFxRateProvider();
    agent = new BudgetAgent({ fxProvider: fxMock });
  });

  const createBaseRequest = (overrides?: Partial<AgentRequest>): AgentRequest => ({
    requestId: overrides?.requestId ?? crypto.randomUUID(),
    userId: 'usr_test_nizampet_01',
    tripId: 'trp_nizampet_chennai_visa_01',
    agent: 'budget_agent',
    userMessage: 'Analyze my Chennai visa trip budget, expenses, and forecasts',
    authenticatedUserContext: {
      userId: 'usr_test_nizampet_01',
      email: 'venkat.reddy@journey-test.com',
      role: 'TRAVELER',
      consentedScopes: ['TRIP_READ', 'TRIP_WRITE'],
      timezone: 'Asia/Kolkata',
      preferredCurrency: 'INR'
    },
    relevantTripContext: {
      tripId: 'trp_nizampet_chennai_visa_01',
      destination: {
        destinationId: 'dst_chennai_in',
        name: 'Chennai',
        coordinates: [80.2522, 13.0569]
      },
      dateRange: {
        startDate: '2026-11-20',
        endDate: '2026-11-23'
      },
      party: { adults: 1, children: 0, elderly: 0 },
      constraints: {
        budgetCap: 15000,
        currency: 'INR',
        dietaryRestrictions: ['VEGETARIAN'],
        mobilityNeeds: [],
        preferredTransitModes: ['FLIGHT', 'METRO'],
        avoidTransitModes: []
      }
    },
    explicitActionApprovals: [],
    metadata: {},
    ...overrides
  });

  it('1. Creates and persists a new trip budget with category allocations', async () => {
    const newTripId = 'trp_custom_budget_test_01';
    const request = createBaseRequest({
      tripId: newTripId,
      userMessage: 'Set up a trip budget of 25000 INR',
      relevantTripContext: {
        tripId: newTripId,
        dateRange: { startDate: '2026-12-01', endDate: '2026-12-05' },
        party: { adults: 1, children: 0, elderly: 0 },
        constraints: {
          currency: 'INR',
          budgetCap: 25000,
          dietaryRestrictions: [],
          mobilityNeeds: [],
          preferredTransitModes: [],
          avoidTransitModes: []
        }
      },
      metadata: {
        action: 'CREATE_BUDGET',
        totalBudgetLimit: 25000,
        categoryAllocations: {
          ACCOMMODATION: 12000,
          TRANSIT_INTERCITY: 8000,
          FOOD_DINING: 5000
        }
      }
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('success');
    expect(response.structuredResult.budgetLimit).toBe(25000);
    expect(response.structuredResult.baseCurrency).toBe('INR');
    expect(response.structuredResult.categoryBreakdown.ACCOMMODATION?.allocated).toBe(12000);

    const savedBudget = await repositoryContainer.budgetRepository.getByTripId(newTripId, {
      authContext: request.authenticatedUserContext
    });
    expect(savedBudget).not.toBeNull();
    expect(savedBudget?.totalBudgetLimit).toBe(25000);
  });

  it('2. Records planned expense (ESTIMATE) without counting it as committed or settled expenditure', async () => {
    const request = createBaseRequest({
      metadata: {
        action: 'RECORD_PLANNED',
        expense: {
          category: 'ACTIVITIES_ADMISSION',
          originalAmount: 1200,
          originalCurrency: 'INR',
          description: 'Planned DakshinaChitra Museum visit and workshop',
          date: '2026-11-22'
        }
      }
    });

    const response = await agent.execute(request);
    const res = response.structuredResult;

    expect(response.status).toBe('success');
    // Fixture committed = 3200 + 4500 = 7700; settled = 350; remaining = 15000 - 8050 = 6950
    expect(res.totalCommittedSpend).toBe(7700);
    expect(res.totalSettledSpend).toBe(350);
    expect(res.remainingUncommittedBudget).toBe(6950);
    // Estimates include the 1200 planned activity + seeded itinerary Metro leg (45 INR)
    expect(res.totalEstimatedSpend).toBeGreaterThanOrEqual(1200);
    expect(res.ledger.some((i) => i.state === 'ESTIMATE' && i.originalAmount === 1200)).toBe(true);
  });

  it('3. Tracks new confirmed booking as COMMITTED_BOOKING and reduces remaining budget', async () => {
    await repositoryContainer.bookingRepository.save({
      bookingId: 'bkg_new_cab_maa_01',
      tripId: 'trp_nizampet_chennai_visa_01',
      userId: 'usr_test_nizampet_01',
      segmentType: 'CAB',
      providerId: 'prv_uber',
      providerName: 'Uber Premier',
      bookingCapability: 'DIRECT_API_BOOKING',
      status: 'CONFIRMED',
      offerSnapshot: {
        offerId: 'off_uber_01',
        segmentType: 'CAB',
        providerId: 'prv_uber',
        providerName: 'Uber Premier',
        bookingCapability: 'DIRECT_API_BOOKING',
        departureTime: '2026-11-21T08:00:00Z',
        arrivalTime: '2026-11-21T08:30:00Z',
        totalPrice: 650,
        currency: 'INR',
        taxesAndFees: 50,
        cancellationPolicy: { refundable: true },
        isLiveQuote: false,
        quoteExpiresAt: '2026-11-21T07:00:00Z'
      },
      confirmation: {
        bookingId: crypto.randomUUID(),
        providerId: 'prv_uber',
        pnrOrReference: 'PNR_UBR001',
        status: 'CONFIRMED',
        totalPaid: 650,
        currency: 'INR',
        essentialOfflineDetails: { pickup: 'Radisson Blu' }
      }
    });

    const response = await agent.execute(createBaseRequest());
    const res = response.structuredResult;

    expect(response.status).toBe('success');
    expect(res.totalCommittedSpend).toBe(8350); // 7700 + 650
    expect(res.remainingUncommittedBudget).toBe(6300); // 15000 - (8350 + 350)
  });

  it('4. Excludes unconfirmed quotes (HOLD_RESERVED, REQUIRES_APPROVAL, RECONCILING) from committed expenses', async () => {
    await repositoryContainer.bookingRepository.save({
      bookingId: 'bkg_unconfirmed_hotel_hold',
      tripId: 'trp_nizampet_chennai_visa_01',
      userId: 'usr_test_nizampet_01',
      segmentType: 'STAY',
      providerId: 'prv_taj',
      providerName: 'Taj Coromandel',
      bookingCapability: 'DIRECT_API_BOOKING',
      status: 'HOLD_RESERVED',
      offerSnapshot: {
        offerId: 'off_taj_hold_01',
        segmentType: 'STAY',
        providerId: 'prv_taj',
        providerName: 'Taj Coromandel',
        bookingCapability: 'DIRECT_API_BOOKING',
        departureTime: '2026-11-21T14:00:00Z',
        arrivalTime: '2026-11-22T11:00:00Z',
        totalPrice: 9500,
        currency: 'INR',
        taxesAndFees: 1500,
        cancellationPolicy: { refundable: true },
        isLiveQuote: false,
        quoteExpiresAt: '2026-11-21T10:00:00Z'
      }
    });

    await repositoryContainer.bookingRepository.save({
      bookingId: 'bkg_reconciling_flight_02',
      tripId: 'trp_nizampet_chennai_visa_01',
      userId: 'usr_test_nizampet_01',
      segmentType: 'FLIGHT',
      providerId: 'prv_airindia',
      providerName: 'Air India Return',
      bookingCapability: 'DIRECT_API_BOOKING',
      status: 'RECONCILING',
      offerSnapshot: {
        offerId: 'off_ai_ret_02',
        segmentType: 'FLIGHT',
        providerId: 'prv_airindia',
        providerName: 'Air India Return',
        bookingCapability: 'DIRECT_API_BOOKING',
        departureTime: '2026-11-23T18:00:00Z',
        arrivalTime: '2026-11-23T19:30:00Z',
        totalPrice: 4100,
        currency: 'INR',
        taxesAndFees: 550,
        cancellationPolicy: { refundable: true },
        isLiveQuote: false,
        quoteExpiresAt: '2026-11-23T15:00:00Z'
      }
    });

    const response = await agent.execute(createBaseRequest());
    const res = response.structuredResult;

    // Committed MUST stay 7700! Unconfirmed quotes MUST appear in totalQuotedSpend instead.
    expect(res.totalCommittedSpend).toBe(7700);
    expect(res.totalQuotedSpend).toBe(13600); // 9500 + 4100
    expect(res.remainingUncommittedBudget).toBe(6950);
    expect(response.warnings.some((w) => w.code === 'BOOKING_RECONCILING_EXCLUDED_FROM_COMMITTED')).toBe(true);
  });

  it('5. Records actual settled expense and persists it in expenseRepository', async () => {
    const request = createBaseRequest({
      metadata: {
        action: 'RECORD_EXPENSE',
        expense: {
          category: 'FOOD_DINING',
          originalAmount: 480,
          originalCurrency: 'INR',
          description: 'Dinner at Murugan Idli Shop',
          date: '2026-11-21'
        }
      }
    });

    const response = await agent.execute(request);
    const res = response.structuredResult;

    expect(response.status).toBe('success');
    expect(res.totalSettledSpend).toBe(830); // 350 + 480
    expect(res.remainingUncommittedBudget).toBe(6470); // 15000 - (7700 + 830)

    const expenses = await repositoryContainer.expenseRepository.listByTripId('trp_nizampet_chennai_visa_01', {
      authContext: request.authenticatedUserContext
    });
    expect(expenses.some((e) => e.description === 'Dinner at Murugan Idli Shop' && e.state === 'SETTLED_EXPENSE')).toBe(true);
  });

  it('6. Prevents duplicate expense recording when identical expense is submitted twice', async () => {
    const payload = {
      action: 'RECORD_EXPENSE',
      expense: {
        category: 'TOLLS_PARKING',
        originalAmount: 250,
        originalCurrency: 'INR',
        description: 'Airport Express Toll Receipt',
        date: '2026-11-20'
      }
    };

    const r1 = await agent.execute(createBaseRequest({ metadata: payload }));
    expect(r1.structuredResult.totalSettledSpend).toBe(600); // 350 + 250

    const r2 = await agent.execute(createBaseRequest({ metadata: payload }));
    expect(r2.structuredResult.totalSettledSpend).toBe(600); // Still 600, NOT 850
    expect(r2.warnings.some((w) => w.code === 'DUPLICATE_EXPENSE_PREVENTED')).toBe(true);
  });

  it('7. Handles booking cancellation without erasing historical COMMITTED_BOOKING record', async () => {
    const existingFlight = await repositoryContainer.bookingRepository.getById('bkg_flight_hyd_maa_01', {
      authContext: createBaseRequest().authenticatedUserContext
    });
    expect(existingFlight).not.toBeNull();

    // Update booking status to CANCELLED in booking repository
    await repositoryContainer.bookingRepository.save(
      { ...existingFlight!, status: 'CANCELLED', updatedAt: new Date().toISOString() },
      { authContext: createBaseRequest().authenticatedUserContext }
    );

    const response = await agent.execute(createBaseRequest());
    const res = response.structuredResult;

    // Historical COMMITTED_BOOKING (44444444-...-4401) is still present!
    const historicalCommit = res.ledger.find(
      (i) => i.expenseId === '44444444-4444-4444-4444-444444444401' && i.state === 'COMMITTED_BOOKING'
    );
    expect(historicalCommit).toBeDefined();
    expect(historicalCommit?.baseAmount).toBe(3200);

    // Immutable CANCELLED reversal was appended!
    const cancelEntry = res.ledger.find((i) => i.state === 'CANCELLED');
    expect(cancelEntry).toBeDefined();
    expect(cancelEntry?.baseAmount).toBe(3200);

    // Net committed drops from 7700 to 4500 (hotel only)
    expect(res.totalCancelledAmount).toBe(3200);
    expect(res.totalCommittedSpend).toBe(4500);
  });

  it('8. Records refunds immutably linked to settled expense without overwriting original history', async () => {
    const request = createBaseRequest({
      metadata: {
        action: 'RECORD_REFUND',
        refund: {
          category: 'FOOD_DINING',
          originalAmount: 150,
          originalCurrency: 'INR',
          relatedExpenseId: '44444444-4444-4444-4444-444444444403',
          description: 'Partial billing refund from Saravana Bhavan',
          date: '2026-11-21'
        }
      }
    });

    const response = await agent.execute(request);
    const res = response.structuredResult;

    // Original settled item of 350 remains untouched
    const originalItem = res.ledger.find(
      (i) => i.expenseId === '44444444-4444-4444-4444-444444444403' && i.state === 'SETTLED_EXPENSE'
    );
    expect(originalItem?.baseAmount).toBe(350);

    // Refund recorded cleanly
    expect(res.totalRefundedAmount).toBe(150);
    expect(res.totalSettledSpend).toBe(200); // 350 - 150
  });

  it('9. Converts multi-currency expenses preserving original amount, rate, timestamp, and SIMULATED_MOCK provenance', async () => {
    const request = createBaseRequest({
      metadata: {
        action: 'RECORD_EXPENSE',
        expense: {
          category: 'MISCELLANEOUS',
          originalAmount: 50,
          originalCurrency: 'USD',
          description: 'US Embassy SEVIS / Courier fee paid in USD',
          date: '2026-11-21'
        }
      }
    });

    const response = await agent.execute(request);
    const usdItem = response.structuredResult.ledger.find((i) => i.originalCurrency === 'USD');

    expect(response.status).toBe('success');
    expect(usdItem).toBeDefined();
    expect(usdItem?.originalAmount).toBe(50);
    expect(usdItem?.exchangeRateUsed).toBe(84); // Mock USD -> INR = 84.0
    expect(usdItem?.baseAmount).toBe(4200);
    expect(usdItem?.baseCurrency).toBe('INR');
    expect(usdItem?.fxRateTimestamp).toBeDefined();
    expect(usdItem?.fxSourceType).toBe('SIMULATED_MOCK');
    expect(response.structuredResult.totalSettledSpend).toBe(4550); // 350 + 4200
  });

  it('10. Handles unavailable FX rate without fabricating conversion and sets status partial', async () => {
    fxMock.updateConfig({ simulateUnavailable: ['EUR'] });

    const request = createBaseRequest({
      metadata: {
        action: 'RECORD_EXPENSE',
        expense: {
          category: 'MISCELLANEOUS',
          originalAmount: 100,
          originalCurrency: 'EUR',
          description: 'European transit pass in EUR',
          date: '2026-11-21'
        }
      }
    });

    const response = await agent.execute(request);
    const res = response.structuredResult;
    const eurItem = res.ledger.find((i) => i.originalCurrency === 'EUR');

    expect(response.status).toBe('partial');
    expect(eurItem).toBeDefined();
    expect(eurItem?.fxRateUnavailable).toBe(true);
    expect(eurItem?.fxSourceType).toBe('UNAVAILABLE');
    expect(eurItem?.baseCurrency).toBe('EUR'); // Never mixed into INR!
    // Normalized INR settled spend excludes the unconverted EUR item!
    expect(res.totalSettledSpend).toBe(350);
    expect(res.unconvertedItems?.length).toBe(1);
    expect(res.unconvertedItems?.[0]?.originalCurrency).toBe('EUR');
    expect(response.warnings.some((w) => w.code === 'FX_RATE_UNAVAILABLE')).toBe(true);
  });

  it('11. Flags stale FX rate conversions with FX_RATE_STALE warning and accurate SIMULATED_MOCK provenance', async () => {
    fxMock.updateConfig({ simulateStale: ['USD'], staleAgeHours: 72 });

    const request = createBaseRequest({
      metadata: {
        action: 'RECORD_EXPENSE',
        expense: {
          category: 'FOOD_DINING',
          originalAmount: 10,
          originalCurrency: 'USD',
          description: 'Airport cafe coffee in USD',
          date: '2026-11-20'
        }
      }
    });

    const response = await agent.execute(request);
    const usdItem = response.structuredResult.ledger.find((i) => i.originalCurrency === 'USD');

    expect(response.status).toBe('partial');
    expect(usdItem?.isStaleRate).toBe(true);
    expect(usdItem?.fxSourceType).toBe('SIMULATED_MOCK');
    expect(usdItem?.baseAmount).toBe(840);
    expect(response.warnings.some((w) => w.code === 'FX_RATE_STALE')).toBe(true);
  });

  it('12. Calculates daily average burn rate accurately for both full trip and mid-trip elapsed days', async () => {
    // Full trip (2026-11-20 to 2026-11-23 = 4 days; active spend = 8050 -> 2012.50/day)
    const fullView = await agent.execute(createBaseRequest());
    expect(fullView.structuredResult.dailyAverageBurn).toBe(2012.5);

    // Mid-trip after 2 elapsed days -> 8050 / 2 = 4025/day
    const midTripView = await agent.execute(createBaseRequest({ metadata: { elapsedDays: 2 } }));
    expect(midTripView.structuredResult.dailyAverageBurn).toBe(4025);
  });

  it('13. Emits WARNING_80_PERCENT alert when spend exceeds 80% threshold', async () => {
    // Seeded active spend = 8050 on 15000 limit (53.6%). Add 4500 settled -> 12550 (83.67%)
    const response = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: {
            category: 'MISCELLANEOUS',
            originalAmount: 4500,
            originalCurrency: 'INR',
            description: 'Additional consular biometric logistics',
            date: '2026-11-21'
          }
        }
      })
    );

    expect(response.status).toBe('success');
    expect(
      response.structuredResult.thresholdAlerts.some((a) => a.level === 'WARNING_80_PERCENT')
    ).toBe(true);
  });

  it('14. Calculates projected total expenditure combining active spend, planned estimates, and burn trajectory', async () => {
    const response = await agent.execute(
      createBaseRequest({
        metadata: {
          elapsedDays: 2 // active spend 8050 over 2 days = 4025/day -> 4-day projection = 16100
        }
      })
    );

    expect(response.structuredResult.projectedTotalSpend).toBe(16100);
    expect(response.structuredResult.projectedOverspend).toBe(1100); // 16100 - 15000
  });

  it('15. Detects category and trip overspending and unexpected unallocated category commitments', async () => {
    // Budget limit = 15000, FOOD_DINING allocation = 2500. Record 8000 FOOD_DINING + 200 BAGGAGE_FEES (unallocated)
    await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: {
            category: 'BAGGAGE_FEES',
            originalAmount: 200,
            originalCurrency: 'INR',
            description: 'Excess baggage surcharge',
            date: '2026-11-20'
          }
        }
      })
    );

    const response = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: {
            category: 'FOOD_DINING',
            originalAmount: 8000,
            originalCurrency: 'INR',
            description: 'Group celebratory banquet',
            date: '2026-11-22'
          }
        }
      })
    );

    const res = response.structuredResult;
    expect(res.remainingUncommittedBudget).toBeLessThan(0); // 15000 - (7700 + 350 + 200 + 8000) = -1250
    expect(res.thresholdAlerts.some((a) => a.level === 'EXCEEDED_100_PERCENT')).toBe(true);
    expect(response.warnings.some((w) => w.code === 'UNEXPECTED_COMMITTED_EXPENSE')).toBe(true);
  });

  it('16. Performs equal group expense splitting across specified participants', async () => {
    const response = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'SPLIT_EXPENSE',
          expense: {
            category: 'FOOD_DINING',
            originalAmount: 1200,
            originalCurrency: 'INR',
            paidByUserId: 'usr_test_nizampet_01',
            description: 'Team dinner split equally',
            date: '2026-11-21',
            splitConfig: {
              splitMode: 'EQUAL',
              participants: ['usr_test_nizampet_01', 'usr_friend_a', 'usr_friend_b']
            }
          }
        }
      })
    );

    const splitExpense = response.structuredResult.ledger.find(
      (i) => i.splitBreakdown && Object.keys(i.splitBreakdown).length === 3
    );

    expect(splitExpense).toBeDefined();
    expect(splitExpense?.splitBreakdown).toEqual({
      usr_test_nizampet_01: 400,
      usr_friend_a: 400,
      usr_friend_b: 400
    });
  });

  it('17. Supports custom group expense shares and rejects invalid shares that do not reconcile', async () => {
    const validCustom = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'SPLIT_EXPENSE',
          expense: {
            category: 'ACCOMMODATION',
            originalAmount: 10000,
            originalCurrency: 'INR',
            paidByUserId: 'usr_test_nizampet_01',
            description: 'Suite with larger master bedroom',
            date: '2026-11-21',
            splitConfig: {
              splitMode: 'CUSTOM',
              participants: ['usr_test_nizampet_01', 'usr_friend_a'],
              customShares: {
                usr_test_nizampet_01: 6500,
                usr_friend_a: 3500
              }
            }
          }
        }
      })
    );

    expect(validCustom.status).toBe('success');
    const savedCustom = validCustom.structuredResult.ledger.find((i) => i.originalAmount === 10000);
    expect(savedCustom?.splitBreakdown?.usr_friend_a).toBe(3500);

    // Invalid custom split (sums to 8000 != 10000) must fail closed
    const invalidCustom = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'SPLIT_EXPENSE',
          expense: {
            category: 'ACCOMMODATION',
            originalAmount: 5000,
            originalCurrency: 'INR',
            paidByUserId: 'usr_test_nizampet_01',
            description: 'Invalid custom split',
            date: '2026-11-22',
            splitConfig: {
              splitMode: 'CUSTOM',
              participants: ['usr_test_nizampet_01', 'usr_friend_a'],
              customShares: {
                usr_test_nizampet_01: 3000,
                usr_friend_a: 1000
              }
            }
          }
        }
      })
    );

    expect(invalidCustom.status).toBe('failed');
    expect(invalidCustom.warnings.some((w) => w.code === 'INVALID_SPLIT_SHARES')).toBe(true);
  });

  it('18. Handles minor-unit currency rounding on indivisible splits without penny drift', async () => {
    const response = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'SPLIT_EXPENSE',
          expense: {
            category: 'TRANSIT_LOCAL_CAB_AUTO',
            originalAmount: 100,
            originalCurrency: 'INR',
            paidByUserId: 'usr_test_nizampet_01',
            description: 'Auto ride 100 INR split 3 ways',
            date: '2026-11-21',
            splitConfig: {
              splitMode: 'EQUAL',
              participants: ['usr_test_nizampet_01', 'usr_friend_a', 'usr_friend_b']
            }
          }
        }
      })
    );

    const splitItem = response.structuredResult.ledger.find((i) => i.originalAmount === 100);
    expect(splitItem?.splitBreakdown).toEqual({
      usr_test_nizampet_01: 33.34,
      usr_friend_a: 33.33,
      usr_friend_b: 33.33
    });

    const totalAllocated = Object.values(splitItem!.splitBreakdown!).reduce((s, v) => s + v, 0);
    expect(Math.round(totalAllocated * 100)).toBe(10000);
  });

  it('19. Reconciles multi-payer group expenses into accurate net settlement balances', async () => {
    // Expense 1: usr_test_nizampet_01 pays 900 split equally across 3 (300 each -> net +600 for payer)
    await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'SPLIT_EXPENSE',
          expense: {
            category: 'FOOD_DINING',
            originalAmount: 900,
            originalCurrency: 'INR',
            paidByUserId: 'usr_test_nizampet_01',
            description: 'Lunch paid by Venkat',
            date: '2026-11-20',
            splitConfig: {
              splitMode: 'EQUAL',
              participants: ['usr_test_nizampet_01', 'usr_alice', 'usr_bob']
            }
          }
        }
      })
    );

    // Expense 2: usr_alice pays 300 split between usr_alice and usr_bob (150 each -> alice net +150 - 300 = -150; bob owes 300 + 150 = 450)
    const response = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'SPLIT_EXPENSE',
          expense: {
            category: 'TRANSIT_LOCAL_CAB_AUTO',
            originalAmount: 300,
            originalCurrency: 'INR',
            paidByUserId: 'usr_alice',
            description: 'Cab paid by Alice',
            date: '2026-11-21',
            splitConfig: {
              splitMode: 'EQUAL',
              participants: ['usr_alice', 'usr_bob']
            }
          }
        }
      })
    );

    const balances = response.structuredResult.groupBalances ?? [];
    expect(balances).toEqual(
      expect.arrayContaining([
        { fromUserId: 'usr_alice', toUserId: 'usr_test_nizampet_01', amount: 150, currency: 'INR' },
        { fromUserId: 'usr_bob', toUserId: 'usr_test_nizampet_01', amount: 450, currency: 'INR' }
      ])
    );
  });

  it('20. Prevents double counting of confirmed bookings already seeded in expenses.json across repeated invocations', async () => {
    const r1 = await agent.execute(createBaseRequest());
    const r2 = await agent.execute(createBaseRequest());

    // bookings.json has IndiGo 3200 CONFIRMED AND expenses.json already has IndiGo 3200 + Hotel 4500 = 7700
    expect(r1.structuredResult.totalCommittedSpend).toBe(7700);
    expect(r2.structuredResult.totalCommittedSpend).toBe(7700);
    expect(r1.structuredResult.ledger.length).toBe(r2.structuredResult.ledger.length);
  });

  it('21. Enforces multi-user ownership isolation preventing cross-user budget/expense access', async () => {
    const unauthorizedReq = createBaseRequest({
      userId: 'usr_test_family_02',
      tripId: 'trp_nizampet_chennai_visa_01',
      authenticatedUserContext: {
        userId: 'usr_test_family_02',
        email: 'priya.sharma@journey-test.com',
        role: 'TRAVELER',
        consentedScopes: ['TRIP_READ'],
        timezone: 'Asia/Kolkata',
        preferredCurrency: 'INR'
      }
    });

    const response = await agent.execute(unauthorizedReq);
    expect(response.status).toBe('failed');
    expect(response.structuredResult.ledger).toEqual([]);
    expect(response.warnings.some((w) => w.code === 'OWNERSHIP_ACCESS_DENIED')).toBe(true);

    // Direct repository ownership verification
    await expect(
      repositoryContainer.expenseRepository.getById('44444444-4444-4444-4444-444444444401', {
        authContext: unauthorizedReq.authenticatedUserContext
      })
    ).rejects.toThrow(OwnershipError);
  });

  it('22. RSI DomainValidator detects ledger arithmetic discrepancies and bounds iterations to <= 3', async () => {
    const validator = new BudgetDomainValidator();
    const corruptCandidate = {
      tripId: 'trp_nizampet_chennai_visa_01',
      baseCurrency: 'INR',
      budgetLimit: 15000,
      totalEstimatedSpend: 0,
      totalQuotedSpend: 0,
      totalCommittedSpend: 1000, // Wrong! Ledger actually sums to 3200
      totalSettledSpend: 0,
      totalRefundedAmount: 0,
      totalCancelledAmount: 0,
      remainingUncommittedBudget: 14000,
      dailyAverageBurn: 500,
      projectedTotalSpend: 1000,
      projectedOverspend: 0,
      categoryBreakdown: {},
      ledger: [
        {
          expenseId: '55555555-5555-4555-8555-555555555501',
          category: 'TRANSIT_INTERCITY' as const,
          state: 'COMMITTED_BOOKING' as const,
          originalAmount: 50,
          originalCurrency: 'USD',
          exchangeRateUsed: 84,
          baseAmount: 3200, // Arithmetic mismatch! 50 * 84 = 4200
          baseCurrency: 'INR',
          splitBreakdown: {
            usr_1: 2000,
            usr_2: 1000 // Sum = 3000 != 3200
          }
        }
      ],
      thresholdAlerts: []
    };

    const deficiencies = await validator.validate(corruptCandidate, createBaseRequest());
    expect(deficiencies.some((d) => d.description.includes('FX arithmetic mismatch'))).toBe(true);
    expect(deficiencies.some((d) => d.description.includes('Group split total'))).toBe(true);
    expect(deficiencies.some((d) => d.description.includes('totalCommittedSpend'))).toBe(true);

    // Real agent execution remains bounded <= 3 iterations
    const response = await agent.execute(createBaseRequest());
    expect(response.trace.rsiIterations).toBeGreaterThanOrEqual(1);
    expect(response.trace.rsiIterations).toBeLessThanOrEqual(3);
  });

  it('23. Preserves RSL explicit vs inferred preference provenance without overwriting permanent limits', async () => {
    const goaReq = createBaseRequest({
      userId: 'usr_test_family_02',
      tripId: 'trp_blr_goa_vacation_02',
      authenticatedUserContext: {
        userId: 'usr_test_family_02',
        email: 'priya.sharma@journey-test.com',
        role: 'TRAVELER',
        consentedScopes: ['TRIP_READ', 'TRIP_WRITE'],
        timezone: 'Asia/Kolkata',
        preferredCurrency: 'INR'
      },
      relevantTripContext: {
        tripId: 'trp_blr_goa_vacation_02',
        destination: {
          destinationId: 'dst_goa_in',
          name: 'Goa',
          coordinates: [73.8567, 15.2993]
        },
        dateRange: { startDate: '2026-12-10', endDate: '2026-12-14' },
        party: { adults: 2, children: 1, elderly: 0 },
        constraints: {
          currency: 'INR',
          budgetCap: 40000,
          dietaryRestrictions: ['HALAL', 'GLUTEN_FREE'],
          mobilityNeeds: ['WHEELCHAIR_ACCESSIBLE'],
          preferredTransitModes: ['TRAIN', 'CAB'],
          avoidTransitModes: ['RTC_BUS']
        }
      },
      metadata: {
        itinerary: {
          itineraryId: 'itin_goa_test',
          tripId: 'trp_blr_goa_vacation_02',
          userId: 'usr_test_family_02',
          version: 1,
          status: 'DRAFT',
          days: [
            {
              dayNumber: 1,
              date: '2026-12-10',
              activities: [],
              routeLegs: [
                {
                  legId: '66666666-6666-4666-8666-666666666601',
                  order: 1,
                  originName: 'Madgaon Station',
                  destinationName: 'South Goa Resort',
                  mode: 'CAB',
                  estimatedDurationMinutes: 40,
                  estimatedFare: { min: 1000, max: 1000, currency: 'INR', isEstimate: true },
                  bufferMinutesIncluded: 15,
                  transferCount: 0
                }
              ],
              totalTravelMinutes: 40,
              totalRestMinutes: 120,
              conflictsDetected: []
            }
          ]
        }
      }
    });

    const response = await agent.execute(goaReq);

    // Collective pattern GOA_CAB_SURGE (1.4x) applies strictly to the planned CAB estimate -> 1400
    const cabEstimate = response.structuredResult.ledger.find(
      (i) => i.state === 'ESTIMATE' && i.category === 'TRANSIT_LOCAL_CAB_AUTO'
    );
    expect(cabEstimate?.baseAmount).toBe(1400);
    // Permanent budgetLimit remains 40000 untouched
    expect(response.structuredResult.budgetLimit).toBe(40000);
    expect(response.warnings.some((w) => w.code === 'RSL_PATTERN_PROVENANCE')).toBe(true);
  });

  it('24. Dispatches cleanly through Fastify HTTP /api/v1/agents/budget_agent/execute endpoint', async () => {
    const server = await createServer();
    const request = createBaseRequest();

    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/budget_agent/execute',
      payload: request
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.agent).toBe('budget_agent');
    expect(body.status).toBe('success');
    expect(body.structuredResult.totalCommittedSpend).toBe(7700);

    await server.close();
  });

  it('25. Conforms strictly to BudgetAgentResultSchema and AgentResponseSchema 2.0', async () => {
    const response = await agent.execute(createBaseRequest());

    const envelopeValid = AgentResponseSchema.safeParse(response);
    const domainValid = BudgetAgentResultSchema.safeParse(response.structuredResult);

    expect(envelopeValid.success).toBe(true);
    expect(domainValid.success).toBe(true);
    expect(response.schemaVersion).toBe('2.0');
    expect(response.trace.executionDurationMs).toBeGreaterThanOrEqual(0);
  });

  it('26. Produces deterministic, repeatable results across identical invocations', async () => {
    const r1 = await agent.execute(createBaseRequest());
    const r2 = await agent.execute(createBaseRequest());

    expect(r1.structuredResult.budgetLimit).toBe(r2.structuredResult.budgetLimit);
    expect(r1.structuredResult.totalCommittedSpend).toBe(r2.structuredResult.totalCommittedSpend);
    expect(r1.structuredResult.totalSettledSpend).toBe(r2.structuredResult.totalSettledSpend);
    expect(r1.structuredResult.totalEstimatedSpend).toBe(r2.structuredResult.totalEstimatedSpend);
    expect(r1.structuredResult.dailyAverageBurn).toBe(r2.structuredResult.dailyAverageBurn);
    expect(r1.structuredResult.ledger.map((i) => i.expenseId)).toEqual(
      r2.structuredResult.ledger.map((i) => i.expenseId)
    );
  });

  // =========================================================================
  // ADVERSARIAL AUDIT REMEDIATION REGRESSION TESTS (Findings #1–#11)
  // =========================================================================

  it('27. [Finding #1] Rejects cross-user/cross-trip inline metadata and preserves Chennai committed spend at 7700', async () => {
    // 1. Cross-trip and cross-user inline booking injected (Goa booking into Chennai trip)
    const injectedGoaBooking = {
      bookingId: 'bkg_foreign_goa_99',
      tripId: 'trp_blr_goa_vacation_02',
      userId: 'usr_test_family_02',
      segmentType: 'STAY',
      providerId: 'prv_taj',
      providerName: 'Taj Exotica Goa',
      bookingCapability: 'DIRECT_API_BOOKING',
      status: 'CONFIRMED',
      offerSnapshot: {
        offerId: 'off_taj_goa',
        segmentType: 'STAY',
        providerId: 'prv_taj',
        providerName: 'Taj Exotica Goa',
        bookingCapability: 'DIRECT_API_BOOKING',
        departureTime: '2026-12-10T14:00:00Z',
        arrivalTime: '2026-12-12T11:00:00Z',
        totalPrice: 20000,
        currency: 'INR',
        taxesAndFees: 3000,
        cancellationPolicy: { refundable: true },
        isLiveQuote: false,
        quoteExpiresAt: '2026-12-10T12:00:00Z'
      }
    };

    const foreignItin = {
      itineraryId: 'itin_other_user',
      tripId: 'trp_nizampet_chennai_visa_01',
      userId: 'usr_attacker_99',
      version: 1,
      status: 'DRAFT',
      days: [
        {
          dayNumber: 1,
          date: '2026-11-20',
          activities: [],
          routeLegs: [
            {
              legId: '99999999-9999-4999-8999-999999999999',
              order: 1,
              originName: 'A',
              destinationName: 'B',
              mode: 'FLIGHT',
              estimatedDurationMinutes: 60,
              estimatedFare: { min: 50000, max: 50000, currency: 'INR', isEstimate: true },
              bufferMinutesIncluded: 30,
              transferCount: 0
            }
          ],
          totalTravelMinutes: 60,
          totalRestMinutes: 60,
          conflictsDetected: []
        }
      ]
    };

    const res = await agent.execute(
      createBaseRequest({
        metadata: {
          userId: 'usr_spoofed_metadata',
          tripId: 'trp_spoofed_trip',
          additionalBookings: [
            injectedGoaBooking,
            { bookingId: 'bkg_missing_owner' } // missing ownership fields
          ],
          itinerary: foreignItin
        }
      })
    );

    expect(res.status).toBe('partial');
    expect(res.structuredResult.totalCommittedSpend).toBe(7700);
    expect(res.warnings.some((w) => w.code === 'INLINE_OWNERSHIP_REJECTED')).toBe(true);

    // 2. Inline expense with mismatched nested userId fails closed
    const badInlineExp = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: {
            userId: 'usr_test_family_02',
            category: 'FOOD_DINING',
            originalAmount: 900,
            originalCurrency: 'INR',
            description: 'Attempted cross-user expense write',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(badInlineExp.status).toBe('failed');
    expect(badInlineExp.warnings.some((w) => w.code === 'INVALID_EXPENSE_INPUT')).toBe(true);

    // 3. Legitimate same-user/same-trip inline booking succeeds
    const validInlineBooking: IBooking = {
      bookingId: 'bkg_valid_inline_01',
      tripId: 'trp_nizampet_chennai_visa_01',
      userId: 'usr_test_nizampet_01',
      segmentType: 'CAB',
      providerId: 'prv_meru',
      providerName: 'Meru Cabs',
      bookingCapability: 'DIRECT_API_BOOKING',
      status: 'CONFIRMED',
      offerSnapshot: {
        offerId: 'off_meru_01',
        segmentType: 'CAB',
        providerId: 'prv_meru',
        providerName: 'Meru Cabs',
        bookingCapability: 'DIRECT_API_BOOKING',
        departureTime: '2026-11-20T09:00:00Z',
        arrivalTime: '2026-11-20T09:45:00Z',
        totalPrice: 500,
        currency: 'INR',
        taxesAndFees: 50,
        cancellationPolicy: { refundable: true },
        isLiveQuote: false,
        quoteExpiresAt: '2026-11-20T08:00:00Z'
      }
    };

    const validRes = await agent.execute(
      createBaseRequest({
        metadata: { additionalBookings: [validInlineBooking] }
      })
    );
    expect(validRes.status).toBe('success');
    expect(validRes.structuredResult.totalCommittedSpend).toBe(8200);
  });

  it('28. [Finding #2] Preserves two distinct same-day IndiGo bookings (6400) while deduplicating same booking across repos', async () => {
    const tripId = 'trp_roundtrip_distinct_test';
    const outbound: IBooking = {
      bookingId: 'bkg_outbound_01',
      tripId,
      userId: 'usr_test_nizampet_01',
      segmentType: 'FLIGHT',
      providerId: 'prv_indigo',
      providerName: 'IndiGo',
      bookingCapability: 'DIRECT_API_BOOKING',
      status: 'CONFIRMED',
      offerSnapshot: {
        offerId: 'off_6e_out',
        segmentType: 'FLIGHT',
        providerId: 'prv_indigo',
        providerName: 'IndiGo',
        bookingCapability: 'DIRECT_API_BOOKING',
        departureTime: '2026-11-20T06:00:00Z',
        arrivalTime: '2026-11-20T07:15:00Z',
        totalPrice: 3200,
        currency: 'INR',
        taxesAndFees: 400,
        cancellationPolicy: { refundable: true },
        isLiveQuote: false,
        quoteExpiresAt: '2026-11-20T05:00:00Z'
      }
    };
    const returnFlight: IBooking = {
      ...outbound,
      bookingId: 'bkg_return_02',
      offerSnapshot: {
        ...outbound.offerSnapshot,
        offerId: 'off_6e_ret',
        departureTime: '2026-11-20T20:00:00Z',
        arrivalTime: '2026-11-20T21:15:00Z'
      }
    };

    await repositoryContainer.bookingRepository.save(outbound);
    await repositoryContainer.bookingRepository.save(returnFlight);

    const r1 = await agent.execute(createBaseRequest({ tripId }));
    const r2 = await agent.execute(createBaseRequest({ tripId }));

    expect(r1.structuredResult.totalCommittedSpend).toBe(6400);
    expect(r2.structuredResult.totalCommittedSpend).toBe(6400);
    expect(r1.structuredResult.ledger.filter((l) => l.state === 'COMMITTED_BOOKING').length).toBe(2);
  });

  it('29. [Finding #3] Enforces strict refund limits, multiple partial refunds, duplicate refund blocking, and zero category spillover', async () => {
    // Seed an unrelated 1000 INR FOOD_DINING expense alongside fixture 4403 (350 INR)
    await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: {
            category: 'FOOD_DINING',
            originalAmount: 1000,
            originalCurrency: 'INR',
            description: 'Team dinner second expense',
            date: '2026-11-21'
          }
        }
      })
    );

    // Partial refund 1: 150 on 4403
    const p1 = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 150,
            originalCurrency: 'INR',
            relatedExpenseId: '44444444-4444-4444-4444-444444444403',
            description: 'Partial refund #1',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(p1.structuredResult.totalSettledSpend).toBe(1200); // 1350 - 150

    // Exact duplicate refund prevented
    const dup = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 150,
            originalCurrency: 'INR',
            relatedExpenseId: '44444444-4444-4444-4444-444444444403',
            description: 'Partial refund #1',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(dup.warnings.some((w) => w.code === 'DUPLICATE_EXPENSE_PREVENTED')).toBe(true);
    expect(dup.structuredResult.totalSettledSpend).toBe(1200);

    // Partial refund 2: exact remaining 200 on 4403
    const p2 = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 200,
            originalCurrency: 'INR',
            relatedExpenseId: '44444444-4444-4444-4444-444444444403',
            description: 'Final partial refund #2',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(p2.structuredResult.totalSettledSpend).toBe(1000); // 4403 fully refunded; 1000 untouched

    // Excess refund on already fully refunded 4403 MUST fail closed and NEVER touch the 1000 INR meal
    const over = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 50,
            originalCurrency: 'INR',
            relatedExpenseId: '44444444-4444-4444-4444-444444444403',
            description: 'Excess over-refund #3',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(over.status).toBe('failed');
    expect(over.warnings.some((w) => w.code === 'REFUND_EXCEEDS_ORIGINAL_EXPENSE')).toBe(true);

    // Nonexistent target fails closed
    const nonexistent = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 100,
            originalCurrency: 'INR',
            relatedExpenseId: '99999999-9999-4999-8999-999999999999',
            description: 'Missing target refund',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(nonexistent.status).toBe('failed');
    expect(nonexistent.warnings.some((w) => w.code === 'REFUND_TARGET_NOT_FOUND')).toBe(true);

    // Verify 1000 INR unrelated expense remains completely intact
    const verifyView = await agent.execute(createBaseRequest());
    expect(verifyView.structuredResult.totalSettledSpend).toBe(1000);
  });

  it('30. [Finding #4] Preserves historical settled FX rate & converted INR amount when live FX moves later', async () => {
    fxMock.updateConfig({ customRates: { 'USD:INR': 83.5 } });

    await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: {
            category: 'FOOD_DINING',
            originalAmount: 100,
            originalCurrency: 'USD',
            description: 'Settled USD meal at 83.50',
            date: '2026-11-20'
          }
        }
      })
    );

    // Market rate moves to 85.00; record a new PLANNED estimate in USD as well
    fxMock.updateConfig({ customRates: { 'USD:INR': 85.0 } });

    const afterShift = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_PLANNED',
          expense: {
            category: 'MISCELLANEOUS',
            originalAmount: 100,
            originalCurrency: 'USD',
            description: 'Planned USD souvenir at 85.00',
            date: '2026-11-22'
          }
        }
      })
    );

    const settledUsd = afterShift.structuredResult.ledger.find(
      (i) => i.originalCurrency === 'USD' && i.state === 'SETTLED_EXPENSE'
    );
    const plannedUsd = afterShift.structuredResult.ledger.find(
      (i) => i.originalCurrency === 'USD' && i.state === 'ESTIMATE'
    );

    expect(settledUsd?.exchangeRateUsed).toBe(83.5);
    expect(settledUsd?.baseAmount).toBe(8350);
    expect(plannedUsd?.exchangeRateUsed).toBe(85.0);
    expect(plannedUsd?.baseAmount).toBe(8500);
  });

  it('31. [Finding #5] Reconciles group settlement balances after full cancellations, partial refunds, and full refunds', () => {
    const sharedBookingId = '11111111-1111-4111-8111-111111111111';
    const sharedMealId = '22222222-2222-4222-8222-222222222222';

    // 1. Fully cancelled shared hotel booking -> zero owed
    const cancelledBalances = computeGroupBalances(
      [
        {
          expenseId: sharedBookingId,
          category: 'ACCOMMODATION',
          state: 'COMMITTED_BOOKING',
          originalAmount: 9000,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 9000,
          baseCurrency: 'INR',
          paidByUserId: 'usr_a',
          splitBreakdown: { usr_a: 3000, usr_b: 3000, usr_c: 3000 },
          sourceRefId: 'bkg_grp_hotel'
        },
        {
          expenseId: '33333333-3333-4333-8333-333333333333',
          category: 'ACCOMMODATION',
          state: 'CANCELLED',
          originalAmount: 9000,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 9000,
          baseCurrency: 'INR',
          paidByUserId: 'usr_a',
          relatedExpenseId: sharedBookingId,
          sourceRefId: 'bkg_grp_hotel'
        }
      ],
      'INR'
    );
    expect(cancelledBalances).toEqual([]);

    // 2. Partial refund (3000 on 9000) reduces each owed share proportionally (3000 -> 2000)
    const partialRefundBalances = computeGroupBalances(
      [
        {
          expenseId: sharedMealId,
          category: 'FOOD_DINING',
          state: 'SETTLED_EXPENSE',
          originalAmount: 9000,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 9000,
          baseCurrency: 'INR',
          paidByUserId: 'usr_a',
          splitBreakdown: { usr_a: 3000, usr_b: 3000, usr_c: 3000 }
        },
        {
          expenseId: '44444444-4444-4444-8444-444444444444',
          category: 'FOOD_DINING',
          state: 'REFUNDED',
          originalAmount: 3000,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 3000,
          baseCurrency: 'INR',
          paidByUserId: 'usr_a',
          relatedExpenseId: sharedMealId
        }
      ],
      'INR'
    );
    expect(partialRefundBalances).toEqual([
      { fromUserId: 'usr_b', toUserId: 'usr_a', amount: 2000, currency: 'INR' },
      { fromUserId: 'usr_c', toUserId: 'usr_a', amount: 2000, currency: 'INR' }
    ]);
  });

  it('32. [Finding #6] Fails closed on negative expense/budget inputs and converts NaN/Infinity/zero FX safely to partial', async () => {
    const negExp = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: {
            category: 'FOOD_DINING',
            originalAmount: -500,
            originalCurrency: 'INR',
            description: 'Negative expense',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(negExp.status).toBe('failed');
    expect(negExp.warnings.some((w) => w.code === 'INVALID_EXPENSE_INPUT')).toBe(true);

    const negBudget = await agent.execute(
      createBaseRequest({
        tripId: 'trp_neg_budget',
        metadata: { action: 'CREATE_BUDGET', totalBudgetLimit: -5000 }
      })
    );
    expect(negBudget.status).toBe('failed');
    expect(negBudget.warnings.some((w) => w.code === 'INVALID_BUDGET_LIMIT')).toBe(true);

    // Zero, NaN, Infinity FX rates from faulty provider degrade safely into FX_RATE_UNAVAILABLE (status: partial)
    for (const badRate of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
      repositoryContainer.resetAll();
      const faultyFx = new MockFxRateProvider({ customRates: { 'EUR:INR': badRate } });
      const faultyAgent = new BudgetAgent({ fxProvider: faultyFx });

      // Record both valid USD expense and bad EUR expense
      await faultyAgent.execute(
        createBaseRequest({
          metadata: {
            action: 'RECORD_EXPENSE',
            expense: {
              category: 'FOOD_DINING',
              originalAmount: 10,
              originalCurrency: 'USD',
              description: 'Valid USD snack',
              date: '2026-11-21'
            }
          }
        })
      );

      const eurRes = await faultyAgent.execute(
        createBaseRequest({
          metadata: {
            action: 'RECORD_EXPENSE',
            expense: {
              category: 'MISCELLANEOUS',
              originalAmount: 50,
              originalCurrency: 'EUR',
              description: `Bad FX rate ${badRate}`,
              date: '2026-11-21'
            }
          }
        })
      );

      expect(eurRes.status).toBe('partial');
      expect(eurRes.structuredResult.totalSettledSpend).toBe(1190); // 350 + 840 (USD valid); EUR excluded
      expect(eurRes.structuredResult.unconvertedItems?.length).toBe(1);
      expect(eurRes.warnings.some((w) => w.code === 'FX_RATE_UNAVAILABLE')).toBe(true);
    }
  });

  it('33. [Finding #7] Emits exact SourceReference provenance per FX provider outcome without fabricating DATABASE_CACHE', async () => {
    const mockProvider: IFxRateProvider = {
      providerId: 'prv_custom_dual',
      providerName: 'Custom Dual Feed',
      async getExchangeRate(from, to): Promise<FxRateResult> {
        const now = new Date().toISOString();
        if (from === 'USD') {
          return {
            success: true,
            fromCurrency: from,
            toCurrency: to,
            rate: 84,
            rateTimestamp: now,
            isStale: false,
            provider: 'prv_custom_live',
            sourceType: 'LIVE_API'
          };
        }
        return {
          success: false,
          fromCurrency: from,
          toCurrency: to,
          rate: null,
          rateTimestamp: now,
          isStale: false,
          provider: 'prv_custom_down',
          sourceType: 'UNAVAILABLE',
          error: 'Downstream unavailable'
        };
      }
    };

    const customAgent = new BudgetAgent({ fxProvider: mockProvider });
    const usdRes = await customAgent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_PLANNED',
          expense: { category: 'FOOD_DINING', originalAmount: 10, originalCurrency: 'USD', description: 'Live FX estimate', date: '2026-11-20' }
        }
      })
    );
    expect(usdRes.sources.some((s) => s.provider === 'prv_custom_live' && s.sourceType === 'LIVE_API')).toBe(true);

    const mixedRes = await customAgent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: { category: 'MISCELLANEOUS', originalAmount: 10, originalCurrency: 'EUR', description: 'Down FX', date: '2026-11-20' }
        }
      })
    );

    expect(mixedRes.sources.some((s) => s.provider === 'prv_custom_live' && s.sourceType === 'LIVE_API')).toBe(true);
    expect(mixedRes.sources.some((s) => s.provider === 'prv_custom_down' && s.sourceType === 'DATABASE_CACHE')).toBe(false);
    expect(mixedRes.sources.some((s) => s.provider === 'internal_currency_identity')).toBe(false);
  });

  it('34. [Finding #8 & #9] Recomputes all dependent metrics in refineCandidate and scales splits cleanly for 10+ participants', () => {
    // Verify 2, 3, 5, 10, 15 participants scaling reconciles exact cents without drift
    for (const count of [2, 3, 5, 10, 15]) {
      const equalSplit: Record<string, number> = {};
      for (let k = 0; k < count; k++) {
        equalSplit[`usr_${String(k).padStart(2, '0')}`] = 10;
      }
      const scaled = scaleSplitBreakdownToAmount(equalSplit, 1234.57);
      const totalCents = Object.values(scaled).reduce((acc, v) => acc + Math.round(v * 100), 0);
      expect(totalCents).toBe(123457);
    }

    // Custom split constraints check: rejects duplicate IDs, unlisted IDs, and missing required participants
    const dupErr = computeSplitShares({
      totalBaseAmount: 100,
      participantIds: ['u1', 'u1'],
      splitMode: 'EQUAL'
    });
    expect(dupErr.error).toContain('Duplicate');

    const unlistedErr = computeSplitShares({
      totalBaseAmount: 100,
      participantIds: ['u1', 'u2'],
      splitMode: 'CUSTOM',
      customShares: { u1: 50, u3: 50 }
    });
    expect(unlistedErr.error).toContain('not listed in permitted participants');

    const missingErr = computeSplitShares({
      totalBaseAmount: 100,
      participantIds: ['u1', 'u2'],
      splitMode: 'CUSTOM',
      customShares: { u1: 100 }
    });
    expect(missingErr.error).toContain('missing an explicit share');
  });

  it('35. [Low Findings #11-#13] Warns on inverted dateRange and records measured executionDurationMs', async () => {
    const res = await agent.execute(
      createBaseRequest({
        relevantTripContext: {
          tripId: 'trp_nizampet_chennai_visa_01',
          dateRange: { startDate: '2026-11-25', endDate: '2026-11-20' }, // Inverted!
          party: { adults: 1, children: 0, elderly: 0 },
          constraints: {
            budgetCap: 15000,
            currency: 'INR',
            dietaryRestrictions: [],
            mobilityNeeds: [],
            preferredTransitModes: [],
            avoidTransitModes: []
          }
        }
      })
    );

    expect(res.warnings.some((w) => w.code === 'INVALID_DATE_RANGE')).toBe(true);
    expect(Number.isInteger(res.trace.executionDurationMs)).toBe(true);
    expect(res.trace.executionDurationMs).toBeGreaterThanOrEqual(0);
  });

  it('36. [Finding #8] Real refineCandidate node recomputes all dependent metrics accurately without altering actual transactions', async () => {
    const compiledGraph = buildBudgetAgentGraph({ fxProvider: fxMock });
    const refineNode = (compiledGraph as any).nodes['refineCandidate'];
    expect(refineNode).toBeDefined();

    const immutableLedger = [
      {
        expenseId: 'aaaa1111-1111-4111-8111-111111111111',
        category: 'ACCOMMODATION' as const,
        state: 'COMMITTED_BOOKING' as const,
        originalAmount: 6000,
        originalCurrency: 'INR',
        exchangeRateUsed: 1,
        baseAmount: 6000,
        baseCurrency: 'INR'
      },
      {
        expenseId: 'bbbb2222-2222-4222-8222-222222222222',
        category: 'FOOD_DINING' as const,
        state: 'SETTLED_EXPENSE' as const,
        originalAmount: 3000,
        originalCurrency: 'INR',
        exchangeRateUsed: 1,
        baseAmount: 3000,
        baseCurrency: 'INR',
        paidByUserId: 'usr_a',
        splitBreakdown: { usr_a: 1000, usr_b: 1000, usr_c: 1000 }
      },
      {
        expenseId: 'cccc3333-3333-4333-8333-333333333333',
        category: 'MISCELLANEOUS' as const,
        state: 'ESTIMATE' as const,
        originalAmount: 2000,
        originalCurrency: 'INR',
        exchangeRateUsed: 1,
        baseAmount: 2000,
        baseCurrency: 'INR'
      }
    ];

    const skewedCandidate = {
      tripId: 'trp_refine_test',
      baseCurrency: 'INR',
      budgetLimit: 8000,
      totalEstimatedSpend: 999, // Wrong
      totalQuotedSpend: 500, // Wrong
      totalCommittedSpend: 100, // Wrong
      totalSettledSpend: 100, // Wrong
      totalRefundedAmount: 50,
      totalCancelledAmount: 50,
      remainingUncommittedBudget: 7800, // Wrong
      dailyAverageBurn: 10, // Wrong
      projectedTotalSpend: 100, // Wrong
      projectedOverspend: 0, // Wrong
      categoryBreakdown: {}, // Missing!
      ledger: immutableLedger,
      thresholdAlerts: [] // Missing EXCEEDED_100_PERCENT!
    };

    const refineOut = await refineNode.invoke({
      request: createBaseRequest({ tripId: 'trp_refine_test' }),
      threadId: 'trp_refine_test:budget_agent:refine',
      tripId: 'trp_refine_test',
      baseCurrency: 'INR',
      budgetConfig: {
        budgetId: 'bdg_refine',
        tripId: 'trp_refine_test',
        userId: 'usr_test_nizampet_01',
        baseCurrency: 'INR',
        totalBudgetLimit: 8000,
        categoryAllocations: { ACCOMMODATION: 5000, FOOD_DINING: 3000 },
        alertThresholds: { warningPercent: 80, criticalPercent: 100 }
      },
      tripDurationDays: 2,
      elapsedDays: null,
      unconvertedItems: [],
      candidateResult: skewedCandidate
    });

    const refined = refineOut.budgetResult;
    expect(refined.totalCommittedSpend).toBe(6000);
    expect(refined.totalSettledSpend).toBe(3000);
    expect(refined.totalEstimatedSpend).toBe(2000);
    expect(refined.totalQuotedSpend).toBe(0);
    expect(refined.remainingUncommittedBudget).toBe(-1000); // 8000 - 9000
    expect(refined.dailyAverageBurn).toBe(4500); // 9000 / 2
    expect(refined.projectedTotalSpend).toBe(11000); // 9000 + 2000
    expect(refined.projectedOverspend).toBe(3000); // 11000 - 8000
    expect(refined.categoryBreakdown.ACCOMMODATION?.spent).toBe(6000);
    expect(refined.categoryBreakdown.ACCOMMODATION?.percentUsed).toBe(120);
    expect(refined.groupBalances).toEqual([
      { fromUserId: 'usr_b', toUserId: 'usr_a', amount: 1000, currency: 'INR' },
      { fromUserId: 'usr_c', toUserId: 'usr_a', amount: 1000, currency: 'INR' }
    ]);
    expect(refined.thresholdAlerts.some((a: any) => a.level === 'EXCEEDED_100_PERCENT')).toBe(true);
    // Original transaction amounts in ledger remained untouched
    expect(refined.ledger[0].baseAmount).toBe(6000);
    expect(refined.ledger[1].baseAmount).toBe(3000);
  });

  // =========================================================================
  // Second Audit Micro-Remediation Regression Suite (Tests 37–45)
  // =========================================================================

  it('37. [F-NEW-1] Rejects unlinked/cross-user/cross-trip/missing cancellations while keeping linked cancellation idempotent and Chennai at 7700', async () => {
    // 1. Direct unlinked CANCELLED via RECORD_EXPENSE MUST be rejected
    const unlinkedViaRecordExpense = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: {
            state: 'CANCELLED',
            category: 'ACCOMMODATION',
            originalAmount: 4500,
            originalCurrency: 'INR',
            description: 'Rogue unlinked CANCELLED via RECORD_EXPENSE',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(unlinkedViaRecordExpense.status).toBe('failed');
    expect(unlinkedViaRecordExpense.warnings.some((w) => w.code === 'INVALID_EXPENSE_INPUT')).toBe(true);

    // 2. Direct unlinked RECORD_CANCELLATION without target reference MUST be rejected
    const unlinkedCancelAction = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_CANCELLATION',
          cancellation: {
            category: 'ACCOMMODATION',
            originalAmount: 4500,
            originalCurrency: 'INR',
            description: 'Unlinked cancellation',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(unlinkedCancelAction.status).toBe('failed');
    expect(unlinkedCancelAction.warnings.some((w) => w.code === 'CANCELLATION_TARGET_NOT_FOUND')).toBe(true);

    // 3. Cancellation referencing nonexistent expense MUST be rejected
    const missingTargetCancel = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_CANCELLATION',
          cancellation: {
            category: 'TRANSIT_INTERCITY',
            originalAmount: 3200,
            originalCurrency: 'INR',
            relatedExpenseId: '99999999-9999-4999-8999-999999999999',
            description: 'Nonexistent booking cancellation',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(missingTargetCancel.status).toBe('failed');
    expect(missingTargetCancel.warnings.some((w) => w.code === 'CANCELLATION_TARGET_NOT_FOUND')).toBe(true);

    // 4. Cross-user cancellation MUST be rejected
    const foreignExpenseId = 'aaaa9999-9999-4999-8999-999999999999';
    await repositoryContainer.expenseRepository.save({
      expenseId: foreignExpenseId,
      tripId: 'trp_blr_goa_vacation_02',
      userId: 'usr_test_family_02',
      category: 'ACCOMMODATION',
      state: 'COMMITTED_BOOKING',
      originalAmount: 8000,
      originalCurrency: 'INR',
      exchangeRateUsed: 1,
      baseAmount: 8000,
      baseCurrency: 'INR',
      description: 'Foreign user hotel booking',
      date: '2026-12-10'
    });

    const crossUserCancel = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_CANCELLATION',
          cancellation: {
            category: 'ACCOMMODATION',
            originalAmount: 8000,
            originalCurrency: 'INR',
            relatedExpenseId: foreignExpenseId,
            description: 'Cross-user cancel attempt',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(crossUserCancel.status).toBe('failed');
    expect(crossUserCancel.warnings.some((w) => w.code === 'OWNERSHIP_ACCESS_DENIED')).toBe(true);

    // 5. Cross-trip cancellation (same user, different trip) MUST be rejected
    const ownOtherTripExpId = 'bbbb9999-9999-4999-8999-999999999999';
    await repositoryContainer.expenseRepository.save({
      expenseId: ownOtherTripExpId,
      tripId: 'trp_other_user_trip',
      userId: 'usr_test_nizampet_01',
      category: 'ACCOMMODATION',
      state: 'COMMITTED_BOOKING',
      originalAmount: 5000,
      originalCurrency: 'INR',
      exchangeRateUsed: 1,
      baseAmount: 5000,
      baseCurrency: 'INR',
      description: 'Same user different trip hotel',
      date: '2026-12-01'
    });

    const crossTripCancel = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_CANCELLATION',
          cancellation: {
            category: 'ACCOMMODATION',
            originalAmount: 5000,
            originalCurrency: 'INR',
            relatedExpenseId: ownOtherTripExpId,
            description: 'Cross-trip cancel attempt',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(crossTripCancel.status).toBe('failed');
    expect(crossTripCancel.warnings.some((w) => w.code === 'CANCELLATION_TARGET_NOT_FOUND')).toBe(true);

    // 6. Verify Chennai committed spend remained intact at ₹7,700 after all rejected attacks
    const verifyChennai = await agent.execute(createBaseRequest());
    expect(verifyChennai.structuredResult.totalCommittedSpend).toBe(7700);
    expect(verifyChennai.structuredResult.totalCancelledAmount).toBe(0);

    // 7. Helper rollups never allow category fallback for unlinked CANCELLED items
    const helperRollups = computeLedgerRollups(
      [
        {
          expenseId: '11111111-1111-4111-8111-111111111111',
          category: 'ACCOMMODATION',
          state: 'COMMITTED_BOOKING',
          originalAmount: 4500,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 4500,
          baseCurrency: 'INR'
        },
        {
          expenseId: '22222222-2222-4222-8222-222222222222',
          category: 'ACCOMMODATION',
          state: 'CANCELLED',
          originalAmount: 4500,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 4500,
          baseCurrency: 'INR'
        }
      ],
      'INR'
    );
    expect(helperRollups.totalCommittedSpend).toBe(4500);
    expect(helperRollups.totalCancelledAmount).toBe(0);

    // 8. Valid linked RECORD_CANCELLATION reverses commitment and preserves original COMMITTED_BOOKING
    const validCancel = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_CANCELLATION',
          cancellation: {
            category: 'ACCOMMODATION',
            originalAmount: 4500,
            originalCurrency: 'INR',
            relatedExpenseId: '44444444-4444-4444-4444-444444444402',
            sourceRefId: 'cancel_hotel_radisson_01',
            description: 'Cancelled Radisson Blu hotel booking',
            date: '2026-11-20'
          }
        }
      })
    );
    expect(validCancel.status).toBe('success');
    expect(validCancel.structuredResult.totalCommittedSpend).toBe(3200);
    expect(validCancel.structuredResult.totalCancelledAmount).toBe(4500);
    expect(
      validCancel.structuredResult.ledger.some(
        (e) => e.expenseId === '44444444-4444-4444-4444-444444444402' && e.state === 'COMMITTED_BOOKING' && e.baseAmount === 4500
      )
    ).toBe(true);

    // 9. Duplicate linked cancellation is idempotent (totals unchanged)
    const dupCancel = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_CANCELLATION',
          cancellation: {
            category: 'ACCOMMODATION',
            originalAmount: 4500,
            originalCurrency: 'INR',
            relatedExpenseId: '44444444-4444-4444-4444-444444444402',
            sourceRefId: 'cancel_hotel_radisson_01',
            description: 'Cancelled Radisson Blu hotel booking retry',
            date: '2026-11-20'
          }
        }
      })
    );
    expect(dupCancel.warnings.some((w) => w.code === 'DUPLICATE_EXPENSE_PREVENTED')).toBe(true);
    expect(dupCancel.structuredResult.totalCommittedSpend).toBe(3200);
    expect(dupCancel.structuredResult.totalCancelledAmount).toBe(4500);
  });

  it('38. [F-NEW-2] Quarantines unverified cross-currency refunds when FX is unavailable and prevents post-recovery excess refunds', async () => {
    const inrExpenseId = '1111aaaa-1111-4111-8111-111111111111';
    const eurExpenseId = '2222aaaa-2222-4222-8222-222222222222';
    const usdExpenseId = '3333aaaa-3333-4333-8333-333333333333';

    // Seed ₹1,000 INR expense, €100 EUR expense (when EUR rate briefly available), and $100 USD expense
    await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: {
            expenseId: inrExpenseId,
            category: 'FOOD_DINING',
            originalAmount: 1000,
            originalCurrency: 'INR',
            description: 'Team dinner ₹1,000',
            date: '2026-11-21'
          }
        }
      })
    );
    await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: {
            expenseId: eurExpenseId,
            category: 'MISCELLANEOUS',
            originalAmount: 100,
            originalCurrency: 'EUR',
            description: 'European pass €100',
            date: '2026-11-21'
          }
        }
      })
    );
    await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: {
            expenseId: usdExpenseId,
            category: 'FOOD_DINING',
            originalAmount: 100,
            originalCurrency: 'USD',
            description: 'US meal $100',
            date: '2026-11-21'
          }
        }
      })
    );

    // Case A: Exact adversarial probe — €5,000 refund against ₹1,000 expense when EUR FX is UNAVAILABLE
    fxMock.updateConfig({ simulateUnavailable: ['EUR'] });
    const unverifiedEurOver = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 5000,
            originalCurrency: 'EUR',
            relatedExpenseId: inrExpenseId,
            description: 'Adversarial €5,000 over-refund while EUR FX down',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(unverifiedEurOver.status).toBe('failed');
    expect(unverifiedEurOver.warnings.some((w) => w.code === 'REFUND_PENDING_VALIDATION')).toBe(true);
    expect(unverifiedEurOver.warnings.some((w) => w.code === 'FX_RATE_UNAVAILABLE')).toBe(true);

    // Must NOT persist into expense repository!
    const storedAfterBlocked = await repositoryContainer.expenseRepository.listByTripId(
      'trp_nizampet_chennai_visa_01',
      { authContext: createBaseRequest().authenticatedUserContext }
    );
    expect(storedAfterBlocked.some((e) => e.state === 'REFUNDED')).toBe(false);

    // Case B: Recover FX (EUR:INR = 91.5) -> queued/blocked €5,000 NEVER became active, and retry rejects as excess!
    fxMock.updateConfig({ simulateUnavailable: false, customRates: { 'EUR:INR': 91.5, 'USD:INR': 84 } });
    const afterRecoveryView = await agent.execute(createBaseRequest());
    expect(afterRecoveryView.structuredResult.totalRefundedAmount).toBe(0);

    const retryOver = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 5000,
            originalCurrency: 'EUR',
            relatedExpenseId: inrExpenseId,
            description: 'Retry €5,000 after FX recovery',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(retryOver.status).toBe('failed');
    expect(retryOver.warnings.some((w) => w.code === 'REFUND_EXCEEDS_ORIGINAL_EXPENSE')).toBe(true);

    // Case C: Same-currency refund (€50 on €100) succeeds independently EVEN WHEN reporting EUR->INR FX is UNAVAILABLE!
    fxMock.updateConfig({ simulateUnavailable: ['EUR'] });
    const sameCurrWhileReportingDown = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'MISCELLANEOUS',
            originalAmount: 50,
            originalCurrency: 'EUR',
            relatedExpenseId: eurExpenseId,
            description: 'Same-currency €50 refund while INR reporting FX down',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(sameCurrWhileReportingDown.status).toBe('partial');
    expect(sameCurrWhileReportingDown.warnings.some((w) => w.code === 'REFUND_ACCEPTED')).toBe(true);
    const savedSameCurrRefund = sameCurrWhileReportingDown.structuredResult.ledger.find(
      (i) => i.state === 'REFUNDED' && i.relatedExpenseId === eurExpenseId
    );
    expect(savedSameCurrRefund?.originalAmount).toBe(50);
    expect(savedSameCurrRefund?.originalCurrency).toBe('EUR');
    expect(savedSameCurrRefund?.fxRateUnavailable).toBe(true);

    // Same-currency excess (€60 after €50 on €100 = €110 > €100) still rejected even when EUR:INR down
    const sameCurrOverWhileDown = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'MISCELLANEOUS',
            originalAmount: 60,
            originalCurrency: 'EUR',
            relatedExpenseId: eurExpenseId,
            description: 'Same-currency excess €60 while INR FX down',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(sameCurrOverWhileDown.status).toBe('failed');
    expect(sameCurrOverWhileDown.warnings.some((w) => w.code === 'REFUND_EXCEEDS_ORIGINAL_EXPENSE')).toBe(true);

    // Case D: Available FX cross-currency refund (€50 = 4575 INR <= $100 * 84 = 8400 INR) on a clean trip returns success & retains traceability
    const cleanCrossTrip = 'trp_clean_cross_curr_refund';
    const cleanUsdExpId = '4444aaaa-4444-4444-8444-444444444444';
    fxMock.updateConfig({ simulateUnavailable: false, simulateStale: false, customRates: { 'EUR:INR': 91.5, 'USD:INR': 84 } });
    await agent.execute(
      createBaseRequest({
        tripId: cleanCrossTrip,
        metadata: {
          action: 'RECORD_EXPENSE',
          expense: {
            expenseId: cleanUsdExpId,
            category: 'FOOD_DINING',
            originalAmount: 100,
            originalCurrency: 'USD',
            description: 'Clean US meal $100',
            date: '2026-11-21'
          }
        }
      })
    );
    const validCrossCurr = await agent.execute(
      createBaseRequest({
        tripId: cleanCrossTrip,
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 50,
            originalCurrency: 'EUR',
            relatedExpenseId: cleanUsdExpId,
            sourceRefId: 'rf_eur_on_usd_01',
            description: 'Cross-currency €50 refund on $100 meal',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(validCrossCurr.status).toBe('success');
    const tracedRefund = validCrossCurr.structuredResult.ledger.find(
      (i) => i.state === 'REFUNDED' && i.sourceRefId === 'rf_eur_on_usd_01'
    );
    expect(tracedRefund?.originalAmount).toBe(50);
    expect(tracedRefund?.originalCurrency).toBe('EUR');
    expect(tracedRefund?.relatedExpenseId).toBe(cleanUsdExpId);

    // Case E: Stale FX cross-currency refund within limit (€5 = 457.5 INR <= ₹1,000) succeeds as partial + FX_RATE_STALE
    fxMock.updateConfig({ simulateUnavailable: false, simulateStale: ['EUR'], staleAgeHours: 72 });
    const staleValidRefund = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 5,
            originalCurrency: 'EUR',
            relatedExpenseId: inrExpenseId,
            description: 'Stale FX €5 refund on ₹1,000 dinner',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(staleValidRefund.status).toBe('partial');
    expect(staleValidRefund.warnings.some((w) => w.code === 'FX_RATE_STALE')).toBe(true);
    expect(staleValidRefund.warnings.some((w) => w.code === 'REFUND_ACCEPTED')).toBe(true);

    // Case F: Malformed FX rates (NaN, 0, Infinity) reject unverified cross-currency refunds without persistence
    for (const badFx of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
      const badFxAgent = new BudgetAgent({ fxProvider: new MockFxRateProvider({ customRates: { 'GBP:INR': badFx } }) });
      const malformedRefund = await badFxAgent.execute(
        createBaseRequest({
          metadata: {
            action: 'RECORD_REFUND',
            refund: {
              category: 'FOOD_DINING',
              originalAmount: 5,
              originalCurrency: 'GBP',
              relatedExpenseId: inrExpenseId,
              description: `Bad GBP rate ${badFx}`,
              date: '2026-11-21'
            }
          }
        })
      );
      expect(malformedRefund.status).toBe('failed');
      expect(malformedRefund.warnings.some((w) => w.code === 'REFUND_PENDING_VALIDATION')).toBe(true);
    }
  });

  it('39. [F-NEW-3a] Serializes concurrent refunds so racing over-refunds cannot bypass remaining balance caps', async () => {
    // 1. Two concurrent ₹350 refunds (distinct descriptions/requestIds) against ₹350 expense -> strictly 1 succeeds, 1 fails
    const [resA, resB] = await Promise.all([
      agent.execute(
        createBaseRequest({
          metadata: {
            action: 'RECORD_REFUND',
            refund: {
              category: 'FOOD_DINING',
              originalAmount: 350,
              originalCurrency: 'INR',
              relatedExpenseId: '44444444-4444-4444-4444-444444444403',
              description: 'Concurrent full refund A',
              date: '2026-11-21'
            }
          }
        })
      ),
      agent.execute(
        createBaseRequest({
          metadata: {
            action: 'RECORD_REFUND',
            refund: {
              category: 'FOOD_DINING',
              originalAmount: 350,
              originalCurrency: 'INR',
              relatedExpenseId: '44444444-4444-4444-4444-444444444403',
              description: 'Concurrent full refund B',
              date: '2026-11-21'
            }
          }
        })
      )
    ]);

    const statuses1 = [resA.status, resB.status];
    expect(statuses1.filter((s) => s === 'success')).toHaveLength(1);
    expect(statuses1.filter((s) => s === 'failed')).toHaveLength(1);
    const verify1 = await agent.execute(createBaseRequest());
    expect(verify1.structuredResult.totalRefundedAmount).toBe(350);
    expect(verify1.structuredResult.totalSettledSpend).toBe(0);
    expect(verify1.structuredResult.ledger.filter((e) => e.state === 'REFUNDED')).toHaveLength(1);

    // 2. Concurrent combined excess (250 + 200 on fresh 350 expense) -> only 1 succeeds
    repositoryContainer.resetAll();
    const [p1, p2] = await Promise.all([
      agent.execute(
        createBaseRequest({
          metadata: {
            action: 'RECORD_REFUND',
            refund: {
              category: 'FOOD_DINING',
              originalAmount: 250,
              originalCurrency: 'INR',
              relatedExpenseId: '44444444-4444-4444-4444-444444444403',
              description: 'Concurrent partial 250',
              date: '2026-11-21'
            }
          }
        })
      ),
      agent.execute(
        createBaseRequest({
          metadata: {
            action: 'RECORD_REFUND',
            refund: {
              category: 'FOOD_DINING',
              originalAmount: 200,
              originalCurrency: 'INR',
              relatedExpenseId: '44444444-4444-4444-4444-444444444403',
              description: 'Concurrent partial 200',
              date: '2026-11-21'
            }
          }
        })
      )
    ]);
    expect([p1.status, p2.status].filter((s) => s === 'success')).toHaveLength(1);
    expect([p1.status, p2.status].filter((s) => s === 'failed')).toHaveLength(1);
    const verify2 = await agent.execute(createBaseRequest());
    expect(verify2.structuredResult.totalRefundedAmount).toBeLessThanOrEqual(350);

    // 3. Concurrent within remaining balance (150 + 100 on fresh 350 expense) -> both succeed cleanly
    repositoryContainer.resetAll();
    const [w1, w2] = await Promise.all([
      agent.execute(
        createBaseRequest({
          metadata: {
            action: 'RECORD_REFUND',
            refund: {
              category: 'FOOD_DINING',
              originalAmount: 150,
              originalCurrency: 'INR',
              relatedExpenseId: '44444444-4444-4444-4444-444444444403',
              description: 'Concurrent partial 150',
              date: '2026-11-21'
            }
          }
        })
      ),
      agent.execute(
        createBaseRequest({
          metadata: {
            action: 'RECORD_REFUND',
            refund: {
              category: 'FOOD_DINING',
              originalAmount: 100,
              originalCurrency: 'INR',
              relatedExpenseId: '44444444-4444-4444-4444-444444444403',
              description: 'Concurrent partial 100',
              date: '2026-11-21'
            }
          }
        })
      )
    ]);
    expect(w1.status).toBe('success');
    expect(w2.status).toBe('success');
    const verify3 = await agent.execute(createBaseRequest());
    expect(verify3.structuredResult.totalRefundedAmount).toBe(250);
    expect(verify3.structuredResult.totalSettledSpend).toBe(100);
  });

  it('40. [F-NEW-3b] Enforces requestId & sourceRefId idempotency and releases reservations cleanly on failure', async () => {
    const sharedReqId = crypto.randomUUID();
    const buildReq = (overrides?: Partial<AgentRequest>) =>
      createBaseRequest({
        requestId: sharedReqId,
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 200,
            originalCurrency: 'INR',
            relatedExpenseId: '44444444-4444-4444-4444-444444444403',
            sourceRefId: 'rf_src_idemp_01',
            description: 'Idempotent refund by requestId & sourceRefId',
            date: '2026-11-21'
          }
        },
        ...overrides
      });

    // 1. Concurrent identical requestId retries -> only 1 refund persisted
    const [d1, d2] = await Promise.all([agent.execute(buildReq()), agent.execute(buildReq())]);
    expect(
      [d1, d2].some((r) => r.warnings.some((w) => w.code === 'DUPLICATE_EXPENSE_PREVENTED'))
    ).toBe(true);
    expect((await agent.execute(createBaseRequest())).structuredResult.totalRefundedAmount).toBe(200);

    // 2. Different requestId with duplicate sourceRefId -> blocked by sourceRefId idempotency
    const dupSource = await agent.execute(
      buildReq({
        requestId: crypto.randomUUID(),
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 100,
            originalCurrency: 'INR',
            relatedExpenseId: '44444444-4444-4444-4444-444444444403',
            sourceRefId: 'rf_src_idemp_01',
            description: 'Different text same sourceRefId',
            date: '2026-11-22'
          }
        }
      })
    );
    expect(dupSource.warnings.some((w) => w.code === 'DUPLICATE_EXPENSE_PREVENTED')).toBe(true);
    expect((await agent.execute(createBaseRequest())).structuredResult.totalRefundedAmount).toBe(200);

    // 3. Failure during save releases temporary reservation so immediate retry with same requestId succeeds
    const retryReqId = crypto.randomUUID();
    const saveSpy = vi
      .spyOn(repositoryContainer.expenseRepository, 'save')
      .mockRejectedValueOnce(new Error('Simulated transient save failure'));

    const failedWrite = await agent.execute(
      createBaseRequest({
        requestId: retryReqId,
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 150,
            originalCurrency: 'INR',
            relatedExpenseId: '44444444-4444-4444-4444-444444444403',
            description: 'Transient fail then recover',
            date: '2026-11-21'
          }
        }
      })
    );
    saveSpy.mockRestore();
    expect(failedWrite.status).toBe('failed');

    const recoveredRetry = await agent.execute(
      createBaseRequest({
        requestId: retryReqId,
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 150,
            originalCurrency: 'INR',
            relatedExpenseId: '44444444-4444-4444-4444-444444444403',
            description: 'Transient fail then recover',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(recoveredRetry.status).toBe('success');
    expect(recoveredRetry.structuredResult.totalRefundedAmount).toBe(350);
    expect(recoveredRetry.structuredResult.totalSettledSpend).toBe(0);

    // 4. Sequential retry after full refund cannot refund again
    const postFullRetry = await agent.execute(
      createBaseRequest({
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'FOOD_DINING',
            originalAmount: 150,
            originalCurrency: 'INR',
            relatedExpenseId: '44444444-4444-4444-4444-444444444403',
            description: 'Another 150 after exhausted',
            date: '2026-11-21'
          }
        }
      })
    );
    expect(postFullRetry.status).toBe('failed');
    expect(postFullRetry.warnings.some((w) => w.code === 'REFUND_EXCEEDS_ORIGINAL_EXPENSE')).toBe(true);
  });

  it('41. [F-NEW-4] Prevents cancellation+refund double counting across all lifecycle orders and respects cancellation penalties', async () => {
    const bookingIdCommitExp = '1111bbbb-1111-4111-8111-111111111111';

    // 1. Rollup & group balance verification across direct ledger sequences
    // 1a. Cancellation without refund
    const cancelOnly = computeLedgerRollups(
      [
        {
          expenseId: bookingIdCommitExp,
          category: 'ACCOMMODATION',
          state: 'COMMITTED_BOOKING',
          originalAmount: 5000,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 5000,
          baseCurrency: 'INR',
          sourceRefId: 'bkg_lc_1'
        },
        {
          expenseId: '2222bbbb-2222-4222-8222-222222222222',
          category: 'ACCOMMODATION',
          state: 'CANCELLED',
          originalAmount: 5000,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 5000,
          baseCurrency: 'INR',
          relatedExpenseId: bookingIdCommitExp,
          sourceRefId: 'bkg_lc_1'
        }
      ],
      'INR'
    );
    expect(cancelOnly.totalCommittedSpend).toBe(0);
    expect(cancelOnly.totalCancelledAmount).toBe(5000);
    expect(cancelOnly.totalRefundedAmount).toBe(0);

    // 1b. Cancellation followed by full refund in raw ledger caps total reversal <= 5000
    const cancelPlusRefund = computeLedgerRollups(
      [
        {
          expenseId: bookingIdCommitExp,
          category: 'ACCOMMODATION',
          state: 'COMMITTED_BOOKING',
          originalAmount: 5000,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 5000,
          baseCurrency: 'INR',
          paidByUserId: 'usr_a',
          splitBreakdown: { usr_a: 2500, usr_b: 2500 }
        },
        {
          expenseId: '2222bbbb-2222-4222-8222-222222222222',
          category: 'ACCOMMODATION',
          state: 'CANCELLED',
          originalAmount: 5000,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 5000,
          baseCurrency: 'INR',
          relatedExpenseId: bookingIdCommitExp
        },
        {
          expenseId: '3333bbbb-3333-4333-8333-333333333333',
          category: 'ACCOMMODATION',
          state: 'REFUNDED',
          originalAmount: 5000,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 5000,
          baseCurrency: 'INR',
          relatedExpenseId: bookingIdCommitExp
        }
      ],
      'INR'
    );
    expect(cancelPlusRefund.totalCancelledAmount + cancelPlusRefund.totalRefundedAmount).toBe(5000);
    expect(cancelPlusRefund.totalCommittedSpend).toBe(0);

    // 1c. Partial cancellation (2000) followed by partial refund (1500) -> 3500 reversed, 1500 remains & splits evenly
    const partialCancelThenRefundLedger = [
      {
        expenseId: bookingIdCommitExp,
        category: 'ACCOMMODATION' as const,
        state: 'COMMITTED_BOOKING' as const,
        originalAmount: 5000,
        originalCurrency: 'INR',
        exchangeRateUsed: 1,
        baseAmount: 5000,
        baseCurrency: 'INR',
        paidByUserId: 'usr_a',
        splitBreakdown: { usr_a: 2500, usr_b: 2500 }
      },
      {
        expenseId: '4444bbbb-4444-4444-8444-444444444444',
        category: 'ACCOMMODATION' as const,
        state: 'CANCELLED' as const,
        originalAmount: 2000,
        originalCurrency: 'INR',
        exchangeRateUsed: 1,
        baseAmount: 2000,
        baseCurrency: 'INR',
        relatedExpenseId: bookingIdCommitExp
      },
      {
        expenseId: '5555bbbb-5555-4555-8555-555555555555',
        category: 'ACCOMMODATION' as const,
        state: 'REFUNDED' as const,
        originalAmount: 1500,
        originalCurrency: 'INR',
        exchangeRateUsed: 1,
        baseAmount: 1500,
        baseCurrency: 'INR',
        relatedExpenseId: bookingIdCommitExp
      }
    ];
    const partialRollups = computeLedgerRollups(partialCancelThenRefundLedger, 'INR');
    expect(partialRollups.totalCancelledAmount).toBe(2000);
    expect(partialRollups.totalRefundedAmount).toBe(1500);
    expect(partialRollups.totalCommittedSpend).toBe(1500);
    expect(computeGroupBalances(partialCancelThenRefundLedger, 'INR')).toEqual([
      { fromUserId: 'usr_b', toUserId: 'usr_a', amount: 750, currency: 'INR' }
    ]);

    // 2. End-to-end Refund followed by Booking Cancellation + Penalty enforcement
    const tripPenalty = 'trp_lifecycle_penalty';
    const bkgWithPenalty: IBooking = {
      bookingId: 'bkg_penalty_5k',
      tripId: tripPenalty,
      userId: 'usr_test_nizampet_01',
      segmentType: 'STAY',
      providerId: 'prv_htl',
      providerName: 'Penalty Resort',
      bookingCapability: 'DIRECT_API_BOOKING',
      status: 'CONFIRMED',
      offerSnapshot: {
        offerId: 'off_pen',
        segmentType: 'STAY',
        providerId: 'prv_htl',
        providerName: 'Penalty Resort',
        bookingCapability: 'DIRECT_API_BOOKING',
        departureTime: '2026-11-20T14:00:00Z',
        arrivalTime: '2026-11-22T11:00:00Z',
        totalPrice: 5000,
        currency: 'INR',
        taxesAndFees: 0,
        cancellationPolicy: {
          refundable: true,
          freeCancellationUntil: '2025-01-01T00:00:00Z', // Past free cancellation deadline -> ₹1,000 penalty applies
          penaltyAmount: 1000
        },
        isLiveQuote: false,
        quoteExpiresAt: '2026-11-20T12:00:00Z'
      }
    };
    await repositoryContainer.bookingRepository.save(bkgWithPenalty);
    const confirmedView = await agent.execute(createBaseRequest({ tripId: tripPenalty }));
    const committedExp = confirmedView.structuredResult.ledger.find((e) => e.state === 'COMMITTED_BOOKING')!;
    expect(committedExp.baseAmount).toBe(5000);

    // Partial refund of 1500 BEFORE cancellation
    const partialBeforeCancel = await agent.execute(
      createBaseRequest({
        tripId: tripPenalty,
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'ACCOMMODATION',
            originalAmount: 1500,
            originalCurrency: 'INR',
            relatedExpenseId: committedExp.expenseId,
            description: 'Supplier partial adjustment before cancel',
            date: '2026-11-20'
          }
        }
      })
    );
    expect(partialBeforeCancel.status).toBe('success');
    expect(partialBeforeCancel.structuredResult.totalRefundedAmount).toBe(1500);
    expect(partialBeforeCancel.structuredResult.totalCommittedSpend).toBe(3500);

    // Cancel booking in repository -> penalty 1000 leaves reversible 4000, minus prior 1500 refund -> 2500 cancelled!
    await repositoryContainer.bookingRepository.save({
      ...bkgWithPenalty,
      status: 'CANCELLED',
      updatedAt: '2026-11-10T12:00:00Z'
    });
    const afterCancelWithPenalty = await agent.execute(createBaseRequest({ tripId: tripPenalty }));
    expect(afterCancelWithPenalty.warnings.some((w) => w.code === 'CANCELLATION_PENALTY_APPLIED')).toBe(true);
    expect(afterCancelWithPenalty.structuredResult.totalRefundedAmount).toBe(1500);
    expect(afterCancelWithPenalty.structuredResult.totalCancelledAmount).toBe(2500);
    expect(afterCancelWithPenalty.structuredResult.totalCommittedSpend).toBe(1000); // Forfeited penalty retained accurately!

    // Refund exceeding remaining 1000 obligation MUST fail closed
    const excessPostCancel = await agent.execute(
      createBaseRequest({
        tripId: tripPenalty,
        metadata: {
          action: 'RECORD_REFUND',
          refund: {
            category: 'ACCOMMODATION',
            originalAmount: 1500,
            originalCurrency: 'INR',
            relatedExpenseId: committedExp.expenseId,
            description: 'Excess refund after cancel+penalty',
            date: '2026-11-20'
          }
        }
      })
    );
    expect(excessPostCancel.status).toBe('failed');
    expect(excessPostCancel.warnings.some((w) => w.code === 'REFUND_EXCEEDS_ORIGINAL_EXPENSE')).toBe(true);
  });

  it('42. [F-NEW-8] Validates all RSI secondary metrics and retains bestCandidateResult if refined iteration degrades', async () => {
    const validator = new BudgetDomainValidator();
    const req = createBaseRequest({
      tripId: 'trp_rsi_secondary_test',
      relevantTripContext: {
        tripId: 'trp_rsi_secondary_test',
        dateRange: { startDate: '2026-11-20', endDate: '2026-11-23' }, // 4 days
        party: { adults: 2, children: 0, elderly: 0 },
        constraints: {
          budgetCap: 5000,
          currency: 'INR',
          dietaryRestrictions: [],
          mobilityNeeds: [],
          preferredTransitModes: [],
          avoidTransitModes: []
        }
      }
    });

    const validCandidate = {
      tripId: 'trp_rsi_secondary_test',
      baseCurrency: 'INR',
      budgetLimit: 5000,
      totalEstimatedSpend: 2000,
      totalQuotedSpend: 0,
      totalCommittedSpend: 0,
      totalSettledSpend: 4000,
      totalRefundedAmount: 0,
      totalCancelledAmount: 0,
      remainingUncommittedBudget: 1000,
      dailyAverageBurn: 1000, // 4000 / 4
      projectedTotalSpend: 6000, // 4000 + 2000
      projectedOverspend: 1000, // 6000 - 5000
      categoryBreakdown: {
        FOOD_DINING: { allocated: 0, spent: 4000, percentUsed: 100 },
        MISCELLANEOUS: { allocated: 0, spent: 0, percentUsed: 0 }
      },
      ledger: [
        {
          expenseId: '1111cccc-1111-4111-8111-111111111111',
          category: 'FOOD_DINING' as const,
          state: 'SETTLED_EXPENSE' as const,
          originalAmount: 4000,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 4000,
          baseCurrency: 'INR',
          paidByUserId: 'usr_a',
          splitBreakdown: { usr_a: 2000, usr_b: 2000 }
        },
        {
          expenseId: '2222cccc-2222-4222-8222-222222222222',
          category: 'MISCELLANEOUS' as const,
          state: 'ESTIMATE' as const,
          originalAmount: 2000,
          originalCurrency: 'INR',
          exchangeRateUsed: 1,
          baseAmount: 2000,
          baseCurrency: 'INR'
        }
      ],
      groupBalances: [{ fromUserId: 'usr_b', toUserId: 'usr_a', amount: 2000, currency: 'INR' }],
      thresholdAlerts: [{ level: 'EXCEEDED_100_PERCENT' as const, message: 'Projected overspend' }]
    };

    // Baseline valid candidate passes with zero deficiencies
    expect(await validator.validate(validCandidate, req)).toEqual([]);

    // Deliberately corrupt each secondary metric independently and verify BLOCKING rejection
    const corruptCat = {
      ...validCandidate,
      categoryBreakdown: { FOOD_DINING: { allocated: 0, spent: 999, percentUsed: 100 } }
    };
    const catDefs = await validator.validate(corruptCat, req);
    expect(catDefs.some((d) => d.fieldPath === 'categoryBreakdown.FOOD_DINING' && d.severity === 'BLOCKING')).toBe(true);

    const corruptBurn = { ...validCandidate, dailyAverageBurn: 9999 };
    expect(
      (await validator.validate(corruptBurn, req)).some((d) => d.fieldPath === 'dailyAverageBurn' && d.severity === 'BLOCKING')
    ).toBe(true);

    const corruptProjTotal = { ...validCandidate, projectedTotalSpend: 100 };
    expect(
      (await validator.validate(corruptProjTotal, req)).some((d) => d.fieldPath === 'projectedTotalSpend' && d.severity === 'BLOCKING')
    ).toBe(true);

    const corruptOverspend = { ...validCandidate, projectedOverspend: 0 };
    expect(
      (await validator.validate(corruptOverspend, req)).some((d) => d.fieldPath === 'projectedOverspend' && d.severity === 'BLOCKING')
    ).toBe(true);

    const corruptGroup = {
      ...validCandidate,
      groupBalances: [{ fromUserId: 'usr_b', toUserId: 'usr_a', amount: 50, currency: 'INR' }]
    };
    expect(
      (await validator.validate(corruptGroup, req)).some((d) => d.fieldPath === 'groupBalances' && d.severity === 'BLOCKING')
    ).toBe(true);

    // Format response retains bestCandidateResult when degradation happens
    const compiledGraph = buildBudgetAgentGraph({ fxProvider: fxMock });
    const formatNode = (compiledGraph as any).nodes['formatResponse'];
    const degradedOut = await formatNode.invoke({
      request: req,
      startedAtMs: Date.now(),
      tripId: 'trp_rsi_secondary_test',
      baseCurrency: 'INR',
      iterationCount: 2,
      degradationDetected: true,
      rsiDecision: 'TERMINATE_DEGRADATION',
      candidateResult: corruptBurn,
      bestCandidateResult: validCandidate,
      fxRatesMap: {},
      unconvertedItems: [],
      warnings: [],
      sources: [],
      error: null
    });
    expect(degradedOut.finalResponse.structuredResult.dailyAverageBurn).toBe(1000);
  });

  it('43. [F-NEW-5a] Rejects null, numeric, object, empty, and malformed baseCurrency values without crashing or silently falling back', async () => {
    for (const badCurr of [null, 123, { code: 'USD' }, '', 'US', 'USDX', '12A', 'XYZ']) {
      const res = await agent.execute(
        createBaseRequest({
          metadata: { baseCurrency: badCurr as unknown as string }
        })
      );
      expect(res.status).toBe('failed');
      expect(res.warnings.some((w) => w.code === 'INVALID_BASE_CURRENCY')).toBe(true);
      expect(res.naturalLanguageResponse).not.toContain('toUpperCase is not a function');
    }

    // Valid currency codes normalize cleanly
    const validUsd = await agent.execute(createBaseRequest({ metadata: { baseCurrency: 'usd' } }));
    expect(validUsd.status).toBe('success');
    expect(validUsd.structuredResult.baseCurrency).toBe('USD');
  });

  it('44. [F-NEW-5b] Rejects unsupported splitMode values without coercing silently to EQUAL', async () => {
    for (const badMode of ['PERCENTAGE', 'SHARES', 'WEIGHTED', '', 123, null]) {
      const helperRes = computeSplitShares({
        totalBaseAmount: 900,
        participantIds: ['u1', 'u2', 'u3'],
        splitMode: badMode as unknown as string,
        currency: 'INR'
      });
      expect(helperRes.error).toContain('Unsupported splitMode');

      const e2eRes = await agent.execute(
        createBaseRequest({
          metadata: {
            action: 'SPLIT_EXPENSE',
            expense: {
              category: 'FOOD_DINING',
              originalAmount: 900,
              originalCurrency: 'INR',
              description: `Bad split mode ${String(badMode)}`,
              date: '2026-11-21',
              splitConfig: {
                splitMode: badMode as unknown as string,
                participants: ['u1', 'u2', 'u3']
              }
            }
          }
        })
      );
      expect(e2eRes.status).toBe('failed');
      expect(e2eRes.warnings.some((w) => w.code === 'INVALID_EXPENSE_INPUT')).toBe(true);
    }
  });

  it('45. [F-NEW-7] Applies ISO-4217 currency minor-unit precision cleanly for zero-decimal (JPY/KRW), two-decimal (INR/USD), and three-decimal (KWD) splits', async () => {
    // 1. JPY 1,000 / 3 = integer 334, 333, 333
    const jpySplit = computeSplitShares({
      totalBaseAmount: 1000,
      participantIds: ['u1', 'u2', 'u3'],
      splitMode: 'EQUAL',
      currency: 'JPY'
    });
    expect(jpySplit.splitBreakdown).toEqual({ u1: 334, u2: 333, u3: 333 });
    expect(getCurrencyMinorUnits('JPY')).toBe(0);
    expect(getCurrencyMinorUnits('KRW')).toBe(0);

    const jpyScaled = scaleSplitBreakdownToAmount({ u_b: 100, u_a: 100, u_c: 100 }, 1000, 'JPY');
    // Alphabetical tie-breaking puts remainder +1 on u_a
    expect(jpyScaled).toEqual({ u_a: 334, u_b: 333, u_c: 333 });
    expect(Object.values(jpyScaled).reduce((a, b) => a + b, 0)).toBe(1000);

    // 2. INR 1,000 / 3 = 333.34, 333.33, 333.33
    const inrSplit = computeSplitShares({
      totalBaseAmount: 1000,
      participantIds: ['u1', 'u2', 'u3'],
      splitMode: 'EQUAL',
      currency: 'INR'
    });
    expect(inrSplit.splitBreakdown).toEqual({ u1: 333.34, u2: 333.33, u3: 333.33 });

    // 3. USD 100 / 3 = 33.34, 33.33, 33.33
    const usdSplit = computeSplitShares({
      totalBaseAmount: 100,
      participantIds: ['u1', 'u2', 'u3'],
      splitMode: 'EQUAL',
      currency: 'USD'
    });
    expect(usdSplit.splitBreakdown).toEqual({ u1: 33.34, u2: 33.33, u3: 33.33 });

    // 4. Three-decimal KWD 100 / 3 = 33.334, 33.333, 33.333
    const kwdSplit = computeSplitShares({
      totalBaseAmount: 100,
      participantIds: ['u1', 'u2', 'u3'],
      splitMode: 'EQUAL',
      currency: 'KWD'
    });
    expect(kwdSplit.splitBreakdown).toEqual({ u1: 33.334, u2: 33.333, u3: 33.333 });

    // 5. End-to-end SPLIT_EXPENSE in JPY base currency
    const jpyRes = await agent.execute(
      createBaseRequest({
        tripId: 'trp_tokyo_jpy_split',
        metadata: {
          action: 'SPLIT_EXPENSE',
          baseCurrency: 'JPY',
          expense: {
            category: 'FOOD_DINING',
            originalAmount: 1000,
            originalCurrency: 'JPY',
            description: 'Tokyo ramen split in JPY',
            date: '2026-11-21',
            splitConfig: {
              splitMode: 'EQUAL',
              participants: ['u1', 'u2', 'u3']
            }
          }
        }
      })
    );
    expect(jpyRes.status).toBe('success');
    const jpyLedgerItem = jpyRes.structuredResult.ledger.find((e) => e.originalCurrency === 'JPY');
    expect(jpyLedgerItem?.splitBreakdown).toEqual({ u1: 334, u2: 333, u3: 333 });

    // 6. Invalid currency codes rejected
    for (const badCode of ['', 'ZZ', 'XYZ', '123']) {
      expect(computeSplitShares({ totalBaseAmount: 100, participantIds: ['u1', 'u2'], splitMode: 'EQUAL', currency: badCode }).error).toContain('Invalid currency code');
      expect(() => scaleSplitBreakdownToAmount({ u1: 50, u2: 50 }, 100, badCode)).toThrow(ValidationError);
      expect(() => getCurrencyMinorUnits(badCode)).toThrow(ValidationError);
    }
  });
});
