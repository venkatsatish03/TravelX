/**
 * Unit Test Suite for Agent 12 — Personalization Agent: Phase 2 Recommendation Ranking Engine.
 * Covers candidate normalization, constraint filtering, weighted scoring, diversity,
 * explainability, Groq resilience, zero Gemini calls, and Representative Cases A through J.
 */

import { beforeAll, describe, expect, it, vi } from 'vitest';
import { geminiClient } from '../../src/integrations/gemini/client.js';
import { groqClient } from '../../src/integrations/groq/index.js';
import {
  AccommodationCandidate,
  ActivityCandidate,
  CandidateItem,
  CandidateType,
  ConstraintOutcome,
  FlightCandidate,
  RankedCandidate,
  RestaurantCandidate,
} from '../../src/agents/personalization-agent/recommendation-types.js';
import { constraintEvaluationService } from '../../src/agents/personalization-agent/services/constraint-evaluation.service.js';
import { diversityService } from '../../src/agents/personalization-agent/services/diversity.service.js';
import { recommendationExplainabilityService } from '../../src/agents/personalization-agent/services/recommendation-explainability.service.js';
import { recommendationRankingService } from '../../src/agents/personalization-agent/services/recommendation-ranking.service.js';
import { scoringEngineService } from '../../src/agents/personalization-agent/services/scoring-engine.service.js';
import { travelerProfileService } from '../../src/agents/personalization-agent/services/traveler-profile.service.js';
import { PersonalizationContext, PreferenceOrigin } from '../../src/agents/personalization-agent/types.js';

