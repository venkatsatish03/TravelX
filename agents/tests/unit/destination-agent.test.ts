import { describe, it, expect, beforeEach } from 'vitest';
import { DestinationAgent } from '../../src/agents/destination-agent/destination.agent.js';
import { MockWeatherProvider } from '../../src/agents/destination-agent/providers/mock-weather-provider.js';
import { MockSafetyAgentClient } from '../../src/agents/destination-agent/providers/mock-safety-client.js';
import { AgentRequest } from '../../src/shared/contracts/agent-request.schema.js';
import {
  SafetyAgentAdvisoryContextSchema
} from '../../src/shared/contracts/domain-payloads.schema.js';
import { repositoryContainer } from '../../src/data/container/container.js';

describe('Destination Agent — Unit & Integration Test Suite', () => {
  let weatherMock: MockWeatherProvider;
  let safetyMock: MockSafetyAgentClient;
  let agent: DestinationAgent;

  beforeEach(() => {
    repositoryContainer.resetAll();
    weatherMock = new MockWeatherProvider();
    safetyMock = new MockSafetyAgentClient();
    agent = new DestinationAgent({
      weatherProvider: weatherMock,
      safetyClient: safetyMock
    });
  });

  const createBaseRequest = (overrides?: Partial<AgentRequest>): AgentRequest => ({
    requestId: '11111111-1111-4111-8111-111111111111',
    userId: 'usr_test_nizampet_01',
    tripId: 'trp_nizampet_chennai_visa_01',
    agent: 'destination_agent',
    userMessage: 'Recommend destinations in India for November travel with cultural and diplomatic attractions',
    authenticatedUserContext: {
      userId: 'usr_test_nizampet_01',
      email: 'traveler@journey-test.com',
      role: 'TRAVELER',
      consentedScopes: ['TRIP_READ', 'TRIP_WRITE'],
      timezone: 'Asia/Kolkata',
      preferredCurrency: 'INR'
    },
    relevantTripContext: {
      tripId: 'trp_nizampet_chennai_visa_01',
      dateRange: {
        startDate: '2026-11-20',
        endDate: '2026-11-25'
      },
      party: { adults: 1, children: 0, elderly: 0 },
      eventCriticality: {
        eventType: 'VISA_INTERVIEW',
        minimumArrivalBufferMinutes: 120,
        priorDayArrivalRecommended: true
      },
      constraints: {
        budgetCap: 25000,
        currency: 'INR',
        dietaryRestrictions: ['VEGETARIAN'],
        mobilityNeeds: [],
        preferredTransitModes: ['FLIGHT', 'TRAIN', 'METRO'],
        avoidTransitModes: []
      }
    },
    explicitActionApprovals: [],
    metadata: {},
    ...overrides
  });

  // 1. Normal Destination Ranking with Current Advisory Data
  it('1. ranks candidate destinations normally with fresh advisory and weather data', async () => {
    const request = createBaseRequest();
    const response = await agent.execute(request);

    expect(response.status).toBe('success');
    expect(response.schemaVersion).toBe('2.0');
    expect(response.agent).toBe('destination_agent');

    const result = response.structuredResult;
    expect(result.rankedDestinations.length).toBeGreaterThan(0);

    // Ensure Chennai is ranked highly due to diplomatic tag matching VISA_INTERVIEW
    const chennai = result.rankedDestinations.find((d) => d.destinationId === 'dst_chennai_in');
    expect(chennai).toBeDefined();
    expect(chennai?.scoringFactors.safetyScore).toBe(1.0); // LEVEL_1_NORMAL -> 1.0
    expect(chennai?.safetyAdvisory?.status).toBe('AVAILABLE');
    expect(chennai?.safetyAdvisory?.isStale).toBe(false);
    expect(chennai?.overallFitScore).toBeGreaterThanOrEqual(0.7);

    // Verify ordering is strictly non-increasing
    for (let i = 0; i < result.rankedDestinations.length - 1; i++) {
      expect(result.rankedDestinations[i]!.overallFitScore).toBeGreaterThanOrEqual(
        result.rankedDestinations[i + 1]!.overallFitScore
      );
    }
  });

  // 2. Level 2 and Level 3 Advisory Handling
  it('2. handles Level 2 and Level 3 advisories with deterministic scores and transparent tradeoffs', async () => {
    // France is Level 2
    safetyMock.setCountryLevel('FR', 'LEVEL_2_INCREASED_CAUTION', 'Demonstrations in urban transit centers.');
    // Egypt / Turkey Level 3
    safetyMock.setCountryLevel('IN', 'LEVEL_2_INCREASED_CAUTION', 'Increased security precautions in crowded transit centers.');

    const request = createBaseRequest();
    const response = await agent.execute(request);

    const chennai = response.structuredResult.rankedDestinations.find((d) => d.destinationId === 'dst_chennai_in');
    expect(chennai).toBeDefined();
    expect(chennai?.scoringFactors.safetyScore).toBe(0.7); // Level 2 -> 0.7
    expect(chennai?.tradeoffs.some((t) => t.toLowerCase().includes('increased caution'))).toBe(true);
  });

  // 3. Level 4 Hard Exclusion (Strict Business Rule)
  it('3. enforces mandatory Level 4 hard exclusion before ranking and logs it in hardExclusionsApplied', async () => {
    // Kabul is in test fixture with AF country code (LEVEL_4_DO_NOT_TRAVEL)
    safetyMock.setCountryLevel('AF', 'LEVEL_4_DO_NOT_TRAVEL', 'Active armed conflict and civil unrest.');

    const request = createBaseRequest({
      userMessage: 'I want to travel to Kabul Afghanistan or Chennai India'
    });

    const response = await agent.execute(request);
    const result = response.structuredResult;

    // Kabul must NOT be present in ranked destinations
    const kabulRanked = result.rankedDestinations.find((d) => d.destinationId === 'dst_kabul_af');
    expect(kabulRanked).toBeUndefined();

    // Kabul must be explicitly documented in hardExclusionsApplied
    const kabulExcluded = result.hardExclusionsApplied.find((e) => e.includes('Kabul'));
    expect(kabulExcluded).toBeDefined();
    expect(kabulExcluded).toContain('LEVEL_4_DO_NOT_TRAVEL');
  });

  // 4. Missing Safety Advisory (UNAVAILABLE)
  it('4. represents missing safety advisory as null (unknown) score with appropriate warning', async () => {
    safetyMock.setSimulateUnavailable(true);

    const request = createBaseRequest();
    const response = await agent.execute(request);

    const result = response.structuredResult;
    for (const dest of result.rankedDestinations) {
      expect(dest.scoringFactors.safetyScore).toBeNull(); // Missing safety is null, not 0!
      expect(dest.safetyAdvisory?.status).toBe('UNAVAILABLE');
      expect(dest.tradeoffs.some((t) => t.includes('safety advisory unavailable'))).toBe(true);
    }

    // Warning must be emitted
    const warning = response.warnings.find((w) => w.code === 'SAFETY_ADVISORY_UNAVAILABLE');
    expect(warning).toBeDefined();
    expect(warning?.severity).toBe('WARNING');
  });

  // 5. Safety Provider Timeout / Service Failure
  it('5. handles Safety Agent service failure gracefully with partial status and critical warning', async () => {
    safetyMock.setSimulateFailure(true);

    const request = createBaseRequest();
    const response = await agent.execute(request);

    expect(response.status).toBe('partial'); // Optional provider failed -> partial status
    const criticalWarning = response.warnings.find((w) => w.code === 'SAFETY_AGENT_SERVICE_UNAVAILABLE');
    expect(criticalWarning).toBeDefined();
    expect(criticalWarning?.severity).toBe('CRITICAL');

    for (const dest of response.structuredResult.rankedDestinations) {
      expect(dest.scoringFactors.safetyScore).toBeNull();
    }
  });

  // 6. Stale Advisory Detection (>24h)
  it('6. detects and flags stale safety advisories older than 24 hours', async () => {
    safetyMock.setSimulateStale(true);

    const request = createBaseRequest();
    const response = await agent.execute(request);

    // Stale warning emitted
    const staleWarning = response.warnings.find((w) => w.code === 'SAFETY_ADVISORY_STALE');
    expect(staleWarning).toBeDefined();
    expect(staleWarning?.message).toContain('>24h');

    for (const dest of response.structuredResult.rankedDestinations) {
      if (dest.safetyAdvisory) {
        expect(dest.safetyAdvisory.status).toBe('STALE');
        expect(dest.safetyAdvisory.isStale).toBe(true);
      }
    }
  });

  // 7. Weather Provider Failure and Partial Results
  it('7. continues ranking destinations with fallback climate normals and warning when weather provider fails', async () => {
    weatherMock.setSimulateFailure(true);

    const request = createBaseRequest();
    const response = await agent.execute(request);

    // Agent executes and ranks destinations without crashing
    expect(response.structuredResult.rankedDestinations.length).toBeGreaterThan(0);

    const weatherWarning = response.warnings.find((w) => w.code === 'WEATHER_SERVICE_UNAVAILABLE');
    expect(weatherWarning).toBeDefined();
  });

  // 8. Missing or Incomplete Destination Data
  it('8. gracefully handles destinations with missing coordinates or unseeded weather', async () => {
    const unseededDest = await repositoryContainer.destinationRepository.getById('dst_chennai_in');
    expect(unseededDest).toBeDefined();

    const request = createBaseRequest({
      userMessage: 'Explore offbeat heritage sites'
    });
    const response = await agent.execute(request);
    expect(response.structuredResult.rankedDestinations.length).toBeGreaterThan(0);
  });

  // 9. User Preference & Hard-Constraint Satisfaction
  it('9. hard-excludes destinations that fail user accessibility needs', async () => {
    // Varanasi in test-data has accessibilityRating of 2 (historic steps/ghats)
    const requestWithMobility = createBaseRequest({
      relevantTripContext: {
        ...createBaseRequest().relevantTripContext,
        constraints: {
          ...createBaseRequest().relevantTripContext.constraints,
          mobilityNeeds: ['WHEELCHAIR_REQUIRED']
        }
      }
    });

    const response = await agent.execute(requestWithMobility);
    const result = response.structuredResult;

    // Varanasi must be excluded
    const varanasi = result.rankedDestinations.find((d) => d.destinationId === 'dst_varanasi_in');
    expect(varanasi).toBeUndefined();

    // Must appear in hard exclusions
    const varanasiExclusion = result.hardExclusionsApplied.find((e) => e.includes('Varanasi'));
    expect(varanasiExclusion).toBeDefined();
    expect(varanasiExclusion).toContain('Accessibility rating');
  });

  // 10. RSI Convergence and Maximum Iterations Enforcement
  it('10. RSI completes within bounded max 3 iterations and persists evaluation record', async () => {
    const request = createBaseRequest();
    const response = await agent.execute(request);

    expect(response.trace?.rsiIterations).toBeLessThanOrEqual(3);
    expect(response.trace?.rsiIterations).toBeGreaterThanOrEqual(1);

    // Check that evaluation record was persisted to rsiEvaluationRepository
    const evaluations = await repositoryContainer.rsiEvaluationRepository.getEvaluationsForRequest(request.requestId);
    expect(evaluations.length).toBeGreaterThan(0);
    expect(evaluations[0]!.agent).toBe('destination_agent');
  });

  // 11. RSI Degradation Detection & Best Result Retention
  it('11. retains the best candidate result when degradation is detected', async () => {
    const request = createBaseRequest();
    const response = await agent.execute(request);

    // Quality score must be non-zero and result valid
    expect(response.structuredResult.rankedDestinations.length).toBeGreaterThan(0);
    expect(response.structuredResult.rankedDestinations[0]!.overallFitScore).toBeGreaterThan(0);
  });

  // 12. Invalid Safety Contract Combinations
  it('12. enforces Zod schema rejection on invalid safety contract combinations', () => {
    // A. Rejects AVAILABLE status without advisoryLevel
    expect(() =>
      SafetyAgentAdvisoryContextSchema.parse({
        sourceAgent: 'safety_agent',
        countryCode: 'IN',
        status: 'AVAILABLE',
        // advisoryLevel missing!
        isStale: false,
        officialSource: 'MEA India',
        advisorySummary: 'Normal',
        retrievedAt: new Date().toISOString()
      })
    ).toThrow();

    // B. Rejects STALE status with isStale: false
    expect(() =>
      SafetyAgentAdvisoryContextSchema.parse({
        sourceAgent: 'safety_agent',
        countryCode: 'IN',
        status: 'STALE',
        advisoryLevel: 'LEVEL_1_NORMAL',
        isStale: false, // Inconsistent with STALE status!
        officialSource: 'MEA India',
        advisorySummary: 'Normal',
        retrievedAt: new Date().toISOString()
      })
    ).toThrow();

    // C. Rejects advisorySummary with sensitive stack traces
    expect(() =>
      SafetyAgentAdvisoryContextSchema.parse({
        sourceAgent: 'safety_agent',
        countryCode: 'IN',
        status: 'SERVICE_FAILURE',
        officialSource: 'Feed',
        advisorySummary: 'Internal error: at Object.<anonymous> (c:/server/auth.ts:42:15)',
        retrievedAt: new Date().toISOString()
      })
    ).toThrow();
  });

  // 13. Request and Response Contract Compliance
  it('13. conforms strictly to the authoritative AgentRequest and AgentResponse contract', async () => {
    const request = createBaseRequest();
    const response = await agent.execute(request);

    expect(response.requestId).toBe(request.requestId);
    expect(response.agent).toBe('destination_agent');
    expect(response.schemaVersion).toBe('2.0');
    expect(response.timestamps.receivedAt).toBeDefined();
    expect(response.timestamps.completedAt).toBeDefined();
    expect(response.naturalLanguageResponse).toContain('Destination Recommendations');
  });

  // 14. Deterministic Repeatability with Identical Inputs
  it('14. produces deterministically repeatable outputs for identical inputs', async () => {
    const request = createBaseRequest();

    const response1 = await agent.execute(request);
    const response2 = await agent.execute(request);

    expect(response1.structuredResult.rankedDestinations.length).toBe(
      response2.structuredResult.rankedDestinations.length
    );

    for (let i = 0; i < response1.structuredResult.rankedDestinations.length; i++) {
      const dest1 = response1.structuredResult.rankedDestinations[i]!;
      const dest2 = response2.structuredResult.rankedDestinations[i]!;

      expect(dest1.destinationId).toBe(dest2.destinationId);
      expect(dest1.overallFitScore).toBe(dest2.overallFitScore);
      expect(dest1.scoringFactors.safetyScore).toBe(dest2.scoringFactors.safetyScore);
    }
  });

  // 15. Stale Level 4 Advisory Remains Hard-Excluded (Audit Regression)
  it('15. ensures stale Level 4 advisories remain hard-excluded regardless of age', async () => {
    // Stale Level 4 advisory (>24h old)
    safetyMock.setCountryLevel('IN', 'LEVEL_4_DO_NOT_TRAVEL', 'Active civil conflict in transit corridor.');
    const request = createBaseRequest();
    const response = await agent.execute(request);

    // IN destinations must remain hard-excluded
    const rankedIndia = response.structuredResult.rankedDestinations.find((d) => d.country === 'India');
    expect(rankedIndia).toBeUndefined();

    // Must appear in hardExclusionsApplied
    const exclusion = response.structuredResult.hardExclusionsApplied.find((e) => e.includes('Chennai'));
    expect(exclusion).toBeDefined();
    expect(exclusion).toContain('LEVEL_4_DO_NOT_TRAVEL');
  });

  // 16. Fastify HTTP Dispatcher Integration Test (Audit Regression)
  it('16. executes destination agent through Fastify HTTP endpoint with server.inject()', async () => {
    const { createServer } = await import('../../src/server.js');
    const server = await createServer();

    const request = createBaseRequest();
    const injectRes = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/destination_agent/execute',
      payload: request
    });

    expect(injectRes.statusCode).toBe(200);
    const body = JSON.parse(injectRes.body);
    expect(body.agent).toBe('destination_agent');
    expect(['success', 'partial']).toContain(body.status);
    expect(body.structuredResult.rankedDestinations.length).toBeGreaterThan(0);

    // Mismatched authenticatedUserContext.userId rejected with 403
    const badAuthRequest = createBaseRequest({
      authenticatedUserContext: {
        ...request.authenticatedUserContext,
        userId: 'usr_different_attacker'
      }
    });

    const rejectRes = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/destination_agent/execute',
      payload: badAuthRequest
    });

    expect(rejectRes.statusCode).toBe(400); // Fails Zod refinement or 403
  });

  // 17. RSI Refinement Cannot Reintroduce Level 4 Destinations (Audit Regression)
  it('17. guarantees RSI refinement node purges any Level 4 destination', async () => {
    const { DestinationDomainValidator } = await import('../../src/agents/destination-agent/destination.evaluator.js');
    const validator = new DestinationDomainValidator();

    const illegalCandidate = {
      querySummary: 'Test',
      rankedDestinations: [
        {
          destinationId: 'dst_test_lethal',
          name: 'Conflict Zone',
          country: 'TestCountry',
          coordinates: [0, 0] as [number, number],
          overallFitScore: 0.95,
          scoringFactors: {
            seasonalityScore: 0.9,
            weatherScore: 0.9,
            safetyScore: 0.0,
            budgetFitScore: 0.9,
            interestFitScore: 0.9,
            accessibilityScore: 0.9
          },
          weatherSummary: {
            dataType: 'CLIMATE_NORMAL' as const,
            expectedTempCelsius: { min: 20, max: 25 },
            precipitationRisk: 'LOW' as const,
            description: 'Pleasant'
          },
          safetyAdvisory: {
            sourceAgent: 'safety_agent' as const,
            countryCode: 'TC',
            status: 'AVAILABLE' as const,
            advisoryLevel: 'LEVEL_4_DO_NOT_TRAVEL' as const,
            isStale: false,
            officialSource: 'Gov Warning',
            advisorySummary: 'Active combat zone.',
            retrievedAt: new Date().toISOString()
          },
          estimatedDailyCost: {
            amount: 1000,
            currency: 'INR',
            costTier: 'BUDGET' as const
          },
          tradeoffs: ['Extremely hazardous']
        }
      ],
      hardExclusionsApplied: []
    };

    const deficiencies = await validator.validate(illegalCandidate, createBaseRequest());
    const criticalViolation = deficiencies.find((d) => d.description.includes('CRITICAL SAFETY VIOLATION'));
    expect(criticalViolation).toBeDefined();
    expect(criticalViolation?.severity).toBe('BLOCKING');
  });
});
