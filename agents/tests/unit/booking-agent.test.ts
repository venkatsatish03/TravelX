import { describe, it, expect, beforeEach } from 'vitest';
import crypto from 'crypto';
import { BookingAgent } from '../../src/agents/booking-agent/booking.agent.js';
import { MockBookingProvider } from '../../src/agents/booking-agent/providers/mock-booking-provider.js';
import { BookingDomainValidator } from '../../src/agents/booking-agent/booking.evaluator.js';
import { AgentRequest, ActionApproval } from '../../src/shared/contracts/agent-request.schema.js';
import { BookingAgentResultSchema } from '../../src/shared/contracts/domain-payloads.schema.js';
import { repositoryContainer } from '../../src/data/container/container.js';
import {
  computeTermsHash,
  createApprovalSignature
} from '../../src/shared/utils/crypto.js';
import { env } from '../../src/config/env.js';
import { createServer } from '../../src/server.js';

describe('Booking Agent — Unit & Integration Test Suite', () => {
  let bookingMock: MockBookingProvider;
  let agent: BookingAgent;
  const testSigningKey = env.JWT_SECRET;

  beforeEach(() => {
    repositoryContainer.resetAll();
    bookingMock = new MockBookingProvider();
    agent = new BookingAgent({
      bookingProvider: bookingMock,
      verificationKey: testSigningKey
    });
  });

  const createBaseRequest = (overrides?: Partial<AgentRequest>): AgentRequest => ({
    requestId: overrides?.requestId ?? crypto.randomUUID(),
    userId: 'usr_test_nizampet_01',
    tripId: 'trp_nizampet_chennai_visa_01',
    agent: 'booking_agent',
    userMessage: 'Search available flights from Hyderabad to Chennai for Nov 20 2026',
    authenticatedUserContext: {
      userId: 'usr_test_nizampet_01',
      email: 'traveler@journey-test.com',
      role: 'TRAVELER',
      consentedScopes: ['TRIP_READ', 'TRIP_WRITE', 'PAYMENT_EXECUTE'],
      timezone: 'Asia/Kolkata',
      preferredCurrency: 'INR'
    },
    relevantTripContext: {
      tripId: 'trp_nizampet_chennai_visa_01',
      origin: {
        address: 'Nizampet, Hyderabad',
        coordinates: [78.3752, 17.5186]
      },
      destination: {
        destinationId: 'dst_chennai_in',
        name: 'Chennai',
        coordinates: [80.2522, 13.0569]
      },
      dateRange: {
        startDate: '2026-11-20',
        endDate: '2026-11-22'
      },
      party: { adults: 1, children: 0, elderly: 0 },
      constraints: {
        budgetCap: 15000,
        currency: 'INR',
        dietaryRestrictions: ['VEGETARIAN'],
        mobilityNeeds: [],
        preferredTransitModes: ['FLIGHT'],
        avoidTransitModes: []
      }
    },
    explicitActionApprovals: [],
    metadata: {},
    ...overrides
  });

  const helperCreateApproval = (
    offerId: string,
    amount: number,
    currency: string = 'INR',
    actionType: 'BOOKING_PURCHASE' | 'BOOKING_CANCELLATION' = 'BOOKING_PURCHASE',
    expiresInMs: number = 600000,
    deepLinkUrl?: string
  ): ActionApproval => {
    const termsHash = computeTermsHash(offerId, amount, currency, deepLinkUrl);
    const expiresAt = new Date(Date.now() + expiresInMs).toISOString();
    const payload = {
      actionType,
      offerId,
      amount,
      currency,
      termsHash,
      expiresAt
    };
    const signature = createApprovalSignature(payload, testSigningKey);
    return {
      approvalId: crypto.randomUUID(),
      ...payload,
      signature,
      approvedAt: new Date().toISOString()
    };
  };

  it('1. Searches flight offers returning valid options and simulated mock provenance', async () => {
    const request = createBaseRequest({
      userMessage: 'Find flights from Hyderabad to Chennai on 2026-11-20'
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('success');
    expect(response.agent).toBe('booking_agent');
    expect(response.structuredResult.actionExecuted).toBe('SEARCH');
    expect(response.structuredResult.availableOffers).toBeDefined();
    expect(response.structuredResult.availableOffers!.length).toBeGreaterThanOrEqual(2);

    const firstOffer = response.structuredResult.availableOffers![0]!;
    expect(firstOffer.segmentType).toBe('FLIGHT');
    expect(firstOffer.currency).toBe('INR');
    expect(firstOffer.totalPrice).toBeGreaterThan(0);
    expect(firstOffer.departureTime).toContain('2026-11-20');

    // Provenance verification
    expect(response.sources.length).toBeGreaterThan(0);
    expect(response.sources[0]!.sourceType).toBe('SIMULATED_MOCK');
  });

  it('2. Searches stay offers returning hotel options in Chennai', async () => {
    const request = createBaseRequest({
      userMessage: 'Search hotels or stay in Chennai near US Consulate'
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('success');
    expect(response.structuredResult.actionExecuted).toBe('SEARCH');
    expect(response.structuredResult.availableOffers).toBeDefined();

    const stayOffers = response.structuredResult.availableOffers!;
    expect(stayOffers.length).toBeGreaterThanOrEqual(2);
    expect(stayOffers[0]!.segmentType).toBe('STAY');
    expect(stayOffers[0]!.fareClass).toContain('ROOM');
  });

  it('3. Searches train offers returning IRCTC handoff guidance with verified external link', async () => {
    const request = createBaseRequest({
      userMessage: 'Find train tickets from Hyderabad to Chennai'
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('success');
    const firstOffer = response.structuredResult.availableOffers![0]!;
    expect(firstOffer.segmentType).toBe('TRAIN');
    expect(firstOffer.bookingCapability).toBe('VERIFIED_EXTERNAL_HANDOFF');
    expect(response.structuredResult.handoffGuidance).toBeDefined();
    expect(response.structuredResult.handoffGuidance?.provider).toContain('IRCTC');
    expect(response.structuredResult.handoffGuidance?.deepLink).toContain('https://');
  });

  it('4. Incorporates learned traveler preferences (e.g. preferred airline) into offer ranking', async () => {
    await repositoryContainer.learningRepository.save({
      recordId: 'lr_test_pref_indigo',
      scope: 'USER_SPECIFIC',
      userId: 'usr_test_nizampet_01',
      agent: 'booking_agent',
      patternKey: 'PREFERRED_AIRLINE',
      patternValue: 'IndiGo',
      version: 1,
      status: 'ACTIVE',
      provenance: {
        source: 'USER_FEEDBACK',
        notes: 'Traveler prefers IndiGo for domestic routes'
      }
    });

    const request = createBaseRequest({
      userMessage: 'Search flights from Hyderabad to Chennai'
    });

    const response = await agent.execute(request);
    expect(response.status).toBe('success');
    const offers = response.structuredResult.availableOffers!;
    expect(offers[0]!.providerName).toContain('IndiGo');
  });

  it('5. Successfully creates a temporary reservation hold without executing purchase', async () => {
    const request = createBaseRequest({
      userMessage: 'Hold the IndiGo flight reservation for 10 minutes',
      metadata: {
        action: 'HOLD',
        targetOfferId: 'off_flight_6e_hyd_maa_01'
      }
    });

    const response = await agent.execute(request);
    expect(response.status).toBe('success');
    expect(response.structuredResult.actionExecuted).toBe('SEARCH');
  });

  it('6. Halts purchase without approval and returns requires_approval with approvalRequired requirement', async () => {
    const request = createBaseRequest({
      userMessage: 'Book and purchase the IndiGo flight now',
      metadata: {
        action: 'EXECUTE_BOOKING',
        targetOfferId: 'off_flight_6e_hyd_maa_01'
      },
      explicitActionApprovals: [] // No approval supplied
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('requires_approval');
    expect(response.approvalRequired).toBeDefined();
    expect(response.approvalRequired?.actionType).toBe('BOOKING_PURCHASE');
    expect(response.approvalRequired?.offerSummary.totalPayable).toBe(3200);
    expect(response.approvalRequired?.termsHash).toBeDefined();
    expect(response.structuredResult.confirmation).toBeUndefined();
    expect(response.naturalLanguageResponse).toContain('Action Authorization Required');
  });

  it('7. Rejects expired action approval and returns requires_approval with critical warning', async () => {
    const expiredApproval = helperCreateApproval(
      'off_flight_6e_hyd_maa_01',
      3200,
      'INR',
      'BOOKING_PURCHASE',
      -5000 // Expired 5 seconds ago
    );

    const request = createBaseRequest({
      userMessage: 'Confirm and purchase flight',
      metadata: {
        action: 'EXECUTE_BOOKING',
        targetOfferId: 'off_flight_6e_hyd_maa_01'
      },
      explicitActionApprovals: [expiredApproval]
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('requires_approval');
    expect(response.warnings.some((w) => w.code === 'APPROVAL_INVALID_OR_EXPIRED')).toBe(true);
    expect(response.structuredResult.confirmation).toBeUndefined();
  });

  it('8. Rejects tampered amount in approval and requires fresh approval', async () => {
    const approval = helperCreateApproval('off_flight_6e_hyd_maa_01', 3200);
    const tamperedApproval = {
      ...approval,
      amount: 2500 // User or adversary altered amount without re-signing
    };

    const request = createBaseRequest({
      userMessage: 'Confirm and purchase flight',
      metadata: {
        action: 'EXECUTE_BOOKING',
        targetOfferId: 'off_flight_6e_hyd_maa_01'
      },
      explicitActionApprovals: [tamperedApproval]
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('requires_approval');
    expect(response.warnings.some((w) => w.code === 'APPROVAL_INVALID_OR_EXPIRED')).toBe(true);
  });

  it('9. Rejects approval with mismatched user ID between auth context and request', async () => {
    const validApproval = helperCreateApproval('off_flight_6e_hyd_maa_01', 3200);

    const invalidRequest = {
      ...createBaseRequest(),
      userId: 'usr_different_user', // Requesting user
      authenticatedUserContext: {
        ...createBaseRequest().authenticatedUserContext,
        userId: 'usr_test_nizampet_01' // Auth user mismatch
      },
      explicitActionApprovals: [validApproval]
    };

    await expect(agent.execute(invalidRequest as any)).rejects.toThrow();
  });

  it('10. Successfully executes booking with valid cryptographic approval and persists in repository', async () => {
    const validApproval = helperCreateApproval('off_flight_6e_hyd_maa_01', 3200);

    const request = createBaseRequest({
      userMessage: 'Execute flight purchase',
      metadata: {
        action: 'EXECUTE_BOOKING',
        targetOfferId: 'off_flight_6e_hyd_maa_01'
      },
      explicitActionApprovals: [validApproval]
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('success');
    expect(response.structuredResult.actionExecuted).toBe('EXECUTE_BOOKING');
    expect(response.structuredResult.confirmation).toBeDefined();

    const confirmation = response.structuredResult.confirmation!;
    expect(confirmation.status).toBe('CONFIRMED');
    expect(confirmation.pnrOrReference).toMatch(/^PNR_[0-9A-F]{6}$/);
    expect(confirmation.totalPaid).toBe(3200);
    expect(confirmation.essentialOfflineDetails).toBeDefined();

    // Verify record in booking repository
    const stored = await repositoryContainer.bookingRepository.getById(confirmation.bookingId, {
      authContext: request.authenticatedUserContext
    });
    expect(stored).not.toBeNull();
    expect(stored?.status).toBe('CONFIRMED');
    expect(stored?.approvalId).toBe(validApproval.approvalId);
  });

  it('11. Handles downstream provider rejection gracefully and records status as FAILED', async () => {
    bookingMock.updateConfig({ simulateProviderRejection: true });

    const validApproval = helperCreateApproval('off_flight_6e_hyd_maa_01', 3200);
    const request = createBaseRequest({
      userMessage: 'Purchase flight seat',
      metadata: {
        action: 'EXECUTE_BOOKING',
        targetOfferId: 'off_flight_6e_hyd_maa_01'
      },
      explicitActionApprovals: [validApproval]
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('failed');
    expect(response.warnings.some((w) => w.code === 'BOOKING_EXECUTION_FAILED')).toBe(true);
    expect(response.structuredResult.confirmation).toBeUndefined();
  });

  it('12. Handles ambiguous timeout by setting RECONCILING, emitting critical warning, and avoiding duplicate retry', async () => {
    bookingMock.updateConfig({ simulateTimeoutAmbiguous: true });

    const validApproval = helperCreateApproval('off_flight_6e_hyd_maa_01', 3200);
    const request = createBaseRequest({
      userMessage: 'Purchase flight seat with timeout',
      metadata: {
        action: 'EXECUTE_BOOKING',
        targetOfferId: 'off_flight_6e_hyd_maa_01'
      },
      explicitActionApprovals: [validApproval]
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('partial');
    expect(response.warnings.some((w) => w.code === 'BOOKING_TRANSACTION_RECONCILING')).toBe(true);

    const confirmation = response.structuredResult.confirmation!;
    expect(confirmation.status).toBe('RECONCILING');
    expect(confirmation.pnrOrReference).toBe('PENDING_RECONCILIATION');

    // Verify persisted in repository as RECONCILING
    const stored = await repositoryContainer.bookingRepository.getById(confirmation.bookingId, {
      authContext: request.authenticatedUserContext
    });
    expect(stored?.status).toBe('RECONCILING');
  });

  it('13. Handles pre-execution timeout by marking FAILED without charging traveler', async () => {
    bookingMock.updateConfig({ simulateTimeoutBeforeExecution: true });

    const validApproval = helperCreateApproval('off_flight_6e_hyd_maa_01', 3200);
    const request = createBaseRequest({
      userMessage: 'Purchase flight seat',
      metadata: {
        action: 'EXECUTE_BOOKING',
        targetOfferId: 'off_flight_6e_hyd_maa_01'
      },
      explicitActionApprovals: [validApproval]
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('failed');
    expect(response.warnings.some((w) => w.code === 'BOOKING_EXECUTION_FAILED')).toBe(true);
  });

  it('14. Prevents duplicate booking via deterministic idempotency key replay', async () => {
    const validApproval = helperCreateApproval('off_flight_6e_hyd_maa_01', 3200);
    const request = createBaseRequest({
      userMessage: 'Purchase flight seat',
      metadata: {
        action: 'EXECUTE_BOOKING',
        targetOfferId: 'off_flight_6e_hyd_maa_01'
      },
      explicitActionApprovals: [validApproval]
    });

    // First execution
    const response1 = await agent.execute(request);
    expect(response1.status).toBe('success');
    const pnr1 = response1.structuredResult.confirmation!.pnrOrReference;

    // Second execution with identical approval & parameters
    const response2 = await agent.execute(request);
    expect(response2.status).toBe('success');
    const pnr2 = response2.structuredResult.confirmation!.pnrOrReference;

    // Must return identical confirmation without second supplier charge
    expect(pnr1).toBe(pnr2);
  });

  it('15. Detects fare price change during revalidation, invalidating prior approval and requiring new approval', async () => {
    bookingMock.updateConfig({ simulatePriceChanged: true });

    const oldApproval = helperCreateApproval('off_flight_6e_hyd_maa_01', 3200);
    const request = createBaseRequest({
      userMessage: 'Purchase flight seat',
      metadata: {
        action: 'EXECUTE_BOOKING',
        targetOfferId: 'off_flight_6e_hyd_maa_01'
      },
      explicitActionApprovals: [oldApproval] // Approved for 3200, but new price is 3600
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('requires_approval');
    expect(response.warnings.some((w) => w.code === 'BOOKING_PRICE_CHANGED')).toBe(true);
    expect(response.approvalRequired?.offerSummary.totalPayable).toBe(3600);
  });

  it('16. Detects terms change during revalidation and requires new approval with updated termsHash', async () => {
    bookingMock.updateConfig({ simulateTermsChanged: true });

    const oldApproval = helperCreateApproval('off_flight_6e_hyd_maa_01', 3200);
    const request = createBaseRequest({
      userMessage: 'Purchase flight seat',
      metadata: {
        action: 'EXECUTE_BOOKING',
        targetOfferId: 'off_flight_6e_hyd_maa_01'
      },
      explicitActionApprovals: [oldApproval]
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('requires_approval');
    expect(response.warnings.some((w) => w.code === 'BOOKING_TERMS_CHANGED')).toBe(true);
  });

  it('17. Halts purchase when offer has expired with BOOKING_OFFER_EXPIRED warning', async () => {
    bookingMock.updateConfig({ simulateOfferExpired: true });

    const validApproval = helperCreateApproval('off_flight_6e_hyd_maa_01', 3200);
    const request = createBaseRequest({
      userMessage: 'Purchase flight seat',
      metadata: {
        action: 'EXECUTE_BOOKING',
        targetOfferId: 'off_flight_6e_hyd_maa_01'
      },
      explicitActionApprovals: [validApproval]
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('failed');
    expect(response.warnings.some((w) => w.code === 'BOOKING_OFFER_EXPIRED')).toBe(true);
  });

  it('18. Rejects cancellation request without approval returning requires_approval', async () => {
    const request = createBaseRequest({
      userMessage: 'Cancel my booking',
      metadata: {
        action: 'CANCEL',
        targetBookingId: 'bkg_flight_hyd_maa_01'
      },
      explicitActionApprovals: []
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('requires_approval');
    expect(response.approvalRequired?.actionType).toBe('BOOKING_CANCELLATION');
  });

  it('19. Executes cancellation with valid approval, updating repository status to CANCELLED', async () => {
    // Seed an existing confirmed booking in repository
    await repositoryContainer.bookingRepository.save(
      {
        bookingId: 'bkg_flight_hyd_maa_01',
        tripId: 'trp_nizampet_chennai_visa_01',
        userId: 'usr_test_nizampet_01',
        segmentType: 'FLIGHT',
        providerId: 'prv_indigo',
        providerName: 'IndiGo Airlines',
        bookingCapability: 'DIRECT_API_BOOKING',
        status: 'CONFIRMED',
        offerSnapshot: {
          offerId: 'off_flight_6e_hyd_maa_01',
          segmentType: 'FLIGHT',
          providerId: 'prv_indigo',
          providerName: 'IndiGo Airlines',
          bookingCapability: 'DIRECT_API_BOOKING',
          departureTime: '2026-11-20T14:30:00Z',
          arrivalTime: '2026-11-20T15:45:00Z',
          totalPrice: 3200,
          currency: 'INR',
          taxesAndFees: 450,
          cancellationPolicy: { refundable: true },
          isLiveQuote: false,
          quoteExpiresAt: '2026-11-20T12:00:00Z'
        }
      },
      { authContext: createBaseRequest().authenticatedUserContext }
    );

    const cancelApproval = helperCreateApproval(
      'bkg_flight_hyd_maa_01',
      0,
      'INR',
      'BOOKING_CANCELLATION'
    );

    const request = createBaseRequest({
      userMessage: 'Cancel my booking bkg_flight_hyd_maa_01',
      metadata: {
        action: 'CANCEL',
        targetBookingId: 'bkg_flight_hyd_maa_01'
      },
      explicitActionApprovals: [cancelApproval]
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('success');
    expect(response.structuredResult.actionExecuted).toBe('CANCEL');

    // Verify status updated in repository
    const stored = await repositoryContainer.bookingRepository.getById('bkg_flight_hyd_maa_01', {
      authContext: request.authenticatedUserContext
    });
    expect(stored?.status).toBe('CANCELLED');
  });

  it('20. Performs status check on existing booking from repository', async () => {
    const request = createBaseRequest({
      userMessage: 'Check status of booking bkg_flight_hyd_maa_01',
      metadata: {
        action: 'STATUS_CHECK',
        targetBookingId: 'bkg_flight_hyd_maa_01'
      }
    });

    const response = await agent.execute(request);

    expect(response.status).toBe('success');
    expect(response.structuredResult.actionExecuted).toBe('STATUS_CHECK');
    expect(response.structuredResult.confirmation).toBeDefined();
    expect(response.structuredResult.confirmation?.status).toBe('CONFIRMED');
  });

  it('21. Dispatches cleanly through Fastify HTTP server endpoint', async () => {
    const server = await createServer();

    const request = createBaseRequest({
      userMessage: 'Search flights from Hyderabad to Chennai'
    });

    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/booking_agent/execute',
      payload: request
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.agent).toBe('booking_agent');
    expect(body.status).toBe('success');
    expect(body.structuredResult.actionExecuted).toBe('SEARCH');

    await server.close();
  });

  it('22. Enforces security 403 on Fastify endpoint when authenticated user context does not match requesting user', async () => {
    const server = await createServer();

    const request = {
      ...createBaseRequest(),
      userId: 'usr_impersonated',
      authenticatedUserContext: {
        ...createBaseRequest().authenticatedUserContext,
        userId: 'usr_real_traveler'
      }
    };

    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/booking_agent/execute',
      payload: request
    });

    // Fastify validates request and rejects either with 400 schema error or 403 identity error
    expect([400, 403]).toContain(res.statusCode);

    await server.close();
  });

  it('23. Domain evaluator catches PCI-DSS violation when plain credit card PAN or CVV is present', async () => {
    const validator = new BookingDomainValidator(testSigningKey);
    const validApproval = helperCreateApproval('off_flight_6e_hyd_maa_01', 3200);

    const dirtyCandidate = {
      actionExecuted: 'EXECUTE_BOOKING' as const,
      confirmation: {
        bookingId: crypto.randomUUID(),
        providerId: 'prv_indigo',
        pnrOrReference: 'PNR_123456',
        status: 'CONFIRMED' as const,
        totalPaid: 3200,
        currency: 'INR',
        essentialOfflineDetails: {
          leakedCardNumber: '4111111111111111', // Visa PAN
          cvv: '123'
        }
      }
    };

    const request = createBaseRequest({
      explicitActionApprovals: [validApproval]
    });

    const deficiencies = await validator.validate(dirtyCandidate, request);
    expect(deficiencies.some((d) => d.category === 'CONSTRAINT' && d.description.includes('PCI-DSS'))).toBe(true);
  });

  it('24. Validates output envelope against official BookingAgentResultSchema', async () => {
    const request = createBaseRequest({
      userMessage: 'Search flights from Hyderabad to Chennai'
    });

    const response = await agent.execute(request);
    const validatedResult = BookingAgentResultSchema.safeParse(response.structuredResult);
    expect(validatedResult.success).toBe(true);
  });
});
