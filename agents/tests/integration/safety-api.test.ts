import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { AgentExecutionStatus, AgentName } from '../../src/config/constants.js';
import { orchestratorGraph } from '../../src/orchestration/graph.js';
import { createInitialState } from '../../src/orchestration/state.js';

describe('Safety Agent — API and LangGraph Integration', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('POST /api/v1/safety/assess should return complete structured safety evaluation', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/safety/assess',
      payload: {
        destination: 'Paris, France',
        timeOfDay: 'night',
        travelerProfile: {
          travelerType: 'solo',
          nationality: 'US',
        },
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.agentName).toBe('safety_agent');
    expect(body.destination.country).toBe('France');
    expect(body.destination.city).toBe('Paris');
    expect(body.overallRisk.level).toBeDefined();
    expect(body.governmentAdvisories.length).toBeGreaterThan(0);
    expect(body.emergencyContacts.length).toBeGreaterThan(0);
    expect(body.localScams.length).toBeGreaterThan(0);
    expect(body.recommendations.some((r: string) => r.includes('Solo Traveler'))).toBe(true);
  });

  it('GET /api/v1/safety/advisories should return government advisories for country', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/safety/advisories?country=Japan',
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.advisories.length).toBeGreaterThan(0);
    expect(body.advisories[0].destinationCountry).toBe('Japan');
  });

  it('GET /api/v1/safety/emergency-contacts should return verified country contacts', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/safety/emergency-contacts?country=France&nationality=US',
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.contacts.length).toBeGreaterThan(0);
    const hasEmbassy = body.contacts.some((c: { type: string }) => c.type === 'embassy');
    expect(hasEmbassy).toBe(true);
  });

  it('POST /api/v1/safety/assess should return 400 on empty destination', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/safety/assess',
      payload: {
        destination: '',
      },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(body.fieldErrors).toBeDefined();
    expect(body.fieldErrors.some((e: any) => e.field === 'destination')).toBe(true);
  });

  it('POST /api/v1/safety/assess should accept structured destination object and public_transport alias', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/safety/assess',
      payload: {
        destination: {
          country: 'France',
          city: 'Paris',
          area: 'Montmartre',
        },
        travelerProfile: {
          travelMode: 'public_transport',
        },
      },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.agentName).toBe('safety_agent');
    expect(body.destination.country).toBe('France');
    expect(body.destination.city).toBe('Paris');
    expect(body.recommendations.some((r: string) => r.includes('Public Transit'))).toBe(true);
  });

  it('POST /api/v1/safety/assess should reject invalid destination type with field error', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/safety/assess',
      payload: {
        destination: 12345,
      },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(body.fieldErrors).toBeDefined();
    const destError = body.fieldErrors.find((e: any) => e.field === 'destination');
    expect(destError).toBeDefined();
    expect(destError.message).toContain(
      'Destination must be a non-empty string or a structured object',
    );
  });

  it('POST /api/v1/safety/assess should reject invalid travelMode with field-specific error', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/safety/assess',
      payload: {
        destination: 'Tokyo, Japan',
        travelerProfile: {
          travelMode: 'rollerblades',
        },
      },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(body.fieldErrors).toBeDefined();
    const modeError = body.fieldErrors.find((e: any) => e.field === 'travelerProfile.travelMode');
    expect(modeError).toBeDefined();
    expect(modeError.message).toContain("Allowed values: 'public_transit' (or 'public_transport')");
  });

  it('should execute through LangGraph workflow with real business logic and return structured result', async () => {
    const initialState = createInitialState(
      'user_safety_integration',
      'sess_safety_integration',
      'Is Tokyo safe for a solo female traveler visiting at night?',
      {
        city: 'Tokyo',
        travelerType: 'solo',
      },
      {
        country: 'Japan',
        destination: 'Tokyo',
      },
      AgentName.SAFETY,
    );

    const resultState = await orchestratorGraph.ainvoke(initialState);

    expect(resultState.targetAgent).toBe(AgentName.SAFETY);
    expect(resultState.executedAgents).toContain(AgentName.SAFETY);
    expect(resultState.executionStatus).toBe(AgentExecutionStatus.SUCCESS);

    const agentOutput = resultState.agentOutputs?.[AgentName.SAFETY] as any;
    expect(agentOutput).toBeDefined();
    expect(agentOutput.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(agentOutput.result.agentName).toBe('safety_agent');
    expect(agentOutput.result.destination.country).toBe('Japan');
    expect(agentOutput.result.overallRisk.level).toBe('LOW');
    expect(resultState.finalResponse).toBeDefined();
  });
});
