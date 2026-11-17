import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { tripPlannerAgent } from '../../src/agents/trip-planner/trip-planner.agent.js';
import { AgentResponse as OriginalAgentResponse } from '../../src/shared/contracts/agent.js';
import { TripPlans } from '../../src/shared/contracts/plan.js';
import { enveloped } from '../helpers/backend-envelope.js';

describe('Original AgentResponse Schema Compatibility', () => {
  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(enveloped(async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes('/search_transport')) {
        const body = JSON.parse(init?.body || '{}');
        if (body.mode === 'flight') {
          return new Response(
            JSON.stringify({
              title: 'Flights for Chennai',
              subtitle: 'SerpApi real flight quotes',
              filters: ['Non-stop', 'Morning'],
              cards: [
                {
                  id: 'fl_6e_6515',
                  mode: 'flight',
                  name: 'IndiGo 6E 6515',
                  travelClass: 'Economy',
                  amount: 3850,
                  depart: '05:45',
                  arrive: '07:00',
                  departAt: '2026-11-15T05:45:00+05:30',
                  arriveAt: '2026-11-15T07:00:00+05:30',
                  duration: '1h 15m',
                  durationMin: 75,
                  from: 'RGIA (HYD)',
                  tag: 'Earliest Non-Stop',
                  tone: 'ok',
                  note: 'Published quote via SerpApi Google Flights',
                  valueState: 'quote',
                  retrievedAt: new Date().toISOString(),
                },
              ],
              warnings: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        } else {
          return new Response(
            JSON.stringify({
              title: 'Trains for Chennai',
              subtitle: 'RailRadar official IR-table schedules',
              filters: ['Express', 'Superfast'],
              cards: [
                {
                  id: 'tr_12760',
                  mode: 'train',
                  name: 'Charminar Express (12760)',
                  travelClass: '3A',
                  amount: 1085,
                  depart: '18:00',
                  arrive: '07:00',
                  departAt: '2026-11-15T18:00:00+05:30',
                  arriveAt: '2026-11-15T07:00:00+05:30',
                  duration: '13h 00m',
                  durationMin: 780,
                  from: 'Hyderabad Deccan (HYB)',
                  tag: 'Overnight Superfast',
                  tone: 'ok',
                  note: 'Official IR Table Fare (estimate)',
                  valueState: 'estimate',
                  retrievedAt: new Date().toISOString(),
                },
              ],
              warnings: [],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
      }
      if (urlStr.includes('/search_stays')) {
        return new Response(
          JSON.stringify({
            stays: [
              {
                id: 'stay_taj_coromandel',
                name: 'Taj Coromandel',
                subtitle: 'MG Road, Nungambakkam — 0.8 km from US Consulate',
                amount: 8500,
                nights: 1,
                totalAmount: 8500,
                valueState: 'quote',
              },
            ],
            warnings: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (urlStr.includes('agent-events') || urlStr.includes('/events')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('proves that tripPlannerAgent response passes original AgentResponse.parse() with nested data.plans', async () => {
    const testRequestId = crypto.randomUUID();
    const testUserId = 'usr_orig_schema_compat_01';

    const rawResponse = await tripPlannerAgent.execute({
      requestId: testRequestId,
      userId: testUserId,
      tripId: 'chennai',
      sessionId: 'sess_orig_compat',
      agent: 'trip_planner_agent',
      userMessage: 'Plan a 2-day trip to Chennai for appointment at Consulate',
      authenticatedUserContext: {
        userId: testUserId,
        email: 'traveler@journey.test',
        role: 'TRAVELER',
        preferredCurrency: 'INR',
      },
      relevantTripContext: {
        origin: { address: 'Bengaluru, Karnataka' },
        destination: { name: 'Chennai, Tamil Nadu' },
        dateRange: { startDate: '2026-11-19', endDate: '2026-11-20' },
      },
    });

    // 1. Direct validation with original consumer schema
    const parsed = OriginalAgentResponse.parse(rawResponse);
    expect(parsed.requestId).toBe(testRequestId);
    expect(parsed.status).toBe('success');
    expect(parsed.schemaVersion).toBe('2.0');
    expect(parsed.data).toBeDefined();
    expect(parsed.data.plans).toBeDefined();

    // 2. Validate TripPlans shape inside data.plans
    const validatedPlans = TripPlans.parse(parsed.data.plans);
    expect(validatedPlans.plans).toHaveLength(3);
    expect(validatedPlans.tripId).toBe('chennai');

    const [rec, bud, com] = validatedPlans.plans;
    expect(rec.tab).toBe('recommended');
    expect(bud.tab).toBe('budget');
    expect(com.tab).toBe('comfort');

    // 3. Whole-rupee validation on all cost components
    expect(Number.isInteger(rec.total)).toBe(true);
    expect(Number.isInteger(bud.total)).toBe(true);
    expect(Number.isInteger(com.total)).toBe(true);
  });
});

