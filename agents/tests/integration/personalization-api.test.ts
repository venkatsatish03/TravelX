/**
 * Integration Test Suite for Personalization Agent REST API Endpoints.
 * Tests route registration, authentication, payload validation, profile CRUD,
 * preference management, feedback ingestion, privacy consent, and context synthesis.
 */

import { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';

describe('Personalization Agent — REST API Integration', () => {
  let app: FastifyInstance;
  const testUserId = 'api-traveler-integr-01';

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  // ==========================================
  // 1. Health Endpoint
  // ==========================================
  it('GET /api/v1/personalization/health should return 200 with service health and storage backend', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/personalization/health',
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.service).toBe('personalization_agent');
    expect(['healthy', 'degraded']).toContain(body.status);
    expect(['mongodb', 'in_memory_fallback']).toContain(body.storage);
  });

  // ==========================================
  // 2. Authentication Enforcement
  // ==========================================
  it('should return 401 UNAUTHORIZED when x-user-id header is missing', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/personalization/profile',
    });

    expect(res.statusCode).toBe(401);
    const body = JSON.parse(res.body);
    expect(body.code).toBe('UNAUTHORIZED');
  });

  // ==========================================
  // 3. Traveler Profile Endpoints
  // ==========================================
  describe('Traveler Profile Routes', () => {
    it('POST /api/v1/personalization/profile should create a new profile with 201', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': testUserId },
        payload: {
          displayName: 'Elena Rostova',
          preferredLanguage: 'en',
          homeCountry: 'Canada',
          defaultCurrency: 'CAD',
          preferredUnits: 'metric',
          travelExperienceLevel: 'experienced',
          allowBehavioralTracking: true,
          allowSensitiveDataStorage: true,
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      expect(body.data.userId).toBe(testUserId);
      expect(body.data.displayName).toBe('Elena Rostova');
      expect(body.data.completeness).toBeGreaterThan(0);
      expect(body.data.consent.allowSensitiveDataStorage).toBe(true);
    });

    it('GET /api/v1/personalization/profile should return 200 with traveler profile', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      expect(body.data.displayName).toBe('Elena Rostova');
      expect(body.data.homeCountry).toBe('Canada');
    });

    it('PUT /api/v1/personalization/profile should update profile details with 200', async () => {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': testUserId },
        payload: {
          travelExperienceLevel: 'expert',
        },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.data.travelExperienceLevel).toBe('expert');
    });

    it('POST /api/v1/personalization/profile should reject invalid payload with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': testUserId },
        payload: {
          defaultCurrency: 'TOOLONG',
        },
      });

      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.code).toBe('VALIDATION_ERROR');
    });
  });

  // ==========================================
  // 4. Preference Management Endpoints
  // ==========================================
  describe('Preference Management Routes', () => {
    it('POST /api/v1/personalization/preferences should create user declared preference', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'accommodation',
          preferenceKey: 'hotel_type',
          preferenceValue: ['boutique', 'eco_lodge'],
          origin: 'USER_DECLARED',
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      expect(body.data.preferenceKey).toBe('hotel_type');
      expect(body.data.confidenceScore).toBe(1.0);
    });

    it('GET /api/v1/personalization/preferences should list preferences', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      expect(body.count).toBeGreaterThan(0);
      expect(body.data.some((p: { preferenceKey: string }) => p.preferenceKey === 'hotel_type')).toBe(true);
    });

    it('GET /api/v1/personalization/preferences/:key should return single preference', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/preferences/hotel_type',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.data.preferenceKey).toBe('hotel_type');
      expect(body.data.preferenceValue).toEqual(['boutique', 'eco_lodge']);
    });

    it('PUT /api/v1/personalization/preferences/:key should update existing preference', async () => {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/personalization/preferences/hotel_type',
        headers: { 'x-user-id': testUserId },
        payload: {
          preferenceValue: ['luxury_resort', 'boutique'],
          userConfirmed: true,
        },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.data.preferenceValue).toEqual(['luxury_resort', 'boutique']);
    });

    it('POST /api/v1/personalization/preferences should reject prohibited sensitive traits with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'custom',
          preferenceKey: 'religious_beliefs',
          preferenceValue: 'buddhist',
          origin: 'USER_DECLARED',
        },
      });

      expect(res.statusCode).toBe(400);
      const body = JSON.parse(res.body);
      expect(body.code).toBe('SENSITIVE_INFERENCE_PROHIBITED');
    });

    it('DELETE /api/v1/personalization/preferences/:key should delete preference', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: '/api/v1/personalization/preferences/hotel_type',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
    });
  });

  // ==========================================
  // 5. Feedback & Behavioral Signals Endpoints
  // ==========================================
  describe('Feedback Routes', () => {
    it('POST /api/v1/personalization/feedback should capture interaction feedback', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/feedback',
        headers: { 'x-user-id': testUserId },
        payload: {
          entityType: 'flight',
          entityId: 'flight-lh400',
          action: 'BOOK',
          rating: 5,
          comment: 'Smooth booking experience',
          context: { cabin: 'business' },
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      expect(body.data.entityId).toBe('flight-lh400');
      expect(body.data.action).toBe('BOOK');
    });

    it('GET /api/v1/personalization/feedback should retrieve history with pagination', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/feedback?page=1&limit=10',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      expect(body.total).toBeGreaterThan(0);
      expect(body.data.length).toBeGreaterThan(0);
    });

    it('DELETE /api/v1/personalization/feedback should clear feedback history', async () => {
      const res = await app.inject({
        method: 'DELETE',
        url: '/api/v1/personalization/feedback',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      expect(body.deletedCount).toBeGreaterThan(0);
    });
  });

  // ==========================================
  // 6. Privacy & Consent Endpoints
  // ==========================================
  describe('Privacy & Consent Routes', () => {
    it('POST /api/v1/personalization/privacy/opt-out should disable personalization', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/privacy/opt-out',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.personalizationEnabled).toBe(false);

      // Verify context returns neutral default
      const ctxRes = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/context',
        headers: { 'x-user-id': testUserId },
      });
      const ctxBody = JSON.parse(ctxRes.body);
      expect(ctxBody.data.personalizationEnabled).toBe(false);
      expect(ctxBody.data.confidenceLevel).toBe('none');
    });

    it('POST /api/v1/personalization/privacy/opt-in should re-enable personalization', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/privacy/opt-in',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.personalizationEnabled).toBe(true);
    });

    it('GET /api/v1/personalization/privacy/settings should return privacy summary', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/privacy/settings',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.data.personalizationEnabled).toBe(true);
      expect(body.data.consent).toBeDefined();
    });

    it('DELETE /api/v1/personalization/privacy/purge should purge all user data', async () => {
      const purgeId = 'purge-api-test-user';

      // Setup data
      await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': purgeId },
        payload: { displayName: 'Temp Purge' },
      });

      const res = await app.inject({
        method: 'DELETE',
        url: '/api/v1/personalization/privacy/purge',
        headers: { 'x-user-id': purgeId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      expect(body.recordsPurged.profileDeleted).toBe(true);

      // Verify profile is not found
      const checkRes = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/profile',
        headers: { 'x-user-id': purgeId },
      });
      expect(checkRes.statusCode).toBe(404);
    });
  });

  // ==========================================
  // 7. Context Synthesis Route
  // ==========================================
  describe('Context Synthesis Route', () => {
    it('GET /api/v1/personalization/context should synthesize complete PersonalizationContext', async () => {
      // Add a couple preferences to testUserId
      await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/preferences',
        headers: { 'x-user-id': testUserId },
        payload: {
          category: 'trip_pace',
          preferenceKey: 'preferred_pace',
          preferenceValue: 'relaxed',
          origin: 'USER_DECLARED',
        },
      });

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/personalization/context',
        headers: { 'x-user-id': testUserId },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      expect(body.data.userId).toBe(testUserId);
      expect(body.data.personalizationEnabled).toBe(true);
      expect(body.data.tripPace).toBe('relaxed');
      expect(body.data.profileSummary).toBeDefined();
      expect(body.data.provenanceSummary).toBeDefined();
    });
  });
});
