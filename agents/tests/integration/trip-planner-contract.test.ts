import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { tripPlannerAgent } from '../../src/agents/trip-planner/trip-planner.agent.js';
import { AgentResponseSchema } from '../../src/shared/contracts/agent-response.schema.js';
import { TripPlans, Plan } from '../../src/shared/contracts/plan.js';
import { enveloped } from '../helpers/backend-envelope.js';

describe('Trip Planner Contract Alignment & Real Execution Tests', () => {
  const testUserId = 'usr_contract_test_01';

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

  it('validates AgentResponse schema and produces exactly 3 TripPlans variants with integer INR', async () => {
    const res = await tripPlannerAgent.execute({
      requestId: crypto.randomUUID(),
      userId: testUserId,
      tripId: 'chennai',
      sessionId: 'sess_contract_01',
      authenticatedUserContext: {
        userId: testUserId,
        email: 'traveler@journey.test',
        role: 'TRAVELER',
        consentedScopes: ['read:profile'],
        timezone: 'Asia/Kolkata',
        preferredCurrency: 'INR',
      },
      agent: 'trip_planner_agent',
      userMessage: 'Plan a trip to Chennai from Bengaluru within 15000 INR budget',
      relevantTripContext: {
        destination: { name: 'Chennai, Tamil Nadu' },
        origin: { address: 'Bengaluru, Karnataka' },
        constraints: { budgetCap: 15000, currency: 'INR' },
      },
    });

    // 1. Must parse cleanly with AgentResponseSchema
    const parsedResponse = AgentResponseSchema.parse(res);
    expect(parsedResponse.status).toBe('success');

    // 2. structuredResult.plans must parse cleanly with TripPlans
    const plansData = TripPlans.parse(parsedResponse.structuredResult.plans);
    expect(plansData.plans).toHaveLength(3);

    const [rec, bud, com] = plansData.plans;
    expect(rec.tab).toBe('recommended');
    expect(bud.tab).toBe('budget');
    expect(com.tab).toBe('comfort');

    // 3. Stats must have exactly 3 entries
    expect(rec.stats).toHaveLength(3);
    expect(bud.stats).toHaveLength(3);
    expect(com.stats).toHaveLength(3);

    // 4. Whole Indian Rupees: plan total and leg amounts must be integers
    expect(Number.isInteger(rec.total)).toBe(true);
    expect(Number.isInteger(bud.total)).toBe(true);
    expect(Number.isInteger(com.total)).toBe(true);
    expect(rec.total).toBeGreaterThan(0);

    rec.legs.forEach((leg) => {
      expect(['road', 'train', 'flight', 'stay']).toContain(leg.kind);
      if (leg.amount !== null && leg.amount !== undefined) {
        expect(Number.isInteger(leg.amount)).toBe(true);
      }
    });
  });
});