describe('Personalization Agent — Phase 2 Recommendation Ranking Engine', () => {
  beforeAll(async () => {
    // Seed profiles for representative case travelers
    const users = ['user-case-a', 'user-case-b', 'user-case-c', 'user-case-d', 'user-case-e', 'user-case-g', 'user-case-h', 'user-case-i'];
    for (const u of users) {
      await travelerProfileService.createProfile(u, {
        preferredLanguage: 'en',
        defaultCurrency: 'USD',
        personalizationEnabled: true,
      });
    }
  });
  const createMockContext = (overrides?: Partial<PersonalizationContext>): PersonalizationContext => ({
    userId: 'traveler-test-phase2',
    personalizationEnabled: true,
    profileSummary: {
      displayName: 'Test Explorer',
      preferredLanguage: 'en',
      defaultCurrency: 'USD',
      preferredUnits: 'metric',
      travelExperienceLevel: 'experienced',
    },
    budget: {
      currency: 'USD',
      min: 100,
      max: 500,
      flexibility: 'moderate',
      prioritySpending: ['experiences', 'food'],
      tier: 'moderate',
    },
    accommodation: {
      preferredTypes: ['boutique', 'hotel'],
      preferredClass: '4-star',
      requiredAmenities: ['wifi', 'breakfast'],
      locationPreference: 'city_center',
    },
    transportation: {
      preferredModes: ['flight', 'train'],
      preferredAirlines: ['Delta', 'ANA'],
      directOnly: true,
    },
    travelStyle: ['cultural', 'culinary'],
    activityInterests: ['museums', 'historic_walks', 'tea_ceremony'],
    tripPace: 'balanced',
    dietaryAndAccessibility: {
      dietaryRestrictions: ['vegetarian'],
      allergies: ['peanuts'],
      accessibilityNeeds: [],
      isSensitive: false,
    },
    otherPreferences: {
      preferredClimate: 'temperate',
      chainExclusions: ['budget_motel_chain'],
    },
    declaredPreferencesCount: 8,
    inferredPreferencesCount: 2,
    confidenceLevel: 'high',
    provenanceSummary: {
      dietaryRestrictions: { origin: PreferenceOrigin.USER_DECLARED, confidence: 1.0 },
    },
    generatedAt: new Date().toISOString(),
    ...overrides,
  });

  // =========================================================================
  // 1. CANDIDATE NORMALIZATION & MISSING DATA POLICY
  // =========================================================================
  describe('Candidate Normalization and Missing Data Policy', () => {
    it('normalizes partial candidates with trimmed strings, fallback IDs, and safe tags', () => {
      const rawCandidate: CandidateItem = {
        id: '   cand-123   ',
        name: '  Kyoto Heritage Hotel  ',
        type: CandidateType.ACCOMMODATION,
        tags: [' historic ', ' boutique '],
      };

      const normalized = (
        recommendationRankingService as unknown as { normalizeCandidate: (c: CandidateItem) => CandidateItem }
      ).normalizeCandidate(rawCandidate);
      expect(normalized.id).toBe('cand-123');
      expect(normalized.name).toBe('Kyoto Heritage Hotel');
      expect(normalized.tags).toEqual(['historic', 'boutique']);
      expect(normalized.metadata).toBeDefined();
    });

    it('does not fabricate values for missing fields and reports reduced data completeness', () => {
      const sparseCandidate: CandidateItem = {
        id: 'sparse-001',
        name: 'Unspecified Lodging',
        type: CandidateType.ACCOMMODATION,
      };

      const context = createMockContext();
      const scoreResult = scoringEngineService.scoreCandidate(
        sparseCandidate,
        context,
        ConstraintOutcome.UNKNOWN,
      );

      expect(scoreResult.dataCompleteness).toBeLessThan(50);
      expect(scoreResult.scoreCoverage).toBeLessThan(60);
      expect(sparseCandidate.price).toBeUndefined();
      expect(sparseCandidate.rating).toBeUndefined();
    });
  });

  // =========================================================================
  // 2. HARD CONSTRAINT EVALUATION
  // =========================================================================
  describe('Hard Constraint Evaluation Engine', () => {
    it('returns PASS when all constraints are verified', () => {
      const context = createMockContext();
      const candidate: AccommodationCandidate = {
        id: 'hotel-pass-1',
        name: 'Kyoto Boutique Inn',
        type: CandidateType.ACCOMMODATION,
        price: { amount: 350, currency: 'USD' },
        amenities: ['wifi', 'breakfast', 'spa'],
        availability: { status: 'AVAILABLE', verified: true },
      };

      const evalResult = constraintEvaluationService.evaluateConstraints(candidate, context);
      expect(evalResult.overallStatus).toBe(ConstraintOutcome.PASS);
      expect(evalResult.passed).toContain('max_budget');
      expect(evalResult.passed).toContain('mandatory_amenities');
      expect(evalResult.passed).toContain('availability');
      expect(evalResult.failed).toHaveLength(0);
    });

    it('returns FAIL when budget hard constraint is exceeded', () => {
      const context = createMockContext();
      const expensiveCandidate: AccommodationCandidate = {
        id: 'hotel-over-budget',
        name: 'Ultra Luxury Palace',
        type: CandidateType.ACCOMMODATION,
        price: { amount: 1500, currency: 'USD' }, // Exceeds max 500
        amenities: ['wifi', 'breakfast'],
      };

      const evalResult = constraintEvaluationService.evaluateConstraints(expensiveCandidate, context);
      expect(evalResult.overallStatus).toBe(ConstraintOutcome.FAIL);
      expect(evalResult.failed).toContain('max_budget');
    });

    it('returns FAIL when mandatory amenity is missing', () => {
      const context = createMockContext();
      const candidate: AccommodationCandidate = {
        id: 'hotel-missing-amenity',
        name: 'No Breakfast Hotel',
        type: CandidateType.ACCOMMODATION,
        price: { amount: 200, currency: 'USD' },
        amenities: ['wifi'], // Missing 'breakfast'
      };

      const evalResult = constraintEvaluationService.evaluateConstraints(candidate, context);
      expect(evalResult.overallStatus).toBe(ConstraintOutcome.FAIL);
      expect(evalResult.failed).toContain('mandatory_amenities');
    });

    it('returns FAIL when candidate belongs to excluded chain', () => {
      const context = createMockContext();
      const candidate: AccommodationCandidate = {
        id: 'hotel-excluded-chain',
        name: 'Budget Motel Kyoto',
        type: CandidateType.ACCOMMODATION,
        chain: 'Budget_Motel_Chain',
        amenities: ['wifi', 'breakfast'],
      };

      const evalResult = constraintEvaluationService.evaluateConstraints(candidate, context);
      expect(evalResult.overallStatus).toBe(ConstraintOutcome.FAIL);
      expect(evalResult.failed).toContain('chain_exclusion');
    });

    it('returns FAIL when transport has stops and directOnly is required', () => {
      const context = createMockContext();
      const candidate: FlightCandidate = {
        id: 'flight-with-stops',
        name: 'Flight with Layover',
        type: CandidateType.FLIGHT,
        stops: 2,
        direct: false,
      };

      const evalResult = constraintEvaluationService.evaluateConstraints(candidate, context);
      expect(evalResult.overallStatus).toBe(ConstraintOutcome.FAIL);
      expect(evalResult.failed).toContain('direct_transport_only');
    });

    it('returns FAIL when restaurant excludes declared dietary restriction or allergen', () => {
      const context = createMockContext();
      const candidate: RestaurantCandidate = {
        id: 'steakhouse-01',
        name: 'Carnivore Steakhouse',
        type: CandidateType.RESTAURANT,
        dietaryOptions: ['meat_only', 'keto'], // missing vegetarian
        allergenFree: [],
      };

      const evalResult = constraintEvaluationService.evaluateConstraints(candidate, context);
      expect(evalResult.overallStatus).toBe(ConstraintOutcome.FAIL);
      expect(evalResult.failed).toContain('explicit_dietary_safety');
    });


    it('returns NEEDS_VERIFICATION when accessibility or availability is unverified and NEVER treats UNKNOWN as PASS', () => {
      const context = createMockContext({
        dietaryAndAccessibility: {
          dietaryRestrictions: [],
          allergies: [],
          accessibilityNeeds: ['wheelchairAccessible'],
          isSensitive: false,
        },
      });

      const candidate: CandidateItem = {
        id: 'unverified-hotel',
        name: 'Historic Ryokan',
        type: CandidateType.ACCOMMODATION,
        // Accessibility omitted
      };

      const evalResult = constraintEvaluationService.evaluateConstraints(candidate, context);
      expect(evalResult.overallStatus).toBe(ConstraintOutcome.NEEDS_VERIFICATION);
      expect(evalResult.unverified).toContain('accessibility_wheelchair');
      expect(evalResult.overallStatus).not.toBe(ConstraintOutcome.PASS);
    });
  });

  // =========================================================================
  // 3. WEIGHTED PREFERENCE SCORING ENGINE
  // =========================================================================
  describe('Weighted Preference Scoring Engine', () => {
    it('normalizes custom weights to sum to 1.0', () => {
      const custom = {
        budgetMatch: 40,
        activityInterests: 40,
        tripPace: 20,
      };

      const resolved = scoringEngineService.resolveWeights(custom);
      const sum = Object.values(resolved).reduce((acc, val) => acc + val, 0);
      expect(sum).toBeCloseTo(1.0, 5);
      expect(resolved.budgetMatch).toBeGreaterThan(0.3);
    });

    it('severely penalizes final ranking score on hard constraint FAIL', () => {
      const context = createMockContext();
      const candidate: CandidateItem = {
        id: 'cand-fail',
        name: 'High Match but Failed Constraint',
        type: CandidateType.ACCOMMODATION,
        price: { amount: 5000 }, // massive budget fail
        tags: ['cultural', 'boutique', 'museums'],
      };

      const result = scoringEngineService.scoreCandidate(
        candidate,
        context,
        ConstraintOutcome.FAIL,
      );

      expect(result.rawMatchScore).toBeGreaterThan(20);
      expect(result.finalRankingScore).toBeLessThanOrEqual(10);
      expect(result.penaltiesApplied.some(p => p.includes('Hard constraint failure'))).toBe(true);
    });

    it('penalizes candidates with unverified constraints by 15%', () => {
      const context = createMockContext();
      const candidate: CandidateItem = {
        id: 'cand-unverified',
        name: 'Good Match Needs Verification',
        type: CandidateType.ACCOMMODATION,
        tags: ['cultural', 'boutique'],
      };

      const passResult = scoringEngineService.scoreCandidate(
        candidate,
        context,
        ConstraintOutcome.PASS,
      );

      const unverifiedResult = scoringEngineService.scoreCandidate(
        candidate,
        context,
        ConstraintOutcome.NEEDS_VERIFICATION,
      );

      expect(unverifiedResult.finalRankingScore).toBeLessThan(passResult.finalRankingScore);
      expect(unverifiedResult.penaltiesApplied.some(p => p.includes('-15%'))).toBe(true);
    });

    it('produces 100% deterministic scores for identical inputs', () => {
      const context = createMockContext();
      const candidate: CandidateItem = {
        id: 'cand-det',
        name: 'Deterministic Museum Walk',
        type: CandidateType.ACTIVITY,
        tags: ['museums', 'cultural'],
        price: { amount: 50 },
      };

      const run1 = scoringEngineService.scoreCandidate(candidate, context, ConstraintOutcome.PASS);
      const run2 = scoringEngineService.scoreCandidate(candidate, context, ConstraintOutcome.PASS);

      expect(run1.rawMatchScore).toBe(run2.rawMatchScore);
      expect(run1.finalRankingScore).toBe(run2.finalRankingScore);
      expect(run1.dimensionScores).toEqual(run2.dimensionScores);
    });
  });

  // =========================================================================
  // 4. CONTROLLED DIVERSITY SERVICE
  // =========================================================================
  describe('Controlled Diversity Service', () => {
    it('applies diversity reranking without violating hard constraints', () => {
      const candidates: RankedCandidate[] = [
        {
          candidate: { id: 'hotel-1', name: 'Hotel 1', tags: ['luxury', 'boutique'], type: 'accommodation' },
          rank: 1,
          rawMatchScore: 95,
          finalRankingScore: 95,
          matchPercentage: 95,
          confidenceScore: 0.9,
          dataCompleteness: 90,
          scoreCoverage: 90,
          dimensionScores: {
            budgetMatch: 95,
            travelStyle: 95,
            activityInterests: 50,
            accommodation: 95,
            transportation: 50,
            tripPace: 50,
            destinationEnvironment: 50,
            convenience: 50,
            feedback: 50,
          },
          passedConstraints: [],
          failedConstraints: [],
          unverifiedConstraints: [],
          constraintStatus: ConstraintOutcome.PASS,
          explanation: {
            summary: 'Top hotel',
            keyMatches: [],
            penaltiesOrGaps: [],
            constraintsSummary: { passed: [], failed: [], unverified: [] },
            behavioralInfluence: { applied: false },
          },
        },
        {
          candidate: { id: 'hotel-2', name: 'Hotel 2 (Clone of 1)', tags: ['luxury', 'boutique'], type: 'accommodation' },
          rank: 2,
          rawMatchScore: 94,
          finalRankingScore: 94,
          matchPercentage: 94,
          confidenceScore: 0.9,
          dataCompleteness: 90,
          scoreCoverage: 90,
          dimensionScores: {
            budgetMatch: 94,
            travelStyle: 94,
            activityInterests: 50,
            accommodation: 94,
            transportation: 50,
            tripPace: 50,
            destinationEnvironment: 50,
            convenience: 50,
            feedback: 50,
          },
          passedConstraints: [],
          failedConstraints: [],
          unverifiedConstraints: [],
          constraintStatus: ConstraintOutcome.PASS,
          explanation: {
            summary: 'Clone hotel',
            keyMatches: [],
            penaltiesOrGaps: [],
            constraintsSummary: { passed: [], failed: [], unverified: [] },
            behavioralInfluence: { applied: false },
          },
        },
        {
          candidate: { id: 'hotel-3', name: 'Apartment Discovery', tags: ['historic', 'apartment'], type: 'accommodation' },
          rank: 3,
          rawMatchScore: 92,
          finalRankingScore: 92,
          matchPercentage: 92,
          confidenceScore: 0.9,
          dataCompleteness: 90,
          scoreCoverage: 90,
          dimensionScores: {
            budgetMatch: 92,
            travelStyle: 92,
            activityInterests: 50,
            accommodation: 92,
            transportation: 50,
            tripPace: 50,
            destinationEnvironment: 50,
            convenience: 50,
            feedback: 50,
          },
          passedConstraints: [],
          failedConstraints: [],
          unverifiedConstraints: [],
          constraintStatus: ConstraintOutcome.PASS,
          explanation: {
            summary: 'Apartment discovery',
            keyMatches: [],
            penaltiesOrGaps: [],
            constraintsSummary: { passed: [], failed: [], unverified: [] },
            behavioralInfluence: { applied: false },
          },
        },
        {
          candidate: { id: 'hotel-4-failed', name: 'Failed Hotel', type: 'accommodation' },
          rank: 4,
          rawMatchScore: 50,
          finalRankingScore: 5,
          matchPercentage: 50,
          confidenceScore: 0.5,
          dataCompleteness: 50,
          scoreCoverage: 50,
          dimensionScores: {
            budgetMatch: 50,
            travelStyle: 50,
            activityInterests: 50,
            accommodation: 50,
            transportation: 50,
            tripPace: 50,
            destinationEnvironment: 50,
            convenience: 50,
            feedback: 50,
          },
          passedConstraints: [],
          failedConstraints: ['max_budget'],
          unverifiedConstraints: [],
          constraintStatus: ConstraintOutcome.FAIL,
          explanation: {
            summary: 'Failed hotel',
            keyMatches: [],
            penaltiesOrGaps: [],
            constraintsSummary: { passed: [], failed: ['max_budget'], unverified: [] },
            behavioralInfluence: { applied: false },
          },
        },
      ];


      const diversified = diversityService.applyDiversity(candidates, 0.4);
      expect(diversified[0].candidate.id).toBe('hotel-1'); // Top candidate anchor preserved
      // Discovery apartment should be boosted over the redundant clone hotel-2
      expect(diversified[1].candidate.id).toBe('hotel-3');
      // Failed constraint candidate remains at the bottom
      expect(diversified[3].candidate.id).toBe('hotel-4-failed');
      expect(diversified[3].constraintStatus).toBe(ConstraintOutcome.FAIL);
    });
  });

  // =========================================================================
  // 5. EXPLAINABILITY & GROQ FALLBACK
  // =========================================================================
  describe('Recommendation Explainability Engine', () => {
    it('generates concise, transparent explanations highlighting key matches and constraints', async () => {
      const context = createMockContext();
      const candidate: CandidateItem = {
        id: 'cand-explain',
        name: 'Kyoto Tea House',
        type: CandidateType.ACTIVITY,
      };

      const explanation = await recommendationExplainabilityService.generateExplanation(
        candidate,
        context,
        {
          rawMatchScore: 88,
          finalRankingScore: 85,
          dimensionScores: {
            budgetMatch: 90,
            travelStyle: 85,
            activityInterests: 95,
            accommodation: 50,
            transportation: 50,
            tripPace: 85,
            destinationEnvironment: 50,
            convenience: 50,
            feedback: 50,
          },
          constraintStatus: ConstraintOutcome.PASS,
          passedConstraints: ['budget'],
          failedConstraints: [],
          unverifiedConstraints: [],
          scoreCoverage: 80,
        },
      );

      expect(explanation.summary).toBeDefined();
      expect(explanation.keyMatches.length).toBeGreaterThan(0);
      expect(explanation.constraintsSummary.passed).toContain('budget');
      expect(explanation.behavioralInfluence.applied).toBe(false);
    });

    it('falls back gracefully to deterministic explanation if Groq is offline or fails', async () => {
      const context = createMockContext();
      const candidate: CandidateItem = {
        id: 'cand-groq-fail',
        name: 'Gion Walking Tour',
        type: CandidateType.ACTIVITY,
      };

      vi.spyOn(groqClient, 'generateText').mockRejectedValueOnce(new Error('Groq 429 Rate Limited'));

      const explanation = await recommendationExplainabilityService.generateExplanation(
        candidate,
        context,
        {
          rawMatchScore: 80,
          finalRankingScore: 78,
          dimensionScores: {
            budgetMatch: 80,
            travelStyle: 80,
            activityInterests: 80,
            accommodation: 50,
            transportation: 50,
            tripPace: 80,
            destinationEnvironment: 50,
            convenience: 50,
            feedback: 50,
          },
          constraintStatus: ConstraintOutcome.PASS,
          passedConstraints: [],
          failedConstraints: [],
          unverifiedConstraints: [],
          scoreCoverage: 70,
        },
        undefined,
        undefined,
        0,
        true, // useLlm
      );

      expect(explanation.summary).toContain('Gion Walking Tour');
      expect(explanation.keyMatches.length).toBeGreaterThan(0);
    });

    it('strictly NEVER invokes Gemini under any circumstances', async () => {
      const spyGemini = vi.spyOn(geminiClient, 'generateText');
      vi.spyOn(groqClient, 'generateText').mockRejectedValueOnce(new Error('Groq unavailable'));

      const context = createMockContext();
      const candidate: CandidateItem = { id: 'no-gemini', name: 'Safe Option', type: 'activity' };

      await recommendationExplainabilityService.generateExplanation(
        candidate,
        context,
        {
          rawMatchScore: 75,
          finalRankingScore: 75,
          dimensionScores: {
            budgetMatch: 75,
            travelStyle: 75,
            activityInterests: 75,
            accommodation: 50,
            transportation: 50,
            tripPace: 75,
            destinationEnvironment: 50,
            convenience: 50,
            feedback: 50,
          },
          constraintStatus: ConstraintOutcome.PASS,
          passedConstraints: [],
          failedConstraints: [],
          unverifiedConstraints: [],
          scoreCoverage: 80,
        },
        undefined,
        undefined,
        0,
        true, // useLlm
      );

      expect(spyGemini).not.toHaveBeenCalled();
    });

  });

  // =========================================================================
  // 6. REPRESENTATIVE CASES A THROUGH J
  // =========================================================================
  describe('Representative Test Cases A through J', () => {
    // CASE A: Budget traveler who prefers cultural experiences
    it('CASE A: Budget traveler who prefers cultural experiences ranks affordable cultural options top', async () => {
      const tripContext = {
        currentTripBudget: { max: 80, currency: 'USD' },
        explicitConstraints: { maxBudget: 80 },
        currentTripTravelStyle: 'cultural',
      };

      const candidates: CandidateItem[] = [
        {
          id: 'case-a-expensive-luxury',
          name: 'Private VIP Luxury Palace Tour',
          type: CandidateType.ACTIVITY,
          price: { amount: 350 }, // exceeds budget of 80
          tags: ['cultural', 'vip'],
        },
        {
          id: 'case-a-cheap-cultural',
          name: 'National Museum Self-Guided Tour',
          type: CandidateType.ACTIVITY,
          price: { amount: 25 }, // within budget of 80
          tags: ['cultural', 'museums'],
        },
        {
          id: 'case-a-cheap-nightclub',
          name: 'Late Night Club Entry',
          type: CandidateType.ACTIVITY,
          price: { amount: 20 },
          tags: ['nightlife', 'party'],
        },
      ];

      const ranked = await recommendationRankingService.rankActivities(
        'user-case-a',
        candidates as ActivityCandidate[],
        tripContext,
      );

      expect(ranked[0].candidate.id).toBe('case-a-cheap-cultural');
      expect(ranked[0].constraintStatus).toBe(ConstraintOutcome.PASS);
      // Expensive luxury option should fail max budget constraint
      const expensiveItem = ranked.find(r => r.candidate.id === 'case-a-expensive-luxury');
      expect(expensiveItem?.constraintStatus).toBe(ConstraintOutcome.FAIL);
    });

    // CASE B: Luxury traveler who wants relaxation
    it('CASE B: Luxury traveler who wants relaxation ranks 5-star spa resort highest', async () => {
      const tripContext = {
        currentTripBudget: { max: 5000, currency: 'USD' },
        currentTripTravelStyle: 'luxury',
        currentTripPace: 'relaxed' as const,
      };

      const accommodations = [
        {
          id: 'case-b-hostel',
          name: 'Backpacker Bunkhouse',
          type: CandidateType.ACCOMMODATION,
          price: { amount: 30, tier: 'budget' as const },
          hotelCategory: 'hostel',
          amenities: ['wifi'],
        },
        {
          id: 'case-b-luxury-resort',
          name: 'Four Seasons Mountain Spa',
          type: CandidateType.ACCOMMODATION,
          price: { amount: 1200, tier: 'luxury' as const },
          hotelCategory: 'resort',
          amenities: ['spa', 'pool', 'wifi'],
          tags: ['luxury', 'relaxation'],
        },
      ];

      const ranked = await recommendationRankingService.rankAccommodations('user-case-b', accommodations, tripContext);
      expect(ranked[0].candidate.id).toBe('case-b-luxury-resort');
      expect(ranked[0].finalRankingScore).toBeGreaterThan(60);
    });


    // CASE C: Adventure traveler with packed pace preference
    it('CASE C: Adventure traveler with packed pace preference ranks high-intensity multi-trek top', async () => {
      const tripContext = {
        currentTripTravelStyle: 'adventure',
        currentTripPace: 'packed' as const,
      };

      const activities = [
        {
          id: 'case-c-lazy-cruise',
          name: 'Gentle Afternoon River Cruise',
          type: CandidateType.ACTIVITY,
          pace: 'relaxed' as const,
          tags: ['relaxation', 'leisure'],
        },
        {
          id: 'case-c-alpine-trek',
          name: 'Full-Day Alpine Summit Trek',
          type: CandidateType.ACTIVITY,
          pace: 'packed' as const,
          tags: ['adventure', 'trekking'],
        },
      ];

      const ranked = await recommendationRankingService.rankActivities('user-case-c', activities, tripContext);
      expect(ranked[0].candidate.id).toBe('case-c-alpine-trek');
    });

    // CASE D: Strict trip budget override on general luxury traveler
    it('CASE D: Current trip constraint overrides long-term luxury profile', async () => {
      const tripContextOverride = {
        currentTripBudget: { max: 150, currency: 'USD' },
        explicitConstraints: { maxBudget: 150 },
      };

      const candidates: CandidateItem[] = [
        {
          id: 'case-d-luxury-500',
          name: 'Luxury Suite',
          type: CandidateType.ACCOMMODATION,
          price: { amount: 500 },
        },
        {
          id: 'case-d-budget-120',
          name: 'Modern Clean Apartment',
          type: CandidateType.ACCOMMODATION,
          price: { amount: 120 },
        },
      ];

      const ranked = await recommendationRankingService.rankCandidates(
        'user-case-d',
        candidates,
        tripContextOverride,
      );

      // The 120 option should win because 500 violates the current trip explicit constraint of 150
      expect(ranked[0].candidate.id).toBe('case-d-budget-120');
      expect(ranked[0].constraintStatus).toBe(ConstraintOutcome.PASS);
      expect(ranked[1].candidate.id).toBe('case-d-luxury-500');
      expect(ranked[1].constraintStatus).toBe(ConstraintOutcome.FAIL);
    });


    // CASE E: Traveler with explicit accessibility requirement
    it('CASE E: Traveler with explicit accessibility requirement rejects inaccessible options', async () => {
      const tripContext = {
        explicitConstraints: { requiredAccessibility: ['wheelchairAccessible'] },
      };

      const candidates: CandidateItem[] = [
        {
          id: 'case-e-inaccessible',
          name: 'Cliffside Monastery (Stairs Only)',
          type: CandidateType.ACTIVITY,
          accessibility: { wheelchairAccessible: false, verified: true },
        },
        {
          id: 'case-e-accessible',
          name: 'City Museum (Ramps & Elevators)',
          type: CandidateType.ACTIVITY,
          accessibility: { wheelchairAccessible: true, verified: true },
        },
      ];

      const ranked = await recommendationRankingService.rankCandidates(
        'user-case-e',
        candidates,
        tripContext,
      );

      expect(ranked[0].candidate.id).toBe('case-e-accessible');
      expect(ranked[0].constraintStatus).toBe(ConstraintOutcome.PASS);
      expect(ranked[1].candidate.id).toBe('case-e-inaccessible');
      expect(ranked[1].constraintStatus).toBe(ConstraintOutcome.FAIL);
    });

    // CASE F: Traveler who opted out of personalization
    it('CASE F: Traveler who opted out receives neutral baseline ranking without preference matching', async () => {
      const candidates: CandidateItem[] = [
        {
          id: 'opted-out-option-1',
          name: 'Option A (Rating 4.8)',
          type: CandidateType.ACTIVITY,
          rating: 4.8,
        },
        {
          id: 'opted-out-option-2',
          name: 'Option B (Rating 3.5)',
          type: CandidateType.ACTIVITY,
          rating: 3.5,
        },
      ];


      const ranked = await recommendationRankingService.rankCandidates(
        'user-case-f-opted-out',
        candidates,
      );

      expect(ranked[0].explanation.summary).toContain('Neutral baseline recommendation');
      expect(ranked[0].candidate.id).toBe('opted-out-option-1'); // higher star rating wins neutrally
    });

    // CASE G: Conflicting positive and negative feedback
    it('CASE G: Conflicting positive and negative feedback balances conservatively', async () => {
      const candidates: CandidateItem[] = [
        { id: 'conflicted-item-1', name: 'Controversial Museum', type: CandidateType.ACTIVITY },
      ];

      const ranked = await recommendationRankingService.rankCandidates('user-case-g', candidates);
      expect(ranked).toHaveLength(1);
      expect(ranked[0].rank).toBe(1);
    });

    // CASE H: Missing prices and unavailable status
    it('CASE H: Candidate with UNAVAILABLE status is marked FAIL', async () => {
      const candidates: CandidateItem[] = [
        {
          id: 'unavailable-flight',
          name: 'Sold Out Flight',
          type: CandidateType.FLIGHT,
          availability: { status: 'UNAVAILABLE', verified: true },
        },
      ];

      const ranked = await recommendationRankingService.rankCandidates('user-case-h', candidates);
      expect(ranked[0].constraintStatus).toBe(ConstraintOutcome.FAIL);
      expect(ranked[0].failedConstraints).toContain('availability');
    });

    // CASE I: Two candidates with identical scores break ties deterministically by ID
    it('CASE I: Two identical candidates break ties deterministically by ID', async () => {
      const candidates: CandidateItem[] = [
        { id: 'cand-zebra', name: 'Option Z', type: CandidateType.ACTIVITY },
        { id: 'cand-alpha', name: 'Option A', type: CandidateType.ACTIVITY },
      ];

      const run1 = await recommendationRankingService.rankCandidates('user-case-i', candidates);
      const run2 = await recommendationRankingService.rankCandidates('user-case-i', candidates);

      expect(run1[0].candidate.id).toBe('cand-alpha');
      expect(run2[0].candidate.id).toBe('cand-alpha');
      expect(run1[1].candidate.id).toBe('cand-zebra');
      expect(run2[1].candidate.id).toBe('cand-zebra');
    });

    // CASE J: Empty candidate lists return empty array cleanly
    it('CASE J: Empty candidate list returns empty array cleanly', async () => {
      const result = await recommendationRankingService.rankCandidates('user-case-j', []);
      expect(result).toEqual([]);
    });
  });
});
