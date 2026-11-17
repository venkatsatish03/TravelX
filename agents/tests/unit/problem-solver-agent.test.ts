/**
 * Unit Test Suite for Problem Solver Agent and core domain services.
 */

import { describe, expect, it, vi } from 'vitest';
import { ProblemSolverAgent } from '../../src/agents/problem-solver-agent/agent.js';
import { geminiClient } from '../../src/integrations/gemini/client.js';
import { groqClient } from '../../src/integrations/groq/index.js';
import {
  InvalidOptionIdError,
  InvalidStateTransitionError,
} from '../../src/agents/problem-solver-agent/errors.js';
import { problemCaseService } from '../../src/agents/problem-solver-agent/services/problem-case.service.js';
import { problemClassifierService } from '../../src/agents/problem-solver-agent/services/problem-classifier.service.js';
import { problemEscalationService } from '../../src/agents/problem-solver-agent/services/problem-escalation.service.js';
import { problemOrchestratorService } from '../../src/agents/problem-solver-agent/services/problem-orchestrator.service.js';
import { problemResolutionService } from '../../src/agents/problem-solver-agent/services/problem-resolution.service.js';
import { problemSeverityService } from '../../src/agents/problem-solver-agent/services/problem-severity.service.js';
import { problemUnderstandingService } from '../../src/agents/problem-solver-agent/services/problem-understanding.service.js';
import { supportMessageService } from '../../src/agents/problem-solver-agent/services/support-message.service.js';
import { ClarificationGenerator } from '../../src/agents/problem-solver-agent/utils/clarification-generator.js';
import { PiiSanitizer } from '../../src/agents/problem-solver-agent/utils/pii-sanitizer.js';
import {
  emergencyContactsService,
  getLocalizedEmergencyGuidance,
} from '../../src/agents/safety-agent/services/emergency-contacts.service.js';
import { AgentExecutionStatus } from '../../src/config/constants.js';
import { createInitialState } from '../../src/orchestration/state.js';

