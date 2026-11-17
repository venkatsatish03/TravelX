import { describe, expect, it } from 'vitest';
import { AgentExecutionStatus, ExecutionMode } from '../../src/config/constants.js';
import { responseAggregator } from '../../src/orchestration/response-aggregator.js';
import { createInitialState } from '../../src/orchestration/state.js';

describe('ResponseAggregator', () => {
  it('should format message for unsupported execution mode', async () => {
    const state = createInitialState('u1', 's1', 'Random unsupported query');
    state.executionMode = ExecutionMode.UNSUPPORTED;

    const result = await responseAggregator.aggregate(state);
    expect(result.executionStatus).toBe('unsupported');
    expect(result.finalResponse).toContain('could not identify a supported travel intent');
  });

  it('should format message for ambiguous execution mode', async () => {
    const state = createInitialState('u1', 's1', 'help');
    state.executionMode = ExecutionMode.AMBIGUOUS;

    const result = await responseAggregator.aggregate(state);
    expect(result.executionStatus).toBe('ambiguous');
    expect(result.finalResponse).toContain('too ambiguous or brief');
  });

  it('should format message for single scaffold agent', async () => {
    const state = createInitialState('u1', 's1', 'Is Tokyo safe?');
    state.targetAgent = 'safety_agent';
    state.agentOutputs = {
      safety_agent: {
        agentName: 'safety_agent',
        status: AgentExecutionStatus.NOT_IMPLEMENTED,
        result: null,
        confidence: 1.0,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: [],
        requiresUserAction: false,
        error: null,
      },
    };

    const result = await responseAggregator.aggregate(state);
    expect(result.executionStatus).toBe(AgentExecutionStatus.NOT_IMPLEMENTED);
    expect(result.finalResponse).toContain("Agent 'safety_agent' received the query");
  });

  it('should format message for single failed agent', async () => {
    const state = createInitialState('u1', 's1', 'Query');
    state.targetAgent = 'disruption_agent';
    state.agentOutputs = {
      disruption_agent: {
        agentName: 'disruption_agent',
        status: AgentExecutionStatus.FAILURE,
        result: null,
        confidence: 0.0,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: [],
        requiresUserAction: false,
        error: 'Downstream flight radar service timed out',
      },
    };

    const result = await responseAggregator.aggregate(state);
    expect(result.executionStatus).toBe(AgentExecutionStatus.FAILURE);
    expect(result.finalResponse).toContain("Agent 'disruption_agent' failed");
    expect(result.finalResponse).toContain('Downstream flight radar service timed out');
  });

  it('should format multi-agent scaffolds appropriately', async () => {
    const state = createInitialState('u1', 's1', 'Complex crisis query');
    state.executionMode = ExecutionMode.MULTI;
    state.targetAgents = ['disruption_agent', 'safety_agent'];
    state.agentOutputs = {
      disruption_agent: {
        agentName: 'disruption_agent',
        status: AgentExecutionStatus.NOT_IMPLEMENTED,
        result: null,
        confidence: 1.0,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: [],
        requiresUserAction: false,
        error: null,
      },
      safety_agent: {
        agentName: 'safety_agent',
        status: AgentExecutionStatus.NOT_IMPLEMENTED,
        result: null,
        confidence: 1.0,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: [],
        requiresUserAction: false,
        error: null,
      },
    };

    const result = await responseAggregator.aggregate(state);
    expect(result.executionStatus).toBe(AgentExecutionStatus.NOT_IMPLEMENTED);
    expect(result.finalResponse).toContain('Coordinated multi-agent workflow dispatched');
    expect(result.finalResponse).toContain('disruption_agent, safety_agent');
  });

  it('should format multi-agent successful outputs cleanly', async () => {
    const state = createInitialState('u1', 's1', 'Complex query');
    state.executionMode = ExecutionMode.MULTI;
    state.agentOutputs = {
      disruption_agent: {
        agentName: 'disruption_agent',
        status: AgentExecutionStatus.SUCCESS,
        result: 'Alternative train identified',
        confidence: 0.9,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: [],
        requiresUserAction: false,
        error: null,
      },
      safety_agent: {
        agentName: 'safety_agent',
        status: AgentExecutionStatus.SUCCESS,
        result: 'Route is safe with advisory level 1',
        confidence: 0.95,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: [],
        requiresUserAction: false,
        error: null,
      },
    };

    const result = await responseAggregator.aggregate(state);
    expect(result.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    expect(result.finalResponse).toContain('[Disruption Agent]: Alternative train identified');
    expect(result.finalResponse).toContain('[Safety Agent]: Route is safe with advisory level 1');
  });
});
