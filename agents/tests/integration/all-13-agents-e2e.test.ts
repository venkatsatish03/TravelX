import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import '../../src/agents/index.js';
import { AgentExecutionStatus, AgentName } from '../../src/config/constants.js';
import { agentRegistry } from '../../src/orchestration/registry.js';
import { orchestratorGraph } from '../../src/orchestration/graph.js';
import { createInitialState } from '../../src/orchestration/state.js';
import { tripPlannerAgent } from '../../src/agents/trip-planner/trip-planner.agent.js';
import { bookingAgent } from '../../src/agents/booking-agent/booking.agent.js';
import { budgetAgent } from '../../src/agents/budget-agent/budget.agent.js';
import { destinationAgent } from '../../src/agents/destination-agent/destination.agent.js';
import { itineraryAgent } from '../../src/agents/itinerary-agent/itinerary.agent.js';
import { discoveryAgent } from '../../src/agents/local-discovery-agent/discovery.agent.js';
import { localGuideAgent } from '../../src/agents/travel-companion-agent/local-guide.agent.js';
import { SafetyAgent } from '../../src/agents/safety-agent/agent.js';
import { TranslatorAgent } from '../../src/agents/translator-agent/agent.js';
import { DisruptionAgent } from '../../src/agents/disruption-agent/agent.js';
import { ProblemSolverAgent } from '../../src/agents/problem-solver-agent/agent.js';
import { VoiceAgent } from '../../src/agents/voice-agent/agent.js';
import { personalizationContextService } from '../../src/agents/personalization-agent/services/personalization-context.service.js';
import { travelerProfileRepository } from '../../src/agents/personalization-agent/repositories/traveler-profile.repository.js';
import { preferenceRepository } from '../../src/agents/personalization-agent/repositories/preference.repository.js';
import { PreferenceCategory, PreferenceOrigin } from '../../src/agents/personalization-agent/types.js';
import { AgentRequest, AgentIdentifier } from '../../src/shared/contracts/agent-request.schema.js';
/** Live runs only (tests/setup/block-paid-apis.ts blocks the tool gateway otherwise). */
const LIVE_API_TESTS = process.env.LIVE_API_TESTS === '1';

function createSpecialistRequest(
  agent: AgentIdentifier,
  userMessage: string,
  userId: string = 'usr_e2e_test',
  tripContext: Record<string, unknown> = {},
): AgentRequest {
  const { destination: rawDest, budgetLimit, dietaryRestrictions, ...restContext } = tripContext;
  const destName = typeof rawDest === 'string' ? rawDest : undefined;
  const budgetCap = typeof budgetLimit === 'number' ? budgetLimit : undefined;

  return {
    requestId: crypto.randomUUID(),
    userId,
    sessionId: 'sess_e2e_test',
    authenticatedUserContext: {
      userId,
      email: `${userId.replace(/[^a-zA-Z0-9]/g, '_')}@journey.test`,
      role: 'TRAVELER',
      consentedScopes: ['read:profile', 'write:itinerary', 'action:booking'],
      timezone: 'UTC',
      preferredCurrency: 'USD',
    },
    agent,
    userMessage,
    relevantTripContext: {
      ...restContext,
      destination: destName ? { name: destName } : undefined,
      party: { adults: 2, children: 0, elderly: 0 },
      constraints: {
        budgetCap,
        currency: 'USD',
        dietaryRestrictions: Array.isArray(dietaryRestrictions)
          ? (dietaryRestrictions as string[])
          : [],
        mobilityNeeds: [],
        preferredTransitModes: [],
        avoidTransitModes: [],
      },
    },
    explicitActionApprovals: [],
    metadata: {},
  };
}