describe('Problem Solver Agent — Unit Test Suite', () => {
  // ==========================================
  // 1. Classification Tests
  // ==========================================
  describe('Problem Classification Engine', () => {
    it('should classify missed flight or flight cancellation', () => {
      const res1 = problemClassifierService.classify(
        'My flight NH880 was cancelled due to typhoon',
      );
      expect(res1.category).toBe('flight');
      expect(res1.subtype).toBe('flight_cancellation');
      expect(res1.confidence).toBeGreaterThanOrEqual(0.6);

      const res2 = problemClassifierService.classify(
        'I missed my connecting flight at Haneda airport',
      );
      expect(res2.category).toBe('flight');
      expect(res2.subtype).toBe('missed_connection');
    });

    it('should classify hotel overbooking and lost reservation', () => {
      const res = problemClassifierService.classify(
        'The hotel front desk says my reservation is not found and they are overbooked',
      );
      expect(res.category).toBe('accommodation');
      expect(['hotel_reservation_not_found', 'accommodation_overbooking']).toContain(res.subtype);
    });

    it('should classify lost and delayed baggage', () => {
      const res = problemClassifierService.classify(
        'My luggage never arrived at the baggage carousel',
      );
      expect(res.category).toBe('baggage');
      expect(res.subtype).toBe('lost_baggage');
    });

    it('should classify missed train and transit disruptions', () => {
      const res = problemClassifierService.classify(
        'I missed the Shinkansen train to Kyoto because the metro was delayed',
      );
      expect(['transportation', 'mixed']).toContain(res.category);
    });

    it('should classify lost passport and visa issues', () => {
      const res = problemClassifierService.classify(
        'I lost my passport in Tokyo and need emergency travel documents',
      );
      expect(res.category).toBe('documents');
      expect(res.subtype).toBe('lost_passport');
    });

    it('should classify payment failure and blocked card', () => {
      const res = problemClassifierService.classify(
        'My credit card was blocked at the ATM and payment failed',
      );
      expect(res.category).toBe('financial');
      expect(['card_blocked', 'payment_failure']).toContain(res.subtype);
    });

    it('should classify medical emergency and accident as safety', () => {
      const res = problemClassifierService.classify(
        'Medical emergency, my friend fell and is bleeding severely, need ambulance',
      );
      expect(res.category).toBe('safety');
      expect(res.subtype).toBe('medical_emergency');
    });

    it('should classify language barrier and general issues', () => {
      const res = problemClassifierService.classify(
        'Severe language barrier, nobody speaks English and I cannot read the signs',
      );
      expect(res.category).toBe('general');
      expect(res.subtype).toBe('language_barrier');
    });

    it('should detect mixed multi-domain problems', () => {
      const res = problemClassifierService.classify(
        'My flight from Hyderabad was cancelled, which caused me to miss my hotel check-in tonight in Tokyo',
      );
      expect(res.isMixed).toBe(true);
      expect(res.category).toBe('mixed');
      expect(res.detectedCategories).toContain('flight');
      expect(res.detectedCategories).toContain('accommodation');
    });

    it('should classify unknown inquiries gracefully without failing', () => {
      const res = problemClassifierService.classify('What is the square root of 49?');
      expect(res.category).toBe('unknown');
      expect(res.confidence).toBeLessThan(0.5);
    });
  });

  // ==========================================
  // 2. Deterministic Severity & Urgency
  // ==========================================
  describe('Severity & Urgency Scoring Engine', () => {
    it('should evaluate immediate medical emergency as CRITICAL urgency and critical severity', () => {
      const evalResult = problemSeverityService.evaluate(
        'safety',
        'medical_emergency',
        'Heart attack symptoms, call ambulance immediately',
      );
      expect(evalResult.urgency).toBe('CRITICAL');
      expect(evalResult.severity).toBe('critical');
      expect(evalResult.score).toBeGreaterThanOrEqual(85);
      expect(evalResult.immediateActionRequired).toBe(true);
    });

    it('should evaluate flight cancellation with tight time window as HIGH or CRITICAL urgency', () => {
      const evalResult = problemSeverityService.evaluate(
        'flight',
        'flight_cancellation',
        'Flight cancelled, departure is in 2 hours',
        { departureInHours: 2 },
      );
      expect(['HIGH', 'CRITICAL']).toContain(evalResult.urgency);
      expect(['major', 'critical']).toContain(evalResult.severity);
      expect(evalResult.score).toBeGreaterThanOrEqual(75);
    });

    it('should evaluate delayed baggage as MODERATE urgency', () => {
      const evalResult = problemSeverityService.evaluate(
        'baggage',
        'delayed_baggage',
        'My bag was delayed and will arrive tomorrow',
      );
      expect(evalResult.urgency).toBe('MODERATE');
      expect(evalResult.severity).toBe('moderate');
    });

    it('should evaluate language barrier or minor issue as LOW urgency', () => {
      const evalResult = problemSeverityService.evaluate(
        'general',
        'language_barrier',
        'I cannot translate this restaurant menu',
      );
      expect(evalResult.urgency).toBe('LOW');
      expect(evalResult.severity).toBe('minor');
    });

    // 4 Accommodation Risk Levels
    it('should evaluate accommodation inquiry for future travel as LOW risk', () => {
      const evalResult = problemSeverityService.evaluate(
        'accommodation',
        'hotel_reservation_not_found',
        'Cannot find my reservation for next month',
        { daysUntilTravel: 30 },
      );
      expect(evalResult.urgency).toBe('LOW');
      expect(evalResult.severity).toBe('minor');
      expect(evalResult.score).toBeLessThanOrEqual(40);
    });

    it('should evaluate accommodation issue with alternative room offered as MODERATE risk', () => {
      const evalResult = problemSeverityService.evaluate(
        'accommodation',
        'room_unavailable',
        'Booked king room but hotel offered alternative twin room',
        { alternativeRoomOffered: true },
      );
      expect(evalResult.urgency).toBe('MODERATE');
      expect(evalResult.severity).toBe('moderate');
      expect(evalResult.score).toBe(55);
    });

    it('should evaluate same-day reservation not found without alternative as HIGH risk', () => {
      const evalResult = problemSeverityService.evaluate(
        'accommodation',
        'hotel_reservation_not_found',
        'Arrived at hotel desk and reservation not found in system',
      );
      expect(evalResult.urgency).toBe('HIGH');
      expect(evalResult.severity).toBe('major');
      expect(evalResult.score).toBe(75);
    });

    it('should evaluate traveler stranded tonight without shelter as CRITICAL risk', () => {
      const evalResult = problemSeverityService.evaluate(
        'accommodation',
        'hotel_reservation_not_found',
        'Reservation not found, stranded tonight with baby and nowhere to stay',
        { isStranded: true, isAloneAtNight: true, vulnerableTravelers: true },
      );
      expect(evalResult.urgency).toBe('CRITICAL');
      expect(evalResult.severity).toBe('critical');
      expect(evalResult.score).toBeGreaterThanOrEqual(85);
    });
  });

  // ==========================================
  // 3. PII Sanitizer & Security Redaction
  // ==========================================
  describe('PII Sanitizer & Data Redaction', () => {
    it('should redact 16-digit credit card numbers and CVVs', () => {
      const raw = 'My card 4532 1234 5678 9012 with CVV: 789 was charged twice';
      const clean = PiiSanitizer.sanitize(raw);
      expect(clean).not.toContain('4532');
      expect(clean).toContain('[CARD_REDACTED_***9012]');
      expect(clean).toContain('[CVV_REDACTED]');
    });

    it('should redact passport numbers in explicit format', () => {
      const raw = 'Passport number: A12345678 was reported lost';
      const clean = PiiSanitizer.sanitize(raw);
      expect(clean).not.toContain('A12345678');
      expect(clean).toContain('[PASSPORT_A1***78]');
    });

    it('should redact sensitive nested fields in objects', () => {
      const obj = {
        cardNumber: '4111222233334444',
        cvv: '123',
        description: 'Payment issue',
      };
      const clean = PiiSanitizer.sanitizeObject(obj);
      expect(clean.cardNumber).toBe('[SENSITIVE_REDACTED]');
      expect(clean.cvv).toBe('[SENSITIVE_REDACTED]');
      expect(clean.description).toBe('Payment issue');
    });
  });

  // ==========================================
  // 4. Missing Information & Clarification Generator
  // ==========================================
  describe('Clarification Generator', () => {
    it('should identify missing flight number and booking reference for flight problems', () => {
      const check = ClarificationGenerator.check(
        'flight',
        'flight_delay',
        'My flight is delayed, what should I do?',
      );
      expect(check.isMissing).toBe(true);
      expect(check.missingFields).toContain('flight_number');
      expect(check.questions.length).toBeGreaterThanOrEqual(1);
    });

    it('should recognize when flight code is already present', () => {
      const check = ClarificationGenerator.check(
        'flight',
        'flight_cancellation',
        'Flight NH880 was cancelled and my PNR is X9K2P1',
      );
      expect(check.missingFields).not.toContain('flight_number');
      expect(check.missingFields).not.toContain('pnr_or_booking_reference');
    });

    it('should identify missing PIR tag for lost baggage', () => {
      const check = ClarificationGenerator.check(
        'baggage',
        'lost_baggage',
        'My bag did not show up on the carousel',
      );
      expect(check.isMissing).toBe(true);
      expect(check.missingFields).toContain('baggage_claim_or_pir_number');
    });
  });

  // ==========================================
  // 5. Problem Understanding & Legal/Emergency Notices
  // ==========================================
  describe('Problem Understanding Service', () => {
    it('should include mandatory legal disclaimer on lost passport or visa problems', async () => {
      const understanding = await problemUnderstandingService.understand({
        userId: 'user-doc-test',
        description: 'I lost my passport and do not know if I can transit without a visa',
      });

      expect(understanding.category).toBe('documents');
      expect(understanding.legalDisclaimer).toBeDefined();
      expect(understanding.legalDisclaimer).toContain('LEGAL & IMMIGRATION NOTICE');
      expect(understanding.immediateActions.length).toBeGreaterThan(0);
    });

    it('should include emergency notice on medical safety emergencies', async () => {
      const understanding = await problemUnderstandingService.understand({
        userId: 'user-med-test',
        description: 'Severe accident on highway, injured passenger needs immediate hospital help',
      });

      expect(understanding.category).toBe('safety');
      expect(understanding.emergencyNotice).toBeDefined();
      expect(understanding.emergencyNotice).toContain('CRITICAL LIFE-SAFETY ALERT');
      expect(understanding.urgency).toBe('CRITICAL');
    });
  });

  // ==========================================
  // 6. Resolution Options & Guardrails
  // ==========================================
  describe('Resolution Options Service', () => {
    it('should generate ranked resolution options with requiresConfirmation guardrail', async () => {
      const understanding = await problemUnderstandingService.understand({
        userId: 'user-opt-test',
        description: 'Flight cancelled from Tokyo to Osaka',
      });

      const options = problemResolutionService.generateOptions(understanding);
      expect(options.length).toBeGreaterThanOrEqual(2);

      const rebookOpt = options.find(o => o.action === 'request_airline_rebooking');
      expect(rebookOpt).toBeDefined();
      expect(rebookOpt?.requiresConfirmation).toBe(true);
      expect(rebookOpt?.status).toBe('recommended');

      // Verify all booking/payment options require confirmation
      for (const opt of options) {
        if (
          opt.action.includes('book') ||
          opt.action.includes('refund') ||
          opt.action.includes('claim')
        ) {
          expect(opt.requiresConfirmation).toBe(true);
        }
      }
    });

    it('should generate jurisdiction-aware flight rights (EU261, US DOT, DGCA, Japan)', async () => {
      // EU test
      const euUnderstanding = await problemUnderstandingService.understand({
        userId: 'user-eu',
        description: 'Flight cancelled at London Heathrow LHR to Paris CDG',
      });
      const euOptions = problemResolutionService.generateOptions(euUnderstanding);
      const euClaim = euOptions.find(o => o.action === 'submit_refund_claim');
      expect(euClaim?.sources.some(s => s.includes('EU261'))).toBe(true);
      expect(euClaim?.sourceType).toBe('official_reference');
      expect(euClaim?.confidence).toBeLessThanOrEqual(0.8);

      // US test
      const usUnderstanding = await problemUnderstandingService.understand({
        userId: 'user-us',
        description: 'Flight cancelled from New York JFK to Los Angeles LAX',
      });
      const usOptions = problemResolutionService.generateOptions(usUnderstanding);
      const usClaim = usOptions.find(o => o.action === 'submit_refund_claim');
      expect(usClaim?.sources.some(s => s.includes('US DOT'))).toBe(true);
      expect(usClaim?.isEstimatedCost).toBe(true);
    });

    it('should assign explicit sourceType and realistic confidence on all resolution options', async () => {
      const understanding = await problemUnderstandingService.understand({
        userId: 'user-sources-test',
        description: 'Hotel overbooking and flight delay',
      });
      const options = problemResolutionService.generateOptions(understanding);

      for (const opt of options) {
        expect(['official_reference', 'ai_recommendation', 'verified_live_provider', 'cached_provider']).toContain(
          opt.sourceType,
        );
        expect(opt.confidence).toBeGreaterThanOrEqual(0.7);
        expect(opt.confidence).toBeLessThanOrEqual(0.95);
      }
    });
  });

  // ==========================================
  // 7. Support Message Generator
  // ==========================================
  describe('Support Message Drafting Service', () => {
    it('should draft structured airline customer relations message with attachments list', async () => {
      const msg = await supportMessageService.draftMessage({
        category: 'flight',
        recipientType: 'airline',
        passengerName: 'Jane Doe',
        flightNumber: 'NH880',
        bookingReference: 'ABC123',
        details: 'Flight cancelled without advance notice',
      });

      expect(msg.recipientType).toBe('airline');
      expect(msg.subject).toContain('NH880');
      expect(msg.subject).toContain('ABC123');
      expect(msg.body).toContain('Jane Doe');
      expect(msg.suggestedAttachments.length).toBeGreaterThan(0);
    });

    it('should draft formal police loss statement', async () => {
      const msg = await supportMessageService.draftMessage({
        category: 'documents',
        recipientType: 'police',
        passengerName: 'John Smith',
        details: 'Backpack containing US passport was stolen at train station',
      });

      expect(msg.recipientType).toBe('police');
      expect(msg.channel).toBe('in_person_script');
      expect(msg.body).toContain('STATEMENT OF LOSS');
    });
  });

  // ==========================================
  // 8. Multi-Agent Coordination
  // ==========================================
  describe('Multi-Agent Specialist Coordination', () => {
    it('should coordinate Disruption Agent when flight code is detected', async () => {
      const understanding = await problemUnderstandingService.understand({
        userId: 'user-coord-1',
        description: 'Flight NH880 cancelled, need help',
      });

      const specialists = await problemOrchestratorService.coordinateSpecialists(understanding, {
        flightNumber: 'NH880',
      });

      expect(specialists['disruption_agent']).toBeDefined();
      expect(specialists['disruption_agent'].status).toBe('success');
      expect(specialists['disruption_agent'].sources.length).toBeGreaterThan(0);
    });

    it('should coordinate Disruption Agent when flight code is extracted from bookingReferences', async () => {
      const understanding = await problemUnderstandingService.understand({
        userId: 'user-coord-ref',
        description: 'Flight cancelled, need help',
      });

      const specialists = await problemOrchestratorService.coordinateSpecialists(understanding, {
        bookingReferences: ['NH880', 'CONF-12345'],
      });

      expect(specialists['disruption_agent']).toBeDefined();
      expect(specialists['disruption_agent'].status).toBe('success');
      expect(specialists['disruption_agent'].data?.flight).toBeDefined();
    });

    it('should skip Disruption Agent gracefully when flight and route are omitted', async () => {
      const understanding = await problemUnderstandingService.understand({
        userId: 'user-coord-skipped',
        description: 'Flight cancelled',
      });

      const specialists = await problemOrchestratorService.coordinateSpecialists(understanding, {});

      expect(specialists['disruption_agent']).toBeDefined();
      expect(specialists['disruption_agent'].status).toBe('skipped');
      expect(specialists['disruption_agent'].summary).toContain('missing required flight number');
    });

    it('should coordinate Safety Agent emergency contacts on safety emergency', async () => {
      const understanding = await problemUnderstandingService.understand({
        userId: 'user-coord-2',
        description: 'Need police and medical assistance in Tokyo Japan',
      });

      const specialists = await problemOrchestratorService.coordinateSpecialists(understanding, {
        userLocation: 'Tokyo, Japan',
      });

      expect(specialists['safety_agent']).toBeDefined();
      expect(specialists['safety_agent'].status).toBe('success');
      expect(specialists['safety_agent'].data?.contacts).toBeDefined();
    });

    it('should coordinate Translator Agent for language barrier', async () => {
      const understanding = await problemUnderstandingService.understand({
        userId: 'user-coord-3',
        description: 'I cannot communicate with Japanese police due to language barrier',
      });

      const specialists = await problemOrchestratorService.coordinateSpecialists(understanding, {
        targetLanguage: 'JA',
      });

      expect(specialists['translator_agent']).toBeDefined();
      expect(specialists['translator_agent'].status).toBe('success');
      expect(specialists['translator_agent'].data?.translation).toBeDefined();
    });
  });

  // ==========================================
  // 9. Full Problem Case Lifecycle & Idempotency
  // ==========================================
  describe('Problem Case Lifecycle & Idempotent Actions', () => {
    it('should support full lifecycle: CREATE -> CONTINUE -> CONFIRM_ACTION -> CLOSE', async () => {
      const userId = 'user-lifecycle-test';

      // 1. Create case
      const created = await problemCaseService.createCase({
        userId,
        description: 'Flight AI101 is delayed and my hotel reservation in London might be released',
      });

      expect(created.problemCase.problemId).toBeDefined();
      expect(['OPEN', 'WAITING_FOR_USER', 'ACTION_REQUIRED']).toContain(created.problemCase.status);

      const problemId = created.problemCase.problemId;

      // 2. Query case
      const retrieved = await problemCaseService.getCase(problemId, userId);
      expect(retrieved?.problemId).toBe(problemId);

      // 3. Continue case
      const continued = await problemCaseService.continueCase({
        problemId,
        userId,
        additionalInformation: 'The hotel confirmed they will hold my room until 11 PM',
        selectedOptionId: 'opt-flight-rebook',
      });
      expect(continued.selectedOptionId).toBe('opt-flight-rebook');

      // 4. Confirm action with Idempotency Key
      const idempotencyKey = `IDEMP-${Date.now()}`;
      const actionRes1 = await problemCaseService.confirmAction({
        problemId,
        userId,
        optionId: 'opt-flight-rebook',
        actionName: 'request_airline_rebooking',
        idempotencyKey,
      });

      expect(actionRes1.success).toBe(true);
      expect(actionRes1.isDuplicate).toBe(false);
      expect(actionRes1.actionStatus).toBe('CONFIRMED');
      expect(actionRes1.executionStatus).toBe('EXECUTION_PENDING');
      expect(actionRes1.providerExecutionIntegrated).toBe(false);
      expect(actionRes1.problemCase.status).toBe('WAITING_FOR_PROVIDER');

      // Duplicate call with same idempotency key should be detected safely
      const actionRes2 = await problemCaseService.confirmAction({
        problemId,
        userId,
        optionId: 'opt-flight-rebook',
        actionName: 'request_airline_rebooking',
        idempotencyKey,
      });
      expect(actionRes2.isDuplicate).toBe(true);
      expect(actionRes2.executionStatus).toBe('EXECUTION_PENDING');

      // 5. Close case
      const closed = await problemCaseService.closeCase(problemId, userId);
      expect(closed).toBe(true);

      const afterClose = await problemCaseService.getCase(problemId, userId);
      expect(afterClose?.status).toBe('CLOSED');
      expect(afterClose?.closedAt).toBeDefined();

      // 6. Reopen case
      const reopened = await problemCaseService.reopenCase({
        problemId,
        userId,
        reason: 'Provider rebooking needs revision',
      });
      expect(reopened.status).toBe('IN_PROGRESS');
      expect(reopened.closedAt).toBeUndefined();

      // Verify REOPENED event exists in timeline
      const timeline = await problemCaseService.getTimeline(problemId, userId);
      expect(timeline.some(e => e.eventType === 'REOPENED')).toBe(true);
    });

    it('should reject invalid option IDs and template placeholders', async () => {
      const userId = 'user-opt-validator';
      const created = await problemCaseService.createCase({
        userId,
        description: 'Flight cancelled from Tokyo to Osaka',
      });

      const problemId = created.problemCase.problemId;

      // Reject placeholder {{optionId}}
      await expect(
        problemCaseService.continueCase({
          problemId,
          userId,
          additionalInformation: 'Selecting option',
          selectedOptionId: '{{optionId}}',
        }),
      ).rejects.toThrow(InvalidOptionIdError);

      // Reject non-existent option ID
      await expect(
        problemCaseService.continueCase({
          problemId,
          userId,
          additionalInformation: 'Selecting option',
          selectedOptionId: 'opt-nonexistent-12345',
        }),
      ).rejects.toThrow(InvalidOptionIdError);

      // Reject placeholder in confirmAction
      await expect(
        problemCaseService.confirmAction({
          problemId,
          userId,
          optionId: '{{optionId}}',
          actionName: 'test_action',
          idempotencyKey: 'idemp-1',
        }),
      ).rejects.toThrow(InvalidOptionIdError);
    });

    it('should reject invalid state transitions on closed cases', async () => {
      const userId = 'user-transition-test';
      const created = await problemCaseService.createCase({
        userId,
        description: 'Baggage delayed at airport',
      });

      const problemId = created.problemCase.problemId;
      await problemCaseService.closeCase(problemId, userId);

      // Escalating a CLOSED case without reopening must throw InvalidStateTransitionError
      await expect(
        problemEscalationService.escalateCase({
          problemId,
          userId,
          reason: 'Attempting to escalate a closed case',
        }),
      ).rejects.toThrow(InvalidStateTransitionError);

      // Continuing a CLOSED case without reopening must throw InvalidStateTransitionError
      await expect(
        problemCaseService.continueCase({
          problemId,
          userId,
          additionalInformation: 'Additional notes on closed case',
        }),
      ).rejects.toThrow(InvalidStateTransitionError);
    });

    it('should support case escalation to crisis desk', async () => {
      const userId = 'user-escalate-test';
      const created = await problemCaseService.createCase({
        userId,
        description: 'Stranded at foreign airport with invalid visa and expired card',
      });

      const escalation = await problemEscalationService.escalateCase({
        problemId: created.problemCase.problemId,
        userId,
        reason: 'Traveler stranded internationally with multiple compounding crises',
        contactPreference: 'chat',
      });

      expect(escalation.status).toBe('ESCALATED');
      expect(escalation.escalationStatus).toBe('RECORDED');
      expect(escalation.supportIntegrationStatus).toBe('NOT_INTEGRATED');
      expect(escalation.notificationStatus).toBe('LOGGED_INTERNALLY');
      expect(escalation.emergencyNotice).toBeDefined();

      const afterEscalate = await problemCaseService.getCase(created.problemCase.problemId, userId);
      expect(afterEscalate?.status).toBe('ESCALATED');
      expect(afterEscalate?.urgency).toBe('CRITICAL');
    });

    it('should prevent cross-user case access', async () => {
      const userA = 'user-alice';
      const userB = 'user-bob';

      const created = await problemCaseService.createCase({
        userId: userA,
        description: 'Alice lost luggage',
      });

      // User B tries to view Alice's case
      const forbidden = await problemCaseService.getCase(created.problemCase.problemId, userB);
      expect(forbidden).toBeNull();

      // User B tries to close Alice's case
      const closedForbidden = await problemCaseService.closeCase(
        created.problemCase.problemId,
        userB,
      );
      expect(closedForbidden).toBe(false);
    });
  });

  // ==========================================
  // 10. AbstractBaseAgent Execution Integration
  // ==========================================
  describe('ProblemSolverAgent AbstractBaseAgent Execution', () => {
    it('should execute through LangGraph TravelState and return SUCCESS AgentResponse', async () => {
      const agent = new ProblemSolverAgent();
      const state = createInitialState(
        'user-agent-exec',
        'sess-agent-exec',
        'My flight NH880 is cancelled and I have a connecting flight to Osaka tonight',
        {},
        { destination: 'Tokyo, Japan', flightNumber: 'NH880' },
      );

      const response = await agent.execute(state);
      expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
      expect(response.agentName).toBe('problem_solver_agent');
      expect(response.result).toBeDefined();
      expect(response.confidence).toBeGreaterThan(0.6);
      expect(response.sources.length).toBeGreaterThan(0);

      const result = response.result as {
        category: string;
        urgency: string;
        resolutionOptions: unknown[];
        requiresUserAction: boolean;
      };
      expect(result.category).toBeDefined();
      expect(result.urgency).toBeDefined();
      expect(result.resolutionOptions.length).toBeGreaterThan(0);
      expect(result.requiresUserAction).toBe(true);
    });
  });

  // ==========================================
  // 11. Postman Retest Regressions: Severity, Emergency Contacts & Escalation Semantics
  // ==========================================
  describe('Postman Retest Regressions & Data Integrity', () => {
    describe('1. Accommodation Severity Regression', () => {
      it('should evaluate critical accommodation emergency as CRITICAL', async () => {
        const desc =
          'Hotel reservation missing. 11:30 PM arrival. No alternative room. No safe place to stay. Cannot afford another hotel.';
        const understanding = await problemUnderstandingService.understand({
          userId: 'test-critical-user',
          description: desc,
        });

        expect(understanding.urgency).toBe('CRITICAL');
        expect(understanding.severity).toBe('critical');
        expect(understanding.severityScore).toBeGreaterThanOrEqual(85);
      });

      it('should evaluate minor room discrepancy with confirmed alternative room as LOW or MODERATE, not CRITICAL', async () => {
        const desc =
          'Minor room-category discrepancy. Hotel has provided a confirmed alternative room for tonight. Safe accommodation is available.';
        const understanding = await problemUnderstandingService.understand({
          userId: 'test-lowrisk-user',
          description: desc,
        });

        expect(['LOW', 'MODERATE']).toContain(understanding.urgency);
        expect(['minor', 'moderate']).toContain(understanding.severity);
        expect(understanding.urgency).not.toBe('CRITICAL');
        expect(understanding.severity).not.toBe('critical');
        expect(understanding.severityScore).toBeLessThan(70);
      });

      it('should NOT evaluate missing reservation alone as CRITICAL when daytime without stranded indicators', async () => {
        const desc = 'Arrived at hotel reception and reservation not found in system.';
        const understanding = await problemUnderstandingService.understand({
          userId: 'test-highrisk-user',
          description: desc,
        });

        expect(understanding.urgency).toBe('HIGH');
        expect(understanding.severity).toBe('major');
        expect(understanding.urgency).not.toBe('CRITICAL');
        expect(understanding.severity).not.toBe('critical');
      });
    });

    describe('2. Emergency Contacts Consistency & Location Normalization', () => {
      it('should normalize Tokyo and Tokyo, Japan to the identical official contacts', async () => {
        const resCityOnly = await emergencyContactsService.getContactsForDestination('Tokyo');
        const resCityCountry = await emergencyContactsService.getContactsForDestination('Tokyo, Japan');
        const resCountryOnly = await emergencyContactsService.getContactsForDestination('Japan');

        expect(resCityOnly.contacts.length).toBe(4);
        expect(resCityCountry.contacts.length).toBe(4);
        expect(resCountryOnly.contacts.length).toBe(4);

        // Verify identical phone numbers
        const numbersCityOnly = resCityOnly.contacts.map(c => c.number).sort();
        const numbersCityCountry = resCityCountry.contacts.map(c => c.number).sort();
        const numbersCountryOnly = resCountryOnly.contacts.map(c => c.number).sort();

        expect(numbersCityOnly).toEqual(numbersCityCountry);
        expect(numbersCityCountry).toEqual(numbersCountryOnly);

        // Verify official types
        const types = resCityOnly.contacts.map(c => c.type);
        expect(types).toContain('police');
        expect(types).toContain('ambulance');
        expect(types).toContain('fire');
        expect(types).toContain('tourist_assistance');

        // Check specific numbers: Police 110, Ambulance/Fire 119, JNTO 050-3816-2787
        const police = resCityOnly.contacts.find(c => c.type === 'police');
        expect(police?.number).toBe('110');
        const ambulance = resCityOnly.contacts.find(c => c.type === 'ambulance');
        expect(ambulance?.number).toBe('119');
        const tourist = resCityOnly.contacts.find(c => c.type === 'tourist_assistance');
        expect(tourist?.number).toBe('050-3816-2787');
      });

      it('should return empty contacts and generic advice for unindexed country', async () => {
        const res = await emergencyContactsService.getContactsForDestination('NonExistentLand');
        expect(res.contacts.length).toBe(0);
        expect(res.immediateActionNotice).toContain('telecommunication emergency notices');
      });
    });

    describe('3. Localized Emergency Guidance', () => {
      it('should distinguish Japan Police 110 from Ambulance/Fire 119 and mention JNTO', () => {
        const guidance = getLocalizedEmergencyGuidance('Tokyo, Japan');
        expect(guidance.country).toBe('Japan');
        expect(guidance.emergencyNotice).toContain('110 for Police');
        expect(guidance.emergencyNotice).toContain('119 for Ambulance or Fire');
        expect(guidance.emergencyNotice).toContain('050-3816-2787');
      });

      it('should distinguish United States 911 from 311 municipal services', () => {
        const guidance = getLocalizedEmergencyGuidance('New York, USA');
        expect(guidance.country).toBe('United States');
        expect(guidance.emergencyNotice).toContain('911');
        expect(guidance.emergencyNotice).toContain('311');
      });

      it('should advise local signage and 112 when country is undetermined', () => {
        const guidance = getLocalizedEmergencyGuidance('Somewhere in the jungle');
        expect(guidance.country).toBeNull();
        expect(guidance.emergencyNotice).toContain('Destination country undetermined');
        expect(guidance.emergencyNotice).toContain('112');
      });
    });

    describe('4. Escalation Queue Semantics', () => {
      it('should return honest unassigned queue status and not claim an internal queue', async () => {
        const userId = 'user-queue-honest-test';
        const created = await problemCaseService.createCase({
          userId,
          description: 'Emergency passport lost at Tokyo Narita airport tonight',
          userLocation: 'Tokyo, Japan',
        });

        const escalation = await problemEscalationService.escalateCase({
          problemId: created.problemCase.problemId,
          userId,
          reason: 'Passport loss before international flight',
        });

        expect(escalation.status).toBe('ESCALATED');
        expect(escalation.escalationStatus).toBe('RECORDED');
        expect(escalation.supportIntegrationStatus).toBe('NOT_INTEGRATED');
        expect(escalation.notificationStatus).toBe('LOGGED_INTERNALLY');
        expect(escalation.assignedQueue).toBeNull();
        expect(escalation.queueStatus).toBe('UNASSIGNED_EVENT_RECORDED');
        expect(escalation.emergencyNotice).toContain('110');
      });
    });

    describe('5. Context-Aware Summaries & Immediate Actions (6 Scenarios)', () => {
      it('Scenario 1: Room category discrepancy with confirmed alternative room', async () => {
        const desc =
          'I noticed a minor discrepancy in my hotel room category, but the hotel has provided a confirmed alternative room for tonight.';
        const result = await problemUnderstandingService.understand({
          userId: 'user-scen-1',
          description: desc,
        });

        expect(result.category).toBe('accommodation');
        expect(result.subtype).toBe('incorrect_room_category');
        expect(result.urgency).toBe('LOW');
        expect(result.severity).toBe('minor');
        expect(result.userImpact).toBe(
          'Your hotel provided an alternative room, but its category differs from the original booking. Verify that the replacement meets your requirements.',
        );
        expect(result.immediateActions).toContain(
          'Verify that the alternative room matches the agreed category, capacity, and essential amenities.',
        );
        expect(result.immediateActions).toContain(
          'Confirm that no unexpected additional charges have been applied.',
        );
        expect(result.immediateActions).toContain(
          'Keep written confirmation of the room change.',
        );
        expect(result.immediateActions).toContain(
          'Contact the original booking provider if the replacement does not meet the agreed reservation terms.',
        );

        // Negative assertions: must NOT contain irrelevant actions
        const actionsStr = result.immediateActions.join(' ');
        expect(actionsStr).not.toContain('overbooking');
        expect(actionsStr).not.toContain('Do not leave reception');
      });

      it('Scenario 2: Room category discrepancy without an alternative', async () => {
        const desc =
          'The hotel assigned me a standard room instead of the executive suite I booked, with no alternative room available.';
        const result = await problemUnderstandingService.understand({
          userId: 'user-scen-2',
          description: desc,
        });

        expect(result.category).toBe('accommodation');
        expect(result.subtype).toBe('incorrect_room_category');
        expect(result.urgency).toBe('MODERATE');
        expect(result.severity).toBe('moderate');
        expect(result.userImpact).toBe(
          'Your assigned room category differs from your confirmed reservation. Request immediate room adjustment or category downgrade compensation.',
        );
        expect(result.immediateActions).toContain(
          'Present your original booking confirmation showing the booked room category and amenities to the front desk.',
        );
        expect(result.immediateActions).toContain(
          'Request immediate reassignment to your booked category or written confirmation of the category discrepancy.',
        );
      });

      it('Scenario 3: Missing reservation with safe alternative accommodation', async () => {
        const desc =
          'Hotel has no record of my reservation, but safe alternative accommodation is secured down the street.';
        const result = await problemUnderstandingService.understand({
          userId: 'user-scen-3',
          description: desc,
        });

        expect(result.category).toBe('accommodation');
        expect(result.subtype).toBe('hotel_reservation_not_found');
        expect(['LOW', 'MODERATE']).toContain(result.urgency);
        expect(['minor', 'moderate']).toContain(result.severity);
        expect(result.userImpact).toBe(
          'Your hotel cannot locate your reservation, but safe alternative accommodation is secured.',
        );
        expect(result.immediateActions).toContain(
          'Proceed to your confirmed alternative lodging to ensure safe check-in.',
        );
        expect(result.immediateActions).toContain(
          'Secure written confirmation that the original property could not locate your booking reference.',
        );
      });

      it('Scenario 4: Missing reservation without safe accommodation', async () => {
        const desc =
          'Hotel reservation missing upon arrival at 11:30 PM. No alternative room available, no safe place to stay, and I cannot afford another hotel.';
        const result = await problemUnderstandingService.understand({
          userId: 'user-scen-4',
          description: desc,
        });

        expect(result.category).toBe('accommodation');
        expect(result.subtype).toBe('hotel_reservation_not_found');
        expect(result.urgency).toBe('CRITICAL');
        expect(result.severity).toBe('critical');
        expect(result.userImpact).toBe(
          'Your hotel cannot locate your confirmed reservation, and you may be left without accommodation.',
        );
        expect(result.immediateActions).toContain(
          'Request a written statement from the property stating that the reservation could not be honored.',
        );
        expect(result.immediateActions).toContain(
          'Remain in the hotel lobby while booking an immediate same-day fallback room or contacting emergency support.',
        );
      });

      it('Scenario 5: Hotel overbooking with confirmed relocation', async () => {
        const desc =
          'The hotel is overbooked, but hotel-funded relocation offered to a sister property nearby with transportation.';
        const result = await problemUnderstandingService.understand({
          userId: 'user-scen-5',
          description: desc,
        });

        expect(result.category).toBe('accommodation');
        expect(result.subtype).toBe('accommodation_overbooking');
        expect(result.urgency).toBe('MODERATE');
        expect(result.severity).toBe('moderate');
        expect(result.userImpact).toBe(
          "The hotel has offered relocation. Confirm the replacement property's location, room category, and any additional costs.",
        );
        expect(result.immediateActions).toContain(
          "Confirm the replacement property's name, exact location, room category, and transportation arrangements provided by the hotel.",
        );
        expect(result.immediateActions).toContain(
          'Obtain written confirmation that the host hotel covers all relocation room costs and transportation.',
        );
      });

      it('Scenario 6: Hotel overbooking without relocation', async () => {
        const desc =
          'The hotel says they are completely overbooked and cannot accommodate me, with no relocation offered and no other room.';
        const result = await problemUnderstandingService.understand({
          userId: 'user-scen-6',
          description: desc,
        });

        expect(result.category).toBe('accommodation');
        expect(result.subtype).toBe('accommodation_overbooking');
        expect(result.urgency).toBe('HIGH');
        expect(result.severity).toBe('major');
        expect(result.userImpact).toBe(
          'The hotel is overbooked and unable to honor your reservation tonight without immediate alternative lodging.',
        );
        expect(result.immediateActions).toContain(
          'Demand that the property arrange and fund equivalent alternative accommodation and taxi transfer under hospitality industry standards.',
        );
        expect(result.immediateActions).toContain(
          'Request a written statement from hotel management confirming that the property is overbooked and unable to accommodate you.',
        );
      });
    });

    describe('6. Groq-Only Inference Resiliency & Gemini Zero-Invocation Guardrail', () => {
      it('should gracefully fall back to deterministic classification during Groq failure without invoking Gemini', async () => {
        const geminiSpy = vi.spyOn(geminiClient, 'generateText');
        const groqSpy = vi.spyOn(groqClient, 'generateText').mockRejectedValue(new Error('500 Internal Server Error'));

        const res = await problemClassifierService.classifyWithAiEnrichment(
          'My luggage never arrived at the carousel after flight',
        );

        expect(res.category).toBe('baggage');
        expect(res.subtype).toBe('lost_baggage');
        expect(res.confidence).toBeGreaterThanOrEqual(0.65);
        expect(geminiSpy).not.toHaveBeenCalled();

        geminiSpy.mockRestore();
        groqSpy.mockRestore();
      });

      it('should gracefully fall back to deterministic classification during Groq 429 rate limit without invoking Gemini', async () => {
        const geminiSpy = vi.spyOn(geminiClient, 'generateText');
        const groqRateSpy = vi.spyOn(groqClient, 'isRateLimited').mockReturnValue(true);

        const res = await problemClassifierService.classifyWithAiEnrichment(
          'Reservation not found at hotel front desk',
        );

        expect(res.category).toBe('accommodation');
        expect(res.subtype).toBe('hotel_reservation_not_found');
        expect(geminiSpy).not.toHaveBeenCalled();

        geminiSpy.mockRestore();
        groqRateSpy.mockRestore();
      });

      it('should fall back to professional template during Groq support message failure without invoking Gemini', async () => {
        const geminiSpy = vi.spyOn(geminiClient, 'generateText');
        const groqSpy = vi.spyOn(groqClient, 'generateText').mockRejectedValue(new Error('Groq unavailable'));

        const msg = await supportMessageService.draftMessage({
          category: 'flight',
          recipientType: 'airline',
          passengerName: 'Jane Doe',
          flightNumber: 'NH880',
          bookingReference: 'ABC123',
          details: 'Cancelled connection',
          useAi: true,
        });

        expect(msg.recipientType).toBe('airline');
        expect(msg.subject).toContain('NH880');
        expect(msg.subject).toContain('Jane Doe');
        expect(msg.body).toContain('Cancelled connection');
        expect(msg.suggestedAttachments.length).toBeGreaterThan(0);
        expect(geminiSpy).not.toHaveBeenCalled();

        geminiSpy.mockRestore();
        groqSpy.mockRestore();
      });

      it('should fall back to professional template during Groq 429 rate limit without invoking Gemini', async () => {
        const geminiSpy = vi.spyOn(geminiClient, 'generateText');
        const groqRateSpy = vi.spyOn(groqClient, 'isRateLimited').mockReturnValue(true);

        const msg = await supportMessageService.draftMessage({
          category: 'accommodation',
          recipientType: 'hotel',
          passengerName: 'John Smith',
          hotelName: 'Grand Hotel',
          bookingReference: 'HTL999',
          details: 'Discrepancy in room type',
          useAi: true,
        });

        expect(msg.recipientType).toBe('hotel');
        expect(msg.subject).toContain('HTL999');
        expect(msg.body).toContain('John Smith');
        expect(geminiSpy).not.toHaveBeenCalled();

        geminiSpy.mockRestore();
        groqRateSpy.mockRestore();
      });

      it('should execute full problem understanding during Groq 429 rate limit without invoking Gemini', async () => {
        const geminiSpy = vi.spyOn(geminiClient, 'generateText');
        const groqRateSpy = vi.spyOn(groqClient, 'isRateLimited').mockReturnValue(true);

        const understanding = await problemUnderstandingService.understand({
          userId: 'user-groq-429-test',
          description:
            'I noticed a minor discrepancy in my hotel room category, but the hotel has provided a confirmed alternative room for tonight.',
        });

        expect(understanding.category).toBe('accommodation');
        expect(understanding.subtype).toBe('incorrect_room_category');
        expect(understanding.urgency).toBe('LOW');
        expect(understanding.userImpact).toContain('alternative room');
        expect(understanding.immediateActions.length).toBeGreaterThan(0);
        expect(geminiSpy).not.toHaveBeenCalled();

        geminiSpy.mockRestore();
        groqRateSpy.mockRestore();
      });
    });
  });
});
