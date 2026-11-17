import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import '../../src/agents/index.js';
import { AgentExecutionStatus, AgentName } from '../../src/config/constants.js';
import { AgentNotFoundError } from '../../src/core/errors.js';
import { AbstractBaseAgent, AgentRegistry } from '../../src/orchestration/registry.js';
import { AgentResponse } from '../../src/orchestration/schemas.js';
import { createInitialState, TravelState } from '../../src/orchestration/state.js';
import { TravelSupervisor } from '../../src/orchestration/supervisor.js';

class SlowMockAgent extends AbstractBaseAgent {
  constructor() {
    super(
      'slow_agent',
      'Test agent that takes too long',
      ['test'],
      z.object({ query: z.string() }),
      z.object({}),
    );
  }

  async execute(_state: TravelState): Promise<AgentResponse> {
    await new Promise(resolve => setTimeout(resolve, 300));
    return this.createSuccessResponse({ result: 'done' });
  }
}

class FaultyMockAgent extends AbstractBaseAgent {
  constructor() {
    super(
      'faulty_agent',
      'Test agent that throws',
      ['test'],
      z.object({ query: z.string() }),
      z.object({}),
    );
  }

  async execute(_state: TravelState): Promise<AgentResponse> {
    throw new Error('Database crashed during agent execution');
  }
}

class BadOutputAgent extends AbstractBaseAgent {
  constructor() {
    super(
      'bad_output_agent',
      'Test agent that returns invalid response schema',
      ['test'],
      z.object({ query: z.string() }),
      z.object({}),
    );
  }

  async execute(_state: TravelState): Promise<AgentResponse> {
    // Missing required agentName, invalid confidence > 1
    return {
      status: 'invalid_status_enum',
      confidence: 500,
    } as unknown as AgentResponse;
  }
}

