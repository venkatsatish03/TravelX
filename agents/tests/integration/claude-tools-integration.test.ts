import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { groqClient } from '../../src/integrations/groq/groq.client.js';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { buildApp } from '../../src/app.js';
import { AgentResponse as OriginalAgentResponse } from '../../src/shared/contracts/agent.js';
import { TripPlans } from '../../src/shared/contracts/plan.js';
import { ClaudeToolsClient } from '../../src/integrations/claude/claude-tools.client.js';
import { withBackendEnvelope } from '../helpers/backend-envelope.js';

describe('Claude Backend Integration & Isolated Tool Mock Tests', () => {
  let mockServer: http.Server;
  let mockServerUrl: string;
  let receivedAuthHeaders: string[] = [];
  let fastifyApp: any;

  beforeAll(async () => {
    // 1. Setup local HTTP test server that simulates Claude's tool endpoints
    mockServer = http.createServer(withBackendEnvelope((req, res) => {
      const authHeader = req.headers['authorization'] || '';
      receivedAuthHeaders.push(authHeader);

      let body = '';
      req.on('data', chunk => {
        body += chunk;
      });

      req.on('end', () => {
        let parsed: any = {};
        try {
          parsed = body ? JSON.parse(body) : {};
        } catch {
          // ignore
        }

        const url = req.url || '';

        // Endpoint 1: search_transport
        if (url.includes('/internal/tools/search_transport')) {
          const mode = parsed.mode;
          if (mode === 'train') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(
              JSON.stringify({
                title: 'TRAIN options for chennai',
                subtitle: 'Official RailRadar published schedules',
                filters: ['Earliest', 'Cheapest', 'Fastest'],
                warnings: [],
                cards: [
                  {
                    id: 'train_12760_charminar',
                    mode: 'train',
                    name: 'Charminar Express (12760)',
                    travelClass: 'SL',
                    amount: 440,
                    depart: '18:00',
                    arrive: '07:00',
                    departAt: '2026-11-15T18:00:00+05:30',
                    arriveAt: '2026-11-15T07:00:00+05:30',
                    duration: '13h 00m',
                    durationMin: 780,
                    from: 'Hyderabad Deccan (HYB)',
                    tag: 'Overnight Feasible Sleeper',
                    tone: 'ok',
                    note: 'Departs Hyderabad 18:00, arrives Chennai Central 07:00 AM (3h buffer before 10 AM appointment)',
                    valueState: 'estimate',
                    retrievedAt: new Date().toISOString(),
                  },
                  {
                    id: 'train_12604_chennai_mail',
                    mode: 'train',
                    name: 'Hyderabad - Chennai Central Express (12604)',
                    travelClass: '3A',
                    amount: 1120,
                    depart: '16:45',
                    arrive: '05:40',
                    departAt: '2026-11-15T16:45:00+05:30',
                    arriveAt: '2026-11-15T05:40:00+05:30',
                    duration: '12h 55m',
                    durationMin: 775,
                    from: 'Hyderabad (HYB)',
                    tag: 'Overnight AC Feasible',
                    tone: 'ok',
                    note: 'Departs 16:45, arrives 05:40 AM with generous 4h 20m buffer',
                    valueState: 'estimate',
                    retrievedAt: new Date().toISOString(),
                  },
                  {
                    id: 'train_12759_day_express',
                    mode: 'train',
                    name: 'Day Express (12759)',
                    travelClass: '2S',
                    amount: 210,
                    depart: '06:30',
                    arrive: '14:15',
                    departAt: '2026-11-15T06:30:00+05:30',
                    arriveAt: '2026-11-15T14:15:00+05:30',
                    duration: '7h 45m',
                    durationMin: 465,
                    from: 'Secunderabad (SC)',
                    tag: 'Infeasible for 10 AM (Arrives 14:15)',
                    tone: 'risk',
                    note: 'Arrives at 14:15, after the 10:00 AM appointment time. Excluded.',
                    valueState: 'estimate',
                    retrievedAt: new Date().toISOString(),
                  },
                ],
              }),
            );
          } else if (mode === 'flight') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(
              JSON.stringify({
                title: 'FLIGHT options for chennai',
                subtitle: 'SerpApi live flight quotes',
                filters: ['Fastest', 'Direct'],
                warnings: [],
                cards: [
                  {
                    id: 'flight_6e_452',
                    mode: 'flight',
                    name: 'IndiGo 6E-452',
                    travelClass: 'Economy',
                    amount: 4150,
                    depart: '06:15',
                    arrive: '07:25',
                    departAt: '2026-11-15T06:15:00+05:30',
                    arriveAt: '2026-11-15T07:25:00+05:30',
                    duration: '1h 10m',
                    durationMin: 70,
                    from: 'RGIA Hyderabad (HYD)',
                    tag: 'Morning Flight',
                    tone: 'ok',
                    note: 'Direct flight departing HYD 06:15, arriving MAA 07:25 (2h 35m buffer)',
                    valueState: 'quote',
                    retrievedAt: new Date().toISOString(),
                  },
                  {
                    id: 'flight_6e_881_afternoon',
                    mode: 'flight',
                    name: 'IndiGo 6E-881',
                    travelClass: 'Economy',
                    amount: 3800,
                    depart: '11:30',
                    arrive: '12:40',
                    departAt: '2026-11-15T11:30:00+05:30',
                    arriveAt: '2026-11-15T12:40:00+05:30',
                    duration: '1h 10m',
                    durationMin: 70,
                    from: 'HYD Airport',
                    tag: 'Afternoon Infeasible',
                    tone: 'risk',
                    note: 'Arrives 12:40, after appointment deadline. Excluded.',
                    valueState: 'quote',
                    retrievedAt: new Date().toISOString(),
                  },
                ],
              }),
            );
          }
        }

        // Endpoint 2: search_stays
        if (url.includes('/internal/tools/search_stays')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(
            JSON.stringify({
              stays: [
                {
                  id: 'stay_taj_coromandel',
                  name: 'Taj Coromandel, Chennai',
                  subtitle: 'Nungambakkam High Road (800m from U.S. Consulate)',
                  amount: 8500,
                  nights: 1,
                  totalAmount: 8500,
                  valueState: 'quote',
                },
                {
                  id: 'stay_ibis_chennai',
                  name: 'ibis Chennai City Centre',
                  subtitle: 'Mount Road (1.5 km to Visa Centre)',
                  amount: 3200,
                  nights: 1,
                  totalAmount: 3200,
                  valueState: 'quote',
                },
              ],
              warnings: [],
            }),
          );
        }

        // Endpoint 3: estimate_commute
        if (url.includes('/internal/tools/estimate_commute')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(
            JSON.stringify({
              fromPoint: { name: 'Origin', lat: 17.385, lng: 78.4867 },
              toPoint: { name: 'Destination', lat: 13.0827, lng: 80.2707 },
              km: 5.0,
              minutes: 15,
              amount: 150,
              valueState: 'estimate',
            }),
          );
        }

        // Endpoint 4: agent-events
        if (url.includes('/internal/agent-events')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: true }));
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Endpoint not found' }));
      });
    }));

    await new Promise<void>(resolve => {
      mockServer.listen(0, '127.0.0.1', () => resolve());
    });

    const addr = mockServer.address() as AddressInfo;
    mockServerUrl = `http://127.0.0.1:${addr.port}`;

    // Build the Fastify app instance
    fastifyApp = await buildApp();
    await fastifyApp.ready();
  });

  afterAll(async () => {
    if (fastifyApp) await fastifyApp.close();
    if (mockServer) {
      await new Promise<void>(resolve => mockServer.close(() => resolve()));
    }
  });

  it('1. HTTP client calls search_transport and search_stays with Bearer token', async () => {
    receivedAuthHeaders = [];
    const client = new ClaudeToolsClient({
      baseUrl: mockServerUrl,
      token: 'test-secret-token-777',
    });

    const trains = await client.searchTransport('chennai', 'train');
    expect(trains.cards.length).toBe(3);
    expect(trains.cards[0].name).toContain('Charminar Express');

    const stays = await client.searchStays('chennai', 'Chennai Consulate');
    expect(stays.stays.length).toBe(2);
    expect(stays.stays[0].name).toContain('Taj Coromandel');

    // Verify token was forwarded in Authorization header
    expect(receivedAuthHeaders.some(h => h === 'Bearer test-secret-token-777')).toBe(true);
  });

  it('2. End-to-end Chennai scenario: Nizampet, Hyderabad -> Chennai 10 AM appointment', async () => {
    receivedAuthHeaders = [];

    const requestPayload = {
      requestId: 'req_hyd_chennai_001',
      userId: 'usr_hyd_traveler_101',
      tripId: 'chennai',
      agent: 'trip_planner_agent',
      mode: 'plan',
      message: 'Plan my journey from Nizampet, Hyderabad to Chennai for a visa interview on Thursday at 10 AM for 1 traveller. Compare economical, recommended and comfortable options. Include accommodation only if necessary.',
      context: {
        toolBaseUrl: mockServerUrl,
        authToken: 'claude-jwt-token-abc',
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

    const res = await fastifyApp.inject({
      method: 'POST',
      url: '/v1/run',
      headers: {
        'content-type': 'application/json',
      },
      payload: requestPayload,
    });

    console.log('TEST 2 RES BODY:', res.statusCode, res.body);

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);

    // 1. Must parse cleanly with original AgentResponse schema
    const validated = OriginalAgentResponse.parse(body);
    expect(validated.requestId).toBe('req_hyd_chennai_001');
    expect(validated.status).toBe('success');
    expect(validated.schemaVersion).toBe('2.0');

    // 2. data.plans must parse cleanly with TripPlans schema
    const tripPlans = TripPlans.parse(validated.data.plans);
    expect(tripPlans.plans).toHaveLength(3);

    const [rec, bud, com] = tripPlans.plans;
    expect(rec.tab).toBe('recommended');
    expect(bud.tab).toBe('budget');
    expect(com.tab).toBe('comfort');

    // 3. Feasibility enforcement:
    // Day Express (arriving at 14:15) and Afternoon flight (arriving at 12:40) MUST NOT be chosen for morning arrival!
    const recFlightLeg = rec.legs.find(l => l.kind === 'flight');
    expect(recFlightLeg).toBeDefined();
    expect(recFlightLeg?.title).toContain('IndiGo 6E-452');
    expect(recFlightLeg?.amount).toBe(4150); // Exact tool price preserved
    expect(rec.total).toBe(4150 + 240); // ₹4,390 (Flight + Cab)

    // Budget plan must use overnight feasible train (Charminar Express ₹440)
    const budTrainLeg = bud.legs.find(l => l.kind === 'train');
    expect(budTrainLeg).toBeDefined();
    expect(budTrainLeg?.title).toContain('Charminar Express');
    expect(budTrainLeg?.amount).toBe(440); // Exact tool price preserved
    expect(bud.total).toBe(440 + 40); // ₹480 (Train + Metro)

    // Comfort plan must use stay near venue (Taj Coromandel ₹8,500)
    const comStayLeg = com.legs.find(l => l.kind === 'stay');
    expect(comStayLeg).toBeDefined();
    expect(comStayLeg?.title).toContain('Taj Coromandel');
    expect(comStayLeg?.amount).toBe(8500); // Exact tool price preserved

    // 4. Exact Plan Sum Invariant: plan.total strictly equals sum of costs
    tripPlans.plans.forEach(plan => {
      const sum = plan.costs.reduce((acc, c) => acc + c.amount, 0);
      expect(plan.total).toBe(sum);
      expect(Number.isInteger(plan.total)).toBe(true);
    });

    // 5. Verify Bearer token forwarding
    expect(receivedAuthHeaders.some(h => h === 'Bearer claude-jwt-token-abc')).toBe(true);
  });

  it('3. Returns structured NOT_CONFIGURED error when toolBaseUrl is absent', async () => {
    const unconfiguredPayload = {
      requestId: 'req_unconfigured_001',
      userId: 'usr_test_002',
      tripId: 'chennai',
      agent: 'trip_planner_agent',
      mode: 'plan',
      message: 'Plan a trip to Chennai',
      context: {
        // no toolBaseUrl
      },
      approval: null,
    };

    // Save and clear env var temporarily
    const saved = process.env.CLAUDE_TOOL_BASE_URL;
    delete process.env.CLAUDE_TOOL_BASE_URL;
    delete process.env.TOOL_BASE_URL;

    try {
      const res = await fastifyApp.inject({
        method: 'POST',
        url: '/v1/run',
        headers: { 'content-type': 'application/json' },
        payload: unconfiguredPayload,
      });

      console.log('TEST 3 RES BODY:', res.statusCode, res.body);

      expect(res.statusCode).toBe(503);
      const errBody = JSON.parse(res.body);
      expect(errBody.code).toBe('NOT_CONFIGURED');
    } finally {
      if (saved) process.env.CLAUDE_TOOL_BASE_URL = saved;
    }
  });

  it('4. Handles UNAVAILABLE state cleanly when Claude tool endpoint is unreachable', async () => {
    vi.spyOn(groqClient, 'generateText').mockResolvedValueOnce(
      JSON.stringify({
        title: 'Hyderabad → Chennai',
        origin: 'Hyderabad',
        travellers: 1,
        events: [{ label: 'Appointment', at: '2026-11-20T10:00:00+05:30', placeText: 'Chennai' }],
      }) as never,
    );
    const unreachablePayload = {
      requestId: 'req_unreachable_001',
      userId: 'usr_test_003',
      tripId: 'chennai',
      agent: 'trip_planner_agent',
      mode: 'plan',
      message: 'Plan a trip to Chennai',
      context: {
        toolBaseUrl: 'http://127.0.0.1:59999', // Non-listening port
      },
      approval: null,
    };

    const res = await fastifyApp.inject({
      method: 'POST',
      url: '/v1/run',
      headers: { 'content-type': 'application/json' },
      payload: unreachablePayload,
    });

    // Tool failures come back as an AgentResponse with status 'failed' and the reason in warnings.
    expect(res.statusCode).toBe(200);
    const errBody = JSON.parse(res.body);
    expect(errBody.status).toBe('failed');
    expect(errBody.warnings.join(' ')).toMatch(/Failed to reach|timed out|UNAVAILABLE/);
  });
});
