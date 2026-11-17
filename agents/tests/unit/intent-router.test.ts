import { describe, expect, it } from 'vitest';
import { AgentName, ExecutionMode, TravelIntent } from '../../src/config/constants.js';
import { intentRouter } from '../../src/orchestration/intent-router.js';

describe('TravelIntentRouter', () => {
  it('should route safety queries to safety_agent', () => {
    const decision = intentRouter.routeDeterministic('Is Paris safe to visit at night?');
    expect(decision.primaryAgent).toBe(AgentName.SAFETY);
    expect(decision.executionMode).toBe(ExecutionMode.SINGLE);
    expect(decision.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it('should route translation queries to translator_agent', () => {
    const decision = intentRouter.routeDeterministic('How do you say thank you in Japanese?');
    expect(decision.primaryAgent).toBe(AgentName.TRANSLATOR);
    expect(decision.executionMode).toBe(ExecutionMode.SINGLE);
  });

  it('should route flight cancellation queries to disruption_agent', () => {
    const decision = intentRouter.routeDeterministic(
      'My flight delayed and cancelled due to technical issues',
    );
    expect(decision.primaryAgent).toBe(AgentName.DISRUPTION);
    expect(decision.executionMode).toBe(ExecutionMode.SINGLE);
  });

  it('should route lost passport queries to problem_solver_agent', () => {
    const decision = intentRouter.routeDeterministic(
      'I lost my passport in Rome what should I do?',
    );
    expect(decision.primaryAgent).toBe(AgentName.PROBLEM_SOLVER);
    expect(decision.executionMode).toBe(ExecutionMode.SINGLE);
  });

  it('should route recommendation queries to personalization_agent', () => {
    const decision = intentRouter.routeDeterministic(
      'Please recommend a vegan restaurant in Kyoto',
    );
    expect(decision.primaryAgent).toBe(AgentName.PERSONALIZATION);
    expect(decision.executionMode).toBe(ExecutionMode.SINGLE);
  });

  it('should route voice interaction requests to voice_agent', () => {
    const decision = intentRouter.routeDeterministic('Please speak to me in voice mode');
    expect(decision.primaryAgent).toBe(AgentName.VOICE);
    expect(decision.executionMode).toBe(ExecutionMode.SINGLE);
  });

  it('should detect ambiguous and vague queries', () => {
    const queries = ['hello', 'help', 'what should i do?', '', '    '];
    for (const q of queries) {
      const decision = intentRouter.routeDeterministic(q);
      expect(decision.isAmbiguous).toBe(true);
      expect(decision.executionMode).toBe(ExecutionMode.AMBIGUOUS);
      expect(decision.primaryAgent).toBeNull();
    }
  });

  it('should detect multi-agent travel crisis query', () => {
    const complexQuery =
      'My flight has been cancelled due to bad weather. I am travelling alone and need to reach my destination tomorrow. Help me find a safe alternative.';
    const decision = intentRouter.routeDeterministic(complexQuery);

    expect(decision.executionMode).toBe(ExecutionMode.MULTI);
    expect(decision.intent).toBe(TravelIntent.COMPLEX_TRAVEL_DISRUPTION);
    expect(decision.selectedAgents).toContain(AgentName.DISRUPTION);
    expect(decision.selectedAgents).toContain(AgentName.PROBLEM_SOLVER);
    expect(decision.selectedAgents).toContain(AgentName.SAFETY);
    expect(decision.selectedAgents).toContain(AgentName.PERSONALIZATION);
    expect(decision.requiresMultiAgent).toBe(true);
  });

  it('should classify completely unrelated queries as unsupported and NEVER guess a random agent', () => {
    const unrelatedQuery = 'Calculate the mathematical derivative of x squared plus 5';
    const decision = intentRouter.routeDeterministic(unrelatedQuery);

    expect(decision.executionMode).toBe(ExecutionMode.UNSUPPORTED);
    expect(decision.intent).toBe(TravelIntent.UNSUPPORTED);
    expect(decision.primaryAgent).toBeNull();
    expect(decision.selectedAgents).toHaveLength(0);
  });
});
