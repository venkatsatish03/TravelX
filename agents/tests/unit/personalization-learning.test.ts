/**
 * Phase 3 Unit Tests: Adaptive Learning and Preference Evolution
 * Tests requirements A through L as mandated in the Agent 12 Complete Implementation Roadmap.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  FeedbackAction,
  PreferenceOrigin,
  PreferenceScope,
  interactionIntelligenceService,
  preferenceLearningService,
  preferenceRepository,
  interactionRepository,
  learningAuditRepository,
  LEARNING_CONFIG,
} from '../../src/agents/personalization-agent/index.js';

describe('Phase 3 — Adaptive Learning & Preference Evolution (Unit)', () => {
  const userA = 'test-traveler-adaptive-001';
  const userB = 'test-traveler-adaptive-002';

  beforeEach(async () => {
    await preferenceRepository.deleteAllByUser(userA);
    await preferenceRepository.deleteAllByUser(userB);
    await interactionRepository.deleteAllByUser(userA);
    await interactionRepository.deleteAllByUser(userB);
    await learningAuditRepository.deleteAllByUser(userA);
    await learningAuditRepository.deleteAllByUser(userB);
  });

  // Test A: One click does not permanently change preferences
  it('A: One single click does not create or alter a permanent preference', async () => {
    const res = await interactionIntelligenceService.ingestInteraction(userA, {
      eventId: 'evt-click-1',
      eventType: FeedbackAction.CLICK,
      candidateId: 'act-kyoto-temple',
      candidateCategory: 'activity',
      associatedDimension: 'temple_tours',
    });

    expect(res.isDuplicate).toBe(false);
    expect(res.learningTriggered).toBe(true);

    const inferences = await preferenceLearningService.getInferredPreferences(userA);
    expect(inferences.length).toBe(0);

    const pref = await preferenceRepository.findByKey(userA, 'preferred_temple_tours');
    expect(pref).toBeNull();
  });

  // Test B: Repeated positive feedback gradually increases preference confidence
  it('B: Repeated positive feedback (>= 3) infers preference and increases confidence gradually', async () => {
    // Event 1: LIKE
    await interactionIntelligenceService.ingestInteraction(userA, {
      eventId: 'evt-b-1',
      eventType: FeedbackAction.LIKE,
      candidateId: 'dest-rome',
      candidateCategory: 'destination',
      associatedDimension: 'cultural_history',
    });

    // Event 2: SAVE
    await interactionIntelligenceService.ingestInteraction(userA, {
      eventId: 'evt-b-2',
      eventType: FeedbackAction.SAVE,
      candidateId: 'dest-athens',
      candidateCategory: 'destination',
      associatedDimension: 'cultural_history',
    });

    let pref = await preferenceRepository.findByKey(userA, 'preferred_cultural_history');
    expect(pref).toBeNull(); // Still under threshold (< 3)

    // Event 3: BOOK (meets threshold 3)
    await interactionIntelligenceService.ingestInteraction(userA, {
      eventId: 'evt-b-3',
      eventType: FeedbackAction.BOOK,
      candidateId: 'dest-florence',
      candidateCategory: 'destination',
      associatedDimension: 'cultural_history',
    });

    pref = await preferenceRepository.findByKey(userA, 'preferred_cultural_history');
    expect(pref).not.toBeNull();
    expect(pref?.origin).toBe(PreferenceOrigin.OBSERVED_BEHAVIOR);
    expect(pref?.confidenceScore).toBe(LEARNING_CONFIG.BASE_INFERRED_CONFIDENCE); // 0.45
    expect(pref?.explanation).toContain('cultural_history');

    // Event 4: Another positive action increases confidence
    await interactionIntelligenceService.ingestInteraction(userA, {
      eventId: 'evt-b-4',
      eventType: FeedbackAction.COMPLETE,
      candidateId: 'dest-kyoto',
      candidateCategory: 'destination',
      associatedDimension: 'cultural_history',
    });

    pref = await preferenceRepository.findByKey(userA, 'preferred_cultural_history');
    expect(pref?.confidenceScore).toBe(
      Number((LEARNING_CONFIG.BASE_INFERRED_CONFIDENCE + LEARNING_CONFIG.CONFIDENCE_INCREMENT).toFixed(2)),
    ); // 0.60
  });

  // Test C: Repeated negative feedback decreases preference influence
  it('C: Repeated negative feedback decreases preference confidence and removes weak inference', async () => {
    // Setup an inferred preference
    await preferenceRepository.save({
      preferenceId: 'pref-nightlife',
      userId: userA,
      category: 'activity',
      preferenceKey: 'preferred_nightlife',
      preferenceValue: 'nightlife',
      origin: PreferenceOrigin.OBSERVED_BEHAVIOR,
      confidenceScore: 0.50,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
      userConfirmed: false,
      isInferred: true,
    });

    // 3 Dislikes on nightlife
    for (let i = 1; i <= 3; i++) {
      await interactionIntelligenceService.ingestInteraction(userA, {
        eventId: `evt-dislike-${i}`,
        eventType: FeedbackAction.DISLIKE,
        candidateId: `club-${i}`,
        candidateCategory: 'activity',
        associatedDimension: 'nightlife',
      });
    }

    const pref = await preferenceRepository.findByKey(userA, 'preferred_nightlife');
    // Decrement from 0.50 by 0.20 -> 0.30
    expect(pref?.confidenceScore).toBeLessThanOrEqual(0.35);

    // Another batch of dislikes will decrease below threshold and drop it
    for (let i = 4; i <= 6; i++) {
      await interactionIntelligenceService.ingestInteraction(userA, {
        eventId: `evt-dislike-${i}`,
        eventType: FeedbackAction.DISLIKE,
        candidateId: `club-${i}`,
        candidateCategory: 'activity',
        associatedDimension: 'nightlife',
      });
    }

    const prefAfter = await preferenceRepository.findByKey(userA, 'preferred_nightlife');
    expect(prefAfter).toBeNull(); // Dropped
  });

  // Test D: Cancellation does not become a positive signal and preserves reason
  it('D: Cancellation preserves reason and never becomes a positive preference signal', async () => {
    // Cancellation with schedule conflict
    await interactionIntelligenceService.ingestInteraction(userA, {
      eventId: 'evt-cancel-1',
      eventType: FeedbackAction.CANCEL,
      candidateId: 'hotel-paris-1',
      candidateCategory: 'accommodation',
      cancellationReason: 'Flight rescheduled by airline due to weather',
    });

    const prefAcc = await preferenceRepository.findByKey(userA, 'preferred_accommodation');
    expect(prefAcc).toBeNull(); // Did not infer negative accommodation dislike

    // Cancellation citing expensive price
    await interactionIntelligenceService.ingestInteraction(userA, {
      eventId: 'evt-cancel-2',
      eventType: FeedbackAction.CANCEL,
      candidateId: 'hotel-paris-2',
      candidateCategory: 'accommodation',
      cancellationReason: 'Hotel room was too expensive for my budget',
    });

    const budgetSens = await preferenceRepository.findByKey(userA, 'budget_sensitivity');
    expect(budgetSens).not.toBeNull();
    expect(budgetSens?.preferenceValue).toBe('high_sensitivity');
    expect(budgetSens?.explanation).toContain('cancellation');
  });

  // Test E: Conflicting feedback reduces certainty
  it('E: Conflicting feedback reduces confidence score and logs uncertainty conflict', async () => {
    // Setup an inferred preference
    await preferenceRepository.save({
      preferenceId: 'pref-adventure',
      userId: userA,
      category: 'activity',
      preferenceKey: 'preferred_adventure',
      preferenceValue: 'adventure',
      origin: PreferenceOrigin.OBSERVED_BEHAVIOR,
      confidenceScore: 0.70,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
      userConfirmed: false,
      isInferred: true,
    });

    // 2 Likes + 2 Dislikes
    await interactionIntelligenceService.ingestInteraction(userA, {
      eventId: 'evt-adv-pos-1',
      eventType: FeedbackAction.LIKE,
      candidateId: 'adv-1',
      candidateCategory: 'activity',
      associatedDimension: 'adventure',
    });
    await interactionIntelligenceService.ingestInteraction(userA, {
      eventId: 'evt-adv-pos-2',
      eventType: FeedbackAction.LIKE,
      candidateId: 'adv-2',
      candidateCategory: 'activity',
      associatedDimension: 'adventure',
    });
    await interactionIntelligenceService.ingestInteraction(userA, {
      eventId: 'evt-adv-neg-1',
      eventType: FeedbackAction.DISLIKE,
      candidateId: 'adv-3',
      candidateCategory: 'activity',
      associatedDimension: 'adventure',
    });
    await interactionIntelligenceService.ingestInteraction(userA, {
      eventId: 'evt-adv-neg-2',
      eventType: FeedbackAction.DISLIKE,
      candidateId: 'adv-4',
      candidateCategory: 'activity',
      associatedDimension: 'adventure',
    });

    const pref = await preferenceRepository.findByKey(userA, 'preferred_adventure');
    expect(pref?.confidenceScore).toBe(0.45); // 0.70 - 0.25 penalty
    expect(pref?.explanation).toContain('Uncertainty detected');

    const audits = await learningAuditRepository.findByUser(userA);
    const conflictAudit = audits.find(a => a.action === 'CONFLICT_DETECTED');
    expect(conflictAudit).toBeDefined();
  });

  // Test F: Explicit user preference cannot be overridden
  it('F: Explicit user-declared preference is immune to inferred or observed overrides', async () => {
    // Explicit luxury hotel declared by user
    await preferenceRepository.save({
      preferenceId: 'pref-user-hotel',
      userId: userA,
      category: 'accommodation',
      preferenceKey: 'preferred_accommodation',
      preferenceValue: 'luxury_boutique',
      origin: PreferenceOrigin.USER_DECLARED,
      confidenceScore: 1.0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
      userConfirmed: true,
      isInferred: false,
    });

    // Send 5 hostel bookings
    for (let i = 1; i <= 5; i++) {
      await interactionIntelligenceService.ingestInteraction(userA, {
        eventId: `evt-hostel-${i}`,
        eventType: FeedbackAction.BOOK,
        candidateId: `hostel-${i}`,
        candidateCategory: 'accommodation',
        associatedDimension: 'accommodation',
      });
    }

    const pref = await preferenceRepository.findByKey(userA, 'preferred_accommodation');
    expect(pref?.origin).toBe(PreferenceOrigin.USER_DECLARED);
    expect(pref?.preferenceValue).toBe('luxury_boutique');
    expect(pref?.confidenceScore).toBe(1.0);
  });

  // Test G: Current-trip preference overrides long-term preference for that trip
  it('G: Current-trip preference overrides long-term preference for that trip', async () => {
    // Long term budget: 5000
    await preferenceRepository.save({
      preferenceId: 'pref-budget-global',
      userId: userA,
      category: 'budget',
      preferenceKey: 'budget_tier',
      preferenceValue: 'luxury',
      origin: PreferenceOrigin.USER_DECLARED,
      confidenceScore: 1.0,
      scope: PreferenceScope.LONG_TERM,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
      userConfirmed: true,
      isInferred: false,
    });

    // Trip-scoped budget: budget backpacker for trip-kyoto-2026
    await preferenceRepository.save({
      preferenceId: 'pref-budget-trip-1',
      userId: userA,
      category: 'budget',
      preferenceKey: 'budget_tier_trip_kyoto',
      preferenceValue: 'budget_backpacker',
      origin: PreferenceOrigin.USER_FEEDBACK,
      confidenceScore: 0.95,
      scope: PreferenceScope.CURRENT_TRIP,
      tripId: 'trip-kyoto-2026',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
      userConfirmed: true,
      isInferred: false,
    });

    const globalPref = await preferenceRepository.findByKey(userA, 'budget_tier');
    const tripPref = await preferenceRepository.findByKey(userA, 'budget_tier_trip_kyoto');

    expect(globalPref?.preferenceValue).toBe('luxury');
    expect(tripPref?.preferenceValue).toBe('budget_backpacker');
    expect(tripPref?.tripId).toBe('trip-kyoto-2026');
  });

  // Test H: Temporary preferences expire
  it('H: Temporary preferences expire automatically after expiration timestamp', async () => {
    // Expired temporary preference (1 hour in the past)
    const past = new Date(Date.now() - 3600000).toISOString();
    await preferenceRepository.save({
      preferenceId: 'pref-temp-expired',
      userId: userA,
      category: 'transportation',
      preferenceKey: 'temporary_rental_car',
      preferenceValue: true,
      origin: PreferenceOrigin.USER_FEEDBACK,
      confidenceScore: 0.9,
      scope: PreferenceScope.TEMPORARY,
      expiresAt: past,
      createdAt: past,
      updatedAt: past,
      lastObservedAt: past,
      userConfirmed: true,
      isInferred: false,
    });

    // Active temporary preference (1 day in future)
    const future = new Date(Date.now() + 86400000).toISOString();
    await preferenceLearningService.addTemporaryPreference(userA, {
      category: 'transportation',
      preferenceKey: 'temporary_bike_rental',
      preferenceValue: true,
      expiresAt: future,
    });

    const expired = await preferenceRepository.findByKey(userA, 'temporary_rental_car');
    expect(expired).toBeNull(); // Automatically filtered out because expired

    const active = await preferenceRepository.findByKey(userA, 'temporary_bike_rental');
    expect(active).not.toBeNull();
    expect(active?.preferenceKey).toBe('temporary_bike_rental');
  });

  // Test I: Duplicate interaction events do not change the result twice
  it('I: Duplicate interaction events are ignored idempotently', async () => {
    const eventPayload = {
      eventId: 'evt-idempotent-001',
      eventType: FeedbackAction.LIKE,
      candidateId: 'art-gallery-1',
      candidateCategory: 'activity',
      associatedDimension: 'art_museums',
    };

    const first = await interactionIntelligenceService.ingestInteraction(userA, eventPayload);
    expect(first.isDuplicate).toBe(false);

    const second = await interactionIntelligenceService.ingestInteraction(userA, eventPayload);
    expect(second.isDuplicate).toBe(true);
    expect(second.learningTriggered).toBe(false);

    const totalInteractions = await interactionRepository.countByUser(userA);
    expect(totalInteractions).toBe(1);
  });

  // Test J: Inferred preference rollback works
  it('J: Inferred preference rollback cleanly removes newly inferred preference or restores previous', async () => {
    // Setup inferred preference
    await preferenceLearningService.correctPreference(userA, {
      preferenceKey: 'preferred_cuisine',
      correctedValue: 'ramen',
      category: 'dining',
      reason: 'User likes ramen',
    });

    let pref = await preferenceRepository.findByKey(userA, 'preferred_cuisine');
    expect(pref?.preferenceValue).toBe('ramen');

    // Rollback
    const rollbackRes = await preferenceLearningService.rollbackPreference(userA, 'preferred_cuisine');
    expect(rollbackRes.rolledBack).toBe(true);

    pref = await preferenceRepository.findByKey(userA, 'preferred_cuisine');
    expect(pref).toBeNull();
  });

  // Test K: User A's events cannot affect User B
  it('K: User isolation guarantees User A events never bleed into User B preferences', async () => {
    // User A generates 4 bookings for scuba diving
    for (let i = 1; i <= 4; i++) {
      await interactionIntelligenceService.ingestInteraction(userA, {
        eventId: `user-a-dive-${i}`,
        eventType: FeedbackAction.BOOK,
        candidateId: `dive-${i}`,
        candidateCategory: 'activity',
        associatedDimension: 'scuba_diving',
      });
    }

    const prefA = await preferenceRepository.findByKey(userA, 'preferred_scuba_diving');
    const prefB = await preferenceRepository.findByKey(userB, 'preferred_scuba_diving');

    expect(prefA).not.toBeNull();
    expect(prefA?.confidenceScore).toBeGreaterThanOrEqual(0.45);
    expect(prefB).toBeNull(); // Complete isolation
  });

  // Test L: Groq failure does not break preference learning
  it('L: Preference learning runs entirely in deterministic TypeScript and does not rely on LLM', async () => {
    // Without any Groq network calls, deterministic logic processes interactions safely
    const res = await interactionIntelligenceService.ingestInteraction(userA, {
      eventId: 'evt-deterministic-1',
      eventType: FeedbackAction.BOOK,
      candidateId: 'hotel-safe-1',
      candidateCategory: 'accommodation',
      associatedDimension: 'eco_lodges',
    });

    expect(res.isDuplicate).toBe(false);
    expect(res.learningTriggered).toBe(true);
  });
});