describe('TravelSupervisor', () => {
  it('should validate registered target agents and throw on unregistered', () => {
    const supervisor = new TravelSupervisor();
    expect(() => supervisor.validateTargetAgent(AgentName.SAFETY)).not.toThrow();
    expect(() => supervisor.validateTargetAgent('unknown_agent')).toThrow(AgentNotFoundError);
  });

  it('should execute registered scaffold agent and return NOT_IMPLEMENTED', async () => {
    class MockScaffoldAgent extends AbstractBaseAgent {
      constructor() {
        super('mock_scaffold', 'Test scaffold agent', ['test'], z.object({}), z.object({}));
      }
      async execute(_state: TravelState): Promise<AgentResponse> {
        return {
          agentName: this.agentName,
          status: AgentExecutionStatus.NOT_IMPLEMENTED,
          result: null,
          confidence: 0,
          sources: [],
          retrievedAt: new Date().toISOString(),
          warnings: [],
          error: 'Agent logic not yet implemented',
          requiresUserAction: false,
        };
      }
    }

    const customRegistry = new AgentRegistry();
    customRegistry.register(new MockScaffoldAgent());
    const supervisor = new TravelSupervisor(customRegistry);
    const state = createInitialState('u1', 's1', 'Test scaffold');
    const response = await supervisor.executeAgent('mock_scaffold', state);

    expect(response.agentName).toBe('mock_scaffold');
    expect(response.status).toBe(AgentExecutionStatus.NOT_IMPLEMENTED);
    expect(response.error).toBe('Agent logic not yet implemented');
  });

  it('should execute production voice agent and return SUCCESS', async () => {
    const supervisor = new TravelSupervisor();
    const state = createInitialState('u1', 's1', 'Start voice conversation');
    const response = await supervisor.executeAgent(AgentName.VOICE, state);

    expect(response.agentName).toBe(AgentName.VOICE);
    expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(response.result).toBeDefined();
  });

  it('should execute production personalization agent and return SUCCESS', async () => {
    const supervisor = new TravelSupervisor();
    const state = createInitialState('u1', 's1', 'Recommend boutique hotels');
    const response = await supervisor.executeAgent(AgentName.PERSONALIZATION, state);

    expect(response.agentName).toBe(AgentName.PERSONALIZATION);
    expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(response.result).toBeDefined();
  });

  it('should execute production problem solver agent and return SUCCESS', async () => {
    const supervisor = new TravelSupervisor();
    const state = createInitialState('u1', 's1', 'I lost my passport in Tokyo');
    const response = await supervisor.executeAgent(AgentName.PROBLEM_SOLVER, state);

    expect(response.agentName).toBe(AgentName.PROBLEM_SOLVER);
    expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(response.result).toBeDefined();
  });

  it('should execute production disruption agent and return SUCCESS', async () => {
    const supervisor = new TravelSupervisor();
    const state = createInitialState('u1', 's1', 'My flight NH880 was delayed');
    const response = await supervisor.executeAgent(AgentName.DISRUPTION, state);

    expect(response.agentName).toBe(AgentName.DISRUPTION);
    expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(response.result).toBeDefined();
  });

  it('should execute production translator agent and return SUCCESS', async () => {
    const supervisor = new TravelSupervisor();
    const state = createInitialState('u1', 's1', 'Where is the nearest train station?');
    const response = await supervisor.executeAgent(AgentName.TRANSLATOR, state);

    expect(response.agentName).toBe(AgentName.TRANSLATOR);
    expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(response.result).toBeDefined();
  });

  it('should handle agent execution timeout gracefully and isolate failure', async () => {
    const customRegistry = new AgentRegistry();
    customRegistry.register(new SlowMockAgent());
    const supervisor = new TravelSupervisor(customRegistry);

    const state = createInitialState('u1', 's1', 'Test timeout');
    // Set 50ms timeout for an agent that sleeps 300ms
    const response = await supervisor.executeAgent('slow_agent', state, 50);

    expect(response.status).toBe(AgentExecutionStatus.FAILURE);
    expect(response.error).toContain('timed out after 50ms');
    expect(response.warnings[0]).toContain('timeout limit');
  });

  it('should catch agent exceptions and return failure response without crashing supervisor', async () => {
    const customRegistry = new AgentRegistry();
    customRegistry.register(new FaultyMockAgent());
    const supervisor = new TravelSupervisor(customRegistry);

    const state = createInitialState('u1', 's1', 'Test exception');
    const response = await supervisor.executeAgent('faulty_agent', state);

    expect(response.status).toBe(AgentExecutionStatus.FAILURE);
    expect(response.error).toContain('Database crashed');
    expect(response.confidence).toBe(0.0);
  });

  it('should detect invalid agent response outputs and mark as failure', async () => {
    const customRegistry = new AgentRegistry();
    customRegistry.register(new BadOutputAgent());
    const supervisor = new TravelSupervisor(customRegistry);

    const state = createInitialState('u1', 's1', 'Test bad output');
    const response = await supervisor.executeAgent('bad_output_agent', state);

    expect(response.status).toBe(AgentExecutionStatus.FAILURE);
    expect(response.error).toContain('invalid response format');
  });

  it('should never convert a failed execution into a successful response', async () => {
    const customRegistry = new AgentRegistry();
    class SilentFailAgent extends AbstractBaseAgent {
      constructor() {
        super('silent_fail', 'desc', [], z.object({}), z.object({}));
      }
      async execute(_state: TravelState): Promise<AgentResponse> {
        return {
          agentName: 'silent_fail',
          status: AgentExecutionStatus.FAILURE,
          result: null,
          confidence: 0.0,
          sources: [],
          retrievedAt: new Date().toISOString(),
          warnings: [],
          requiresUserAction: false,
          error: null, // intentionally null
        };
      }
    }
    customRegistry.register(new SilentFailAgent());
    const supervisor = new TravelSupervisor(customRegistry);

    const state = createInitialState('u1', 's1', 'Test');
    const response = await supervisor.executeAgent('silent_fail', state);

    expect(response.status).toBe(AgentExecutionStatus.FAILURE);
    expect(response.error).toBeDefined();
    expect(response.error).not.toBeNull();
  });
});
