import { describe, expect, it } from 'vitest';
import {
  appendSources,
  appendUniqueStrings,
  createInitialState,
  mergeAgentOutputs,
  TravelStateSchema,
} from '../../src/orchestration/state.js';

describe('TravelState Reducers and Schemas', () => {
  it('should safely deep-merge agent outputs without overwriting other agents', () => {
    const current = {
      safety_agent: { status: 'not_implemented', confidence: 1.0 },
      disruption_agent: { status: 'success', confidence: 0.9 },
    };
    const incoming = {
      personalization_agent: { status: 'not_implemented', confidence: 1.0 },
      disruption_agent: { warnings: ['delayed flight'] },
    };

    const merged = mergeAgentOutputs(current, incoming);

    expect(merged.safety_agent).toEqual({ status: 'not_implemented', confidence: 1.0 });
    expect(merged.personalization_agent).toEqual({ status: 'not_implemented', confidence: 1.0 });
    expect(merged.disruption_agent).toEqual({
      status: 'success',
      confidence: 0.9,
      warnings: ['delayed flight'],
    });
  });

  it('should append unique strings without duplicates', () => {
    const current = ['safety_agent', 'disruption_agent'];
    const incoming = ['disruption_agent', 'problem_solver_agent', 'safety_agent'];

    const result = appendUniqueStrings(current, incoming);
    expect(result).toEqual(['safety_agent', 'disruption_agent', 'problem_solver_agent']);
  });

  it('should deduplicate and append source citations', () => {
    const current = [{ agent: 'safety_agent', source: 'gov_advisory' }];
    const incoming = [
      { agent: 'safety_agent', source: 'gov_advisory' },
      { agent: 'disruption_agent', source: 'flight_radar' },
    ];

    const result = appendSources(current, incoming);
    expect(result).toHaveLength(2);
    expect(result[1]).toEqual({ agent: 'disruption_agent', source: 'flight_radar' });
  });

  it('should validate complete TravelState with TravelStateSchema', () => {
    const state = {
      userId: 'usr_123',
      sessionId: 'sess_abc',
      query: 'Check flight status',
      intent: 'flight_disruption',
      targetAgent: 'disruption_agent',
      targetAgents: ['disruption_agent'],
      executedAgents: [],
      executionMode: 'single' as const,
      isAmbiguous: false,
      conversationHistory: [],
      userContext: { language: 'en' },
      tripContext: { flight: 'AA100' },
      agentOutputs: {},
      sourceMetadata: [],
      executionStatus: 'pending',
      errors: [],
      requiresUserApproval: false,
      finalResponse: null,
    };

    const parsed = TravelStateSchema.parse(state);
    expect(parsed.userId).toBe('usr_123');
    expect(parsed.executionMode).toBe('single');
  });

  it('should create initial state with correct defaults', () => {
    const initial = createInitialState(
      'usr_1',
      'sess_1',
      'Is Paris safe right now?',
      { city: 'Paris' },
      {},
      'safety_agent',
    );

    expect(initial.userId).toBe('usr_1');
    expect(initial.query).toBe('Is Paris safe right now?');
    expect(initial.targetAgent).toBe('safety_agent');
    expect(initial.targetAgents).toContain('safety_agent');
    expect(initial.executionMode).toBe('single');
    expect(initial.executionStatus).toBe('pending');
  });
});
