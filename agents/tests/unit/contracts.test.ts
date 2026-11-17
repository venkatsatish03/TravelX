import { describe, it, expect } from 'vitest';
import {
  AgentRequestSchema,
  AgentResponseSchema,
  SafetyAgentAdvisoryContextSchema,
  LocalPlaceSchema,
  DiscoveryAgentResultSchema,
  ActionApproval
} from '../../src/shared/contracts/index.js';
import {
  computeTermsHash,
  generateIdempotencyKey,
  createApprovalSignature,
  verifyApprovalSignature,
  verifyActionAuthorization
} from '../../src/shared/utils/crypto.js';
import { validateSchema } from '../../src/shared/utils/validation.js';
import { OwnershipError, ValidationError } from '../../src/shared/errors/agent.error.js';

describe('Shared Contracts & Utility Tests', () => {
  it('validates a valid AgentRequest correctly', () => {
    const rawRequest = {
      requestId: '11111111-1111-4111-8111-111111111111',
      userId: 'usr_test_nizampet_01',
      agent: 'itinerary_agent',
      userMessage: 'Plan my visa interview trip to Chennai from Nizampet',
      authenticatedUserContext: {
        userId: 'usr_test_nizampet_01',
        email: 'traveler@test.com',
        role: 'TRAVELER',
        consentedScopes: ['TRIP_WRITE'],
        timezone: 'Asia/Kolkata',
        preferredCurrency: 'INR'
      },
      relevantTripContext: {
        tripId: 'trp_test_01',
        eventCriticality: {
          eventType: 'VISA_INTERVIEW',
          minimumArrivalBufferMinutes: 120
        }
      }
    };

    const parsed = validateSchema(AgentRequestSchema, rawRequest, 'AgentRequest');
    expect(parsed.agent).toBe('itinerary_agent');
    expect(parsed.relevantTripContext.eventCriticality?.minimumArrivalBufferMinutes).toBe(120);
  });

  it('rejects an AgentRequest when authenticatedUserContext.userId does not match request.userId', () => {
    const mismatchedRequest = {
      requestId: '11111111-1111-4111-8111-111111111111',
      userId: 'usr_target_victim',
      agent: 'itinerary_agent',
      userMessage: 'Access unauthorized trip',
      authenticatedUserContext: {
        userId: 'usr_attacker_session',
        email: 'attacker@test.com',
        role: 'TRAVELER',
        consentedScopes: []
      },
      relevantTripContext: {}
    };

    expect(() => validateSchema(AgentRequestSchema, mismatchedRequest, 'AgentRequest')).toThrow(ValidationError);
  });

  it('rejects an AgentRequest missing mandatory fields', () => {
    const invalidRequest = {
      requestId: 'not-a-uuid',
      userMessage: ''
    };

    expect(() => validateSchema(AgentRequestSchema, invalidRequest, 'AgentRequest')).toThrow(ValidationError);
  });

  it('creates and verifies cryptographic approval signatures accurately', () => {
    const secretKey = 'super_secure_vault_signing_key_for_user_session';
    const termsHash = computeTermsHash('off_flight_6e_01', 3850, 'INR', 'https://indigo.in/terms');
    const expiresAt = new Date(Date.now() + 600000).toISOString(); // 10 mins in future

    const approvalBase = {
      actionType: 'BOOKING_PURCHASE' as const,
      offerId: 'off_flight_6e_01',
      amount: 3850,
      currency: 'INR',
      termsHash,
      expiresAt
    };

    const signature = createApprovalSignature(approvalBase, secretKey);

    const fullApproval: ActionApproval = {
      approvalId: '11111111-1111-4111-8111-111111111111',
      ...approvalBase,
      signature,
      approvedAt: new Date().toISOString()
    };

    // 1. Verify valid signature
    const verification = verifyApprovalSignature(fullApproval, secretKey);
    expect(verification.valid).toBe(true);

    // 2. Reject altered amount (tampering)
    const tamperedApproval = { ...fullApproval, amount: 3851 };
    const tamperedVerification = verifyApprovalSignature(tamperedApproval, secretKey);
    expect(tamperedVerification.valid).toBe(false);
    expect(tamperedVerification.reason).toContain('Cryptographic signature mismatch');

    // 3. Reject expired approval
    const expiredApproval: ActionApproval = {
      ...fullApproval,
      expiresAt: new Date(Date.now() - 1000).toISOString()
    };
    const expiredVerification = verifyApprovalSignature(expiredApproval, secretKey);
    expect(expiredVerification.valid).toBe(false);
    expect(expiredVerification.reason).toContain('Approval expired');
  });

  it('validates the Safety Agent advisory integration schema', () => {
    const advisoryPayload = {
      sourceAgent: 'safety_agent' as const,
      countryCode: 'IN',
      advisoryLevel: 'LEVEL_1_NORMAL' as const,
      officialSource: 'Ministry of External Affairs India',
      advisorySummary: 'Normal standard precautions apply across urban Tamil Nadu.',
      retrievedAt: new Date().toISOString()
    };

    const parsed = validateSchema(SafetyAgentAdvisoryContextSchema, advisoryPayload, 'SafetyAdvisory');
    expect(parsed.sourceAgent).toBe('safety_agent');
    expect(parsed.advisoryLevel).toBe('LEVEL_1_NORMAL');
  });

  it('validates an AgentResponse with schemaVersion 2.0', () => {
    const rawResponse = {
      requestId: '11111111-1111-4111-8111-111111111111',
      agent: 'budget_agent',
      agentVersion: '1.0.0',
      status: 'success',
      structuredResult: {
        totalCost: 15000
      },
      naturalLanguageResponse: 'Your estimated total budget is INR 15,000.',
      warnings: [],
      sources: [
        {
          provider: 'MOCK_FX',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString()
        }
      ],
      timestamps: {
        receivedAt: new Date().toISOString(),
        processedAt: new Date().toISOString(),
        completedAt: new Date().toISOString()
      },
      schemaVersion: '2.0',
      trace: {
        traceId: '11111111-1111-4111-8111-111111111111',
        spanId: '22222222-2222-4222-8222-222222222222',
        executionDurationMs: 42,
        rsiIterations: 1
      }
    };

    const parsed = validateSchema(AgentResponseSchema, rawResponse, 'AgentResponse');
    expect(parsed.status).toBe('success');
    expect(parsed.schemaVersion).toBe('2.0');
  });

  it('computes deterministic terms hashes and idempotency keys', () => {
    const hash1 = computeTermsHash('off_123', 5000, 'INR', 'https://terms.example.com');
    const hash2 = computeTermsHash('off_123', 5000, 'INR', 'https://terms.example.com');
    const hashDifferentPrice = computeTermsHash('off_123', 5001, 'INR', 'https://terms.example.com');

    expect(hash1).toBe(hash2);
    expect(hash1).not.toBe(hashDifferentPrice);

    const idempotency = generateIdempotencyKey(['user1', 'trip1', 'BOOK_FLIGHT']);
    expect(idempotency).toHaveLength(64);
  });

  it('throws OwnershipError with 403 status code', () => {
    const error = new OwnershipError('Access denied');
    expect(error.statusCode).toBe(403);
    expect(error.code).toBe('UNAUTHORIZED_USER_ACCESS');
  });

  describe('verifyActionAuthorization', () => {
    const secretKey = 'test_action_authorization_secret_key';
    const offerId = 'off_indigo_6e452';
    const amount = 3200;
    const currency = 'INR';
    const termsUrl = 'https://indigo.in/booking-terms';
    const termsHash = computeTermsHash(offerId, amount, currency, termsUrl);
    const expiresAt = new Date(Date.now() + 600000).toISOString();

    const approvalBase = {
      actionType: 'BOOKING_PURCHASE' as const,
      offerId,
      amount,
      currency,
      termsHash,
      expiresAt
    };

    const signature = createApprovalSignature(approvalBase, secretKey);
    const validApproval: ActionApproval = {
      approvalId: '22222222-2222-4222-8222-222222222222',
      ...approvalBase,
      signature,
      approvedAt: new Date().toISOString()
    };

    const validContext = {
      requestingUserId: 'usr_test_nizampet_01',
      authenticatedUserId: 'usr_test_nizampet_01',
      expectedActionType: 'BOOKING_PURCHASE',
      expectedOfferId: offerId,
      expectedAmount: amount,
      expectedCurrency: currency,
      termsUrl,
      verificationKey: secretKey
    };

    it('approves execution when all constraints and signatures match', () => {
      const result = verifyActionAuthorization(validApproval, validContext);
      expect(result.valid).toBe(true);
      expect(result.reason).toBeUndefined();
    });

    it('rejects execution when caller identity does not match authenticated identity', () => {
      const hijackedContext = {
        ...validContext,
        authenticatedUserId: 'usr_impersonator_99'
      };
      const result = verifyActionAuthorization(validApproval, hijackedContext);
      expect(result.valid).toBe(false);
      expect(result.reason).toContain('User mismatch');
    });

    it('rejects execution when action type mismatches', () => {
      const mismatchedActionContext = {
        ...validContext,
        expectedActionType: 'BOOKING_CANCELLATION'
      };
      const result = verifyActionAuthorization(validApproval, mismatchedActionContext);
      expect(result.valid).toBe(false);
      expect(result.reason).toContain('Action type mismatch');
    });

    it('rejects execution when offer ID does not match target', () => {
      const mismatchedOfferContext = {
        ...validContext,
        expectedOfferId: 'off_different_carrier_99'
      };
      const result = verifyActionAuthorization(validApproval, mismatchedOfferContext);
      expect(result.valid).toBe(false);
      expect(result.reason).toContain('Offer ID mismatch');
    });

    it('rejects execution when target price was changed', () => {
      const priceIncreasedContext = {
        ...validContext,
        expectedAmount: 3800
      };
      const result = verifyActionAuthorization(validApproval, priceIncreasedContext);
      expect(result.valid).toBe(false);
      expect(result.reason).toContain('Amount mismatch');
    });

    it('rejects execution when terms URL hash mismatches', () => {
      const alteredTermsContext = {
        ...validContext,
        termsUrl: 'https://indigo.in/updated-strict-terms-2027'
      };
      const result = verifyActionAuthorization(validApproval, alteredTermsContext);
      expect(result.valid).toBe(false);
      expect(result.reason).toContain('Terms hash mismatch');
    });
  });

  describe('Discovery Agent Data Contract (Section 3.5)', () => {
    const baseLocalPlace = {
      placeId: 'plc_contract_test_01',
      name: 'Charminar Heritage Roastery',
      category: 'FOOD' as const,
      coordinates: [78.4426, 17.42] as [number, number],
      address: 'Banjara Hills, Hyderabad',
      distanceMeters: 1200,
      openingHoursToday: {
        isOpen: true,
        openTime: '08:00',
        closeTime: '22:00'
      },
      dietaryCompatibility: ['VEGETARIAN'],
      accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
      priceBand: 'LOW' as const,
      verifiedBy: 'CURATED_PARTNER' as const,
      evidenceRationale: 'Quiet courtyard coffee roastery with verified price and accessibility.'
    };

    it('parses backward-compatible Section 3.5 minimal LocalPlace & DiscoveryAgentResult payloads', () => {
      const parsedPlace = validateSchema(LocalPlaceSchema, baseLocalPlace, 'LocalPlaceMinimal');
      expect(parsedPlace.openingHoursToday.isOpen).toBe(true);
      expect(parsedPlace.priceBand).toBe('LOW');

      const minimalResult = {
        destinationId: 'dst_hyderabad_in',
        searchRadiusMeters: 10000,
        curatedPlaces: [parsedPlace],
        appliedDietaryFilters: ['VEGETARIAN'],
        appliedAccessibilityFilters: ['WHEELCHAIR_ACCESSIBLE']
      };
      const parsedResult = validateSchema(DiscoveryAgentResultSchema, minimalResult, 'DiscoveryResultMinimal');
      expect(parsedResult.curatedPlaces).toHaveLength(1);
    });

    it('accepts nullable isOpen and priceBand alongside all hoursStatus, priceStatus, and familyFriendly states', () => {
      const hoursStatuses = ['CONFIRMED_OPEN', 'CONFIRMED_CLOSED', 'ESTIMATED_SCHEDULE', 'STALE', 'UNKNOWN', 'UNAVAILABLE'] as const;
      const priceStatuses = ['CONFIRMED', 'ESTIMATED', 'UNKNOWN', 'UNAVAILABLE'] as const;

      for (const hoursStatus of hoursStatuses) {
        const isUnknownHours = hoursStatus === 'UNKNOWN' || hoursStatus === 'UNAVAILABLE' || hoursStatus === 'STALE';
        const p = validateSchema(
          LocalPlaceSchema,
          {
            ...baseLocalPlace,
            openingHoursToday: {
              isOpen: isUnknownHours ? null : hoursStatus === 'CONFIRMED_OPEN',
              hoursStatus
            }
          },
          `LocalPlace_${hoursStatus}`
        );
        expect(p.openingHoursToday.hoursStatus).toBe(hoursStatus);
      }

      for (const priceStatus of priceStatuses) {
        const isUnknownPrice = priceStatus === 'UNKNOWN' || priceStatus === 'UNAVAILABLE';
        const p = validateSchema(
          LocalPlaceSchema,
          {
            ...baseLocalPlace,
            priceStatus,
            priceBand: isUnknownPrice ? null : 'MEDIUM'
          },
          `LocalPlace_${priceStatus}`
        );
        expect(p.priceBand).toBe(isUnknownPrice ? null : 'MEDIUM');
      }

      for (const fam of [true, false, null, undefined]) {
        const p = validateSchema(
          LocalPlaceSchema,
          { ...baseLocalPlace, ...(fam === undefined ? {} : { familyFriendly: fam }) },
          'LocalPlace_family'
        );
        expect(p.familyFriendly).toBe(fam);
      }
    });

    it('validates extended optional Discovery fields and rejects malformed scores or provenance enums', () => {
      const richPlace = validateSchema(
        LocalPlaceSchema,
        {
          ...baseLocalPlace,
          subCategory: 'coffee_shop',
          openingHoursToday: { isOpen: null, hoursStatus: 'UNKNOWN' },
          priceBand: null,
          priceStatus: 'UNKNOWN',
          familyFriendly: null,
          relevanceScore: 0.875,
          scoreBreakdown: {
            interestFit: 0.9,
            preferenceFit: 0.85,
            contextualFit: 0.8,
            proximityFit: 0.9,
            ratingSignal: 0.88,
            diversityBonus: 0.9,
            totalScore: 0.875
          },
          sourceType: 'SIMULATED_MOCK',
          retrievedAt: new Date().toISOString(),
          isStale: false,
          matchedReasons: ['Matches coffee_shop'],
          caveats: ['Price unknown'],
          tags: ['CAFE'],
          attributeConflicts: [],
          attributeProvenance: {
            rating: { sourceType: 'LIVE_API', verifiedBy: 'CURATED_PARTNER', sourcePlaceId: 'plc_supp_1' }
          }
        },
        'LocalPlaceExtended'
      );

      const richResult = validateSchema(
        DiscoveryAgentResultSchema,
        {
          destinationId: 'dst_hyderabad_in',
          searchRadiusMeters: 15000,
          curatedPlaces: [richPlace],
          appliedDietaryFilters: ['VEGETARIAN'],
          appliedAccessibilityFilters: [],
          clarificationRequired: false,
          querySummary: 'Returned 1 verified venue.',
          hardExclusionsApplied: ['Excluded 1 cross-destination venue'],
          diversitySummary: {
            totalEvaluated: 5,
            returnedCount: 1,
            categoryDistribution: { FOOD: 1 },
            diversityMode: 'SINGLE_CATEGORY_FOCUSED'
          },
          appliedFilters: {
            requestedCategories: ['FOOD'],
            excludedCategories: ['SCENIC'],
            maxBudgetBand: 'MEDIUM',
            strictBudgetFilter: true,
            strictFamilySuitability: false,
            requestedWeekday: 1,
            localityFocus: 'Banjara Hills',
            openNowRequested: false,
            timeOfDay: 'MORNING',
            destinationTimezone: 'Asia/Kolkata',
            destinationTimezoneProvenance: 'ESTABLISHED_DESTINATION_MAPPING',
            travelerTimezone: 'UTC'
          },
          rankingWeightsUsed: {
            interestFit: 0.3,
            preferenceFit: 0.25,
            contextualFit: 0.15,
            proximityFit: 0.15,
            ratingSignal: 0.1,
            diversityBonus: 0.05
          }
        },
        'DiscoveryAgentResultExtended'
      );
      expect(richResult.appliedFilters?.destinationTimezone).toBe('Asia/Kolkata');

      expect(() =>
        validateSchema(
          LocalPlaceSchema,
          { ...baseLocalPlace, relevanceScore: 1.5 },
          'BadRelevanceScore'
        )
      ).toThrow(ValidationError);

      expect(() =>
        validateSchema(
          LocalPlaceSchema,
          { ...baseLocalPlace, openingHoursToday: { isOpen: null, hoursStatus: 'INVALID_STATUS' } },
          'BadHoursStatus'
        )
      ).toThrow(ValidationError);
    });
  });
});
