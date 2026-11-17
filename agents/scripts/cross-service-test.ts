/**
 * Cross-Service Live Test Script against Claude's Backend.
 *
 * Requirements:
 *  - Reads CLAUDE_TOOL_BASE_URL (or TOOL_BASE_URL)
 *  - Reads CLAUDE_AUTH_TOKEN (or AUTH_TOKEN)
 *  - If configured: executes real HTTP requests to search_transport and search_stays,
 *    and runs POST /run with the real appointment journey (Nizampet, Hyderabad -> Chennai).
 *  - Records the exact HTTP requests, status codes, and responses.
 *  - If not configured: outputs a clear NOT_CONFIGURED report.
 */

import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { ClaudeToolsClient } from '../src/integrations/claude/claude-tools.client.js';
import { AgentRequest, AgentResponse } from '../src/shared/contracts/agent.js';
import { TripPlans } from '../src/shared/contracts/plan.js';

dotenv.config();

async function runCrossServiceTest() {
  const toolBaseUrl = process.env.CLAUDE_TOOL_BASE_URL || process.env.TOOL_BASE_URL;
  const authToken = process.env.CLAUDE_AUTH_TOKEN || process.env.AUTH_TOKEN;
  const targetPort = process.env.PORT || process.env.APP_PORT || '4000';

  console.log('================================================================');
  console.log('       JOURNEY AI ENGINE — CLAUDE CROSS-SERVICE LIVE TEST        ');
  console.log('================================================================');
  console.log(`Timestamp: ${new Date().toISOString()}`);
  console.log(`Configured Tool Base URL: ${toolBaseUrl || 'NOT CONFIGURED'}`);
  console.log(`Auth Token: ${authToken ? '[CONFIGURED - MASKED FOR SECURITY]' : 'NOT CONFIGURED'}`);
  console.log('----------------------------------------------------------------\n');

  if (!toolBaseUrl) {
    console.warn('⚠️  CLAUDE_TOOL_BASE_URL is not configured.');
    console.warn('To run live cross-service test against Claude\'s backend:');
    console.warn('  1. Set CLAUDE_TOOL_BASE_URL=http://<claude-host-ip>:<port> in .env');
    console.warn('  2. Set CLAUDE_AUTH_TOKEN=<bearer-token> in .env');
    console.warn('  3. Re-run: npx tsx scripts/cross-service-test.ts\n');
    console.log('Status: NOT_CONFIGURED (Fails closed honestly without mock data)');
    return;
  }

  const client = new ClaudeToolsClient({
    baseUrl: toolBaseUrl,
    token: authToken,
  });

  // 1. Direct Tool Call: search_transport (Train)
  console.log(`[Step 1] Calling POST ${toolBaseUrl}/internal/tools/search_transport (mode: train)...`);
  try {
    const trainResults = await client.searchTransport('chennai', 'train');
    console.log(`✓ Received HTTP 200. Found ${trainResults.cards.length} train cards:`);
    trainResults.cards.forEach(c => {
      console.log(`  - ${c.name} [₹${c.amount}] (${c.depart} -> ${c.arrive}) [${c.valueState}]`);
    });
  } catch (err: any) {
    console.error(`✗ search_transport (train) failed: ${err.message} [Code: ${err.code}]`);
  }

  // 2. Direct Tool Call: search_transport (Flight)
  console.log(`\n[Step 2] Calling POST ${toolBaseUrl}/internal/tools/search_transport (mode: flight)...`);
  try {
    const flightResults = await client.searchTransport('chennai', 'flight');
    console.log(`✓ Received HTTP 200. Found ${flightResults.cards.length} flight cards:`);
    flightResults.cards.forEach(c => {
      console.log(`  - ${c.name} [₹${c.amount}] (${c.depart} -> ${c.arrive}) [${c.valueState}]`);
    });
  } catch (err: any) {
    console.error(`✗ search_transport (flight) failed: ${err.message} [Code: ${err.code}]`);
  }

  // 3. Direct Tool Call: search_stays
  console.log(`\n[Step 3] Calling POST ${toolBaseUrl}/internal/tools/search_stays (near: Chennai Consulate)...`);
  try {
    const stayResults = await client.searchStays('chennai', 'Chennai Consulate');
    console.log(`✓ Received HTTP 200. Found ${stayResults.stays.length} stay results:`);
    stayResults.stays.forEach(s => {
      console.log(`  - ${s.name} [₹${s.amount}] (${s.subtitle}) [${s.valueState}]`);
    });
  } catch (err: any) {
    console.error(`✗ search_stays failed: ${err.message} [Code: ${err.code}]`);
  }

  // 4. End-to-End Test via Local Service POST /v1/run
  const localServiceUrl = `http://127.0.0.1:${targetPort}/v1/run`;
  console.log(`\n[Step 4] Calling POST ${localServiceUrl} for Nizampet, Hyderabad -> Chennai appointment...`);

  const requestPayload: AgentRequest = {
    requestId: 'req_cross_service_' + crypto.randomUUID().slice(0, 8),
    userId: 'usr_cross_service_test',
    tripId: 'chennai',
    agent: 'trip_planner_agent',
    message: 'Plan my journey from Nizampet, Hyderabad to Chennai for a visa interview on Thursday at 10 AM for 1 traveller. Compare economical, recommended and comfortable options. Include accommodation only if necessary.',
    context: {
      toolBaseUrl,
      authToken,
      origin: { address: 'Nizampet, Hyderabad' },
      destination: { name: 'Chennai, Tamil Nadu' },
      dateRange: { startDate: '2026-11-19', endDate: '2026-11-20' },
      party: { adults: 1, children: 0, elderly: 0 },
      eventCriticality: {
        eventType: 'VISA_INTERVIEW',
        eventTime: '2026-11-19T04:30:00.000Z',
        venueName: 'U.S. Consulate General Chennai',
        venueAddress: 'Gemini Circle, Anna Salai, Chennai 600006',
        minimumArrivalBufferMinutes: 90,
        priorDayArrivalRecommended: true,
      },
      constraints: {
        budgetCap: 15000,
        currency: 'INR',
        preferredTransitModes: ['TRAIN', 'FLIGHT', 'CAB'],
      },
    },
    approval: null,
  };

  try {
    const res = await fetch(localServiceUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: JSON.stringify(requestPayload),
    });

    console.log(`[HTTP Status]: ${res.status} ${res.statusText}`);
    const resBody = await res.json();

    if (res.ok) {
      const validated = AgentResponse.parse(resBody);
      const tripPlans = TripPlans.parse(validated.data.plans);
      console.log('✓ Response strictly validated against AgentResponse and TripPlans contracts!');
      console.log(`\nPlans Generated (${tripPlans.plans.length}):`);
      tripPlans.plans.forEach(p => {
        console.log(` - [${p.tab.toUpperCase()}] ${p.title} Total: ₹${p.total} (${p.legs.length} legs)`);
      });
    } else {
      console.error('✗ Service returned error response:', resBody);
    }
  } catch (err: any) {
    console.error(`✗ Local service request failed: ${err.message}`);
  }
}

runCrossServiceTest().catch(console.error);

