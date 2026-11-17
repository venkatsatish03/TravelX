import { describe, it, expect, beforeEach } from 'vitest';
import { RsiEvaluator, DomainValidator } from '../../src/runtime/rsi/rsi-evaluator.js';
import { RsiRefiner } from '../../src/runtime/rsi/rsi-refiner.js';
import { RsiLoopController } from '../../src/runtime/rsi/rsi-loop.js';
import { GeminiProvider } from '../../src/config/gemini.js';
import { BaseAgentState } from '../../src/runtime/langgraph/state.js';
import { repositoryContainer } from '../../src/data/container/container.js';
import { AgentRequest } from '../../src/shared/contracts/agent-request.schema.js';

describe('Shared Recursive Self Improvement (RSI) Framework', () => {
  beforeEach(async () => {
    repositoryContainer.resetAll();
  });

  const mockRequest: AgentRequest = {
    requestId: '11111111-1111-4111-8111-111111111111',
    userId: 'usr_test_nizampet_01',
    agent: 'itinerary_agent',
    userMessage: 'Plan visa interview trip',
    authenticatedUserContext: {
      userId: 'usr_test_nizampet_01',
      email: 'test@example.com',
      role: 'TRAVELER',
      consentedScopes: [],
      timezone: 'UTC',
      preferredCurrency: 'INR'
    },
    relevantTripContext: {
      party: { adults: 1, children: 0, elderly: 0 },
      constraints: {
        currency: 'INR',
        dietaryRestrictions: [],
        mobilityNeeds: [],
        preferredTransitModes: [],
        avoidTransitModes: []
      },
      eventCriticality: {
        eventType: 'VISA_INTERVIEW',
        minimumArrivalBufferMinutes: 120,
        priorDayArrivalRecommended: false
      }
    },
    explicitActionApprovals: [],
    metadata: {}
  };

  it('detects deterministic constraint violations via DomainValidator', async () => {
    const mockProvider = new GeminiProvider();
    const evaluator = new RsiEvaluator(mockProvider, 0.85);

    const testValidator: DomainValidator<{ arrivalBuffer: number }> = {
      validatorName: 'BufferValidator',
      async validate(candidate) {
        if (candidate.arrivalBuffer < 120) {
          return [
            {
              category: 'CONSTRAINT',
              description: 'Arrival buffer is less than required 120 minutes for visa interview',
              fieldPath: 'arrivalBuffer',
              severity: 'BLOCKING'
            }
          ];
        }
        return [];
      }
    };

    const flawedCandidate = { arrivalBuffer: 45 };
    const evaluation = await evaluator.evaluate('itinerary_agent', flawedCandidate, mockRequest, [testValidator]);

    expect(evaluation.converged).toBe(false);
    expect(evaluation.qualityScore).toBeLessThan(0.6);
    expect(evaluation.deficiencies.length).toBeGreaterThan(0);
    expect(evaluation.deficiencies[0]?.severity).toBe('BLOCKING');
    expect(evaluation.refinementDirectives[0]).toContain('Arrival buffer');
  });

  it('formats refinement instructions clearly using RsiRefiner', () => {
    const payload = RsiRefiner.buildRefinementInstructions(
      1,
      ['Ensure 120-minute arrival buffer at US Consulate Anna Salai'],
      [
        {
          category: 'CONSTRAINT',
          description: 'Buffer was 45 mins',
          fieldPath: 'routeLegs[0].buffer',
          severity: 'BLOCKING'
        }
      ]
    );

    expect(payload.iteration).toBe(1);
    expect(payload.formattedInstructions).toContain('RECURSIVE REFINEMENT INSTRUCTIONS (Iteration 1)');
    expect(payload.formattedInstructions).toContain('Ensure 120-minute arrival buffer');
  });

  it('enforces maximum iteration limit in RsiLoopController', async () => {
    const mockProvider = new GeminiProvider();
    const evaluator = new RsiEvaluator(mockProvider, 0.95);
    const controller = new RsiLoopController(evaluator);

    const failingValidator: DomainValidator<Record<string, unknown>> = {
      validatorName: 'AlwaysFailValidator',
      async validate() {
        return [
          {
            category: 'LOGICAL',
            description: 'Simulated logical flaw',
            fieldPath: 'schedule',
            severity: 'BLOCKING'
          }
        ];
      }
    };

    const initialState: BaseAgentState = {
      request: mockRequest,
      threadId: 'test_thread',
      iterationCount: 2,
      maxIterations: 3,
      qualityScore: 0.5,
      priorScore: 0.5,
      deficiencies: [],
      refinementDirectives: [],
      degradationDetected: false,
      isTerminated: false,
      rsiDecision: 'TERMINATE_SUCCESS',
      candidateResult: { data: 'flawed' },
      bestCandidateResult: { data: 'initial_best' },
      naturalLanguageResponse: '',
      warnings: [],
      sources: [],
      finalResponse: null,
      error: null
    };

    const result = await controller.evaluateIteration('itinerary_agent', initialState, [failingValidator]);
    expect(result.decision).toBe('TERMINATE_MAX_ITERATIONS');
    expect(result.nextState.isTerminated).toBe(true);
    expect(result.nextState.iterationCount).toBe(3);
  });

  it('detects degradation and halts loop when score decreases', async () => {
    const mockProvider = new GeminiProvider();
    const evaluator = new RsiEvaluator(mockProvider, 0.9);
    const controller = new RsiLoopController(evaluator);

    const severeValidator: DomainValidator<Record<string, unknown>> = {
      validatorName: 'SevereValidator',
      async validate() {
        return [
          { category: 'FACTUAL', description: 'Major error', fieldPath: 'root', severity: 'BLOCKING' },
          { category: 'LOGICAL', description: 'Major error 2', fieldPath: 'root', severity: 'BLOCKING' }
        ];
      }
    };

    const initialState: BaseAgentState = {
      request: mockRequest,
      threadId: 'test_thread',
      iterationCount: 1,
      maxIterations: 3,
      qualityScore: 0.85,
      priorScore: 0.85,
      deficiencies: [],
      refinementDirectives: [],
      degradationDetected: false,
      isTerminated: false,
      rsiDecision: 'TERMINATE_SUCCESS',
      candidateResult: { data: 'degraded' },
      bestCandidateResult: { data: 'iteration1_best' },
      naturalLanguageResponse: '',
      warnings: [],
      sources: [],
      finalResponse: null,
      error: null
    };

    const result = await controller.evaluateIteration('itinerary_agent', initialState, [severeValidator]);
    expect(result.decision).toBe('TERMINATE_DEGRADATION');
    expect(result.nextState.degradationDetected).toBe(true);
    expect(result.nextState.isTerminated).toBe(true);
  });
});
