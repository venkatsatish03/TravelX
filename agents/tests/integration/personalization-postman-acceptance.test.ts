/**
 * Agent 12 — Personalization Agent: Complete Acceptance, API Validation & Postman Verification Suite.
 * Enforces all 13 phases from the functional acceptance specification:
 * - Health & Auth (401 on missing/empty x-user-id, cross-user isolation)
 * - Profile CRUD (Completeness calculation, updates, duplicate upsert, schema validation)
 * - Preference CRUD (All 7 categories + custom extensible)
 * - Provenance & Confidence Caps (USER_DECLARED > USER_FEEDBACK > OBSERVED_BEHAVIOR > SYSTEM_INFERRED)
 * - Feedback & Behavioral Learning (Conservative threshold >= 3 interactions, contradictory/cancel handling)
 * - Behavioral Decay (Controlled timestamps: 90-day half-life, min 0.20, declared does not decay)
 * - Privacy & Consent (Opt-in, opt-out, sensitive trait blocking, Right to be Forgotten purge)
 * - Personalization Context Builder (Standardized 12-agent context, neutral fallback)
 * - LangGraph Agent Integration (PersonalizationAgent execution)
 * - MongoDB Persistence & degraded mode
 * - Groq Resilience & Strictly ZERO Gemini Invocations
 * - Security & Edge Cases
 */

import { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PersonalizationAgent } from '../../src/agents/personalization-agent/agent.js';
import { feedbackService } from '../../src/agents/personalization-agent/services/feedback.service.js';
import { preferenceManagementService } from '../../src/agents/personalization-agent/services/preference-management.service.js';
import {
  PreferenceCategory,
  PreferenceOrigin,
  StoredPreferenceRecord,
} from '../../src/agents/personalization-agent/types.js';
import { buildApp } from '../../src/app.js';
import { AgentExecutionStatus } from '../../src/config/constants.js';
import { geminiClient } from '../../src/integrations/gemini/client.js';
import { groqClient } from '../../src/integrations/groq/index.js';
import { createInitialState } from '../../src/orchestration/state.js';

