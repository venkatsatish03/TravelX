import { describe, expect, it } from 'vitest';
import { AgentExecuteRequestSchema } from '../../src/api/schemas/requests.js';
import { AgentExecutionStatus, ExecutionMode, TravelIntent } from '../../src/config/constants.js';
import {
  AgentResponseSchema,
  RouteDecisionSchema,
  TravelRequestSchema,
} from '../../src/orchestration/schemas.js';

describe('Orchestration and API Schemas', () => {
  it('should validate valid AgentResponse', () => {
    const response = {
      agentName: 'safety_agent',
      status: AgentExecutionStatus.NOT_IMPLEMENTED,
      result: null,
      confidence: 1.0,
      sources: ['travel_advisory'],
      retrievedAt: new Date().toISOString(),
      warnings: [],
      requiresUserAction: false,
      error: null,
    };

    const parsed = AgentResponseSchema.parse(response);
    expect(parsed.agentName).toBe('safety_agent');
    expect(parsed.status).toBe(AgentExecutionStatus.NOT_IMPLEMENTED);
  });

  it('should reject invalid confidence in AgentResponse', () => {
    const invalid = {
      agentName: 'safety_agent',
      confidence: 1.5, // max 1.0
    };
    expect(() => AgentResponseSchema.parse(invalid)).toThrow();
  });

  it('should validate TravelRequest payload', () => {
    const request = {
      userId: 'user_456',
      sessionId: 'sess_456',
      message: 'Hello, need advice',
    };
    const parsed = TravelRequestSchema.parse(request);
    expect(parsed.userId).toBe('user_456');
    expect(parsed.preferredLanguage).toBe('en');
  });

  it('should validate RouteDecision schema defaults', () => {
    const decision = {
      primaryAgent: 'safety_agent',
      intent: TravelIntent.SAFETY_INQUIRY,
      selectedAgents: ['safety_agent'],
      executionMode: ExecutionMode.SINGLE,
    };
    const parsed = RouteDecisionSchema.parse(decision);
    expect(parsed.primaryAgent).toBe('safety_agent');
    expect(parsed.confidence).toBe(1.0);
    expect(parsed.isAmbiguous).toBe(false);
  });

  it('should validate AgentExecuteRequest schema', () => {
    const valid = {
      userId: 'u1',
      sessionId: 's1',
      query: 'Check disruptions',
      targetAgent: 'disruption_agent',
    };
    const parsed = AgentExecuteRequestSchema.parse(valid);
    expect(parsed.userId).toBe('u1');
    expect(parsed.targetAgent).toBe('disruption_agent');
  });
});
