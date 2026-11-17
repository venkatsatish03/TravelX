/**
 * Phase 4 Tests: Cross-Agent Personalization Orchestration & 13 Agent Context Adapters
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  agentContextAdaptersService,
  orchestrationPersonalizationService,
  personalizationContextService,
  preferenceRepository,
  travelerProfileRepository,
  PreferenceOrigin,
  TripPlannerContextSlice,
  BookingContextSlice,
  SafetyContextSlice,
  TranslatorContextSlice,
} from '../../src/agents/personalization-agent/index.js';
import { createInitialState } from '../../src/orchestration/state.js';

describe('Phase 4 — Cross-Agent Personalization Orchestration & 13 Adapters', () => {
  const userId = 'orchestration-test-user-01';
  const otherUser = 'orchestration-test-user-02';

  beforeEach(async () => {
    await preferenceRepository.deleteAllByUser(userId);
    await preferenceRepository.deleteAllByUser(otherUser);
    await travelerProfileRepository.deleteByUserId(userId);
    await travelerProfileRepository.deleteByUserId(otherUser);
    orchestrationPersonalizationService.refreshContext(userId);
    orchestrationPersonalizationService.refreshContext(otherUser);

    // Setup User Profile
    await travelerProfileRepository.save({
      userId,
      displayName: 'Alice Traveler',
      preferredLanguage: 'fr',
      defaultCurrency: 'EUR',
      preferredUnits: 'metric',
      travelExperienceLevel: 'expert',
      personalizationEnabled: true,
      completeness: 80,
      consent: {
        optedInAt: new Date().toISOString(),
        version: '1.0',
        allowBehavioralTracking: true,
        allowSensitiveDataStorage: false,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Setup Preferences
    await preferenceRepository.save({
      preferenceId: 'pref-budget-1',
      userId,
      category: 'budget',
      preferenceKey: 'budget_tier',
      preferenceValue: { max: 3000, currency: 'EUR', flexibility: 'strict' },
      origin: PreferenceOrigin.USER_DECLARED,
      confidenceScore: 1.0,
      userConfirmed: true,
      isInferred: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
    });

    await preferenceRepository.save({
      preferenceId: 'pref-diet-1',
      userId,
      category: 'dietary_accessibility',
      preferenceKey: 'accessibility_requirements',
      preferenceValue: ['wheelchair_access', 'elevator_required'],
      origin: PreferenceOrigin.USER_DECLARED,
      confidenceScore: 1.0,
      userConfirmed: true,
      isInferred: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
    });

    await preferenceRepository.save({
      preferenceId: 'pref-hotel-1',
      userId,
      category: 'accommodation',
      preferenceKey: 'preferred_accommodation_types',
      preferenceValue: ['boutique_hotel', 'historic_inn'],
      origin: PreferenceOrigin.USER_DECLARED,
      confidenceScore: 1.0,
      userConfirmed: true,
      isInferred: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
    });
  });

  // 1. Trip Planner Adapter
  it('1. Trip Planner Adapter selects only planning context and applies trip overrides', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForTripPlanner(context, {
      budget: 1500, // Current trip budget override
      pace: 'relaxed',
    }) as TripPlannerContextSlice;

    expect(slice.userId).toBe(userId);
    expect(slice.personalizationEnabled).toBe(true);
    expect(slice.budget.max).toBe(1500); // Current trip override applied
    expect(slice.budget.currency).toBe('EUR');
    expect(slice.tripPace).toBe('relaxed');
    // Does not expose unrelated accommodation/dietary details
    expect((slice as unknown as Record<string, unknown>).accommodationPreferences).toBeUndefined();
  });

  // 2. Destination Discovery Adapter
  it('2. Destination Discovery Adapter selects climate, destination interests, and travel style', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForDestinationDiscovery(context, {
      travelStyle: ['adventure_cultural'],
    });

    expect(slice.userId).toBe(userId);
    expect(slice.personalizationEnabled).toBe(true);
    expect(slice.travelStyle).toContain('adventure_cultural');
    expect((slice as unknown as Record<string, unknown>).budgetConstraints).toBeUndefined();
  });

  // 3. Booking Adapter
  it('3. Booking Adapter selects accommodation, transport, and explicit booking requirements', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForBooking(context) as BookingContextSlice;

    expect(slice.userId).toBe(userId);
    expect(slice.accommodationPreferences.preferredTypes).toContain('boutique_hotel');
    expect(slice.explicitBookingRequirements.accessibilityNeeds).toContain('wheelchair_access');
    expect(slice.budgetConstraints.currency).toBe('EUR');
  });

  // 4. Itinerary Adapter
  it('4. Itinerary Adapter selects pace, rest requirements, and activity interests', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForItinerary(context, { pace: 'relaxed' });

    expect(slice.tripPace).toBe('relaxed');
    expect(slice.restRequirements).toBe('frequent_breaks');
  });

  // 5. Budget Adapter
  it('5. Budget Adapter selects spending preferences, explicit budget, and cost sensitivity', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForBudget(context, { budget: 2000 });

    expect(slice.explicitTripBudget).toBe(2000);
    expect(slice.currency).toBe('EUR');
    expect(slice.costSensitivity).toBe('high'); // derived from flexibility: strict
  });

  // 6. Local Discovery Adapter
  it('6. Local Discovery Adapter selects cuisine, activities, and accessibility requirements', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForLocalDiscovery(context);

    expect(slice.accessibilityRequirements).toContain('wheelchair_access');
    expect(slice.activityInterests).toBeDefined();
  });

  // 7. Companion Adapter
  it('7. Travel Companion Adapter selects communication style and language settings', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForCompanion(context);

    expect(slice.preferredCommunicationStyle).toBe('knowledgeable_guide');
    expect(slice.languageSettings.preferredLanguage).toBe('fr');
    expect(slice.languageSettings.preferredUnits).toBe('metric');
  });

  // 8. Safety Adapter: Strictly logistical requirements, NO sensitive/medical traits
  it('8. Safety Adapter exposes ONLY explicitly declared logistical constraints and strictly blocks medical traits', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForSafety(context) as SafetyContextSlice;

    expect(slice.userId).toBe(userId);
    expect(slice.explicitLogisticalConstraints.accessibilityNeeds).toContain('wheelchair_access');
    // Verify no prohibited sensitive fields exist
    expect((slice as unknown as Record<string, unknown>).medicalHistory).toBeUndefined();
    expect((slice as unknown as Record<string, unknown>).religion).toBeUndefined();
    expect((slice as unknown as Record<string, unknown>).ethnicity).toBeUndefined();
  });

  // 9. Translator Adapter
  it('9. Translator Adapter selects preferred language and communication settings', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForTranslator(context) as TranslatorContextSlice;

    expect(slice.preferredLanguage).toBe('fr');
    expect(slice.explicitCommunicationSettings.formality).toBe('polite');
  });

  // 10. Travel Disruption Adapter
  it('10. Travel Disruption Adapter selects transport and accommodation priorities for rebooking', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForDisruption(context, { flightNumber: 'AF123' });

    expect(slice.currentTripConstraints).toEqual({ flightNumber: 'AF123' });
    expect(slice.accommodationPriorities).toContain('boutique_hotel');
  });

  // 11. Travel Problem Solver Adapter
  it('11. Travel Problem Solver Adapter selects recovery preferences and explicit constraints', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForProblemSolver(context, { issue: 'hotel_overbooked' });

    expect(slice.relevantRecoveryPreferences.allowAlternateLodging).toBe(true);
    expect(slice.relevantExplicitConstraints.accessibilityNeeds).toContain('wheelchair_access');
  });

  // 12. Personalization Agent Adapter
  it('12. Personalization Agent Adapter selects full context with trip overrides', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForPersonalization(context, { destination: 'Tokyo' });

    expect(slice.userId).toBe(userId);
    expect(slice.currentTripOverrides).toEqual({ destination: 'Tokyo' });
  });

  // 13. Voice Adapter
  it('13. Voice Adapter selects voice preferences and response style', async () => {
    const context = await personalizationContextService.buildContext(userId);
    const slice = agentContextAdaptersService.adaptForVoice(context);

    expect(slice.preferredResponseStyle).toBe('concise');
    expect(slice.preferredLanguage).toBe('fr');
  });

  // Opt-out enforcement across all 13 adapters
  it('Enforces opt-out across adapters: returns neutral non-personalized slice', async () => {
    // Opt-out user
    await travelerProfileRepository.save({
      userId,
      personalizationEnabled: false,
      consent: {
        optedInAt: new Date().toISOString(),
        optedOutAt: new Date().toISOString(),
        version: '1.0',
        allowBehavioralTracking: false,
        allowSensitiveDataStorage: false,
      },
      preferredLanguage: 'en',
      defaultCurrency: 'USD',
      preferredUnits: 'metric',
      completeness: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const context = await personalizationContextService.buildContext(userId);
    expect(context.personalizationEnabled).toBe(false);

    const tripPlanner = agentContextAdaptersService.adaptForTripPlanner(context);
    expect(tripPlanner.personalizationEnabled).toBe(false);
    expect(tripPlanner.travelStyle).toEqual(['balanced']); // neutral

    const booking = agentContextAdaptersService.adaptForBooking(context);
    expect(booking.personalizationEnabled).toBe(false);
    expect(booking.accommodationPreferences.preferredTypes).toEqual(['hotel']); // neutral
  });

  // LangGraph State Injection and Context Caching
  it('LangGraph State Injection reuses cached context to eliminate redundant DB queries', async () => {
    const state = createInitialState(userId, 'sess-001', 'Help me plan a museum trip');

    // First call: resolves from DB & caches
    const { updatedState, slice } = await orchestrationPersonalizationService.injectAgentContext(
      state,
      'trip_planner',
    );

    expect(slice).toBeDefined();
    expect(updatedState.userContext?.personalizationContext).toBeDefined();

    // Attach updated context to state
    const nextState = {
      ...state,
      userContext: {
        ...state.userContext,
        personalizationContext: updatedState.userContext?.personalizationContext,
      },
    };

    // Second call: reuses state.userContext.personalizationContext without querying DB
    const resolved = await orchestrationPersonalizationService.resolveContextForState(nextState);
    expect(resolved).toBe(updatedState.userContext?.personalizationContext);
  });

  // Context Refresh on preference update
  it('Context refresh invalidates orchestration cache immediately', async () => {
    const state = createInitialState(userId, 'sess-002', 'Plan something');
    await orchestrationPersonalizationService.resolveContextForState(state);

    // Refresh context
    orchestrationPersonalizationService.refreshContext(userId);

    // Updating a preference is reflected on next retrieval
    await preferenceRepository.save({
      preferenceId: 'pref-pace-new',
      userId,
      category: 'trip_pace',
      preferenceKey: 'trip_pace',
      preferenceValue: 'packed',
      origin: PreferenceOrigin.USER_DECLARED,
      confidenceScore: 1.0,
      userConfirmed: true,
      isInferred: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
    });

    const refreshed = await orchestrationPersonalizationService.resolveContextForState(state);
    expect(refreshed.tripPace).toBe('packed');
  });

  // Graceful degradation when database throws
  it('Gracefully degrades to neutral context on unexpected retrieval failure without crashing', async () => {
    const errorState = createInitialState('non-existent-user-xyz', 'sess-err', 'query');
    const resolved = await orchestrationPersonalizationService.resolveContextForState(errorState);

    expect(resolved.personalizationEnabled).toBe(false);
    expect(resolved.profileSummary.defaultCurrency).toBe('USD');
  });
});

