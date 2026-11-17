/**
 * Integration Test Suite for Phase 3 Adaptive Learning & Preference Evolution REST APIs.
 */

import { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import {
  preferenceRepository,
  interactionRepository,
  learningAuditRepository,
} from '../../src/agents/personalization-agent/index.js';

describe('Personalization Agent — Phase 3 Adaptive Learning REST API Integration', () => {
  let app: FastifyInstance;
  const testUserId = 'api-traveler-learning-01';

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
    await preferenceRepository.deleteAllByUser(testUserId);
    await interactionRepository.deleteAllByUser(testUserId);
    await learningAuditRepository.deleteAllByUser(testUserId);
  });

  afterAll(async () => {
    await preferenceRepository.deleteAllByUser(testUserId);
    await interactionRepository.deleteAllByUser(testUserId);
    await learningAuditRepository.deleteAllByUser(testUserId);
    await app.close();
  });

  // 1. Ingest interaction - 401 without auth
  it('POST /api/v1/personalization/learning/interactions returns 401 when x-user-id header is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/learning/interactions',
      payload: {
        eventType: 'LIKE',
        candidateId: 'dest-001',
        candidateCategory: 'destination',
      },
    });

    expect(res.statusCode).toBe(401);
  });

  // 2. Ingest interaction - valid
  it('POST /api/v1/personalization/learning/interactions successfully ingests an interaction event', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/learning/interactions',
      headers: { 'x-user-id': testUserId },
      payload: {
        eventId: 'api-evt-001',
        eventType: 'LIKE',
        candidateId: 'dest-bali',
        candidateCategory: 'destination',
        associatedDimension: 'tropical_beaches',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.isDuplicate).toBe(false);
    expect(body.data.event.candidateId).toBe('dest-bali');
  });

  // 3. Ingest interaction - duplicate (idempotency)
  it('POST /api/v1/personalization/learning/interactions returns isDuplicate=true on duplicate eventId', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/learning/interactions',
      headers: { 'x-user-id': testUserId },
      payload: {
        eventId: 'api-evt-001',
        eventType: 'LIKE',
        candidateId: 'dest-bali',
        candidateCategory: 'destination',
        associatedDimension: 'tropical_beaches',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.isDuplicate).toBe(true);
    expect(body.data.learningTriggered).toBe(false);
  });

  // 4. Ingest interaction - sensitive personal trait blocked
  it('POST /api/v1/personalization/learning/interactions blocks prohibited sensitive personal traits with 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/learning/interactions',
      headers: { 'x-user-id': testUserId },
      payload: {
        eventType: 'LIKE',
        candidateId: 'med-clinic-1',
        candidateCategory: 'medical',
        associatedDimension: 'health_condition',
      },
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.code).toBe('SENSITIVE_INFERENCE_PROHIBITED');
  });

  // 5. Ingest repeated positive interactions to trigger inference
  it('Repeated positive interactions create an inferred preference', async () => {
    // 2 more likes for tropical_beaches (already had 1 in test 2)
    for (let i = 2; i <= 3; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/learning/interactions',
        headers: { 'x-user-id': testUserId },
        payload: {
          eventId: `api-evt-00${i}`,
          eventType: 'BOOK',
          candidateId: `dest-beach-${i}`,
          candidateCategory: 'destination',
          associatedDimension: 'tropical_beaches',
        },
      });
      expect(res.statusCode).toBe(200);
    }

    // Now check inferences
    const infRes = await app.inject({
      method: 'GET',
      url: '/api/v1/personalization/learning/inferences',
      headers: { 'x-user-id': testUserId },
    });

    expect(infRes.statusCode).toBe(200);
    const infBody = JSON.parse(infRes.body);
    expect(infBody.success).toBe(true);
    expect(infBody.count).toBeGreaterThanOrEqual(1);

    const match = infBody.data.find((p: { preferenceKey: string }) => p.preferenceKey === 'preferred_tropical_beaches');
    expect(match).toBeDefined();
    expect(match.confidence).toBeGreaterThanOrEqual(0.45);
    expect(match.canRollback).toBe(true);
  });

  // 6. Learning status endpoint
  it('GET /api/v1/personalization/learning/status returns comprehensive learning counters', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/personalization/learning/status',
      headers: { 'x-user-id': testUserId },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.userId).toBe(testUserId);
    expect(body.data.totalInteractions).toBeGreaterThanOrEqual(3);
    expect(body.data.activeInferencesCount).toBeGreaterThanOrEqual(1);
  });

  // 7. User correction endpoint
  it('POST /api/v1/personalization/learning/correct allows user to correct an inferred preference', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/learning/correct',
      headers: { 'x-user-id': testUserId },
      payload: {
        preferenceKey: 'preferred_tropical_beaches',
        correctedValue: 'secluded_islands_only',
        category: 'destination',
        reason: 'I only like private secluded islands, not busy beaches.',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.preferenceValue).toBe('secluded_islands_only');
    expect(body.data.origin).toBe('USER_FEEDBACK');
    expect(body.data.userConfirmed).toBe(true);
  });

  // 8. Rollback endpoint
  it('POST /api/v1/personalization/learning/rollback reverts the preference', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/learning/rollback',
      headers: { 'x-user-id': testUserId },
      payload: {
        preferenceKey: 'preferred_tropical_beaches',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.rolledBack).toBe(true);
  });

  // 9. Learning audit history endpoint
  it('GET /api/v1/personalization/learning/history returns audit log records', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/personalization/learning/history',
      headers: { 'x-user-id': testUserId },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.count).toBeGreaterThanOrEqual(1);
    const actions = body.data.map((d: { action: string }) => d.action);
    expect(actions).toContain('CORRECTED');
    expect(actions).toContain('ROLLEDBACK');
  });

  // 10. Temporary preferences endpoints
  it('POST & GET /api/v1/personalization/preferences/temporary manages expiring preferences', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/preferences/temporary',
      headers: { 'x-user-id': testUserId },
      payload: {
        category: 'accommodation',
        preferenceKey: 'temp_pet_friendly',
        preferenceValue: true,
        ttlHours: 48,
        metadata: { petType: 'dog' },
      },
    });

    expect(createRes.statusCode).toBe(201);
    const createBody = JSON.parse(createRes.body);
    expect(createBody.success).toBe(true);
    expect(createBody.data.scope).toBe('TEMPORARY');
    expect(createBody.data.expiresAt).toBeDefined();

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/personalization/preferences/temporary',
      headers: { 'x-user-id': testUserId },
    });

    expect(listRes.statusCode).toBe(200);
    const listBody = JSON.parse(listRes.body);
    expect(listBody.success).toBe(true);
    expect(listBody.count).toBeGreaterThanOrEqual(1);
    const petPref = listBody.data.find((p: { preferenceKey: string }) => p.preferenceKey === 'temp_pet_friendly');
    expect(petPref).toBeDefined();
    expect(petPref.preferenceValue).toBe(true);
  });
});