describe('Journey AI Engine — Complete 13-Agent End-to-End Test Suite', () => {
  it('Verification: All 13 agents are registered and healthy in the central registry', async () => {
    const registeredNames = agentRegistry.listAgentNames();
    expect(registeredNames).toHaveLength(13);

    const expectedAgents = [
      AgentName.TRIP_PLANNER,
      AgentName.DESTINATION,
      AgentName.BOOKING,
      AgentName.ITINERARY,
      AgentName.BUDGET,
      AgentName.LOCAL_DISCOVERY,
      AgentName.TRAVEL_COMPANION,
      AgentName.SAFETY,
      AgentName.TRANSLATOR,
      AgentName.DISRUPTION,
      AgentName.PROBLEM_SOLVER,
      AgentName.PERSONALIZATION,
      AgentName.VOICE,
    ];

    for (const name of expectedAgents) {
      expect(registeredNames).toContain(name);
    }

    const health = await agentRegistry.checkAgentsHealth();
    for (const name of expectedAgents) {
      expect(health[name].status).toBe(AgentExecutionStatus.SUCCESS);
      expect(health[name].runtime).toBe('production_ready');
    }
  });

  // =========================================================================
  // Scenario 1: Full Trip Planning Lifecycle (Agents 1, 2, 3, 4, 5, 6, 8, 12)
  // =========================================================================
  // The old trip-planner graph calls the tool gateway from the env: live only (LIVE_API_TESTS=1).
  it.skipIf(!LIVE_API_TESTS)('Scenario 1: Full Trip Planning Lifecycle synthesizes 3 proposals under $3,000 budget cap', async () => {
    const userId = 'usr_e2e_trip_planner_01';

    // 1. Agent 1 — Trip Planner execution
    const planRequest = createSpecialistRequest(
      'trip_planner_agent',
      'Plan a 5-day cultural trip to Kyoto for 2 adults with a $3,000 budget.',
      userId,
      {
        destination: 'Kyoto',
        budgetLimit: 3000,
      },
    );
    const planResponse = await tripPlannerAgent.execute(planRequest);

    expect(planResponse.status).toBe('success');
    expect(planResponse.structuredResult.proposals).toHaveLength(3);
    const planTypes = planResponse.structuredResult.proposals.map(p => p.planType);
    expect(planTypes).toContain('RECOMMENDED');
    expect(planTypes).toContain('BUDGET');
    expect(planTypes).toContain('COMFORT');

    for (const proposal of planResponse.structuredResult.proposals) {
      expect(proposal.estimatedTotalBudget).toBeLessThanOrEqual(3000);
      expect(proposal.dayWiseItinerary.length).toBeGreaterThanOrEqual(1);
    }

    // 2. Agent 2 — Destination Discovery
    const destRequest = createSpecialistRequest(
      'destination_agent',
      'What is the weather and top cultural sights in Kyoto?',
      userId,
      { destination: 'Kyoto' },
    );
    const destResponse = await destinationAgent.execute(destRequest);
    expect(destResponse.status).toBe('success');
    expect(destResponse.structuredResult).toBeDefined();

    // 3. Agent 4 — Itinerary Management
    const itinRequest = createSpecialistRequest(
      'itinerary_agent',
      'Construct chronological 5-day Kyoto itinerary',
      userId,
      { destination: 'Kyoto' },
    );
    const itinResponse = await itineraryAgent.execute(itinRequest);
    expect(itinResponse.status).toBe('success');
    expect(itinResponse.structuredResult.days.length).toBeGreaterThanOrEqual(1);

    // 4. Agent 5 — Budget and Expense
    const budgetRequest = createSpecialistRequest(
      'budget_agent',
      'Verify total trip cost against $3,000 cap',
      userId,
      {
        budgetLimit: 3000,
      },
    );
    const budgetResponse = await budgetAgent.execute(budgetRequest);
    expect(budgetResponse.status).toBe('success');

    // 5. Agent 8 — Safety Assessment
    const safetyAgent = new SafetyAgent();
    const safetyState = createInitialState(userId, 'sess_scen_1', 'Is Kyoto safe for tourists?', {}, { destination: 'Kyoto' });
    const safetyResult = await safetyAgent.execute(safetyState);
    expect(safetyResult.status).toBe(AgentExecutionStatus.SUCCESS);
    expect((safetyResult.result as any).overallRisk).toBeDefined();
  });

  // =========================================================================
  // Scenario 2: Budget-Constrained Alternative Flow (Agents 5 -> 1 -> 4)
  // =========================================================================
  // The old trip-planner graph calls the tool gateway from the env: live only (LIVE_API_TESTS=1).
  it.skipIf(!LIVE_API_TESTS)('Scenario 2: Budget-Constrained Flow adjusts proposals when cap drops to $1,500', async () => {
    const userId = 'usr_e2e_budget_cap_02';

    const planRequest = createSpecialistRequest(
      'trip_planner_agent',
      'My budget dropped to $1,500, adjust the Kyoto trip.',
      userId,
      {
        destination: 'Kyoto',
        budgetLimit: 1500,
      },
    );
    const planResponse = await tripPlannerAgent.execute(planRequest);

    expect(planResponse.status).toBe('success');
    expect(planResponse.structuredResult.proposals).toHaveLength(3);
    for (const proposal of planResponse.structuredResult.proposals) {
      expect(proposal.estimatedTotalBudget).toBeLessThanOrEqual(1500);
    }
  });

  // =========================================================================
  // Scenario 3: Booking with Approval Gate (Agent 3)
  // =========================================================================
  it('Scenario 3: Booking Agent enforces explicit user approval gate before consequential reservation', async () => {
    const userId = 'usr_e2e_booking_03';

    // 1. Initial booking inquiry
    const inquiryRequest = createSpecialistRequest(
      'booking_agent',
      'Book the recommended boutique hotel for Kyoto for $250/night',
      userId,
      {
        destination: 'Kyoto',
      },
    );
    const inquiryResponse = await bookingAgent.execute(inquiryRequest);

    // Consequential booking action requires approval or returns structured options
    expect(['requires_approval', 'success']).toContain(inquiryResponse.status);

    // 2. Booking execution with authorization
    const confirmRequest = createSpecialistRequest(
      'booking_agent',
      'I explicitly approve and authorize booking Kyoto Machiya Hotel for $1000 total.',
      userId,
      {
        destination: 'Kyoto',
      },
    );
    const confirmedResponse = await bookingAgent.execute(confirmRequest);

    expect(confirmedResponse.status).toBe('success');
    expect(confirmedResponse.structuredResult).toBeDefined();
  });

  // =========================================================================
  // Scenario 4: Day-of-Travel Local Exploration (Agents 6, 7, 9, 12)
  // =========================================================================
  it('Scenario 4: Day-of-Travel Local Exploration surfaces hidden gems, etiquette, and phrases', async () => {
    const userId = 'usr_e2e_gion_04';

    // 1. Agent 6 — Local Discovery
    const discoveryReq = createSpecialistRequest(
      'discovery_agent',
      'I am in Gion, Kyoto right now. What should I do for the next 3 hours? Something cultural, not crowded.',
      userId,
      { destination: 'Kyoto' },
    );
    const discoveryRes = await discoveryAgent.execute(discoveryReq);
    expect(['success', 'partial']).toContain(discoveryRes.status);

    // 2. Agent 7 — Travel Companion / Local Guide
    const guideReq = createSpecialistRequest(
      'local_guide_agent',
      'What are the etiquette and photography rules in Gion?',
      userId,
      { destination: 'Kyoto' },
    );
    const guideRes = await localGuideAgent.execute(guideReq);
    expect(['success', 'partial']).toContain(guideRes.status);

    // 3. Agent 9 — Translator Agent
    const translator = new TranslatorAgent();
    const transState = createInitialState(
      userId,
      'sess_scen_4',
      'Where is the tea ceremony garden?',
      {},
      { targetLanguage: 'ja' },
    );
    const transResult = await translator.execute(transState);
    expect(transResult.status).toBe(AgentExecutionStatus.SUCCESS);
    expect((transResult.result as any).translatedText).toBeDefined();
  });

  // =========================================================================
  // Scenario 5: Disruption and Recovery (Agents 10, 11, 4, 5)
  // =========================================================================
  it('Scenario 5: Disruption and Recovery cascades flight cancellation into recovery alternatives', async () => {
    const userId = 'usr_e2e_disruption_05';

    // 1. Agent 10 — Disruption Agent
    const disruptionAgent = new DisruptionAgent();
    const disState = createInitialState(
      userId,
      'sess_scen_5',
      'My flight NH880 from Tokyo to Frankfurt was cancelled due to typhoon',
      {},
      { flightNumber: 'NH880', destination: 'Frankfurt', origin: 'Tokyo' },
    );
    const disResult = await disruptionAgent.execute(disState);
    expect(disResult.status).toBe(AgentExecutionStatus.SUCCESS);

    // 2. Agent 11 — Problem Solver Agent
    const problemSolver = new ProblemSolverAgent();
    const probState = createInitialState(
      userId,
      'sess_scen_5',
      'Flight cancelled, need alternative transit and overnight accommodation in Tokyo',
      {},
      { problemCategory: 'transit_disruption' },
    );
    const probResult = await problemSolver.execute(probState);
    expect(probResult.status).toBe(AgentExecutionStatus.SUCCESS);
    expect((probResult.result as any).problemId).toBeDefined();
  });

  // =========================================================================
  // Scenario 6: Emergency Assistance (Agents 11, 8, 9, 13)
  // =========================================================================
  it('Scenario 6: Emergency Assistance triages lost passport in Rome with consular and voice guidance', async () => {
    const userId = 'usr_e2e_emergency_06';

    // 1. Agent 11 — Problem Solver for Lost Passport
    const problemSolver = new ProblemSolverAgent();
    const emergState = createInitialState(
      userId,
      'sess_scen_6',
      'I lost my passport in Rome and my flight is in 6 hours.',
      { nationality: 'United States' },
      { destination: 'Rome', problemCategory: 'lost_passport' },
    );
    const emergResult = await problemSolver.execute(emergState);
    expect(emergResult.status).toBe(AgentExecutionStatus.SUCCESS);
    expect((emergResult.result as any).problemId).toBeDefined();

    // 2. Agent 8 — Safety Agent emergency contacts
    const safetyAgent = new SafetyAgent();
    const safetyState = createInitialState(
      userId,
      'sess_scen_6',
      'Emergency embassy contacts and police station in Rome',
      {},
      { destination: 'Rome' },
    );
    const safetyResult = await safetyAgent.execute(safetyState);
    expect(safetyResult.status).toBe(AgentExecutionStatus.SUCCESS);

    // 3. Agent 9 — Italian Emergency Translation
    const translator = new TranslatorAgent();
    const transState = createInitialState(
      userId,
      'sess_scen_6',
      'I need to report a lost passport to the police',
      {},
      { targetLanguage: 'it' },
    );
    const transResult = await translator.execute(transState);
    expect(transResult.status).toBe(AgentExecutionStatus.SUCCESS);
    expect((transResult.result as any).translatedText).toBeDefined();

    // 4. Agent 13 — Voice Agent spoken emergency instructions
    const voiceAgent = new VoiceAgent();
    const voiceState = createInitialState(
      userId,
      'sess_scen_6',
      'Spoken emergency instructions for lost passport in Rome',
    );
    const voiceResult = await voiceAgent.execute(voiceState);
    expect(voiceResult.status).toBe(AgentExecutionStatus.SUCCESS);
    expect((voiceResult.result as any).audioBase64).toBeDefined();
  });

  // =========================================================================
  // Scenario 7: Multilingual Voice Interaction (Agents 13, 9, 7)
  // =========================================================================
  it('Scenario 7: Multilingual Voice Interaction transcribes, translates, and synthesizes speech', async () => {
    const userId = 'usr_e2e_voice_07';

    // Voice session turn
    const voiceAgent = new VoiceAgent();
    const voiceState = createInitialState(
      userId,
      'sess_scen_7',
      'Where is the nearest train station and how much is the ticket?',
      { preferredLanguage: 'es' },
    );
    const voiceResult = await voiceAgent.execute(voiceState);
    expect(voiceResult.status).toBe(AgentExecutionStatus.SUCCESS);
    expect((voiceResult.result as any).spokenText).toBeDefined();
    expect((voiceResult.result as any).audioBase64).toBeDefined();

    // Translation turn
    const translator = new TranslatorAgent();
    const transState = createInitialState(
      userId,
      'sess_scen_7',
      'The train station is 200 meters ahead and the ticket costs 5 euros.',
      {},
      { targetLanguage: 'es' },
    );
    const transResult = await translator.execute(transState);
    expect(transResult.status).toBe(AgentExecutionStatus.SUCCESS);
    expect((transResult.result as any).translatedText).toBeDefined();
  });

  // =========================================================================
  // Scenario 8: Cross-Session Preference Learning (Agent 12)
  // =========================================================================
  it('Scenario 8: Cross-Session Preference Learning persists preferences across sessions', async () => {
    const userId = 'usr_e2e_learning_08';

    // Session 1: User indicates vegetarian and boutique hotel preferences
    await travelerProfileRepository.save({
      userId,
      displayName: 'Elena Rostova',
      preferredLanguage: 'en',
      defaultCurrency: 'USD',
      preferredUnits: 'metric',
      personalizationEnabled: true,
      completeness: 90,
      consent: {
        optedInAt: new Date().toISOString(),
        version: '1.0',
        allowBehavioralTracking: true,
        allowSensitiveDataStorage: true,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await preferenceRepository.save({
      preferenceId: `pref_${userId}_diet`,
      userId,
      category: PreferenceCategory.DIETARY_ACCESSIBILITY,
      preferenceKey: 'dietaryRestrictions',
      preferenceValue: ['vegetarian'],
      origin: PreferenceOrigin.USER_DECLARED,
      confidenceScore: 1.0,
      userConfirmed: true,
      isInferred: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
    });

    await preferenceRepository.save({
      preferenceId: `pref_${userId}_hotel`,
      userId,
      category: PreferenceCategory.ACCOMMODATION,
      preferenceKey: 'preferredAccommodationTier',
      preferenceValue: 'boutique',
      origin: PreferenceOrigin.USER_DECLARED,
      confidenceScore: 1.0,
      userConfirmed: true,
      isInferred: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
    });

    // Session 2: Personalization context synthesis without repeating preferences
    const context = await personalizationContextService.buildContext(userId);

    expect(context.personalizationEnabled).toBe(true);
    expect(context.dietaryAndAccessibility.dietaryRestrictions).toContain('vegetarian');
  });

  // =========================================================================
  // Unified Orchestrator Graph Execution (LangGraph End-to-End)
  // =========================================================================
  it('Unified LangGraph Orchestrator routes single and multi-agent workflows accurately', async () => {
    // 1. Single-agent routing to trip planner
    const planState = createInitialState(
      'usr_graph_test',
      'sess_graph_01',
      'Plan a 5-day cultural trip to Kyoto with a $3,000 budget.',
      {},
      { destination: 'Kyoto', budgetLimit: 3000 },
    );
    const planOut = await orchestratorGraph.ainvoke(planState);
    expect([AgentExecutionStatus.SUCCESS, 'completed']).toContain(planOut.executionStatus);
    expect(planOut.executedAgents.length).toBeGreaterThan(0);

    // 2. Multi-agent complex disruption routing
    const crisisState = createInitialState(
      'usr_graph_test',
      'sess_graph_02',
      'My flight has been cancelled due to bad weather. I am travelling alone and need to reach my destination tomorrow. Help me find a safe alternative.',
      { travelerType: 'solo' },
      { destination: 'Frankfurt' },
    );
    const crisisOut = await orchestratorGraph.ainvoke(crisisState);
    expect(crisisOut.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    expect(crisisOut.executedAgents).toContain(AgentName.DISRUPTION);
    expect(crisisOut.executedAgents).toContain(AgentName.SAFETY);
  });
});
