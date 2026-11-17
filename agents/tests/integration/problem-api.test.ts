/**
 * Integration Test Suite for Problem Solver Agent REST API Endpoints.
 */

import { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { mongoManager } from '../../src/database/mongodb.js';
import { redisManager } from '../../src/database/redis.js';
import { groqClient } from '../../src/integrations/groq/index.js';

describe('Problem Solver Agent — REST API Integration', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  // 1. Health Endpoint
  it('GET /api/v1/problems/health should return 200 with service health and specialist statuses', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/problems/health',
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.service).toBe('problem_solver_agent');
    expect(['healthy', 'degraded']).toContain(body.status);
    expect(body.specialists).toBeDefined();
    expect(body.specialists.disruption_agent).toBe('ready');
    expect(body.specialists.safety_agent).toBe('ready');
    expect(body.specialists.translator_agent).toBe('ready');
  });

  // 2. Classify Endpoint
  it('POST /api/v1/problems/classify should return structured classification', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/problems/classify',
      payload: {
        description: 'My luggage was not on the carousel after landing from flight NH880',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.category).toBe('baggage');
    expect(body.subtype).toBe('lost_baggage');
    expect(body.confidence).toBeGreaterThan(0.6);
  });

  // 3. Classify Validation Failure
  it('POST /api/v1/problems/classify should return 400 on too short description', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/problems/classify',
      payload: {
        description: 'X',
      },
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.code).toBe('VALIDATION_ERROR');
  });

  // 4. Analyze Endpoint
  it('POST /api/v1/problems/analyze should return problem understanding with immediate actions', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/problems/analyze',
      headers: {
        'x-user-id': 'user-api-analyze',
      },
      payload: {
        description: 'I lost my passport and wallet in central Paris',
        userLocation: 'Paris, France',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.category).toBe('documents');
    expect(body.data.subtype).toBe('lost_passport');
    expect(body.data.immediateActions.length).toBeGreaterThan(0);
    expect(body.data.legalDisclaimer).toBeDefined();
  });

  // 5. Full Lifecycle (Resolve -> Continue -> Timeline -> Confirm Action -> Close)
  it('should support complete Problem Case lifecycle through REST endpoints', async () => {
    const userId = 'user-api-lifecycle';

    // A. Resolve / Create Case
    const resolveRes = await app.inject({
      method: 'POST',
      url: '/api/v1/problems/resolve',
      headers: { 'x-user-id': userId },
      payload: {
        description:
          'Flight NH880 cancelled, hotel check-in in Tokyo is tonight and I need urgent rebooking',
        userLocation: 'Tokyo, Japan',
        bookingReferences: ['NH880'],
      },
    });

    expect(resolveRes.statusCode).toBe(201);
    const resolveBody = JSON.parse(resolveRes.body);
    expect(resolveBody.success).toBe(true);
    const problemId = resolveBody.problemId;
    expect(problemId).toBeDefined();
    expect(resolveBody.category).toBeDefined();
    expect(resolveBody.resolutionOptions.length).toBeGreaterThan(0);
    expect(resolveBody.requiresUserConfirmation).toBe(true);

    // B. Get Single Case
    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/problems/${problemId}`,
      headers: { 'x-user-id': userId },
    });
    expect(getRes.statusCode).toBe(200);
    const getBody = JSON.parse(getRes.body);
    expect(getBody.data.problemId).toBe(problemId);

    // C. Continue Case (Provide Clarification)
    const continueRes = await app.inject({
      method: 'POST',
      url: `/api/v1/problems/${problemId}/continue`,
      headers: { 'x-user-id': userId },
      payload: {
        additionalInformation: 'The airline offered flight NH882 at 18:00 as replacement',
        selectedOptionId: 'opt-flight-rebook',
        confirmAction: false,
      },
    });
    expect(continueRes.statusCode).toBe(200);
    const continueBody = JSON.parse(continueRes.body);
    expect(continueBody.data.selectedOptionId).toBe('opt-flight-rebook');

    // D. View Audit Timeline
    const timelineRes = await app.inject({
      method: 'GET',
      url: `/api/v1/problems/${problemId}/timeline`,
      headers: { 'x-user-id': userId },
    });
    expect(timelineRes.statusCode).toBe(200);
    const timelineBody = JSON.parse(timelineRes.body);
    expect(timelineBody.count).toBeGreaterThanOrEqual(1);

    // E. Confirm Action with Idempotency Key
    const idempotencyKey = `IDEMP-API-${Date.now()}`;
    const confirmRes = await app.inject({
      method: 'POST',
      url: `/api/v1/problems/${problemId}/confirm-action`,
      headers: { 'x-user-id': userId },
      payload: {
        optionId: 'opt-flight-rebook',
        actionName: 'request_airline_rebooking',
        idempotencyKey,
      },
    });
    expect(confirmRes.statusCode).toBe(200);
    const confirmBody = JSON.parse(confirmRes.body);
    expect(confirmBody.success).toBe(true);
    expect(confirmBody.actionStatus).toBe('CONFIRMED');
    expect(confirmBody.executionStatus).toBe('EXECUTION_PENDING');
    expect(confirmBody.providerExecutionIntegrated).toBe(false);
    expect(confirmBody.data.status).toBe('WAITING_FOR_PROVIDER');
    expect(confirmBody.isDuplicate).toBe(false);

    // F. Test Duplicate Idempotent Call
    const duplicateRes = await app.inject({
      method: 'POST',
      url: `/api/v1/problems/${problemId}/confirm-action`,
      headers: { 'x-user-id': userId },
      payload: {
        optionId: 'opt-flight-rebook',
        actionName: 'request_airline_rebooking',
        idempotencyKey,
      },
    });
    expect(duplicateRes.statusCode).toBe(200);
    const duplicateBody = JSON.parse(duplicateRes.body);
    expect(duplicateBody.isDuplicate).toBe(true);
    expect(duplicateBody.actionStatus).toBe('CONFIRMED');
    expect(duplicateBody.executionStatus).toBe('EXECUTION_PENDING');
    expect(duplicateBody.providerExecutionIntegrated).toBe(false);
    expect(duplicateBody.data.executedActions.length).toBe(confirmBody.data.executedActions.length);

    // Verify timeline has not created a duplicate event
    const timelineAfterDupRes = await app.inject({
      method: 'GET',
      url: `/api/v1/problems/${problemId}/timeline`,
      headers: { 'x-user-id': userId },
    });
    const timelineAfterDupBody = JSON.parse(timelineAfterDupRes.body);
    const actionEvents = timelineAfterDupBody.data.filter(
      (e: any) => e.eventType === 'ACTION_CONFIRMED',
    );
    expect(actionEvents.length).toBe(1);

    // G. Close Case
    const closeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/problems/${problemId}/close`,
      headers: { 'x-user-id': userId },
    });
    expect(closeRes.statusCode).toBe(200);

    // H. Verify Closed Status
    const afterCloseRes = await app.inject({
      method: 'GET',
      url: `/api/v1/problems/${problemId}`,
      headers: { 'x-user-id': userId },
    });
    const afterCloseBody = JSON.parse(afterCloseRes.body);
    expect(afterCloseBody.data.status).toBe('CLOSED');
  });

  // 6. List Cases with Pagination & Filters
  it('GET /api/v1/problems should return paginated cases for user', async () => {
    const userId = 'user-api-list';
    await app.inject({
      method: 'POST',
      url: '/api/v1/problems/resolve',
      headers: { 'x-user-id': userId },
      payload: {
        description: 'Lost wallet in London metro',
      },
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/problems?page=1&limit=10',
      headers: { 'x-user-id': userId },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.total).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(body.data)).toBe(true);
  });

  // 7. Escalate Endpoint
  it('POST /api/v1/problems/:problemId/escalate should escalate case and assign queue', async () => {
    const userId = 'user-api-esc';
    const initRes = await app.inject({
      method: 'POST',
      url: '/api/v1/problems/resolve',
      headers: { 'x-user-id': userId },
      payload: {
        description: 'Denied boarding at gate without explanation and hotel cancelled',
      },
    });
    const problemId = JSON.parse(initRes.body).problemId;

    const escRes = await app.inject({
      method: 'POST',
      url: `/api/v1/problems/${problemId}/escalate`,
      headers: { 'x-user-id': userId },
      payload: {
        reason: 'Passenger stuck at foreign gate without lodging',
        contactPreference: 'chat',
      },
    });

    expect(escRes.statusCode).toBe(200);
    const escBody = JSON.parse(escRes.body);
    expect(escBody.data.status).toBe('ESCALATED');
    expect(escBody.data.escalationStatus).toBe('RECORDED');
    expect(escBody.data.supportIntegrationStatus).toBe('NOT_INTEGRATED');
    expect(escBody.data.notificationStatus).toBe('LOGGED_INTERNALLY');
    expect(escBody.data.assignedQueue).toBeNull();
    expect(escBody.data.queueStatus).toBe('UNASSIGNED_EVENT_RECORDED');
    expect(escBody.data.emergencyNotice).toBeDefined();
  });

  // 8. Security & User Ownership Isolation
  it('should return 404/forbidden when User B attempts to access User A case', async () => {
    const userA = 'user-alice-isolated';
    const userB = 'user-bob-attacker';

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/problems/resolve',
      headers: { 'x-user-id': userA },
      payload: {
        description: 'Alice private travel problem',
      },
    });
    const problemId = JSON.parse(createRes.body).problemId;

    // Bob attempts to get Alice's problem case
    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/problems/${problemId}`,
      headers: { 'x-user-id': userB },
    });
    expect(getRes.statusCode).toBe(404);

    // Bob attempts to close Alice's problem case
    const closeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/problems/${problemId}/close`,
      headers: { 'x-user-id': userB },
    });
    expect(closeRes.statusCode).toBe(404);
  });

  // 9. Readiness Diagnostic Endpoint
  it('GET /api/v1/problems/readiness should report deep database, inference, and specialist status', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/problems/readiness',
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.service).toBe('problem_solver_agent');
    expect(body.status).toBeDefined();
    expect(body.database).toBeDefined();
    expect(body.database.mongodb).toBeDefined();
    expect(body.inference.provider).toBe('groq');
    expect(body.specialists).toBeDefined();
  });

  // 10. Reopen Endpoint & 409 State Transition Conflict
  it('should support reopening cases and return 409 on invalid state transitions', async () => {
    const userId = 'user-reopen-test';

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/problems/resolve',
      headers: { 'x-user-id': userId },
      payload: {
        description: 'Hotel room unavailable tonight in Paris',
      },
    });
    const problemId = JSON.parse(createRes.body).problemId;

    // Close the case
    const closeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/problems/${problemId}/close`,
      headers: { 'x-user-id': userId },
    });
    expect(closeRes.statusCode).toBe(200);

    // Attempting to escalate a CLOSED case must return 409 INVALID_STATE_TRANSITION
    const invalidEscRes = await app.inject({
      method: 'POST',
      url: `/api/v1/problems/${problemId}/escalate`,
      headers: { 'x-user-id': userId },
      payload: {
        reason: 'Attempting escalation on closed case',
      },
    });
    expect(invalidEscRes.statusCode).toBe(409);
    const conflictBody = JSON.parse(invalidEscRes.body);
    expect(conflictBody.code).toBe('INVALID_STATE_TRANSITION');

    // Reopen the case
    const reopenRes = await app.inject({
      method: 'POST',
      url: `/api/v1/problems/${problemId}/reopen`,
      headers: { 'x-user-id': userId },
      payload: {
        reason: 'Hotel contacted us with new options',
      },
    });
    expect(reopenRes.statusCode).toBe(200);
    const reopenBody = JSON.parse(reopenRes.body);
    expect(reopenBody.success).toBe(true);
    expect(reopenBody.data.status).toBe('IN_PROGRESS');

    // Escalation AFTER reopening is now permitted
    const validEscRes = await app.inject({
      method: 'POST',
      url: `/api/v1/problems/${problemId}/escalate`,
      headers: { 'x-user-id': userId },
      payload: {
        reason: 'New options also exhausted, traveler needs crisis desk',
      },
    });
    expect(validEscRes.statusCode).toBe(200);
    const validEscBody = JSON.parse(validEscRes.body);
    expect(validEscBody.data.status).toBe('ESCALATED');

    // Timeline must contain both REOPENED and ESCALATED events
    const timelineRes = await app.inject({
      method: 'GET',
      url: `/api/v1/problems/${problemId}/timeline`,
      headers: { 'x-user-id': userId },
    });
    const timelineBody = JSON.parse(timelineRes.body);
    const eventTypes = timelineBody.data.map((e: any) => e.eventType);
    expect(eventTypes).toContain('CLOSED');
    expect(eventTypes).toContain('REOPENED');
    expect(eventTypes).toContain('ESCALATED');

    // Reject template placeholder {{optionId}} with 400
    const templateOptRes = await app.inject({
      method: 'POST',
      url: `/api/v1/problems/${problemId}/continue`,
      headers: { 'x-user-id': userId },
      payload: {
        additionalInformation: 'Selecting invalid option',
        selectedOptionId: '{{optionId}}',
      },
    });
    expect(templateOptRes.statusCode).toBe(400);
    const badOptBody = JSON.parse(templateOptRes.body);
    expect(badOptBody.code).toBe('INVALID_OPTION_ID');
  });

  // ==========================================
  // 11. Regression Tests: Sequential Severity Isolation
  // ==========================================
  describe('Postman Retest Retest Suite: Severity Isolation Across Cases', () => {
    it('should isolate severity between consecutive requests: Critical case must NOT contaminate Low-risk case', async () => {
      const userSeq = 'user-sequential-isolation';

      // 1. Submit Critical Case
      const critRes = await app.inject({
        method: 'POST',
        url: '/api/v1/problems/resolve',
        headers: { 'x-user-id': userSeq },
        payload: {
          description:
            'Hotel reservation missing. 11:30 PM arrival. No alternative room. No safe place to stay. Cannot afford another hotel.',
          userLocation: 'Tokyo, Japan',
        },
      });

      expect(critRes.statusCode).toBe(201);
      const critBody = JSON.parse(critRes.body);
      expect(critBody.urgency).toBe('CRITICAL');
      expect(critBody.severity).toBe('critical');
      expect(critBody.summary).toBe(
        'Your hotel cannot locate your confirmed reservation, and you may be left without accommodation.',
      );
      expect(critBody.immediateActions).toContain(
        'Request a written statement from the property stating that the reservation could not be honored.',
      );

      // 2. Submit Low-Risk Case immediately after
      const lowRes = await app.inject({
        method: 'POST',
        url: '/api/v1/problems/resolve',
        headers: { 'x-user-id': userSeq },
        payload: {
          description:
            'Minor room-category discrepancy. Hotel has provided a confirmed alternative room for tonight. Safe accommodation is available.',
          userLocation: 'Tokyo, Japan',
        },
      });

      expect(lowRes.statusCode).toBe(201);
      const lowBody = JSON.parse(lowRes.body);
      expect(['LOW', 'MODERATE']).toContain(lowBody.urgency);
      expect(['minor', 'moderate']).toContain(lowBody.severity);
      expect(lowBody.urgency).not.toBe('CRITICAL');
      expect(lowBody.severity).not.toBe('critical');
      expect(lowBody.summary).toBe(
        'Your hotel provided an alternative room, but its category differs from the original booking. Verify that the replacement meets your requirements.',
      );
      expect(lowBody.immediateActions).toContain(
        'Verify that the alternative room matches the agreed category, capacity, and essential amenities.',
      );
      expect(lowBody.immediateActions.join(' ')).not.toContain('overbooking');
      expect(lowBody.immediateActions.join(' ')).not.toContain('Do not leave reception');

      // Verify persistence via GET /problems/:problemId
      const getLowRes = await app.inject({
        method: 'GET',
        url: `/api/v1/problems/${lowBody.problemId}`,
        headers: { 'x-user-id': userSeq },
      });
      expect(getLowRes.statusCode).toBe(200);
      const getLowBody = JSON.parse(getLowRes.body);
      expect(getLowBody.data.urgency).not.toBe('CRITICAL');
      expect(['LOW', 'MODERATE']).toContain(getLowBody.data.urgency);

      // Verify audit timeline does not have any critical escalation for case 2
      const timelineRes = await app.inject({
        method: 'GET',
        url: `/api/v1/problems/${lowBody.problemId}/timeline`,
        headers: { 'x-user-id': userSeq },
      });
      expect(timelineRes.statusCode).toBe(200);
      const timelineBody = JSON.parse(timelineRes.body);
      const hasEscalatedEvent = timelineBody.data.some((e: any) => e.eventType === 'ESCALATED');
      expect(hasEscalatedEvent).toBe(false);
    });
  });

  // ==========================================
  // 12. Regression Tests: Health & Readiness Consistency
  // ==========================================
  describe('Postman Retest Suite: Health & Readiness Multi-Dependency Diagnostics', () => {
    it('should report unhealthy / unavailable when MongoDB is down', async () => {
      const pingSpy = vi.spyOn(mongoManager, 'ping').mockResolvedValue(false);

      const healthRes = await app.inject({
        method: 'GET',
        url: '/api/v1/problems/health',
      });
      expect(healthRes.statusCode).toBe(200);
      const healthBody = JSON.parse(healthRes.body);
      expect(healthBody.status).toBe('unhealthy');
      expect(healthBody.runtime).toBe('not_ready');
      expect(healthBody.dependencies.required.mongodb).toBe('disconnected');

      const readinessRes = await app.inject({
        method: 'GET',
        url: '/api/v1/problems/readiness',
      });
      expect(readinessRes.statusCode).toBe(200);
      const readinessBody = JSON.parse(readinessRes.body);
      expect(readinessBody.ready).toBe(false);
      expect(readinessBody.status).toBe('unavailable');
      expect(readinessBody.database.mongodb.status).toBe('unavailable');

      pingSpy.mockRestore();
    });

    it('should report degraded runtime with in-memory cache when Redis is down', async () => {
      const redisSpy = vi.spyOn(redisManager, 'ping').mockResolvedValue(false);
      const mongoSpy = vi.spyOn(mongoManager, 'ping').mockResolvedValue(true);
      const groqCfgSpy = vi.spyOn(groqClient, 'isConfigured').mockReturnValue(true);
      const groqLimitSpy = vi.spyOn(groqClient, 'isRateLimited').mockReturnValue(false);

      const healthRes = await app.inject({
        method: 'GET',
        url: '/api/v1/problems/health',
      });
      expect(healthRes.statusCode).toBe(200);
      const healthBody = JSON.parse(healthRes.body);
      expect(healthBody.status).toBe('degraded');
      expect(healthBody.runtime).toBe('degraded_in_memory_cache');
      expect(healthBody.dependencies.optional.redis.mode).toBe('in_memory_fallback');

      const readinessRes = await app.inject({
        method: 'GET',
        url: '/api/v1/problems/readiness',
      });
      expect(readinessRes.statusCode).toBe(200);
      const readinessBody = JSON.parse(readinessRes.body);
      expect(readinessBody.ready).toBe(true);
      expect(readinessBody.status).toBe('degraded');
      expect(readinessBody.database.redis.mode).toBe('in_memory_fallback');

      redisSpy.mockRestore();
      mongoSpy.mockRestore();
      groqCfgSpy.mockRestore();
      groqLimitSpy.mockRestore();
    });

    it('should report degraded / not_ready when Groq is unconfigured', async () => {
      const mongoSpy = vi.spyOn(mongoManager, 'ping').mockResolvedValue(true);
      const redisSpy = vi.spyOn(redisManager, 'ping').mockResolvedValue(true);
      const groqCfgSpy = vi.spyOn(groqClient, 'isConfigured').mockReturnValue(false);
      const groqHealthSpy = vi.spyOn(groqClient, 'healthCheck').mockResolvedValue({
        status: 'unconfigured',
        configured: false,
        rateLimited: false,
      });

      const healthRes = await app.inject({
        method: 'GET',
        url: '/api/v1/problems/health',
      });
      expect(healthRes.statusCode).toBe(200);
      const healthBody = JSON.parse(healthRes.body);
      expect(healthBody.status).toBe('degraded');
      expect(healthBody.runtime).toBe('not_ready');

      const readinessRes = await app.inject({
        method: 'GET',
        url: '/api/v1/problems/readiness',
      });
      expect(readinessRes.statusCode).toBe(200);
      const readinessBody = JSON.parse(readinessRes.body);
      expect(readinessBody.ready).toBe(false);
      expect(readinessBody.status).toBe('degraded');

      mongoSpy.mockRestore();
      redisSpy.mockRestore();
      groqCfgSpy.mockRestore();
      groqHealthSpy.mockRestore();
    });

    it('should report healthy and production_ready when all dependencies are ready', async () => {
      const mongoSpy = vi.spyOn(mongoManager, 'ping').mockResolvedValue(true);
      const redisSpy = vi.spyOn(redisManager, 'ping').mockResolvedValue(true);
      const groqCfgSpy = vi.spyOn(groqClient, 'isConfigured').mockReturnValue(true);
      const groqLimitSpy = vi.spyOn(groqClient, 'isRateLimited').mockReturnValue(false);
      const groqHealthSpy = vi.spyOn(groqClient, 'healthCheck').mockResolvedValue({
        status: 'ready',
        configured: true,
        rateLimited: false,
      });

      const healthRes = await app.inject({
        method: 'GET',
        url: '/api/v1/problems/health',
      });
      expect(healthRes.statusCode).toBe(200);
      const healthBody = JSON.parse(healthRes.body);
      expect(healthBody.status).toBe('healthy');
      expect(healthBody.runtime).toBe('production_ready');

      const readinessRes = await app.inject({
        method: 'GET',
        url: '/api/v1/problems/readiness',
      });
      expect(readinessRes.statusCode).toBe(200);
      const readinessBody = JSON.parse(readinessRes.body);
      expect(readinessBody.ready).toBe(true);
      expect(readinessBody.status).toBe('ready');

      mongoSpy.mockRestore();
      redisSpy.mockRestore();
      groqCfgSpy.mockRestore();
      groqLimitSpy.mockRestore();
      groqHealthSpy.mockRestore();
    });
  });
});
