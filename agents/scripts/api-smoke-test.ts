/**
 * Tavira — Intelligent Travel Companion & Planner — Backend API Smoke Test Suite
 *
 * Runs end-to-end against a running Fastify server (or launches buildApp in-process)
 * to verify all API-first endpoints and capabilities without a frontend.
 */

import { buildApp } from '../src/app.js';
import { startClaudeToolsServer, stopClaudeToolsServer } from '../src/integrations/claude/claude-tools-server.js';

async function runSmokeTests() {
  console.log('========================================================================');
  console.log('  TAVIRA — INTELLIGENT TRAVEL COMPANION & PLANNER — API SMOKE TEST SUITE ');
  console.log('========================================================================\n');

  // Start Claude Tools companion on port 3000
  await startClaudeToolsServer(3000);

  // Build Fastify application in-process for direct inject testing
  const app = await buildApp();
  await app.ready();

  let passed = 0;
  let failed = 0;

  async function testEndpoint(name: string, fn: () => Promise<void>) {
    process.stdout.write(`[TEST] ${name} ... `);
    try {
      await fn();
      console.log('✅ PASS');
      passed++;
    } catch (err: any) {
      console.log(`❌ FAIL (${err.message})`);
      failed++;
    }
  }

  try {
    // 1. Health Check
    await testEndpoint('1. GET /health', async () => {
      const res = await app.inject({ method: 'GET', url: '/health' });
      if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}`);
      const body = JSON.parse(res.body);
      if (body.status !== 'ok') throw new Error('Status not ok');
    });

    // 2. Health Providers Matrix
    await testEndpoint('2. GET /health/providers', async () => {
      const res = await app.inject({ method: 'GET', url: '/health/providers' });
      if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}`);
      const body = JSON.parse(res.body);
      if (!body.providers) throw new Error('Missing providers map');
    });

    // 3. Swagger UI & Documentation JSON
    await testEndpoint('3. GET /docs and /docs/json (Interactive Swagger UI)', async () => {
      const resDocs = await app.inject({ method: 'GET', url: '/docs/' });
      if (resDocs.statusCode !== 200) throw new Error(`Docs status ${resDocs.statusCode}`);
      const resJson = await app.inject({ method: 'GET', url: '/docs/json' });
      if (resJson.statusCode !== 200) throw new Error(`Docs JSON status ${resJson.statusCode}`);
      const spec = JSON.parse(resJson.body);
      if (!spec.openapi && !spec.swagger) throw new Error('Invalid OpenAPI spec');
    });

    // 4. List All 13 Agents
    await testEndpoint('4. GET /api/v1/agents (All 13 Agents Listed)', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/v1/agents' });
      if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}`);
      const body = JSON.parse(res.body);
      if (body.totalAgents < 13) throw new Error(`Expected at least 13 agents, got ${body.totalAgents}`);
    });

    // 5. Flight Search via SerpApi Google Flights
    await testEndpoint('5. POST /api/v1/flights/search (SerpApi Google Flights)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/flights/search',
        headers: { 'Content-Type': 'application/json' },
        payload: {
          origin: 'HYD',
          destination: 'DEL',
          departureDate: '2026-12-15',
          tripType: 'ONE_WAY',
          adults: 1,
          cabinClass: 'ECONOMY',
          currency: 'INR',
          nonStop: false,
        },
      });
      if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
      const body = JSON.parse(res.body);
      if (!body.success && body.provider !== 'SERPAPI') throw new Error('Invalid flight search response');
    });

    // 6. Multimodal Layover Detection
    await testEndpoint('6. POST /api/v1/layover/detect (Multimodal Layover Detection)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/layover/detect',
        headers: { 'Content-Type': 'application/json' },
        payload: {
          journeySegments: [
            {
              segmentId: 'seg-1',
              transportMode: 'FLIGHT',
              operator: 'IndiGo',
              serviceNumber: '6E-512',
              origin: { name: 'Hyderabad Airport', code: 'HYD' },
              destination: { name: 'Delhi Airport', code: 'DEL' },
              departureTime: '2026-12-15T06:00:00.000Z',
              arrivalTime: '2026-12-15T08:15:00.000Z',
              durationMinutes: 135,
            },
            {
              segmentId: 'seg-2',
              transportMode: 'FLIGHT',
              operator: 'Air India',
              serviceNumber: 'AI-101',
              origin: { name: 'Delhi Airport', code: 'DEL' },
              destination: { name: 'JFK Airport', code: 'JFK' },
              departureTime: '2026-12-15T14:30:00.000Z',
              arrivalTime: '2026-12-15T20:00:00.000Z',
              durationMinutes: 330,
            },
          ],
        },
      });
      if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}`);
      const body = JSON.parse(res.body);
      if (!body.success || body.totalConnections !== 1) throw new Error('Layover connection not detected');
    });

    // 7. Claude Tools Transport Search (Port 3000)
    await testEndpoint('7. POST http://localhost:3000/internal/tools/search_transport', async () => {
      const res = await fetch('http://localhost:3000/internal/tools/search_transport', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tripId: 'chennai', mode: 'train' }),
      });
      if (res.status !== 200) throw new Error(`Status ${res.status}`);
      const data = await res.json() as any;
      if (!data.cards || data.cards.length === 0) throw new Error('No transport cards returned');
    });

    // 8. Claude Tools Stays Search (Port 3000)
    await testEndpoint('8. POST http://localhost:3000/internal/tools/search_stays', async () => {
      const res = await fetch('http://localhost:3000/internal/tools/search_stays', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tripId: 'chennai', near: 'U.S. Consulate General Chennai' }),
      });
      if (res.status !== 200) throw new Error(`Status ${res.status}`);
      const data = await res.json() as any;
      if (!data.stays || data.stays.length === 0) throw new Error('No stays returned');
    });

    // 9. Primary Agent Runner: Trip Planner (/run)
    await testEndpoint('9. POST /run (Trip Planner Proposal Generation)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/run',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer smoke_test_token',
        },
        payload: {
          requestId: 'smoke_hyd_chennai_001',
          userId: 'usr_smoke_tester',
          tripId: 'chennai',
          agent: 'trip_planner_agent',
          message: 'Plan my journey from Nizampet, Hyderabad to Chennai for a visa interview on Thursday at 10 AM for 1 traveller. Compare economical, recommended and comfortable options.',
          context: {
            toolBaseUrl: 'http://localhost:3000',
            authToken: 'smoke_test_token',
            origin: { address: 'Nizampet, Hyderabad' },
            destination: { name: 'Chennai, Tamil Nadu' },
            dateRange: { startDate: '2026-11-19', endDate: '2026-11-20' },
            travellers: 1,
            budgetCap: 15000,
            currency: 'INR',
          },
          approval: null,
        },
      });
      if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
      const body = JSON.parse(res.body);
      if (body.status !== 'success' || !body.data?.plans?.plans) throw new Error('Missing plans in response');
      if (body.data.plans.plans.length !== 3) throw new Error(`Expected 3 plans, got ${body.data.plans.plans.length}`);
    });

    // 10. Multilingual Translation
    await testEndpoint('10. POST /api/v1/translator/translate (Translation)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/translator/translate',
        headers: { 'Content-Type': 'application/json' },
        payload: {
          text: 'Where is the train station?',
          targetLanguage: 'JA',
          sourceLanguage: 'EN',
          tone: 'polite',
        },
      });
      if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
      const body = JSON.parse(res.body);
      if (!body.translatedText) throw new Error('Missing translatedText');
    });

    // 11. Personalization Profile Upsert
    await testEndpoint('11. POST /api/v1/personalization/profile (Traveler DNA)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/personalization/profile',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': 'usr_smoke_personalization',
        },
        payload: {
          displayName: 'Smoke Test Traveler',
          defaultCurrency: 'INR',
          preferredLanguage: 'en',
          preferredUnits: 'metric',
          personalizationEnabled: true,
        },
      });
      if (res.statusCode !== 201) throw new Error(`Status ${res.statusCode}: ${res.body}`);
    });

    // 12. Flight Disruption Tracking
    await testEndpoint('12. POST /api/v1/disruptions/flights/lookup (Flight Tracking)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/disruptions/flights/lookup',
        headers: { 'Content-Type': 'application/json' },
        payload: {
          flightNumber: 'NH880',
          date: '2026-12-15',
        },
      });
      if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
      const body = JSON.parse(res.body);
      if (body.success === undefined) throw new Error('Missing success field in disruption response');
    });

    // 13. Voice Agent Turn Execution
    await testEndpoint('13. POST /api/v1/voice/turn (Spoken & UI Dialogue Turn)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/voice/turn',
        headers: { 'Content-Type': 'application/json' },
        payload: {
          transcript: 'What is the local currency in Japan?',
          sessionId: 'voice_sess_smoke_001',
          userId: 'usr_smoke_tester',
          detectedLanguage: 'en-US',
        },
      });
      if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
      const body = JSON.parse(res.body);
      if (!body.spokenText) throw new Error('Missing spokenText in voice turn response');
    });

    // 14. Multi-Event Journey Planning
    let plannedJourneyId = '';
    let replanTargetStageId = '';
    await testEndpoint('14. POST /api/v1/journeys/plan (Multi-Event Journey Planning)', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/journeys/plan',
        headers: { 'Content-Type': 'application/json' },
        payload: {
          request: 'Trip from Hyderabad to Chennai for US Visa interview on 24th Nov, then to Bengaluru on 26th Nov, and back.',
          userId: 'usr_smoke_journey',
          preferences: {
            transportPreference: ['FLIGHT', 'TRAIN'],
            budget: 60000,
            currency: 'INR',
          },
        },
      });
      if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
      const body = JSON.parse(res.body);
      if (!body.journey?.journeyId) throw new Error('Missing journeyId in response');
      if (!Array.isArray(body.journey.stages) || body.journey.stages.length < 3) {
        throw new Error(`Expected at least 3 stages, got ${body.journey.stages?.length}`);
      }
      plannedJourneyId = body.journey.journeyId;
      replanTargetStageId = body.journey.stages[body.journey.stages.length - 2].stageId;
    });

    // 15. Stage-Level Replanning & Historical Immutability
    await testEndpoint('15. POST /api/v1/journeys/replan (Stage-Level Replanning & Immutability)', async () => {
      if (!plannedJourneyId || !replanTargetStageId) {
        throw new Error('Skipping replan: no base journey planned');
      }
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/journeys/replan',
        headers: { 'Content-Type': 'application/json' },
        payload: {
          journeyId: plannedJourneyId,
          stageId: replanTargetStageId,
          action: 'ALTERNATIVE',
          hint: 'prefer train or road transport',
        },
      });
      if (res.statusCode !== 200) throw new Error(`Status ${res.statusCode}: ${res.body}`);
      const body = JSON.parse(res.body);
      if (body.journey.version !== 2) throw new Error(`Expected version 2, got ${body.journey.version}`);
      if (!body.replanMetadata?.immutabilityVerified) {
        throw new Error('Immutability was not verified in replan metadata');
      }
    });

  } finally {
    await app.close();
    await stopClaudeToolsServer();
  }

  console.log('\n------------------------------------------------------------------------');
  console.log(`SMOKE TEST RESULTS: ${passed} PASSED | ${failed} FAILED`);
  console.log('------------------------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runSmokeTests().catch((err) => {
  console.error('Fatal error in smoke test runner:', err);
  process.exit(1);
});
