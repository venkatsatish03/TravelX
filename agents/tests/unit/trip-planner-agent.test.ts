import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { v4 as uuidv4 } from 'uuid';
import { TripPlannerAgent } from '../../src/agents/trip-planner/trip-planner.agent.js';
import { AgentRequest } from '../../src/shared/contracts/agent-request.schema.js';
import { enveloped } from '../helpers/backend-envelope.js';

describe('Agent 1: Trip Planner Agent (SRS-01)', () => {
  const planner = new TripPlannerAgent();

  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(enveloped(async (url: any, init?: any) => {
      const urlStr = String(url);
      if (urlStr.includes('/search_transport')) {
        const body = JSON.parse(init?.body || '{}');
        if (body.mode === 'flight') {
          return new Response(
            JSON.stringify({
              title: 'Flights for Trip',
              subtitle: 'SerpApi real flight quotes',
              filters: ['Non-stop', 'Morning'],
              cards: [
                {
                  id: 'fl_001',
                  mode: 'flight',
                  name: 'Air India AI-501',
                  travelClass: 'Economy',
                  amount: 25000,
                  depart: '06:00',
                  arrive: '14:00',
                  departAt: '2026-11-15T06:00:00+05:30',
                  arriveAt: '2026-11-15T14:00:00+05:30',
                  duration: '8h 00m',
                  durationMin: 480,
                  from: 'HYD',
                  tag: 'Direct Feasible Flight',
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
              title: 'Trains for Trip',
              subtitle: 'RailRadar official IR-table schedules',
              filters: ['Express', 'Superfast'],
              cards: [
                {
                  id: 'tr_001',
                  mode: 'train',
                  name: 'Rajdhani Express (12437)',
                  travelClass: '3A',
                  amount: 1450,
                  depart: '12:45',
                  arrive: '06:00',
                  departAt: '2026-11-15T12:45:00+05:30',
                  arriveAt: '2026-11-15T06:00:00+05:30',
                  duration: '17h 15m',
                  durationMin: 1035,
                  from: 'Secunderabad (SC)',
                  tag: 'Superfast Express',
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
                id: 'stay_hotel_prime',
                name: 'Prime City Hotel',
                subtitle: 'Central District — Near transit hub',
                amount: 3500,
                nights: 1,
                totalAmount: 3500,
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

  const createBaseRequest = (overrides?: Partial<AgentRequest>): AgentRequest => ({
    requestId: uuidv4(),
    userId: 'usr_traveler_planner_01',
    agent: 'trip_planner_agent',
    authenticatedUserContext: {
      userId: 'usr_traveler_planner_01',
      email: 'traveler@journey.ai',
      role: 'TRAVELER',
      consentedScopes: ['trips:read', 'trips:plan'],
      timezone: 'Asia/Kolkata',
      preferredCurrency: 'INR',
    },
    userMessage: 'Plan a 5-day trip from Hyderabad to Japan for 2 people within INR 1,50,000',
    relevantTripContext: {
      origin: { address: 'Hyderabad, India' },
      destination: { name: 'Tokyo, Japan' },
      dateRange: { startDate: '2026-12-01', endDate: '2026-12-06' },
      party: { adults: 2, children: 0, elderly: 0 },
      constraints: {
        budgetCap: 150000,
        currency: 'INR',
        dietaryRestrictions: ['VEGETARIAN'],
        mobilityNeeds: [],
        preferredTransitModes: [],
        avoidTransitModes: [],
      },
    },
    explicitActionApprovals: [],
    metadata: {},
    ...overrides,
  });

  it('generates exactly three feasible proposals (Recommended, Budget, Comfort)', async () => {
    const request = createBaseRequest();
    const response = await planner.execute(request);

    expect(response.status).toBe('success');
    expect(response.agent).toBe('trip_planner_agent');
    expect(response.structuredResult.proposals).toHaveLength(3);

    const planTypes = response.structuredResult.proposals.map(p => p.planType);
    expect(planTypes).toContain('RECOMMENDED');
    expect(planTypes).toContain('BUDGET');
    expect(planTypes).toContain('COMFORT');
  });

  it('respects the hard budget cap on the Budget plan', async () => {
    const budgetCap = 80000;
    const request = createBaseRequest({
      relevantTripContext: {
        origin: { address: 'Hyderabad, India' },
        destination: { name: 'Goa, India' },
        dateRange: { startDate: '2026-11-20', endDate: '2026-11-23' },
        party: { adults: 1, children: 0, elderly: 0 },
        constraints: {
          budgetCap,
          currency: 'INR',
          dietaryRestrictions: [],
          mobilityNeeds: [],
          preferredTransitModes: [],
          avoidTransitModes: [],
        },
      },
    });

    const response = await planner.execute(request);
    const budgetPlan = response.structuredResult.proposals.find(p => p.planType === 'BUDGET');

    expect(budgetPlan).toBeDefined();
    expect(budgetPlan!.estimatedTotalBudget).toBeLessThanOrEqual(budgetCap);
  });

  it('enforces event criticality arrival buffers when visa interview is present', async () => {
    const request = createBaseRequest({
      relevantTripContext: {
        origin: { address: 'Hyderabad, India' },
        destination: { name: 'New Delhi, India' },
        dateRange: { startDate: '2026-12-10', endDate: '2026-12-12' },
        party: { adults: 1, children: 0, elderly: 0 },
        eventCriticality: {
          eventType: 'VISA_INTERVIEW',
          eventTime: '2026-12-11T09:00:00.000Z',
          venueName: 'US Embassy Consulate',
          minimumArrivalBufferMinutes: 120,
          priorDayArrivalRecommended: true,
        },
        constraints: {
          currency: 'INR',
          dietaryRestrictions: [],
          mobilityNeeds: [],
          preferredTransitModes: [],
          avoidTransitModes: [],
        },
      },
    });

    const response = await planner.execute(request);
    expect(response.warnings.some(w => typeof w === 'string' ? w.includes('arrival buffer') || w.includes('CRITICAL_EVENT_BUFFER') : (w as any).code === 'CRITICAL_EVENT_BUFFER_ENFORCED')).toBe(true);

    const recPlan = response.structuredResult.proposals.find(p => p.planType === 'RECOMMENDED');
    expect(recPlan).toBeDefined();
    const hasBuffer = recPlan!.dayWiseItinerary.some(day =>
      day.schedule.some(s => (s.bufferMinutes || 0) >= 120),
    );
    expect(hasBuffer).toBe(true);
  });

  it('requires explicit user approval before booking hold or purchase', async () => {
    const request = createBaseRequest();
    const response = await planner.execute(request);

    expect(response.structuredResult.approvalRequiredForBooking).toBe(true);
    expect(response.naturalLanguageResponse).toContain('All bookings require your explicit selection and review');
  });
});
