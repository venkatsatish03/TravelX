import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import '../../src/agents/index.js';
import { AgentExecutionStatus, AgentName, TravelIntent } from '../../src/config/constants.js';
import { orchestratorGraph } from '../../src/orchestration/graph.js';
import { intentRouter } from '../../src/orchestration/intent-router.js';
import { AbstractBaseAgent, AgentRegistry } from '../../src/orchestration/registry.js';
import { AgentResponse } from '../../src/orchestration/schemas.js';
import { createInitialState, TravelState } from '../../src/orchestration/state.js';
import { TravelSupervisor } from '../../src/orchestration/supervisor.js';

describe('Multi-Agent Coordinated Disruption Scenario (Requirement 6)', () => {
  const query =
    'My flight has been cancelled due to bad weather. I am travelling alone and need to reach my destination tomorrow. Help me find a safe alternative.';

  it('should classify the crisis query into coordinated multi-agent disruption intent', () => {
    const decision = intentRouter.routeDeterministic(query);

    expect(decision.executionMode).toBe('multi');
    expect(decision.intent).toBe(TravelIntent.COMPLEX_TRAVEL_DISRUPTION);
    expect(decision.requiresMultiAgent).toBe(true);

    // Verify all 4 required agents are targeted
    expect(decision.selectedAgents).toEqual([
      AgentName.DISRUPTION,
      AgentName.PROBLEM_SOLVER,
      AgentName.SAFETY,
      AgentName.PERSONALIZATION,
    ]);
  });

  it('should execute through the LangGraph workflow without fabricating real transport availability', async () => {
    const initialState = createInitialState(
      'solo_traveler_101',
      'sess_crisis_001',
      query,
      {
        travelerType: 'solo',
        preferredLanguage: 'en',
      },
      {
        destination: 'Frankfurt',
        originalFlight: 'LH450',
      },
    );

    const resultState = await orchestratorGraph.ainvoke(initialState);

    expect(resultState.executionMode).toBe('multi');
    expect(resultState.targetAgents).toEqual([
      AgentName.DISRUPTION,
      AgentName.PROBLEM_SOLVER,
      AgentName.SAFETY,
      AgentName.PERSONALIZATION,
    ]);
    expect(resultState.executedAgents).toEqual([
      AgentName.DISRUPTION,
      AgentName.PROBLEM_SOLVER,
      AgentName.SAFETY,
      AgentName.PERSONALIZATION,
    ]);

    // System invokes implemented Safety Agent and Disruption Agent while remaining scaffolds report not_implemented
    expect(resultState.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    expect(resultState.agentOutputs?.[AgentName.SAFETY]).toBeDefined();
    expect((resultState.agentOutputs?.[AgentName.SAFETY] as any).status).toBe(
      AgentExecutionStatus.SUCCESS,
    );
    expect((resultState.agentOutputs?.[AgentName.DISRUPTION] as any).status).toBe(
      AgentExecutionStatus.SUCCESS,
    );
    expect(resultState.finalResponse).toContain('[Safety Agent]');
  });

  it('should coordinate sequential pipeline using controlled test doubles without fabricating real data', async () => {
    const executionOrder: string[] = [];

    // Controlled double 1: Disruption Agent identifies disruption
    class MockDisruptionAgent extends AbstractBaseAgent {
      constructor() {
        super(
          AgentName.DISRUPTION,
          'Mock disruption identifier',
          ['disruption'],
          z.object({ query: z.string() }),
          z.object({}),
        );
      }
      async execute(_state: TravelState): Promise<AgentResponse> {
        executionOrder.push(AgentName.DISRUPTION);
        return this.createSuccessResponse(
          {
            disruptionType: 'flight_cancellation',
            reason: 'severe_weather',
            candidateTransportModes: ['train', 'next_day_flight'],
          },
          ['mock://airline-flight-status'],
        );
      }
    }

    // Controlled double 2: Problem Solver evaluates travel problem
    class MockProblemSolverAgent extends AbstractBaseAgent {
      constructor() {
        super(
          AgentName.PROBLEM_SOLVER,
          'Mock problem solver',
          ['problem_solving'],
          z.object({ query: z.string() }),
          z.object({}),
        );
      }
      async execute(state: TravelState): Promise<AgentResponse> {
        executionOrder.push(AgentName.PROBLEM_SOLVER);
        // Verify Disruption Agent output is accessible to Problem Solver
        const disruptionOutput = state.agentOutputs?.[AgentName.DISRUPTION] as AgentResponse;
        expect(disruptionOutput).toBeDefined();

        return this.createSuccessResponse(
          {
            evaluation: 'High urgency: stranded solo traveler must reach destination tomorrow.',
            recommendedAction: 'Prioritize high-speed rail alternative.',
          },
          ['mock://transit-authority'],
        );
      }
    }

    // Controlled double 3: Safety Agent checks relevant safety concerns
    class MockSafetyAgent extends AbstractBaseAgent {
      constructor() {
        super(
          AgentName.SAFETY,
          'Mock safety agent',
          ['safety'],
          z.object({ query: z.string() }),
          z.object({}),
        );
      }
      async execute(state: TravelState): Promise<AgentResponse> {
        executionOrder.push(AgentName.SAFETY);
        // Verify previous agent outputs
        expect(state.agentOutputs?.[AgentName.PROBLEM_SOLVER]).toBeDefined();

        return this.createSuccessResponse(
          {
            safetyAssessment:
              'Rail transit route is safe. Standard vigilance advised for solo night travel.',
            safetyScore: 92,
          },
          ['mock://safety-advisory-database'],
        );
      }
    }

    // Controlled double 4: Personalization Agent supplies traveler preferences
    class MockPersonalizationAgent extends AbstractBaseAgent {
      constructor() {
        super(
          AgentName.PERSONALIZATION,
          'Mock personalization agent',
          ['personalization'],
          z.object({ query: z.string() }),
          z.object({}),
        );
      }
      async execute(state: TravelState): Promise<AgentResponse> {
        executionOrder.push(AgentName.PERSONALIZATION);
        expect(state.agentOutputs?.[AgentName.SAFETY]).toBeDefined();

        return this.createSuccessResponse(
          {
            appliedPreferences: {
              travelerType: 'solo',
              seatPreference: 'window',
              budgetConstraint: 'flexible_emergency',
            },
          },
          ['mock://user-preference-store'],
        );
      }
    }

    // Set up controlled registry and supervisor
    const testRegistry = new AgentRegistry();
    testRegistry.register(new MockDisruptionAgent());
    testRegistry.register(new MockProblemSolverAgent());
    testRegistry.register(new MockSafetyAgent());
    testRegistry.register(new MockPersonalizationAgent());

    const supervisor = new TravelSupervisor(testRegistry);

    const state = createInitialState(
      'solo_traveler_101',
      'sess_crisis_001',
      query,
      { travelerType: 'solo' },
      { destination: 'Frankfurt' },
      null,
      [AgentName.DISRUPTION, AgentName.PROBLEM_SOLVER, AgentName.SAFETY, AgentName.PERSONALIZATION],
    );

    const executedOutputs: Record<string, AgentResponse> = {};
    for (const agentName of state.targetAgents) {
      const resp = await supervisor.executeAgent(agentName, {
        ...state,
        agentOutputs: executedOutputs,
      });
      executedOutputs[agentName] = resp;
    }

    // Verify exact coordination sequence
    expect(executionOrder).toEqual([
      AgentName.DISRUPTION,
      AgentName.PROBLEM_SOLVER,
      AgentName.SAFETY,
      AgentName.PERSONALIZATION,
    ]);

    expect(executedOutputs[AgentName.DISRUPTION].status).toBe(AgentExecutionStatus.SUCCESS);
    expect(executedOutputs[AgentName.PROBLEM_SOLVER].status).toBe(AgentExecutionStatus.SUCCESS);
    expect(executedOutputs[AgentName.SAFETY].status).toBe(AgentExecutionStatus.SUCCESS);
    expect(executedOutputs[AgentName.PERSONALIZATION].status).toBe(AgentExecutionStatus.SUCCESS);

    // Verify all responses cite their mock test sources without fabricated real data
    expect(executedOutputs[AgentName.DISRUPTION].sources).toContain('mock://airline-flight-status');
    expect(executedOutputs[AgentName.SAFETY].sources).toContain('mock://safety-advisory-database');
  });
});