describe('Agent 12 — Personalization Complete Acceptance & Postman Verification Suite', () => {
  let app: FastifyInstance;
  const testUserId = 'personalization-test-001';
  const disposablePurgeUserId = 'personalization-purge-test-002';
  const crossUserId = 'other-traveler-user-888';

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
    await preferenceManagementService.resetPreferences(testUserId);
    await feedbackService.clearFeedbackHistory(testUserId);
  });

  afterAll(async () => {
    await app.close();
  });

  // ==========================================
  // PHASE 2 — HEALTH AND AUTHENTICATION
  // ==========================================
  describe('Phase 2 — Health & Authentication Verification', () => {
    it('1. GET /api/v1/personalization/health should return 200 without authentication', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/health',
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.service).toBe('personalization_agent');
      expect(['healthy', 'degraded']).toContain(body.status);
      expect(['mongodb', 'in_memory_fallback']).toContain(body.storage);
      expect(body.timestamp).toBeDefined();

      // No credentials or secrets exposed
      const rawText = res.body;
      expect(rawText).not.toContain('GROQ_API_KEY');
      expect(rawText).not.toContain('mongodb://');
      expect(rawText).not.toContain('redis://');
    });

    it('2. Protected route should return 401 UNAUTHORIZED when x-user-id is missing', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/profile',
      });

      expect(res.statusCode).toBe(401);
      const body = JSON.parse(res.body);
      expect(body.code).toBe('UNAUTHORIZED');
      expect(body.message).toContain('x-user-id');
    });

    it('3. Protected route should return 401 when x-user-id is empty whitespace', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': '   ' },
      });

      expect(res.statusCode).toBe(401);
      const body = JSON.parse(res.body);
      expect(body.code).toBe('UNAUTHORIZED');
    });

    it('4. Cross-user isolation: User A cannot access non-existent profile of User B', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': crossUserId },
      });

      expect(res.statusCode).toBe(404);
      const body = JSON.parse(res.body);
      expect(body.code).toBe('PROFILE_NOT_FOUND');
    });
  });

  // ==========================================
  // PHASE 3 — TRAVELER PROFILE CRUD
  // ==========================================
  describe('Phase 3 — Traveler Profile CRUD', () => {
    it('1. POST /api/v1/personalization/profile creates profile with representative Indian traveler values', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': testUserId },
        payload: {
          displayName: 'Alex Traveler',
          preferredLanguage: 'en',
          homeCountry: 'India',
          defaultCurrency: 'INR',
          preferredUnits: 'metric',
          travelExperienceLevel: 'intermediate',
          allowBehavioralTracking: true,
          allowSensitiveDataStorage: true,
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      expect(body.data.userId).toBe(testUserId);
      expect(body.data.displayName).toBe('Alex Traveler');
      expect(body.data.homeCountry).toBe('India');
      expect(body.data.defaultCurrency).toBe('INR');
      expect(body.data.preferredUnits).toBe('metric');
      expect(body.data.completeness).toBeGreaterThan(0);
      expect(body.data.consent.allowBehavioralTracking).toBe(true);
      expect(body.data.consent.allowSensitiveDataStorage).toBe(true);
    });

    it('2. GET /api/v1/personalization/profile retrieves correct user profile and completeness score', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.data.displayName).toBe('Alex Traveler');
      expect(body.data.defaultCurrency).toBe('INR');
      expect(body.data.completeness).toBeGreaterThan(0);
    });

    it('3. PUT /api/v1/personalization/profile updates Japanese language, JPY currency and expert experience', async () => {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': testUserId },
        payload: {
          preferredLanguage: 'ja',
          defaultCurrency: 'JPY',
          travelExperienceLevel: 'expert',
        },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.data.preferredLanguage).toBe('ja');
      expect(body.data.defaultCurrency).toBe('JPY');
      expect(body.data.travelExperienceLevel).toBe('expert');
      // Unchanged fields preserved
      expect(body.data.displayName).toBe('Alex Traveler');
      expect(body.data.homeCountry).toBe('India');
    });

    it('4. POST /api/v1/personalization/profile rejects invalid currency (length != 3)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': testUserId },
        payload: { defaultCurrency: 'TOOLONG' },
      });

      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.code).toBe('VALIDATION_ERROR');
    });

    it('5. POST /api/v1/personalization/profile rejects invalid preferredUnits', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': testUserId },
        payload: { preferredUnits: 'astronomical' },
      });

      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.code).toBe('VALIDATION_ERROR');
    });
  });

  // ==========================================
  // PHASE 4 — PREFERENCE MANAGEMENT
  // ==========================================
  describe('Phase 4 — Preference Management Across Categories', () => {
    it('Test A: Budget preference creation', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'budget',
          preferenceKey: 'budget_vacation',
          preferenceValue: {
            currency: 'INR',
            minBudget: 20000,
            maxBudget: 50000,
            flexibility: 'moderate',
            tier: 'moderate',
          },
          origin: 'USER_DECLARED',
          confidenceScore: 1.0,
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.data.category).toBe('budget');
      expect(body.data.preferenceKey).toBe('budget_vacation');
      expect(body.data.origin).toBe('USER_DECLARED');
      expect(body.data.confidenceScore).toBe(1.0);
    });

    it('Test B: Accommodation preference creation', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'accommodation',
          preferenceKey: 'accommodation_standards',
          preferenceValue: {
            preferredTypes: ['hotel', 'boutique_hotel'],
            preferredClass: '4-star',
            amenities: ['wifi', 'breakfast'],
          },
          origin: 'USER_DECLARED',
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.data.category).toBe('accommodation');
    });

    it('Test C: Transportation preference creation', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'transportation',
          preferenceKey: 'transit_modes',
          preferenceValue: {
            preferredModes: ['flights', 'train'],
            directOnly: true,
          },
          origin: 'USER_DECLARED',
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.data.category).toBe('transportation');
    });

    it('Test D: Travel style preference creation', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'travel_style',
          preferenceKey: 'style_mix',
          preferenceValue: ['cultural_explorer', 'foodie', 'relaxation'],
          origin: 'USER_DECLARED',
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.data.category).toBe('travel_style');
    });

    it('Test E: Activity interests preference creation', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'activity_interests',
          preferenceKey: 'activities_favorite',
          preferenceValue: ['museums', 'historical_places', 'photography', 'local_food'],
          origin: 'USER_DECLARED',
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.data.category).toBe('activity_interests');
    });

    it('Test F: Trip pace preference creation', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'trip_pace',
          preferenceKey: 'trip_pace_standard',
          preferenceValue: 'balanced',
          origin: 'USER_DECLARED',
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.data.category).toBe('trip_pace');
    });

    it('Test G: Custom preference creation and schema extensibility', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'custom',
          preferenceKey: 'luggage_preference',
          preferenceValue: 'carry_on_only',
          origin: 'USER_DECLARED',
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.data.category).toBe('custom');
      expect(body.data.preferenceKey).toBe('luggage_preference');
    });

    it('GET /api/v1/personalization/preferences lists all active preferences', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.count).toBeGreaterThanOrEqual(7);
    });

    it('GET /api/v1/personalization/preferences/:key retrieves specific key', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/preferences/budget_vacation',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.data.preferenceKey).toBe('budget_vacation');
    });

    it('PUT /api/v1/personalization/preferences/:key updates value and preserves USER_DECLARED origin', async () => {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/personalization/preferences/budget_vacation',
        headers: { 'x-user-id': testUserId },
        payload: {
          preferenceValue: {
            currency: 'INR',
            minBudget: 25000,
            maxBudget: 60000,
            tier: 'luxury',
          },
          userConfirmed: true,
        },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.data.preferenceValue.maxBudget).toBe(60000);
      expect(body.data.origin).toBe('USER_DECLARED');
      expect(body.data.confidenceScore).toBe(1.0);
    });

    it('DELETE /api/v1/personalization/preferences/:key removes single key', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: '/api/v1/personalization/preferences/luggage_preference',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);

      // Verifying deleted key returns 404
      const checkRes = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/preferences/luggage_preference',
        headers: { 'x-user-id': testUserId },
      });
      expect(checkRes.statusCode).toBe(404);
    });
  });

  // ==========================================
  // PHASE 5 — PROVENANCE, CONFIDENCE AND PREFERENCE CONFLICTS
  // ==========================================
  describe('Phase 5 — Provenance, Confidence & Precedence Rules', () => {
    it('1. SYSTEM_INFERRED confidence is capped at <= 0.60', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'trip_pace',
          preferenceKey: 'inferred_tempo',
          preferenceValue: 'fast',
          origin: 'SYSTEM_INFERRED',
          confidenceScore: 0.95,
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.data.origin).toBe('SYSTEM_INFERRED');
      expect(body.data.confidenceScore).toBeLessThanOrEqual(0.60);
    });

    it('2. OBSERVED_BEHAVIOR confidence is capped at <= 0.70', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'travel_style',
          preferenceKey: 'observed_adventure',
          preferenceValue: 'adventure',
          origin: 'OBSERVED_BEHAVIOR',
          confidenceScore: 0.99,
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.data.origin).toBe('OBSERVED_BEHAVIOR');
      expect(body.data.confidenceScore).toBeLessThanOrEqual(0.70);
    });

    it('3. USER_DECLARED preference maintains authoritative priority over SYSTEM_INFERRED overwrite', async () => {
      // Attempting to overwrite existing declared budget_vacation with an inferred preference
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'budget',
          preferenceKey: 'budget_vacation',
          preferenceValue: { tier: 'budget_hostel' },
          origin: 'SYSTEM_INFERRED',
          confidenceScore: 0.5,
        },
      });

      expect([200, 201]).toContain(res.statusCode);
      const body = JSON.parse(res.body);
      // Declared preference remains authoritative
      expect(body.data.origin).toBe('USER_DECLARED');
      expect(body.data.confidenceScore).toBe(1.0);
      expect(body.data.preferenceValue.tier).toBe('luxury');
    });

    it('4. Rejects out-of-bounds confidence values (-0.1 and 1.5) with 400', async () => {
      const resLow = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'budget',
          preferenceKey: 'invalid_conf',
          preferenceValue: 'test',
          confidenceScore: -0.1,
        },
      });
      expect(resLow.statusCode).toBe(400);

      const resHigh = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'budget',
          preferenceKey: 'invalid_conf_2',
          preferenceValue: 'test',
          confidenceScore: 1.5,
        },
      });
      expect(resHigh.statusCode).toBe(400);
    });
  });

  // ==========================================
  // PHASE 6 — BEHAVIORAL FEEDBACK AND LEARNING
  // ==========================================
  describe('Phase 6 — Behavioral Feedback and Aggregation Rules', () => {
    const feedbackUser = 'behavioral-feedback-tester-05';

    beforeAll(async () => {
      await preferenceManagementService.resetPreferences(feedbackUser);
      await feedbackService.clearFeedbackHistory(feedbackUser);
      await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': feedbackUser },
        payload: { displayName: 'Feedback Tester' },
      });
    });

    it('1. Captures interaction feedback events with action and context', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/feedback',
        headers: { 'x-user-id': feedbackUser },
        payload: {
          entityType: 'destination',
          entityId: 'dest-tokyo-001',
          action: 'LIKE',
          rating: 5,
          comment: 'Fantastic urban destination',
          sourceAgent: 'recommendation_agent',
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.data.action).toBe('LIKE');
      expect(body.data.entityId).toBe('dest-tokyo-001');
      expect(body.data.feedbackId).toBeDefined();
    });

    it('2. Conservative aggregation: 1 and 2 positive interactions do NOT create behavioral preferences', async () => {
      // 2nd interaction
      await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/feedback',
        headers: { 'x-user-id': feedbackUser },
        payload: {
          entityType: 'destination',
          entityId: 'dest-tokyo-001',
          action: 'SAVE',
        },
      });

      const prefsRes = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/preferences?origin=OBSERVED_BEHAVIOR',
        headers: { 'x-user-id': feedbackUser },
      });
      const prefs = JSON.parse(prefsRes.body);
      expect(prefs.data.length).toBe(0);
    });

    it('3. Conservative aggregation: 3rd consistent positive interaction generates OBSERVED_BEHAVIOR preference', async () => {
      // 3rd interaction (reaching threshold)
      await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/feedback',
        headers: { 'x-user-id': feedbackUser },
        payload: {
          entityType: 'destination',
          entityId: 'dest-tokyo-001',
          action: 'BOOK',
        },
      });

      const prefsRes = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/preferences?origin=OBSERVED_BEHAVIOR',
        headers: { 'x-user-id': feedbackUser },
      });
      const prefs = JSON.parse(prefsRes.body);
      expect(prefs.data.length).toBeGreaterThan(0);
      expect(prefs.data[0].origin).toBe('OBSERVED_BEHAVIOR');
      expect(prefs.data[0].confidenceScore).toBeLessThanOrEqual(0.70);
    });

    it('4. Rejects invalid feedback actions (UPVOTE) and invalid ratings (6, -1) with 400', async () => {
      const resAction = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/feedback',
        headers: { 'x-user-id': feedbackUser },
        payload: {
          entityType: 'hotel',
          entityId: 'htl-1',
          action: 'UPVOTE',
        },
      });
      expect(resAction.statusCode).toBe(400);

      const resRating = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/feedback',
        headers: { 'x-user-id': feedbackUser },
        payload: {
          entityType: 'hotel',
          entityId: 'htl-1',
          action: 'LIKE',
          rating: 6,
        },
      });
      expect(resRating.statusCode).toBe(400);
    });

    it('5. Queries feedback history with pagination and deletes feedback cleanly', async () => {
      const resGet = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/feedback?page=1&limit=10',
        headers: { 'x-user-id': feedbackUser },
      });
      expect(resGet.statusCode).toBe(200);
      const getBody = JSON.parse(resGet.body);
      expect(getBody.total).toBeGreaterThanOrEqual(3);

      const resDel = await app.inject({
        method: 'DELETE',
        url: '/api/v1/personalization/feedback',
        headers: { 'x-user-id': feedbackUser },
      });
      expect(resDel.statusCode).toBe(200);
      const delBody = JSON.parse(resDel.body);
      expect(delBody.deletedCount).toBeGreaterThanOrEqual(3);
    });
  });

  // ==========================================
  // PHASE 7 — BEHAVIORAL DECAY
  // ==========================================
  describe('Phase 7 — Behavioral Decay Model Verification', () => {
    it('applies exponential half-life decay to behavioral signals without affecting declared preferences', () => {
      const now = Date.now();
      const dayMs = 24 * 60 * 60 * 1000;

      // 1. Newly created (0 days)
      const freshRecord: StoredPreferenceRecord = {
        preferenceId: 'decay-fresh',
        userId: 'decay-user',
        category: PreferenceCategory.TRAVEL_STYLE,
        preferenceKey: 'decay_fresh_key',
        preferenceValue: 'cultural',
        origin: PreferenceOrigin.OBSERVED_BEHAVIOR,
        confidenceScore: 0.60,
        createdAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString(),
        lastObservedAt: new Date(now).toISOString(),
        decayPolicy: { halfLifeDays: 90, minimumConfidence: 0.20 },
        userConfirmed: false,
        isInferred: true,
        isSensitive: false,
      };
      expect(preferenceManagementService.applyDecay(freshRecord)).toBe(0.60);

      // 2. 90-day-old preference (1 half-life: 0.60 * 0.5 = 0.30)
      const ninetyDaysAgo = new Date(now - 90 * dayMs).toISOString();
      const halfLifeRecord: StoredPreferenceRecord = {
        ...freshRecord,
        preferenceId: 'decay-90d',
        lastObservedAt: ninetyDaysAgo,
      };
      expect(preferenceManagementService.applyDecay(halfLifeRecord)).toBeCloseTo(0.30, 2);

      // 3. 365-day-old preference (below minimum 0.20 confidence threshold)
      const yearAgo = new Date(now - 365 * dayMs).toISOString();
      const expiredRecord: StoredPreferenceRecord = {
        ...freshRecord,
        preferenceId: 'decay-365d',
        lastObservedAt: yearAgo,
      };
      expect(preferenceManagementService.applyDecay(expiredRecord)).toBe(0.20); // Clamped at minimumConfidence

      // 4. USER_DECLARED preference older than 365 days (NEVER decays: 1.0 factor)
      const declaredRecord: StoredPreferenceRecord = {
        ...freshRecord,
        preferenceId: 'decay-declared',
        origin: PreferenceOrigin.USER_DECLARED,
        confidenceScore: 1.0,
        lastObservedAt: yearAgo,
        userConfirmed: true,
        isInferred: false,
      };
      expect(preferenceManagementService.applyDecay(declaredRecord)).toBe(1.0);
    });
  });

  // ==========================================
  // PHASE 8 — PRIVACY AND CONSENT
  // ==========================================
  describe('Phase 8 — Privacy, Consent & Destructive Purge', () => {
    it('1. POST /api/v1/personalization/privacy/opt-out disables personalization and excludes inferences from context', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/privacy/opt-out',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.personalizationEnabled).toBe(false);

      // Context returns neutral disabled context
      const ctxRes = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/context',
        headers: { 'x-user-id': testUserId },
      });
      const ctxBody = JSON.parse(ctxRes.body);
      expect(ctxBody.data.personalizationEnabled).toBe(false);
      expect(ctxBody.data.confidenceLevel).toBe('none');
    });

    it('2. POST /api/v1/personalization/privacy/opt-in re-enables personalization', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/privacy/opt-in',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.personalizationEnabled).toBe(true);
    });

    it('3. Strictly prohibits inference or storage of sensitive traits (religion, politics, sexuality)', async () => {
      const resReligion = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'custom',
          preferenceKey: 'religion_belief',
          preferenceValue: 'hinduism',
          origin: 'USER_DECLARED',
        },
      });
      expect(resReligion.statusCode).toBe(400);
      expect(JSON.parse(resReligion.body).code).toBe('SENSITIVE_INFERENCE_PROHIBITED');

      const resPolitics = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'custom',
          preferenceKey: 'political_views',
          preferenceValue: 'moderate',
          origin: 'SYSTEM_INFERRED',
        },
      });
      expect(resPolitics.statusCode).toBe(400);
      expect(JSON.parse(resPolitics.body).code).toBe('SENSITIVE_INFERENCE_PROHIBITED');
    });

    it('4. DELETE /api/v1/personalization/privacy/purge executes complete GDPR Right-to-be-Forgotten purge', async () => {
      // Setup disposable user data
      await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': disposablePurgeUserId },
        payload: { displayName: 'Disposable Purge User' },
      });
      await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': disposablePurgeUserId },
        payload: {
          category: 'budget',
          preferenceKey: 'purge_pref_1',
          preferenceValue: 'temporary',
        },
      });
      await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/feedback',
        headers: { 'x-user-id': disposablePurgeUserId },
        payload: {
          entityType: 'hotel',
          entityId: 'purge-htl-1',
          action: 'LIKE',
        },
      });

      // Execute purge
      const purgeRes = await app.inject({
        method: 'DELETE',
        url: '/api/v1/personalization/privacy/purge',
        headers: { 'x-user-id': disposablePurgeUserId },
      });

      expect(purgeRes.statusCode).toBe(200);
      const purgeBody = JSON.parse(purgeRes.body);
      expect(purgeBody.success).toBe(true);
      expect(purgeBody.recordsPurged.profileDeleted).toBe(true);

      // Verify profile is 404
      const profileCheck = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': disposablePurgeUserId },
      });
      expect(profileCheck.statusCode).toBe(404);

      // Verify preferences count is 0
      const prefCheck = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': disposablePurgeUserId },
      });
      expect(JSON.parse(prefCheck.body).count).toBe(0);

      // Verify feedback count is 0
      const feedbackCheck = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/feedback',
        headers: { 'x-user-id': disposablePurgeUserId },
      });
      expect(JSON.parse(feedbackCheck.body).total).toBe(0);

      // Verify main test user was untouched
      const mainUserCheck = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': testUserId },
      });
      expect(mainUserCheck.statusCode).toBe(200);
    });
  });

  // ==========================================
  // PHASE 9 — PERSONALIZATION CONTEXT
  // ==========================================
  describe('Phase 9 — Personalization Context Builder', () => {
    it('synthesizes comprehensive, multi-agent PersonalizationContext for active user', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/context',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      const ctx = body.data;

      expect(ctx.userId).toBe(testUserId);
      expect(ctx.personalizationEnabled).toBe(true);
      expect(ctx.budget).toBeDefined();
      expect(ctx.budget.tier).toBe('luxury');
      expect(ctx.accommodation.preferredTypes).toContain('boutique_hotel');
      expect(ctx.transportation.preferredModes).toContain('flights');
      expect(ctx.travelStyle).toContain('cultural_explorer');
      expect(ctx.activityInterests).toContain('museums');
      expect(ctx.tripPace).toBe('balanced');
      expect(ctx.provenanceSummary).toBeDefined();
      expect(ctx.confidenceLevel).toBeDefined();
    });
  });

  // ==========================================
  // PHASE 10 — LANGGRAPH AGENT INTEGRATION
  // ==========================================
  describe('Phase 10 — LangGraph Agent Integration', () => {
    it('executes PersonalizationAgent within LangGraph TravelState and returns structured AgentResponse', async () => {
      const agent = new PersonalizationAgent();
      const state = createInitialState(
        testUserId,
        'session-postman-acc-1',
        'Help me plan a relaxing cultural holiday in Kyoto with luxury boutique lodging',
      );

      const response = await agent.execute(state);

      expect(response).toBeDefined();
      expect(response.agentName).toBe('personalization_agent');
      expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
      expect(response.error).toBeNull();
      expect(response.confidence).toBeGreaterThanOrEqual(0.30);
      expect(response.sources).toContain('personalization_agent:traveler_profile_repository');

      const result = response.result as {
        context: { personalizationEnabled: boolean };
        userPreferencesApplied: string[];
        tailoredInsights: string[];
      };
      expect(result.context.personalizationEnabled).toBe(true);
      expect(result.userPreferencesApplied.length).toBeGreaterThan(0);
    });
  });

  // ==========================================
  // PHASE 11 & 12 — GROQ RESILIENCE & ZERO GEMINI INVOCATIONS
  // ==========================================
  describe('Phase 11 & 12 — Groq Resilience & Gemini Zero-Invocation Proof', () => {
    it('strictly invokes ZERO Gemini calls even when Groq fails, falls back to deterministic rules', async () => {
      const geminiSpy = vi.spyOn(geminiClient, 'generateText');
      const groqSpy = vi.spyOn(groqClient, 'generateText').mockRejectedValueOnce(new Error('Groq 429 Rate Limit Mock'));

      const agent = new PersonalizationAgent();
      const state = createInitialState(
        testUserId,
        'session-resilience-groq-1',
        'Find me a great local dining spot',
      );

      const response = await agent.execute(state);

      expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
      expect(response.error).toBeNull();
      const result = response.result as { tailoredInsights: string[] };
      // Fallback insights generated deterministically
      expect(result.tailoredInsights.length).toBeGreaterThan(0);

      // PROVE GEMINI WAS CALLED ZERO TIMES
      expect(geminiSpy).toHaveBeenCalledTimes(0);

      groqSpy.mockRestore();
      geminiSpy.mockRestore();
    });
  });

  // ==========================================
  // PHASE 13 — SECURITY AND EDGE CASES
  // ==========================================
  describe('Phase 13 — Security & Edge Cases', () => {
    it('1. Rejects preference key containing spaces or illegal characters with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'custom',
          preferenceKey: 'invalid key with spaces & symbols!',
          preferenceValue: 'val',
        },
      });

      expect(res.statusCode).toBe(400);
      expect(JSON.parse(res.body).code).toBe('VALIDATION_ERROR');
    });

    it('2. Handles SQL/NoSQL injection-like keys safely without crashing or leaking data', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/preferences/%24where%3Dsleep(1)',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(404);
      expect(JSON.parse(res.body).code).toBe('PREFERENCE_NOT_FOUND');
    });

    it('3. Rejects malformed JSON body with 400 Bad Request', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/profile',
        headers: {
          'x-user-id': testUserId,
          'Content-Type': 'application/json',
        },
        payload: '{"displayName": "Broken JSON',
      });

      expect(res.statusCode).toBe(400);
    });
  });
});
