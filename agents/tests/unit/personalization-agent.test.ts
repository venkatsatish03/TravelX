/**
 * Unit Test Suite for Agent 12 — Personalization Agent.
 * Tests Traveler Profile Service, Preference Management Service, Feedback Service,
 * Privacy & Consent Manager, Personalization Context Builder, and PersonalizationAgent.
 */

import { describe, expect, it } from 'vitest';
import { PersonalizationAgent } from '../../src/agents/personalization-agent/agent.js';
import {
  SensitiveInferenceBlockedError,
} from '../../src/agents/personalization-agent/errors.js';
import { feedbackService } from '../../src/agents/personalization-agent/services/feedback.service.js';
import { personalizationContextService } from '../../src/agents/personalization-agent/services/personalization-context.service.js';
import { preferenceManagementService } from '../../src/agents/personalization-agent/services/preference-management.service.js';
import { privacyConsentService } from '../../src/agents/personalization-agent/services/privacy-consent.service.js';
import { travelerProfileService } from '../../src/agents/personalization-agent/services/traveler-profile.service.js';
import {
  FeedbackAction,
  FeedbackEntityType,
  PreferenceCategory,
  PreferenceOrigin,
  StoredPreferenceRecord,
} from '../../src/agents/personalization-agent/types.js';
import { AgentExecutionStatus } from '../../src/config/constants.js';
import { createInitialState } from '../../src/orchestration/state.js';

