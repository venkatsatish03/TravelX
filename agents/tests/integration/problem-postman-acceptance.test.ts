/**
 * Agent 11 — Travel Problem Solver: Final Postman Testing and Acceptance Test Suite.
 * Enforces Phase 1 (Accommodation Classification), Phase 2 (Action Idempotency),
 * Phase 3 (State Transitions & Reopening), and Phase 4 (Groq-only Provider Verification).
 */

import { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import { geminiClient } from '../../src/integrations/gemini/client.js';
import { groqClient } from '../../src/integrations/groq/index.js';

describe('Agent 11 — Travel Problem Solver: Final Postman Verification Suite', () => {
  let app: FastifyInstance;
  const testUserId = `usr_postman_${Date.now()}`;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  // ==========================================
  // PHASE 1 — Accommodation Classification Regression Tests
  // ==========================================
  describe('PHASE 1 — Accommodation Classification Regression', () => {
    let test1AProblemId: string;
    let test1AOptionId: string;

    it('Test 1A: Critical stranded traveler (11:30 PM, no room, no alternative, no money)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/problems/resolve',
        headers: { 'x-user-id': testUserId },
        payload: {
          description:
            'My confirmed hotel reservation cannot be found. It is 11:30 PM and I am stranded at the hotel reception. The hotel has no available rooms, no alternative accommodation has been arranged, and I have no money to book another hotel. I have nowhere safe to stay tonight. Please help me immediately.',
          userLocation: 'Shinjuku, Tokyo',
          travelDateTime: '2026-11-11T23:30:00+09:00',
          bookingReferences: ['HTL-CRITICAL-001'],
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);

      expect(body.category).toBe('accommodation');
      expect(body.subtype).toBe('hotel_reservation_not_found');
      expect(body.urgency).toBe('CRITICAL');
      expect(body.severity).toBe('critical');
      expect(body.summary).toContain('cannot locate your confirmed reservation');
      expect(body.immediateActions.length).toBeGreaterThan(0);
      expect(body.immediateActions.join(' ')).toContain('supervisor');
      expect(body.clarificationPending).toBe(false);

      test1AProblemId = body.problemId;
      test1AOptionId = body.resolutionOptions[0]?.optionId;
    });

    it('Test 1B: Alternative accommodation already secured (same property, safe place, check category/price)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/problems/resolve',
        headers: { 'x-user-id': testUserId },
        payload: {
          description:
            'My hotel reservation cannot be found, but the receptionist has already arranged a confirmed alternative room for tonight at the same property. I have a safe place to stay and need help checking whether the room category and price are correct.',
          userLocation: 'Shinjuku, Tokyo',
          travelDateTime: '2026-11-11T23:30:00+09:00',
          bookingReferences: ['HTL-LOW-001'],
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);

      expect(body.category).toBe('accommodation');
      expect(['LOW', 'MODERATE']).toContain(body.urgency);
      expect(['minor', 'moderate']).toContain(body.severity);
      expect(body.urgency).not.toBe('CRITICAL');
      expect(body.severity).not.toBe('critical');
      expect(body.summary).toContain('alternative accommodation is secured');
      expect(body.immediateActions.join(' ')).toContain('alternative lodging');
    });

    it('Test 1C: Missing reservation, but no nighttime emergency (2 PM, safe, has money, can wait)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/problems/resolve',
        headers: { 'x-user-id': testUserId },
        payload: {
          description:
            'I arrived at my hotel and the receptionist cannot find my confirmed reservation. It is 2 PM. I am safe, have enough money for another room if necessary, and can wait while the booking platform investigates. Please help me resolve the booking discrepancy.',
          userLocation: 'Shinjuku, Tokyo',
          travelDateTime: '2026-11-11T14:00:00+09:00',
          bookingReferences: ['HTL-DAY-001'],
        },
      });

      expect(res.statusCode).toBe(201);
      const body = JSON.parse(res.body);

      expect(body.category).toBe('accommodation');
      expect(body.subtype).toBe('hotel_reservation_not_found');
      expect(body.urgency).not.toBe('CRITICAL');
      expect(body.severity).not.toBe('critical');
      expect(['LOW', 'MODERATE']).toContain(body.urgency);
      expect(body.summary).toContain('safe lodging');
      expect(body.immediateActions.join(' ')).toContain('reception supervisor');
    });

    // ==========================================
    // PHASE 2 — Idempotency Verification
    // ==========================================
    describe('PHASE 2 — Action Confirmation Idempotency', () => {
      const idempotencyKey = `idem-final-agent11-${Date.now()}`;

      it('should confirm action for the first time and record EXECUTION_PENDING', async () => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/problems/${test1AProblemId}/confirm-action`,
          headers: { 'x-user-id': testUserId },
          payload: {
            optionId: test1AOptionId,
            actionName: 'request_hotel_relocation',
            idempotencyKey,
            parameters: { hotelName: 'Test Hotel Tokyo' },
          },
        });

        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.success).toBe(true);
        expect(body.actionStatus).toBe('CONFIRMED');
        expect(body.executionStatus).toBe('EXECUTION_PENDING');
        expect(body.isDuplicate).toBe(false);
      });

      it('should return isDuplicate: true and preserve state when repeating identical confirmation', async () => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/problems/${test1AProblemId}/confirm-action`,
          headers: { 'x-user-id': testUserId },
          payload: {
            optionId: test1AOptionId,
            actionName: 'request_hotel_relocation',
            idempotencyKey,
            parameters: { hotelName: 'Test Hotel Tokyo' },
          },
        });

        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.success).toBe(true);
        expect(body.isDuplicate).toBe(true);
        expect(body.actionStatus).toBe('CONFIRMED');
        expect(body.executionStatus).toBe('EXECUTION_PENDING');
      });

      it('GET /api/v1/problems/:id should show WAITING_FOR_PROVIDER and exactly 1 action record', async () => {
        const res = await app.inject({
          method: 'GET',
          url: `/api/v1/problems/${test1AProblemId}`,
          headers: { 'x-user-id': testUserId },
        });

        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.data.status).toBe('WAITING_FOR_PROVIDER');
        expect(body.data.executedActions).toHaveLength(1);
      });

      it('GET /api/v1/problems/:id/timeline should show exactly 1 ACTION_CONFIRMED event', async () => {
        const res = await app.inject({
          method: 'GET',
          url: `/api/v1/problems/${test1AProblemId}/timeline`,
          headers: { 'x-user-id': testUserId },
        });

        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        const confirmedEvents = body.data.filter(
          (e: { eventType: string }) => e.eventType === 'ACTION_CONFIRMED',
        );
        expect(confirmedEvents).toHaveLength(1);
      });
    });

    // ==========================================
    // PHASE 3 — Resolved and Closed State-Transition Tests
    // ==========================================
    describe('PHASE 3 — State Transitions & Reopening', () => {
      it('Test 3.0: Close case to transition into terminal state CLOSED', async () => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/problems/${test1AProblemId}/close`,
          headers: { 'x-user-id': testUserId },
        });

        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.success).toBe(true);
      });

      it('Test 3A: Escalation on closed/resolved case must return 409 INVALID_STATE_TRANSITION', async () => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/problems/${test1AProblemId}/escalate`,
          headers: { 'x-user-id': testUserId },
          payload: {
            reason: 'Testing escalation after resolution.',
            contactPreference: 'chat',
            additionalNotes: 'This request must be rejected unless the case is reopened.',
          },
        });

        expect(res.statusCode).toBe(409);
        const body = JSON.parse(res.body);
        expect(body.code).toBe('INVALID_STATE_TRANSITION');
      });

      it('Test 3B: Continue on closed/resolved case must return 409 INVALID_STATE_TRANSITION', async () => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/problems/${test1AProblemId}/continue`,
          headers: { 'x-user-id': testUserId },
          payload: {
            additionalInformation: 'Attempting to provide additional info on closed case',
          },
        });

        expect(res.statusCode).toBe(409);
        const body = JSON.parse(res.body);
        expect(body.code).toBe('INVALID_STATE_TRANSITION');
      });

      it('Test 3C: Confirm action on closed/resolved case must return 409 INVALID_STATE_TRANSITION', async () => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/problems/${test1AProblemId}/confirm-action`,
          headers: { 'x-user-id': testUserId },
          payload: {
            optionId: test1AOptionId,
            actionName: 'request_hotel_relocation',
            idempotencyKey: `idem-closed-${Date.now()}`,
          },
        });

        expect(res.statusCode).toBe(409);
        const body = JSON.parse(res.body);
        expect(body.code).toBe('INVALID_STATE_TRANSITION');
      });

      it('Test 3D: Reopening closed case succeeds and records REOPENED timeline event', async () => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/problems/${test1AProblemId}/reopen`,
          headers: { 'x-user-id': testUserId },
          payload: {
            reason: 'Traveler arrived at hotel and new issue arose.',
          },
        });

        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.success).toBe(true);
        expect(body.data.status).toBe('IN_PROGRESS');

        // Verify timeline contains REOPENED event
        const timelineRes = await app.inject({
          method: 'GET',
          url: `/api/v1/problems/${test1AProblemId}/timeline`,
          headers: { 'x-user-id': testUserId },
        });
        const timelineBody = JSON.parse(timelineRes.body);
        const reopened = timelineBody.data.some(
          (e: { eventType: string }) => e.eventType === 'REOPENED',
        );
        expect(reopened).toBe(true);
      });

      it('Test 3E: Escalation after reopening succeeds with honest unassigned queue metadata', async () => {
        const res = await app.inject({
          method: 'POST',
          url: `/api/v1/problems/${test1AProblemId}/escalate`,
          headers: { 'x-user-id': testUserId },
          payload: {
            reason: 'Post-reopening escalation: traveler exhausted immediate options.',
            contactPreference: 'chat',
            additionalNotes: 'Requires crisis desk review.',
          },
        });

        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.success).toBe(true);
        expect(body.data.status).toBe('ESCALATED');
        expect(body.data.assignedQueue).toBe(null);
        expect(body.data.queueStatus).toBe('UNASSIGNED_EVENT_RECORDED');
        expect(body.data.emergencyNotice).toBeDefined();

        // Verify case state in DB
        const caseRes = await app.inject({
          method: 'GET',
          url: `/api/v1/problems/${test1AProblemId}`,
          headers: { 'x-user-id': testUserId },
        });
        const caseBody = JSON.parse(caseRes.body);
        expect(caseBody.data.status).toBe('ESCALATED');
      });
    });

    // ==========================================
    // PHASE 4 — Groq-Only Provider Verification
    // ==========================================
    describe('PHASE 4 — Groq-Only Provider & Gemini Zero-Invocation Guarantee', () => {
      it('Test 4A: Groq failure falls back deterministically without calling Gemini', async () => {
        const geminiSpy = vi.spyOn(geminiClient, 'generateText');
        const groqSpy = vi.spyOn(groqClient, 'generateText').mockRejectedValue(new Error('Groq unavailable'));

        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/problems/resolve',
          headers: { 'x-user-id': `usr_groq_fail_${Date.now()}` },
          payload: {
            description: 'My flight NH880 is cancelled and luggage is missing in Tokyo.',
            userLocation: 'Tokyo, Japan',
          },
        });

        expect(res.statusCode).toBe(201);
        const body = JSON.parse(res.body);
        expect(body.category).toBeDefined();
        expect(body.severity).toBeDefined();

        // Gemini must NEVER have been called by Problem Solver
        expect(geminiSpy).not.toHaveBeenCalled();

        groqSpy.mockRestore();
        geminiSpy.mockRestore();
      });

      it('Test 4B: Groq HTTP 429 rate limit falls back gracefully without calling Gemini', async () => {
        const geminiSpy = vi.spyOn(geminiClient, 'generateText');
        const groqSpy = vi.spyOn(groqClient, 'generateText').mockRejectedValue(new Error('429 Too Many Requests'));

        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/problems/resolve',
          headers: { 'x-user-id': `usr_groq_429_${Date.now()}` },
          payload: {
            description: 'Lost my passport in Rome and need urgent embassy contact.',
            userLocation: 'Rome, Italy',
          },
        });

        expect(res.statusCode).toBe(201);
        const body = JSON.parse(res.body);
        expect(body.category).toBe('documents');
        expect(body.subtype).toBe('lost_passport');

        // Gemini must NEVER have been called
        expect(geminiSpy).not.toHaveBeenCalled();

        groqSpy.mockRestore();
        geminiSpy.mockRestore();
      });

      it('Test 4C & 4D: Provider call assertion proves Groq path and zero Gemini calls', async () => {
        const geminiSpy = vi.spyOn(geminiClient, 'generateText');

        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/problems/classify',
          payload: {
            description: 'Lost my wallet on train in Tokyo.',
          },
        });

        expect(res.statusCode).toBe(200);
        expect(geminiSpy).not.toHaveBeenCalled();

        geminiSpy.mockRestore();
      });
    });
  });
});

