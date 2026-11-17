import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { buildApp } from '../../src/app.js';
import { FastifyInstance } from 'fastify';

describe('Journey API Endpoints (/api/v1/journeys)', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await buildApp();
  });

  afterEach(async () => {
    await app.close();
  });

  it('POST /api/v1/journeys/plan validates payload and returns 400 on malformed input', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/journeys/plan',
      payload: {
        request: '', // Requires min 5 chars
      },
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(false);
    expect(body.error).toContain('Validation failed');
  });

  it('POST /api/v1/journeys/plan plans multi-event journey end-to-end', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/journeys/plan',
      payload: {
        request: 'Trip from Hyderabad to Singapore for Fintech Summit on 15th Oct, then to Kuala Lumpur on 20th Oct, and return to Hyderabad.',
        userId: 'usr_integration_test',
        preferences: {
          transportPreference: ['FLIGHT'],
          budget: 90000,
          currency: 'INR',
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.journey).toBeDefined();

    const journey = body.journey;
    expect(journey.journeyId).toMatch(/^jrn_/);
    expect(journey.version).toBe(1);
    expect(journey.userId).toBe('usr_integration_test');
    expect(journey.stages.length).toBeGreaterThanOrEqual(3);

    // Verify per-hop tool execution
    const transportStages = journey.stages.filter((s: any) => s.stageType === 'TRANSPORT');
    expect(transportStages.length).toBeGreaterThanOrEqual(2);
    transportStages.forEach((ts: any) => {
      expect(ts.selectedTransport).toBeDefined();
      expect(ts.estimatedCost.amount).toBeGreaterThan(0);
    });

    // Verify stage extras
    const eventStages = journey.stages.filter((s: any) => s.stageType === 'EVENT');
    expect(eventStages.length).toBeGreaterThanOrEqual(2);
    const stagesWithExtras = journey.stages.filter((s: any) => s.extras && s.extras.length > 0);
    expect(stagesWithExtras.length).toBeGreaterThanOrEqual(1);

    // Verify total cost and summary
    expect(journey.totalEstimatedCost).toBeGreaterThan(0);
    expect(journey.summary).toContain('itinerary covering');
  });

  it('supports full Plan -> Replan -> Get -> Versions lifecycle', async () => {
    // 1. Plan Journey
    const planRes = await app.inject({
      method: 'POST',
      url: '/api/v1/journeys/plan',
      payload: {
        request: 'Journey from Hyderabad to Chennai for US Visa on 24th Nov, then to Bengaluru on 26th Nov, and back.',
        userId: 'usr_lifecycle_test',
      },
    });

    expect(planRes.statusCode).toBe(200);
    const planBody = JSON.parse(planRes.body);
    const journeyId = planBody.journey.journeyId;
    const stages = planBody.journey.stages;
    expect(stages.length).toBeGreaterThanOrEqual(3);

    const targetStage = stages[stages.length - 2]; // Replan penultimate stage

    // 2. Replan Stage
    const replanRes = await app.inject({
      method: 'POST',
      url: '/api/v1/journeys/replan',
      payload: {
        journeyId,
        stageId: targetStage.stageId,
        action: 'ALTERNATIVE',
        hint: 'prefer train or road route',
      },
    });

    expect(replanRes.statusCode).toBe(200);
    const replanBody = JSON.parse(replanRes.body);
    expect(replanBody.success).toBe(true);
    expect(replanBody.journey.version).toBe(2);
    expect(replanBody.replanMetadata).toBeDefined();
    expect(replanBody.replanMetadata.immutabilityVerified).toBe(true);
    expect(replanBody.replanMetadata.previousVersion).toBe(1);
    expect(replanBody.replanMetadata.newVersion).toBe(2);

    // 3. GET /api/v1/journeys/:journeyId (latest should be v2)
    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/journeys/${journeyId}`,
    });
    expect(getRes.statusCode).toBe(200);
    const getBody = JSON.parse(getRes.body);
    expect(getBody.journey.version).toBe(2);

    // 4. GET /api/v1/journeys/:journeyId?version=1 (historical v1)
    const getV1Res = await app.inject({
      method: 'GET',
      url: `/api/v1/journeys/${journeyId}?version=1`,
    });
    expect(getV1Res.statusCode).toBe(200);
    const getV1Body = JSON.parse(getV1Res.body);
    expect(getV1Body.journey.version).toBe(1);

    // 5. GET /api/v1/journeys/:journeyId/versions (version history audit)
    const versionsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/journeys/${journeyId}/versions`,
    });
    expect(versionsRes.statusCode).toBe(200);
    const versionsBody = JSON.parse(versionsRes.body);
    expect(versionsBody.totalVersions).toBe(2);
    expect(versionsBody.versions[0].version).toBe(1);
    expect(versionsBody.versions[1].version).toBe(2);
  });

  it('GET /api/v1/journeys/:journeyId returns 404 for unknown journey', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/journeys/jrn_unknown_999999',
    });
    expect(res.statusCode).toBe(404);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(false);
    expect(body.error).toContain('not found');
  });
});