describe('Personalization Agent — Unit Test Suite', () => {
  const testUserId = 'test-traveler-unit-001';

  // ==========================================
  // 1. Traveler Profile Lifecycle & Completeness
  // ==========================================
  describe('Traveler Profile Service', () => {
    it('should create a traveler profile with computed completeness score', async () => {
      const profile = await travelerProfileService.createProfile(testUserId, {
        displayName: 'Alex Traveler',
        preferredLanguage: 'en',
        homeCountry: 'US',
        defaultCurrency: 'USD',
        allowBehavioralTracking: true,
      });

      expect(profile).toBeDefined();
      expect(profile.userId).toBe(testUserId);
      expect(profile.displayName).toBe('Alex Traveler');
      expect(profile.completeness).toBeGreaterThan(0);
      expect(profile.completeness).toBeLessThan(100);
      expect(profile.consent.allowBehavioralTracking).toBe(true);
      expect(profile.personalizationEnabled).toBe(true);
    });

    it('should update profile and recalculate completeness score as details are added', async () => {
      const updated = await travelerProfileService.updateProfile(testUserId, {
        preferredUnits: 'imperial',
        travelExperienceLevel: 'frequent',
      });

      expect(updated.preferredUnits).toBe('imperial');
      expect(updated.travelExperienceLevel).toBe('frequent');
      expect(updated.completeness).toBeGreaterThan(0);
    });

    it('should get existing traveler profile', async () => {
      const retrieved = await travelerProfileService.getProfile(testUserId);
      expect(retrieved).not.toBeNull();
      expect(retrieved?.userId).toBe(testUserId);
      expect(retrieved?.displayName).toBe('Alex Traveler');
    });
  });

  // ==========================================
  // 2. Preference Management & Provenance Hierarchy
  // ==========================================
  describe('Preference Management Service', () => {
    it('should store user declared preferences across categories', async () => {
      const pref = await preferenceManagementService.setPreference(testUserId, {
        category: PreferenceCategory.ACCOMMODATION,
        preferenceKey: 'accommodation_type',
        preferenceValue: ['boutique_hotel', 'apartment'],
        origin: PreferenceOrigin.USER_DECLARED,
      });

      expect(pref).toBeDefined();
      expect(pref.category).toBe(PreferenceCategory.ACCOMMODATION);
      expect(pref.origin).toBe(PreferenceOrigin.USER_DECLARED);
      expect(pref.confidenceScore).toBe(1.0);
      expect(pref.userConfirmed).toBe(true);
      expect(pref.preferenceValue).toEqual(['boutique_hotel', 'apartment']);
    });

    it('should enforce provenance hierarchy: USER_DECLARED overrides SYSTEM_INFERRED', async () => {
      const budgetKey = 'budget_tier';

      // First set a system inferred preference
      await preferenceManagementService.setPreference(testUserId, {
        category: PreferenceCategory.BUDGET,
        preferenceKey: budgetKey,
        preferenceValue: 'budget',
        origin: PreferenceOrigin.SYSTEM_INFERRED,
        confidenceScore: 0.5,
      });

      // Now set declared preference with luxury
      const declared = await preferenceManagementService.setPreference(testUserId, {
        category: PreferenceCategory.BUDGET,
        preferenceKey: budgetKey,
        preferenceValue: 'luxury',
        origin: PreferenceOrigin.USER_DECLARED,
        confidenceScore: 1.0,
      });

      expect(declared.preferenceValue).toBe('luxury');
      expect(declared.origin).toBe(PreferenceOrigin.USER_DECLARED);
      expect(declared.confidenceScore).toBe(1.0);

      // Attempting to overwrite declared with system inferred should not downgrade origin
      const lowerInference = await preferenceManagementService.setPreference(testUserId, {
        category: PreferenceCategory.BUDGET,
        preferenceKey: budgetKey,
        preferenceValue: 'midscale',
        origin: PreferenceOrigin.SYSTEM_INFERRED,
        confidenceScore: 0.6,
      });

      // Provenance rules preserve higher precedence
      expect(lowerInference.origin).toBe(PreferenceOrigin.USER_DECLARED);
      expect(lowerInference.preferenceValue).toBe('luxury');
    });

    it('should enforce confidence score caps based on provenance', async () => {
      // System inferred cannot exceed 0.60
      const inferred = await preferenceManagementService.setPreference(testUserId, {
        category: PreferenceCategory.TRIP_PACE,
        preferenceKey: 'trip_pace_inferred',
        preferenceValue: 'fast_paced',
        origin: PreferenceOrigin.SYSTEM_INFERRED,
        confidenceScore: 0.99,
      });
      expect(inferred.confidenceScore).toBeLessThanOrEqual(0.60);

      // Observed behavior cannot exceed 0.70
      const observed = await preferenceManagementService.setPreference(testUserId, {
        category: PreferenceCategory.TRAVEL_STYLE,
        preferenceKey: 'travel_style_observed',
        preferenceValue: ['cultural_explorer', 'foodie'],
        origin: PreferenceOrigin.OBSERVED_BEHAVIOR,
        confidenceScore: 0.99,
      });
      expect(observed.confidenceScore).toBeLessThanOrEqual(0.70);
    });

    it('should apply behavioral decay to inferred preferences but not user declared', () => {
      const now = new Date();
      const fourMonthsAgo = new Date(now.getTime() - 120 * 24 * 60 * 60 * 1000).toISOString();

      // System inferred record with 90-day half-life decay
      const inferredRecord: StoredPreferenceRecord = {
        preferenceId: 'test-decay-1',
        userId: testUserId,
        category: PreferenceCategory.ACTIVITY_INTERESTS,
        preferenceKey: 'activity_museums',
        preferenceValue: 'museums',
        origin: PreferenceOrigin.SYSTEM_INFERRED,
        confidenceScore: 0.6,
        createdAt: fourMonthsAgo,
        updatedAt: fourMonthsAgo,
        lastObservedAt: fourMonthsAgo,
        decayPolicy: { halfLifeDays: 90, minimumConfidence: 0.2 },
        userConfirmed: false,
        isInferred: true,
        isSensitive: false,
      };

      const decayedInferred = preferenceManagementService.applyDecay(inferredRecord);
      expect(decayedInferred).toBeLessThan(0.6);
      expect(decayedInferred).toBeGreaterThanOrEqual(0.2);

      // User declared preference does not decay
      const declaredRecord: StoredPreferenceRecord = {
        preferenceId: 'test-decay-2',
        userId: testUserId,
        category: PreferenceCategory.DIETARY_ACCESSIBILITY,
        preferenceKey: 'diet_vegan',
        preferenceValue: 'vegan',
        origin: PreferenceOrigin.USER_DECLARED,
        confidenceScore: 1.0,
        createdAt: fourMonthsAgo,
        updatedAt: fourMonthsAgo,
        lastObservedAt: fourMonthsAgo,
        userConfirmed: true,
        isInferred: false,
        isSensitive: true,
      };

      const preservedDeclared = preferenceManagementService.applyDecay(declaredRecord);
      expect(preservedDeclared).toBe(1.0);
    });

    it('should strictly block inference or storage of sensitive traits', () => {
      // Religion
      expect(() => {
        preferenceManagementService.validateSensitiveTraits('religion_preference', 'custom', PreferenceOrigin.USER_DECLARED);
      }).toThrow(SensitiveInferenceBlockedError);

      // Political opinion
      expect(() => {
        preferenceManagementService.validateSensitiveTraits('political_views', 'custom', PreferenceOrigin.SYSTEM_INFERRED);
      }).toThrow(SensitiveInferenceBlockedError);

      // Sexual orientation
      expect(() => {
        preferenceManagementService.validateSensitiveTraits('sexual_orientation', 'custom', PreferenceOrigin.OBSERVED_BEHAVIOR);
      }).toThrow(SensitiveInferenceBlockedError);

      // Dietary inference (diet cannot be inferred, must be declared)
      expect(() => {
        preferenceManagementService.validateSensitiveTraits('dietary_vegan', PreferenceCategory.DIETARY_ACCESSIBILITY, PreferenceOrigin.SYSTEM_INFERRED);
      }).toThrow(SensitiveInferenceBlockedError);
    });

    it('should allow setting dietary and accessibility restrictions when declared and consent is present', async () => {
      // Enable sensitive storage consent on profile
      await travelerProfileService.updateProfile(testUserId, {
        allowSensitiveDataStorage: true,
      });

      const dietary = await preferenceManagementService.setPreference(testUserId, {
        category: PreferenceCategory.DIETARY_ACCESSIBILITY,
        preferenceKey: 'dietary_restrictions',
        preferenceValue: ['vegan', 'gluten_free'],
        origin: PreferenceOrigin.USER_DECLARED,
        isSensitive: true,
      });

      expect(dietary.preferenceValue).toContain('vegan');
      expect(dietary.isSensitive).toBe(true);
    });
  });

  // ==========================================
  // 3. Feedback Capture & Behavioral Aggregation
  // ==========================================
  describe('Feedback & Behavioral Signal Engine', () => {
    it('should record traveler feedback events', async () => {
      const event = await feedbackService.submitFeedback(testUserId, {
        entityType: FeedbackEntityType.HOTEL,
        entityId: 'hotel-tokyo-grand-01',
        action: FeedbackAction.BOOK,
        rating: 5,
        context: {
          tripId: 'trip-jp-2026',
          destination: 'Tokyo, Japan',
          priceTier: 'luxury',
        },
      });

      expect(event).toBeDefined();
      expect(event.userId).toBe(testUserId);
      expect(event.action).toBe(FeedbackAction.BOOK);
      expect(event.rating).toBe(5);
    });

    it('should require at least 3 interactions before aggregating behavioral signals', async () => {
      const sparseUserId = 'sparse-user-test';

      // 1st interaction
      await feedbackService.submitFeedback(sparseUserId, {
        entityType: FeedbackEntityType.ACTIVITY,
        entityId: 'act-1',
        action: FeedbackAction.LIKE,
      });

      // 2nd interaction
      await feedbackService.submitFeedback(sparseUserId, {
        entityType: FeedbackEntityType.ACTIVITY,
        entityId: 'act-2',
        action: FeedbackAction.LIKE,
      });

      // Check preferences: should NOT have generated behavioral preference yet (< 3 events)
      let prefs = await preferenceManagementService.listPreferences(sparseUserId, {
        origin: PreferenceOrigin.OBSERVED_BEHAVIOR,
      });
      expect(prefs.length).toBe(0);

      // 3rd interaction triggers conservative aggregation
      await feedbackService.submitFeedback(sparseUserId, {
        entityType: FeedbackEntityType.ACTIVITY,
        entityId: 'act-3',
        action: FeedbackAction.BOOK,
      });

      prefs = await preferenceManagementService.listPreferences(sparseUserId, {
        origin: PreferenceOrigin.OBSERVED_BEHAVIOR,
      });
      expect(prefs.length).toBeGreaterThan(0);
      expect(prefs[0].confidenceScore).toBeLessThanOrEqual(0.70);
    });
  });

  // ==========================================
  // 4. Privacy & Consent Manager
  // ==========================================
  describe('Privacy & Consent Manager', () => {
    it('should allow user to opt out of personalization', async () => {
      const result = await privacyConsentService.optOut(testUserId);
      expect(result.personalizationEnabled).toBe(false);

      const settings = await privacyConsentService.getSettings(testUserId);
      expect(settings.personalizationEnabled).toBe(false);
    });

    it('should return default non-personalized context when user has opted out', async () => {
      const context = await personalizationContextService.buildContext(testUserId);
      expect(context.personalizationEnabled).toBe(false);
      expect(context.confidenceLevel).toBe('none');
    });

    it('should allow user to opt back into personalization', async () => {
      const result = await privacyConsentService.optIn(testUserId);
      expect(result.personalizationEnabled).toBe(true);

      const settings = await privacyConsentService.getSettings(testUserId);
      expect(settings.personalizationEnabled).toBe(true);
    });

    it('should support full personal data purge (Right to be Forgotten)', async () => {
      const purgeUserId = 'purge-user-test';
      await travelerProfileService.createProfile(purgeUserId, {
        displayName: 'Delete Me',
      });
      await preferenceManagementService.setPreference(purgeUserId, {
        category: PreferenceCategory.BUDGET,
        preferenceKey: 'budget_tier',
        preferenceValue: 'luxury',
        origin: PreferenceOrigin.USER_DECLARED,
      });
      await feedbackService.submitFeedback(purgeUserId, {
        entityType: FeedbackEntityType.DESTINATION,
        entityId: 'dest-rome',
        action: FeedbackAction.LIKE,
      });

      // Purge all data
      const purgeResult = await privacyConsentService.purgeAllUserData(purgeUserId);
      expect(purgeResult.profileDeleted).toBe(true);
      expect(purgeResult.preferencesDeleted).toBeGreaterThanOrEqual(1);
      expect(purgeResult.feedbackDeleted).toBeGreaterThanOrEqual(1);

      // Verify profile is gone
      const profile = await travelerProfileService.getProfile(purgeUserId);
      expect(profile).toBeNull();
    });
  });

  // ==========================================
  // 5. Personalization Context Builder
  // ==========================================
  describe('Personalization Context Service', () => {
    it('should synthesize a comprehensive PersonalizationContext for active users', async () => {
      const context = await personalizationContextService.buildContext(testUserId);
      expect(context).toBeDefined();
      expect(context.userId).toBe(testUserId);
      expect(context.personalizationEnabled).toBe(true);
      expect(context.budget.tier).toBe('luxury');
      expect(context.accommodation.preferredTypes).toContain('boutique_hotel');
      expect(context.dietaryAndAccessibility.dietaryRestrictions).toContain('vegan');
      expect(context.confidenceLevel).toBeDefined();
    });
  });

  // ==========================================
  // 6. LangGraph Personalization Agent
  // ==========================================
  describe('LangGraph PersonalizationAgent', () => {
    const agent = new PersonalizationAgent();

    it('should execute within LangGraph state and return AgentResponse with success', async () => {
      const state = createInitialState(
        testUserId,
        'session-unit-test-1',
        'Plan my 5-day luxury trip to Kyoto with great boutique hotels',
      );

      const response = await agent.execute(state);

      expect(response).toBeDefined();
      expect(response.agentName).toBe('personalization_agent');
      expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
      expect(response.confidence).toBeGreaterThanOrEqual(0.3);
      expect(response.error).toBeNull();

      const result = response.result as {
        context: { personalizationEnabled: boolean };
        tailoredInsights: string[];
        userPreferencesApplied: string[];
      };
      expect(result.context).toBeDefined();
      expect(result.context.personalizationEnabled).toBe(true);
      expect(result.userPreferencesApplied.length).toBeGreaterThan(0);
    });

    it('should handle unconfigured travelers safely without errors', async () => {
      const state = createInitialState(
        'brand-new-traveler-999',
        'session-unit-test-2',
        'Where should I go?',
      );

      const response = await agent.execute(state);

      expect(response).toBeDefined();
      expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
      expect(response.error).toBeNull();
      const result = response.result as {
        context: { personalizationEnabled: boolean };
      };
      expect(result.context.personalizationEnabled).toBe(false); // Safe default for unconfigured user
    });
  });
});
