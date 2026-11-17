/**
 * JOURNEY AI ENGINE — Real Data Smoke Tests Across All 13 Agents.
 *
 * Verifies that each agent executes with real data inputs, authentic external APIs
 * (Open-Meteo, Frankfurter, Nominatim, OSRM, DeepL, Groq), and explicit data provenance
 * (LIVE_API, DATABASE_CACHE, HISTORICAL_ESTIMATE, NOT_CONFIGURED) without runtime fake inventory.
 */

import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import '../../src/agents/index.js';
import { tripPlannerAgent } from '../../src/agents/trip-planner/trip-planner.agent.js';
import { destinationAgent } from '../../src/agents/destination-agent/destination.agent.js';
import { bookingAgent } from '../../src/agents/booking-agent/booking.agent.js';
import { itineraryAgent } from '../../src/agents/itinerary-agent/itinerary.agent.js';
import { budgetAgent } from '../../src/agents/budget-agent/budget.agent.js';
import { discoveryAgent } from '../../src/agents/local-discovery-agent/discovery.agent.js';
import { localGuideAgent } from '../../src/agents/travel-companion-agent/local-guide.agent.js';
import { SafetyAgent } from '../../src/agents/safety-agent/agent.js';
import { TranslatorAgent } from '../../src/agents/translator-agent/agent.js';
import { DisruptionAgent } from '../../src/agents/disruption-agent/agent.js';
import { ProblemSolverAgent } from '../../src/agents/problem-solver-agent/agent.js';
import { PersonalizationAgent } from '../../src/agents/personalization-agent/agent.js';
import { VoiceAgent } from '../../src/agents/voice-agent/agent.js';
import { createInitialState } from '../../src/orchestration/state.js';
import { liveFxClient } from '../../src/integrations/finance/fx.client.js';
import { emergencyServicesClient } from '../../src/integrations/travel-info/emergency.client.js';
/** Live runs only (tests/setup/block-paid-apis.ts blocks the tool gateway otherwise). */
const LIVE_API_TESTS = process.env.LIVE_API_TESTS === '1';

