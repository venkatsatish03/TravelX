/**
 * Integration Test Suite for Agent 12 — Personalization Agent: Phase 2 Recommendation Ranking Endpoints.
 * Verifies all 8 recommendation endpoints under /api/v1/personalization/recommendations,
 * authentication guard, input validation, context overrides, and LangGraph workflow execution.
 */

import { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PersonalizationAgent } from '../../src/agents/personalization-agent/agent.js';
import { buildApp } from '../../src/app.js';
import { AgentExecutionStatus, AgentName } from '../../src/config/constants.js';
import { createInitialState } from '../../src/orchestration/state.js';

describe('Personalization Agent — Phase 2 Recommendation API Integration', () => {
  let app: FastifyInstance;
  const testUserId = 'api-rec-traveler-001';

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    // Create base profile for test user
    await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/profile',
      headers: { 'x-user-id': testUserId },
      payload: {
        preferredLanguage: 'en',
        defaultCurrency: 'USD',
        preferredUnits: 'metric',
        personalizationEnabled: true,
      },
    });

    // Seed preferences
    await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/preferences',
      headers: { 'x-user-id': testUserId },
      payload: {
        category: 'budget',
        preferenceKey: 'max_budget',
        preferenceValue: 400,
        origin: 'USER_DECLARED',
        confidenceScore: 1.0,
      },
    });

    await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/preferences',
      headers: { 'x-user-id': testUserId },
      payload: {
        category: 'travel_style',
        preferenceKey: 'style',
        preferenceValue: 'cultural',
        origin: 'USER_DECLARED',
        confidenceScore: 1.0,
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  // =========================================================================
  // 1. AUTHENTICATION & VALIDATION
  // =========================================================================
  it('returns 401 UNAUTHORIZED when x-user-id header is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/recommendations/destinations',
      payload: { candidates: [] },
    });

    expect(res.statusCode).toBe(401);
    const body = JSON.parse(res.body);
    expect(body.code).toBe('UNAUTHORIZED');
  });

  it('returns 400 VALIDATION_ERROR when request body is invalid', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/recommendations/rank',
      headers: { 'x-user-id': testUserId },
      payload: {
        diversityFactor: 5.0, // Invalid: must be <= 1.0
      },
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.code).toBe('VALIDATION_ERROR');
  });

  // =========================================================================
  // 2. DESTINATIONS RANKING ENDPOINT
  // =========================================================================
  it('POST /api/v1/personalization/recommendations/destinations ranks destination candidates', async () => {
    const destinations = [
      {
        id: 'dest-kyoto',
        name: 'Kyoto, Japan',
        climate: 'temperate',
        interests: ['cultural', 'museums', 'historic'],
        budgetTier: 'moderate',
        tags: ['cultural', 'temples'],
      },
      {
        id: 'dest-ibiza',
        name: 'Ibiza, Spain',
        climate: 'mediterranean',
        interests: ['nightlife', 'beaches'],
        budgetTier: 'moderate',
        tags: ['parties', 'beach'],
      },
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/recommendations/destinations',
      headers: { 'x-user-id': testUserId },
      payload: { candidates: destinations },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.totalCandidates).toBe(2);
    expect(body.data.recommendations[0].candidate.id).toBe('dest-kyoto');
    expect(body.data.recommendations[0].explanation.summary).toBeDefined();
  });

  // =========================================================================
  // 3. ACCOMMODATION RANKING ENDPOINT
  // =========================================================================
  it('POST /api/v1/personalization/recommendations/accommodations ranks accommodation candidates and enforces constraints', async () => {
    const accommodations = [
      {
        id: 'hotel-affordable-boutique',
        name: 'Kyoto Historic Inn',
        hotelCategory: 'boutique',
        price: { amount: 250, currency: 'USD' },
        amenities: ['wifi'],
        availability: { status: 'AVAILABLE', verified: true },
      },
      {
        id: 'hotel-over-budget',
        name: 'Presidential Palace Suite',
        hotelCategory: 'luxury',
        price: { amount: 1200, currency: 'USD' }, // Exceeds 400
        amenities: ['wifi', 'spa'],
      },
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/recommendations/accommodations',
      headers: { 'x-user-id': testUserId },
      payload: { candidates: accommodations },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.data.recommendations[0].candidate.id).toBe('hotel-affordable-boutique');
    expect(body.data.recommendations[0].constraintStatus).toBe('PASS');
    expect(body.data.recommendations[1].constraintStatus).toBe('FAIL');
  });

  // =========================================================================
  // 4. TRANSPORTATION RANKING ENDPOINT
  // =========================================================================
  it('POST /api/v1/personalization/recommendations/transportation ranks flight and train candidates', async () => {
    const transports = [
      {
        id: 'shinkansen-01',
        name: 'Tokaido Shinkansen Express',
        type: 'train',
        direct: true,
        stops: 0,
        price: { amount: 130 },
      },
      {
        id: 'bus-local-02',
        name: 'Slow Overnight Highway Bus',
        type: 'transport',
        direct: false,
        stops: 4,
        price: { amount: 45 },
      },
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/recommendations/transportation',
      headers: { 'x-user-id': testUserId },
      payload: { candidates: transports },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.data.recommendations[0].candidate.id).toBe('shinkansen-01');
  });

  // =========================================================================
  // 5. ACTIVITIES RANKING ENDPOINT
  // =========================================================================
  it('POST /api/v1/personalization/recommendations/activities ranks activity options', async () => {
    const activities = [
      {
        id: 'act-tea-ceremony',
        name: 'Traditional Tea Ceremony & Garden Walk',
        category: 'cultural',
        pace: 'relaxed',
        tags: ['cultural', 'tea_ceremony'],
        price: { amount: 50 },
      },
      {
        id: 'act-bungee-jump',
        name: 'Bridge Bungee Jumping',
        category: 'adventure',
        pace: 'packed',
        tags: ['extreme_sports'],
        price: { amount: 150 },
      },
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/recommendations/activities',
      headers: { 'x-user-id': testUserId },
      payload: { candidates: activities },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.data.recommendations[0].candidate.id).toBe('act-tea-ceremony');
  });

  // =========================================================================
  // 6. RESTAURANTS RANKING ENDPOINT
  // =========================================================================
  it('POST /api/v1/personalization/recommendations/restaurants handles dietary constraints', async () => {
    const restaurants = [
      {
        id: 'rest-shojin-ryori',
        name: 'Zen Temple Vegetarian Kitchen',
        cuisine: ['japanese', 'buddhist'],
        dietaryOptions: ['vegetarian', 'vegan'],
        allergenFree: ['peanuts'],
        price: { amount: 60 },
      },
      {
        id: 'rest-bbq-steakhouse',
        name: 'Wagyu Beef Emporium',
        cuisine: ['steakhouse'],
        dietaryOptions: ['meat'],
        price: { amount: 120 },
      },
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/recommendations/restaurants',
      headers: { 'x-user-id': testUserId },
      payload: {
        candidates: restaurants,
        tripContext: {
          explicitConstraints: { requiredDietary: ['vegetarian'] },
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.data.recommendations[0].candidate.id).toBe('rest-shojin-ryori');
    expect(body.data.recommendations[0].constraintStatus).toBe('PASS');
    expect(body.data.recommendations[1].constraintStatus).toBe('FAIL');
  });

  // =========================================================================
  // 7. ITINERARIES RANKING ENDPOINT
  // =========================================================================
  it('POST /api/v1/personalization/recommendations/itineraries scores and ranks itineraries', async () => {
    const itineraries = [
      {
        id: 'itin-cultural-kyoto',
        name: '3-Day Classic Cultural Kyoto',
        totalDays: 3,
        pace: 'balanced',
        tags: ['cultural', 'museums'],
        estimatedBudget: 350,
      },
      {
        id: 'itin-rushed-10-cities',
        name: '48-Hour 10-City Whirlwind Sprint',
        totalDays: 2,
        pace: 'packed',
        estimatedBudget: 900,
      },
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/recommendations/itineraries',
      headers: { 'x-user-id': testUserId },
      payload: { candidates: itineraries },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.data.recommendations[0].candidate.id).toBe('itin-cultural-kyoto');
  });

  // =========================================================================
  // 8. GENERIC CANDIDATE COLLECTION RANKING & EXPLAIN
  // =========================================================================
  it('POST /api/v1/personalization/recommendations/rank ranks generic collection with diversity and limit', async () => {
    const candidates = [
      { id: 'gen-1', name: 'Option 1', tags: ['cultural'], type: 'activity' },
      { id: 'gen-2', name: 'Option 2', tags: ['cultural'], type: 'activity' },
      { id: 'gen-3', name: 'Option 3', tags: ['culinary'], type: 'activity' },
    ];

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/recommendations/rank',
      headers: { 'x-user-id': testUserId },
      payload: {
        candidates,
        diversityFactor: 0.3,
        limit: 2,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.data.totalCandidates).toBe(3);
    expect(body.data.rankedCount).toBe(2);
    expect(body.data.recommendations).toHaveLength(2);
  });

  it('POST /api/v1/personalization/recommendations/explain returns in-depth explanation for single candidate', async () => {
    const candidate = {
      id: 'explain-target-01',
      name: 'Boutique Heritage Ryokan',
      type: 'accommodation',
      price: { amount: 320, currency: 'USD' },
      hotelCategory: 'boutique',
      tags: ['cultural', 'historic'],
    };

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/personalization/recommendations/explain',
      headers: { 'x-user-id': testUserId },
      payload: { candidate },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.data.candidate.id).toBe('explain-target-01');
    expect(body.data.explanation.summary).toBeDefined();
    expect(body.data.explanation.constraintsSummary).toBeDefined();
  });

  // =========================================================================
  // 9. LANGGRAPH AGENT WORKFLOW INTEGRATION
  // =========================================================================
  it('PersonalizationAgent executes within LangGraph state and ranks candidates when provided', async () => {
    const agent = new PersonalizationAgent();
    const candidateOptions = [
      { id: 'state-cand-1', name: 'Cultural Temple Visit', type: 'activity', tags: ['cultural'] },
      { id: 'state-cand-2', name: 'Extreme Dirt Biking', type: 'activity', tags: ['extreme'] },
    ];

    const travelState = createInitialState(
      testUserId,
      'session-rec-workflow-1',
      'Recommend activities in Kyoto for my trip',
      {},
      {
        destination: 'Kyoto',
        candidates: candidateOptions,
      },
      AgentName.PERSONALIZATION,
      [AgentName.PERSONALIZATION],
    );


    const response = await agent.execute(travelState);

    expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
    expect(response.agentName).toBe(AgentName.PERSONALIZATION);
    expect(response.result.rankedRecommendations).toBeDefined();
    expect(Array.isArray(response.result.rankedRecommendations)).toBe(true);
    const rankedList = response.result.rankedRecommendations as Array<{ candidate: { id: string } }>;
    expect(rankedList[0].candidate.id).toBe('state-cand-1');
    expect(response.sources).toContain('personalization_agent:recommendation_ranking_engine');
  });
});
