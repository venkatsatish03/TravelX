/**
 * Integration Test Suite for Phase 5 & Phase 6:
 * Transparent Intelligence, Data Export, Category Reset, Feedback Undo,
 * Performance Benchmarks and Reliability Verification.
 */

import { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import {
  preferenceRepository,
  travelerProfileRepository,
  feedbackRepository,
  interactionRepository,
  learningAuditRepository,
} from '../../src/agents/personalization-agent/index.js';

describe('Personalization Agent — Phase 5 & Phase 6 API & Performance Integration', () => {
  let app: FastifyInstance;
  const testUserId = 'api-traveler-phase5-01';

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
    await preferenceRepository.deleteAllByUser(testUserId);
    await travelerProfileRepository.deleteByUserId(testUserId);
    await feedbackRepository.deleteAllByUser(testUserId);
    await interactionRepository.deleteAllByUser(testUserId);
    await learningAuditRepository.deleteAllByUser(testUserId);
  });

  afterAll(async () => {
    await preferenceRepository.deleteAllByUser(testUserId);
    await travelerProfileRepository.deleteByUserId(testUserId);
    await feedbackRepository.deleteAllByUser(testUserId);
    await interactionRepository.deleteAllByUser(testUserId);
    await learningAuditRepository.deleteAllByUser(testUserId);
    await app.close();
  });

  // 1. Setup profile and preferences for testing
  it('Setup test traveler with profile and preferences', async () => {
    const profRes = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/profile',
      headers: { 'x-user-id': testUserId },
      payload: {
        displayName: 'Elena Rostova',
        preferredLanguage: 'es',
        defaultCurrency: 'EUR',
      },
    });
    expect(profRes.statusCode).toBe(201);

    const prefRes1 = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/preferences',
      headers: { 'x-user-id': testUserId },
      payload: {
        category: 'accommodation',
        preferenceKey: 'hotel_boutique_pref',
        preferenceValue: 'boutique_only',
      },
    });
    expect(prefRes1.statusCode).toBe(201);

    const prefRes2 = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/preferences',
      headers: { 'x-user-id': testUserId },
      payload: {
        category: 'accommodation',
        preferenceKey: 'hotel_mountain_view',
        preferenceValue: true,
      },
    });
    expect(prefRes2.statusCode).toBe(201);
  });

  // 2. Travel DNA endpoint (GET /personalization/dna)
  it('GET /api/v1/personalization/dna returns transparent Travel DNA view with declared/inferred breakdown', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/personalization/dna',
      headers: { 'x-user-id': testUserId },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.userId).toBe(testUserId);
    expect(body.data.dnaVersion).toBe('1.0');
    expect(body.data.traits).toBeDefined();
    expect(body.data.traits.accommodation).toBeDefined();
    expect(body.data.breakdown.declaredPreferencesCount).toBe(2);
    expect(body.data.breakdown.declaredKeys).toContain('hotel_boutique_pref');
  });

  // 3. Data Export endpoint (GET /personalization/privacy/export)
  it('GET /api/v1/personalization/privacy/export provides comprehensive user data export bundle', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/personalization/privacy/export',
      headers: { 'x-user-id': testUserId },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.userId).toBe(testUserId);
    expect(body.data.profile.displayName).toBe('Elena Rostova');
    expect(body.data.preferences.length).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(body.data.feedback)).toBe(true);
    expect(Array.isArray(body.data.interactions)).toBe(true);
    expect(Array.isArray(body.data.auditLogs)).toBe(true);
  });

  // 4. Undo Feedback endpoint (DELETE /personalization/feedback/:id)
  it('DELETE /api/v1/personalization/feedback/:id undos specific feedback entry', async () => {
    // Ingest feedback
    const fbRes = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/feedback',
      headers: { 'x-user-id': testUserId },
      payload: {
        entityType: 'destination',
        entityId: 'dest-undo-test',
        action: 'LIKE',
      },
    });
    expect(fbRes.statusCode).toBe(201);
    const fbBody = JSON.parse(fbRes.body);
    const feedbackId = fbBody.data.feedbackId;

    // Undo feedback
    const undoRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/personalization/feedback/${feedbackId}`,
      headers: { 'x-user-id': testUserId },
    });

    expect(undoRes.statusCode).toBe(200);
    const undoBody = JSON.parse(undoRes.body);
    expect(undoBody.success).toBe(true);
    expect(undoBody.data.undone).toBe(true);
  });

  // 5. Category Reset endpoint (DELETE /personalization/preferences/category/:category)
  it('DELETE /api/v1/personalization/preferences/category/:category resets selected category only', async () => {
    // Add transport preference in addition to accommodation
    await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/preferences',
      headers: { 'x-user-id': testUserId },
      payload: {
        category: 'transportation',
        preferenceKey: 'train_only_pref',
        preferenceValue: true,
      },
    });

    // Reset accommodation category
    const resetRes = await app.inject({
      method: 'DELETE',
      url: '/api/v1/personalization/preferences/category/accommodation',
      headers: { 'x-user-id': testUserId },
    });

    expect(resetRes.statusCode).toBe(200);
    const resetBody = JSON.parse(resetRes.body);
    expect(resetBody.success).toBe(true);
    expect(resetBody.data.deletedCount).toBe(2); // 2 accommodation preferences deleted

    // Transportation preference should remain intact
    const remaining = await preferenceRepository.findByKey(testUserId, 'train_only_pref');
    expect(remaining).not.toBeNull();
  });

  // 6. Phase 6 Performance Benchmarks
  it('Phase 6 Performance: benchmarks profile retrieval, context generation, and batch ranking under latency limits', async () => {
    // Benchmark 1: Profile Retrieval
    const startProfile = performance.now();
    const profRes = await app.inject({
      method: 'GET',
      url: '/api/v1/personalization/profile',
      headers: { 'x-user-id': testUserId },
    });
    const profileDuration = performance.now() - startProfile;
    expect(profRes.statusCode).toBe(200);
    expect(profileDuration).toBeLessThan(50); // < 50ms

    // Benchmark 2: Context Generation
    const startContext = performance.now();
    const ctxRes = await app.inject({
      method: 'GET',
      url: '/api/v1/personalization/context',
      headers: { 'x-user-id': testUserId },
    });
    const contextDuration = performance.now() - startContext;
    expect(ctxRes.statusCode).toBe(200);
    expect(contextDuration).toBeLessThan(50); // < 50ms

    // Benchmark 3: Batch Recommendation Ranking (5 candidates)
    const candidates = [
      { id: 'h1', name: 'Hotel One', type: 'ACCOMMODATION', price: { amount: 150, currency: 'EUR' }, rating: 4.8 },
      { id: 'h2', name: 'Hotel Two', type: 'ACCOMMODATION', price: { amount: 200, currency: 'EUR' }, rating: 4.5 },
      { id: 'h3', name: 'Hotel Three', type: 'ACCOMMODATION', price: { amount: 250, currency: 'EUR' }, rating: 4.9 },
      { id: 'h4', name: 'Hotel Four', type: 'ACCOMMODATION', price: { amount: 120, currency: 'EUR' }, rating: 4.2 },
      { id: 'h5', name: 'Hotel Five', type: 'ACCOMMODATION', price: { amount: 300, currency: 'EUR' }, rating: 4.6 },
    ];

    const startRanking = performance.now();
    const rankRes = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/recommendations/accommodations',
      headers: { 'x-user-id': testUserId },
      payload: { candidates },
    });
    const rankingDuration = performance.now() - startRanking;
    expect(rankRes.statusCode).toBe(200);
    expect(rankingDuration).toBeLessThan(100); // < 100ms
  });
});