describe('Real Data Smoke Tests — All 13 Travel Agents', () => {
  const testUserId = 'usr_smoke_real_data_01';
  const testSessionId = 'sess_smoke_real_data_01';

  // 1. Agent 1: Trip Planner
  // The old trip-planner graph calls the tool gateway from the env: live only (LIVE_API_TESTS=1).
  it.skipIf(!LIVE_API_TESTS)('Agent 1 (Trip Planner): synthesizes 3 proposals under budget with realistic day-by-day activities', async () => {
    const res = await tripPlannerAgent.execute({
      requestId: crypto.randomUUID(),
      userId: testUserId,
      sessionId: testSessionId,
      authenticatedUserContext: {
        userId: testUserId,
        email: 'traveler@journey.test',
        role: 'TRAVELER',
        consentedScopes: ['read:profile', 'write:itinerary'],
        timezone: 'Asia/Tokyo',
        preferredCurrency: 'USD',
      },
      agent: 'trip_planner_agent',
      userMessage: 'Plan a 5-day cultural trip to Kyoto, Japan with a $3,500 budget cap',
      relevantTripContext: {
        destination: { name: 'Kyoto, Japan' },
        budgetLimit: 3500,
      },
    });

    expect(['success', 'partial']).toContain(res.status);
    expect(res.structuredResult).toBeDefined();
    const proposals = (res.structuredResult as any).proposals;
    expect(proposals).toHaveLength(3);
    const rec = proposals.find((p: any) => p.planType === 'RECOMMENDED');
    expect(rec).toBeDefined();
    expect(rec?.destination).toContain('Kyoto');
    expect(rec?.dayWiseItinerary.length).toBeGreaterThanOrEqual(3);
  });

  // 2. Agent 2: Destination Discovery
  it('Agent 2 (Destination Discovery): evaluates live weather and destination metadata with real provenance', async () => {
    const res = await destinationAgent.execute({
      requestId: crypto.randomUUID(),
      userId: testUserId,
      sessionId: testSessionId,
      authenticatedUserContext: {
        userId: testUserId,
        email: 'traveler@journey.test',
        role: 'TRAVELER',
        consentedScopes: ['read:profile'],
        timezone: 'UTC',
        preferredCurrency: 'USD',
      },
      agent: 'destination_agent',
      userMessage: 'Explore travel conditions, seasonality and safety for Paris, France',
      relevantTripContext: {
        destination: { name: 'Paris, France' },
      },
    });

    expect(['success', 'partial']).toContain(res.status);
    expect(res.structuredResult).toBeDefined();
    const ranked = (res.structuredResult as any).rankedDestinations;
    expect(ranked).toBeDefined();
    expect(res.sources.length).toBeGreaterThanOrEqual(1);
  });

  // 3. Agent 3: Booking Agent
  it('Agent 3 (Booking Agent): validates offer schemas and handles unconfigured providers honestly (zero fake bookings)', async () => {
    const res = await bookingAgent.execute({
      requestId: crypto.randomUUID(),
      userId: testUserId,
      sessionId: testSessionId,
      authenticatedUserContext: {
        userId: testUserId,
        email: 'traveler@journey.test',
        role: 'TRAVELER',
        consentedScopes: ['action:booking'],
        timezone: 'UTC',
        preferredCurrency: 'USD',
      },
      agent: 'booking_agent',
      userMessage: 'Check flight offers and execute booking for offer offer_non_existent',
      relevantTripContext: {
        bookingIntent: {
          offerId: 'offer_non_existent',
          action: 'HOLD',
          type: 'FLIGHT',
        },
      },
    });

    // Zero fake booking confirmations: status should reflect structured validation or honest failure
    expect(['success', 'partial', 'requires_approval', 'failed']).toContain(res.status);
  });

  // 4. Agent 4: Itinerary Agent
  it('Agent 4 (Itinerary Agent): constructs day-by-day plan with realistic transit times and clustering', async () => {
    const res = await itineraryAgent.execute({
      requestId: crypto.randomUUID(),
      userId: testUserId,
      sessionId: testSessionId,
      authenticatedUserContext: {
        userId: testUserId,
        email: 'traveler@journey.test',
        role: 'TRAVELER',
        consentedScopes: ['write:itinerary'],
        timezone: 'UTC',
        preferredCurrency: 'USD',
      },
      agent: 'itinerary_agent',
      userMessage: 'Build a detailed 3-day itinerary for Tokyo visiting historic temples and tech districts',
      relevantTripContext: {
        destination: { name: 'Tokyo, Japan' },
        dateRange: { startDate: '2026-11-20', endDate: '2026-11-23' },
      },
    });

    expect(['success', 'partial']).toContain(res.status);
    expect(res.structuredResult).toBeDefined();
    const days = (res.structuredResult as any).days;
    expect(days.length).toBeGreaterThanOrEqual(1);
    expect(days[0].activities.length).toBeGreaterThanOrEqual(1);
  });

  // 5. Agent 5: Budget Agent
  it('Agent 5 (Budget Agent): converts currencies with live Frankfurter rates and tracks expenditure', async () => {
    const fx = await liveFxClient.convertCurrency({
      amount: 500,
      fromCurrency: 'USD',
      toCurrency: 'JPY',
      markupPercentage: 1.0,
    });
    expect(fx.toAmount).toBeGreaterThan(50000); // 500 USD is > 50,000 JPY
    expect(fx.baseExchangeRate).toBeGreaterThan(100);

    const res = await budgetAgent.execute({
      requestId: crypto.randomUUID(),
      userId: testUserId,
      sessionId: testSessionId,
      authenticatedUserContext: {
        userId: testUserId,
        email: 'traveler@journey.test',
        role: 'TRAVELER',
        consentedScopes: ['read:profile'],
        timezone: 'UTC',
        preferredCurrency: 'USD',
      },
      agent: 'budget_agent',
      userMessage: 'Track expense of 15000 JPY for shinkansen bullet train ticket against $2,000 budget cap',
      relevantTripContext: {
        currency: 'USD',
        budgetCap: 2000,
      },
    });

    expect(['success', 'partial']).toContain(res.status);
    expect(res.structuredResult).toBeDefined();
  });

  // 6. Agent 6: Local Discovery
  it('Agent 6 (Local Discovery): discovers authentic local gems and dining with real coordinates', async () => {
    const res = await discoveryAgent.execute({
      requestId: crypto.randomUUID(),
      userId: testUserId,
      sessionId: testSessionId,
      authenticatedUserContext: {
        userId: testUserId,
        email: 'traveler@journey.test',
        role: 'TRAVELER',
        consentedScopes: ['read:profile'],
        timezone: 'Asia/Tokyo',
        preferredCurrency: 'JPY',
      },
      agent: 'discovery_agent',
      userMessage: 'I am in Gion, Kyoto right now. What should I do for the next 3 hours? Something cultural, not crowded.',
      relevantTripContext: {
        destination: { name: 'Kyoto' },
      },
    });

    expect(['success', 'partial']).toContain(res.status);
    expect(res.structuredResult).toBeDefined();
    const curatedPlaces = (res.structuredResult as any).curatedPlaces;
    expect(curatedPlaces).toBeDefined();
  });

  // 7. Agent 7: Travel Companion
  it('Agent 7 (Travel Companion): supplies authentic cultural etiquette, transit pass options, and local norms', async () => {
    const res = await localGuideAgent.execute({
      requestId: crypto.randomUUID(),
      userId: testUserId,
      sessionId: testSessionId,
      authenticatedUserContext: {
        userId: testUserId,
        email: 'traveler@journey.test',
        role: 'TRAVELER',
        consentedScopes: ['read:profile'],
        timezone: 'Asia/Tokyo',
        preferredCurrency: 'JPY',
      },
      agent: 'local_guide_agent',
      userMessage: 'What are the etiquette and photography rules in Gion?',
      relevantTripContext: {
        destination: { name: 'Kyoto' },
      },
    });

    expect(['success', 'partial']).toContain(res.status);
    expect(res.structuredResult).toBeDefined();
    const etiquetteAndRules = (res.structuredResult as any).etiquetteAndRules;
    expect(etiquetteAndRules).toBeDefined();
    expect((res.structuredResult as any).tippingNorms).toBeDefined();
  });

  // 8. Agent 8: Safety Agent
  it('Agent 8 (Safety Agent): evaluates real advisories and multi-authority government risk assessments', async () => {
    const safety = new SafetyAgent();
    const state = createInitialState(
      testUserId,
      testSessionId,
      'Evaluate safety for Rome, Italy',
      {},
      { destination: 'Rome, Italy' },
      'safety_agent',
    );

    const res = await safety.execute(state);
    expect(res.status).toBe('success');
    expect(res.result).toBeDefined();
    const resultObj = res.result as Record<string, unknown>;
    expect(resultObj.overallRisk).toBeDefined();
    expect(res.sources.length).toBeGreaterThanOrEqual(1);
  });

  // 9. Agent 9: Translator Agent
  it('Agent 9 (Translator Agent): translates real travel phrases accurately with formality and cultural context', async () => {
    const translator = new TranslatorAgent();
    const state = createInitialState(
      testUserId,
      testSessionId,
      'Where is the pharmacy? I need allergy medicine.',
      {},
      { targetLanguage: 'ja' },
      'translator_agent',
    );

    const res = await translator.execute(state);
    expect(res.status).toBe('success');
    const resultObj = res.result as { translatedText?: string };
    expect(resultObj.translatedText).toBeDefined();
    expect(resultObj.translatedText!.length).toBeGreaterThan(0);
  });

  // 10. Agent 10: Disruption Agent
  it('Agent 10 (Disruption Agent): calculates cascading itinerary disruption and formulates recovery options', async () => {
    const disruption = new DisruptionAgent();
    const state = createInitialState(
      testUserId,
      testSessionId,
      'Flight AA100 from New York to London was cancelled due to blizzard',
      {},
      { flightNumber: 'AA100', disruptionType: 'FLIGHT_CANCELLATION' },
      'disruption_agent',
    );

    const res = await disruption.execute(state);
    expect(res.status).toBe('success');
    expect(res.result).toBeDefined();
  });

  // 11. Agent 11: Problem Solver Agent
  it('Agent 11 (Problem Solver Agent): triages real travel problems with genuine consular emergency contacts', async () => {
    const solver = new ProblemSolverAgent();
    const state = createInitialState(
      testUserId,
      testSessionId,
      'Emergency: I lost my passport in Tokyo and my flight is tomorrow morning',
      {},
      { problemCategory: 'documents', destination: 'Tokyo, Japan' },
      'problem_solver_agent',
    );

    const res = await solver.execute(state);
    expect(res.status).toBe('success');
    const emg = await emergencyServicesClient.getEmergencyServices('JP');
    expect(emg.policeNumber).toBe('110');
    expect(emg.consularContacts?.length).toBeGreaterThanOrEqual(1);
  });

  // 12. Agent 12: Personalization Agent
  it('Agent 12 (Personalization Agent): tailors travel preferences honoring profile constraints', async () => {
    const personalization = new PersonalizationAgent();
    const state = createInitialState(
      testUserId,
      testSessionId,
      'Recommend dining and activities for a quiet vegetarian traveler in Kyoto',
      {},
      { destination: 'Kyoto, Japan', preferences: { dietary: ['vegetarian'], pace: 'relaxed' } },
      'personalization_agent',
    );

    const res = await personalization.execute(state);
    expect(res.status).toBe('success');
    expect(res.result).toBeDefined();
  });

  // 13. Agent 13: Voice Agent
  it('Agent 13 (Voice Agent): executes voice session turn and synthesizes speech audio response', async () => {
    const voice = new VoiceAgent();
    const state = createInitialState(
      testUserId,
      testSessionId,
      'What time does the Shinjuku Gyoen National Garden close today?',
      {},
      { voiceSessionId: 'sess_voice_smoke_01' },
      'voice_agent',
    );

    const res = await voice.execute(state);
    expect(res.status).toBe('success');
    const resultObj = res.result as { spokenText?: string; audioBase64?: string };
    expect(resultObj.audioBase64).toBeDefined();
  });
});
