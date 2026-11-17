import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FastifyInstance } from 'fastify';
import '../../src/agents/index.js';
import { buildApp } from '../../src/app.js';
import { AgentExecutionStatus, AgentName } from '../../src/config/constants.js';

describe('Agents API Endpoints', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/agents should return all 13 registered agents', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/agents',
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.totalAgents).toBe(13);
    expect(body.agents).toHaveLength(13);
    const names = body.agents.map((a: { agentName: string }) => a.agentName);
    expect(names).toContain(AgentName.TRIP_PLANNER);
    expect(names).toContain(AgentName.DESTINATION);
    expect(names).toContain(AgentName.BOOKING);
    expect(names).toContain(AgentName.ITINERARY);
    expect(names).toContain(AgentName.BUDGET);
    expect(names).toContain(AgentName.LOCAL_DISCOVERY);
    expect(names).toContain(AgentName.TRAVEL_COMPANION);
    expect(names).toContain(AgentName.SAFETY);
    expect(names).toContain(AgentName.TRANSLATOR);
  });

  it('GET /api/v1/agents/health should return health for all agents', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/agents/health',
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.status).toBe('scaffold_active');
    expect(body.totalAgents).toBe(13);
    expect(body.agents[AgentName.SAFETY].status).toBe(AgentExecutionStatus.SUCCESS);
    expect(body.agents[AgentName.TRANSLATOR].status).toBe(AgentExecutionStatus.SUCCESS);
    expect(body.agents[AgentName.TRIP_PLANNER].status).toBe(AgentExecutionStatus.SUCCESS);
  });

  it('POST /api/v1/agents/execute should route and execute single agent workflow', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/execute',
      payload: {
        userId: 'usr_api_test',
        sessionId: 'sess_api_test',
        query: 'Is Madrid safe to walk around tonight?',
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.userId).toBe('usr_api_test');
    expect(body.targetAgent).toBe(AgentName.SAFETY);
    expect(body.executionMode).toBe('single');
    expect(body.executedAgents).toContain(AgentName.SAFETY);
    expect(body.executionStatus).toBe(AgentExecutionStatus.SUCCESS);
    expect(body.agentOutputs[AgentName.SAFETY]).toBeDefined();
    expect(body.agentOutputs[AgentName.SAFETY].result.overallRisk.level).toBeDefined();
  });

  it('POST /api/v1/agents/execute should handle unsupported requests cleanly', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/execute',
      payload: {
        userId: 'usr_api_test',
        sessionId: 'sess_api_test',
        query: 'Explain quantum computing superpositions',
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.executionMode).toBe('unsupported');
    expect(body.executionStatus).toBe('unsupported');
    expect(body.finalResponse).toContain('could not identify a supported travel intent');
  });

  it('POST /api/v1/agents/execute should return 400 on invalid payload', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/execute',
      payload: {
        userId: '', // invalid empty
      },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.code).toBe('VALIDATION_ERROR');
  });
});
