import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { groqClient } from '../../src/integrations/groq/groq.client.js';
import { buildApp } from '../../src/app.js';
import { AgentResponse } from '../../src/shared/contracts/agent.js';
import { computeTotals, Journey, validateJourney } from '../../src/shared/contracts/journey.js';
import { card, FakeGateway, startFakeGateway, stay } from '../helpers/fake-tool-gateway.js';

const P = {
  hyderabad: { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
  kacheguda: { name: 'Kacheguda', lat: 17.38927, lng: 78.4991849 },
  bengaluru: { name: 'Bengaluru', lat: 12.9767936, lng: 77.590082 },
  ksr: { name: 'KSR Bengaluru', lat: 12.97759, lng: 77.5684 },
  kial: { name: 'Kempegowda International Airport Bengaluru', lat: 13.1976048, lng: 77.7074856 },
  bom: { name: 'Chhatrapati Shivaji Maharaj International Airport Mumbai', lat: 19.0901376, lng: 72.8638223 },
  naviMumbai: { name: 'Navi Mumbai', lat: 19.0308262, lng: 73.0198537 },
};

describe('Tavira Journey AI & Tool Gateway Joint Integration Tests', () => {
  let gateway: FakeGateway;
  let toolGatewayBaseUrl: string;
  let fastifyApp: any;

  beforeAll(async () => {
    // A fixed date before the events (15–16 Nov): the planner never plans in the past or within 2 h of now.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-10T09:00:00+05:30'));
    // Groq is the only event extractor (no regex or sample fallback), so stub its answer.
    vi.spyOn(groqClient, 'generateText').mockResolvedValue(
      JSON.stringify({
        title: 'Hyderabad → Bangalore → Navi Mumbai',
        origin: 'Hyderabad',
        travellers: 1,
        events: [
          { label: 'Interview', date: '2026-11-15', time: '12:00', placeText: 'Bangalore' },
          { label: 'Conference', date: '2026-11-16', time: '10:00', placeText: 'Navi Mumbai' },
        ],
        returnTrip: null,
      }) as never,
    );

    // A fake of the other backend's /internal/tools/* endpoints: geo-aware commutes, a timetable, one hotel.
    gateway = await startFakeGateway({
      places: { hyderabad: P.hyderabad, bangalore: P.bengaluru, bengaluru: P.bengaluru, 'navi mumbai': P.naviMumbai },
      timetable: [
        card({ id: 'trn_12785', mode: 'train', name: '12785 Ashokapuram SF Express', travelClass: 'SL', amount: 395, departAt: '2026-11-14T19:05:00+05:30', arriveAt: '2026-11-15T06:10:00+05:30', fromPoint: P.kacheguda, toPoint: P.ksr }),
        card({ id: 'flt_qp_1331', mode: 'flight', name: 'Akasa Air QP 1331', amount: 19935, departAt: '2026-11-16T05:35:00+05:30', arriveAt: '2026-11-16T07:35:00+05:30', fromPoint: P.kial, toPoint: P.bom }),
        card({ id: 'flt_6e_241', mode: 'flight', name: 'IndiGo 6E 241', amount: 8400, departAt: '2026-11-16T06:00:00+05:30', arriveAt: '2026-11-16T07:50:00+05:30', fromPoint: P.kial, toPoint: P.bom }),
      ],
      stays: [stay('sty_bloomrooms_blr', 'Bloomrooms @ City Centre Bengaluru', 3200, { lat: 12.978, lng: 77.595 })],
    });
    toolGatewayBaseUrl = gateway.url;

    fastifyApp = await buildApp({ logger: false });
    await fastifyApp.ready();
  });

  afterAll(async () => {
    vi.useRealTimers();
    await fastifyApp?.close();
    await gateway.close();
  });

  const planPayload = (requestId: string, authToken: string) => ({
    requestId,
    userId: 'usr_sanjeev',
    tripId: '6af810492701380becece7fb',
    agent: 'trip_planner_agent',
    mode: 'plan',
    message: 'I have an interview in Bangalore at 12:00 on 15 Nov, then a conference in Navi Mumbai at 10:00 on 16 Nov',
    context: {
      toolBaseUrl: toolGatewayBaseUrl,
      authToken,
      trip: {
        id: '6af810492701380becece7fb',
        title: 'Hyderabad → Bangalore → Navi Mumbai',
        status: 'draft',
        travellers: 1,
        startDate: '2026-11-14',
        endDate: '2026-11-16',
        origin: 'Hyderabad',
        destination: null,
        deadline: null,
      },
      events: [],
      originPoint: P.hyderabad,
      preferences: {},
      travellerAge: 28,
    },
    approval: null,
  });

  it('Test 1: Plan Mode (/v1/run) - calls tool gateway, forwards token, and builds a journey that passes the Journey rules', async () => {
    gateway.calls.length = 0;
    const testBearerToken = 'test_joint_token_xyz_888';
    const res = await fastifyApp.inject({
      method: 'POST',
      url: '/v1/run',
      headers: { authorization: `Bearer ${testBearerToken}` },
      payload: planPayload('req_joint_plan_001', testBearerToken),
    });

    expect(res.statusCode).toBe(200);
    const validated = AgentResponse.parse(JSON.parse(res.payload));
    expect(validated.status).toBe('success');
    expect(validated.schemaVersion).toBe('2.0');

    // Every tool call carries the caller's token.
    expect(gateway.calls.length).toBeGreaterThanOrEqual(4);
    for (const call of gateway.calls) expect(call.auth).toBe(`Bearer ${testBearerToken}`);
    expect(gateway.calls.filter((c) => c.tool === 'search_transport').length).toBeGreaterThanOrEqual(2);
    expect(gateway.calls.filter((c) => c.tool === 'estimate_commute').length).toBeGreaterThanOrEqual(2);
    expect(gateway.calls.filter((c) => c.tool === 'search_stays').length).toBeGreaterThanOrEqual(1);

    const data = validated.data as any;
    expect(data.trip.title).toBe('Hyderabad → Bangalore → Navi Mumbai');
    expect(data.trip.travellers).toBe(1);
    expect(data.trip.events).toEqual([
      { label: 'Interview', at: '2026-11-15T12:00:00+05:30', placeText: 'Bangalore' },
      { label: 'Conference', at: '2026-11-16T10:00:00+05:30', placeText: 'Navi Mumbai' },
    ]);

    const journey: Journey = Journey.parse(data.journey);
    expect(journey.tripId).toBe('6af810492701380becece7fb');
    expect(journey.currency).toBe('INR');
    expect(journey.stages.map((s) => s.id)).toEqual([
      'e1-to-station',
      'e1-train',
      'e1-to-venue',
      'e1-event',
      's2-to-stay',
      's2-night1',
      'e2-to-airport',
      'e2-flight',
      'e2-to-venue',
      'e2-event',
    ]);
    const [toStation, train, toVenue, interview, toStay, night, toAirport, flight, toConference, conference] = journey.stages;

    // No same-day option reaches the noon interview, so the overnight train the evening before.
    expect(toStation).toMatchObject({ order: 1, kind: 'commute', mode: 'cab', valueState: 'estimate' });
    expect(train).toMatchObject({ order: 2, kind: 'transport', title: '12785 Ashokapuram SF Express', mode: 'train', amount: 395, valueState: 'estimate' });
    expect(train.extras.map((e) => e.title)).toEqual(['Snack break']);
    expect(train.source).toMatchObject({ name: 'search_transport:train' });
    expect(toVenue).toMatchObject({ kind: 'commute', mode: 'cab' });
    expect(Date.parse(toVenue.startAt) - Date.parse(train.endAt)).toBeGreaterThanOrEqual(30 * 60000);
    expect(Date.parse(interview.startAt) - Date.parse(toVenue.endAt)).toBeGreaterThanOrEqual(30 * 60000);
    expect(interview).toMatchObject({ kind: 'event', title: 'Interview', locked: true, amount: null, valueState: 'unknown' });
    expect(interview.event).toMatchObject({ label: 'Interview', at: '2026-11-15T12:00:00+05:30' });

    // The night in Bengaluru, then the cheaper of the two morning flights that make 10 AM.
    expect(toStay).toMatchObject({ kind: 'commute', title: 'Cab to Bloomrooms @ City Centre Bengaluru' });
    expect(night).toMatchObject({ kind: 'stay', title: 'Bloomrooms @ City Centre Bengaluru', amount: 3200, valueState: 'quote' });
    expect(night.endAt).toBe(toAirport.startAt);
    expect(flight).toMatchObject({ kind: 'transport', title: 'IndiGo 6E 241', mode: 'flight', amount: 8400, valueState: 'quote' });
    expect(flight.source).toMatchObject({ name: 'search_transport:flight' });
    expect(Date.parse(conference.startAt) - Date.parse(toConference.endAt)).toBeGreaterThanOrEqual(30 * 60000);
    expect(conference).toMatchObject({ kind: 'event', title: 'Conference', locked: true });
    expect(conference.event?.at).toBe('2026-11-16T10:00:00+05:30');

    const valResult = validateJourney(
      { stages: journey.stages },
      {
        events: [
          { id: 'ev_1', label: 'Interview', at: '2026-11-15T12:00:00+05:30' },
          { id: 'ev_2', label: 'Conference', at: '2026-11-16T10:00:00+05:30' },
        ],
      },
    );
    expect(valResult.errors).toEqual([]);

    expect(journey.totals).toEqual(computeTotals(journey.stages, 1));
    expect(journey.totals.headline).toBe('person');
  });

  it('Test 2: Replan Mode (/v1/run) - replans downstream stage while preserving prior stages', async () => {
    const initRes = await fastifyApp.inject({ method: 'POST', url: '/v1/run', payload: planPayload('req_joint_plan_002', 'test_token') });
    const currentJourney = JSON.parse(initRes.payload).data.journey;
    const flightIndex = currentJourney.stages.findIndex((s: any) => s.id === 'e2-flight');
    expect(flightIndex).toBeGreaterThan(0);

    const replanRes = await fastifyApp.inject({
      method: 'POST',
      url: '/v1/run',
      payload: {
        requestId: 'req_joint_replan_001',
        userId: 'usr_sanjeev',
        tripId: '6af810492701380becece7fb',
        agent: 'trip_planner_agent',
        mode: 'replan',
        message: 'Find alternative flight to Mumbai',
        context: {
          toolBaseUrl: toolGatewayBaseUrl,
          authToken: 'test_token',
          currentJourney,
          change: { stageId: 'e2-flight', action: 'alternative', hint: 'Another morning flight' },
        },
        approval: null,
      },
    });

    expect(replanRes.statusCode).toBe(200);
    const replanBody = JSON.parse(replanRes.payload);
    expect(replanBody.status).toBe('success');
    const replannedJourney: Journey = replanBody.data.journey;
    expect(replannedJourney.version).toBe(2);

    // Every stage before the flight comes back exactly as it was.
    for (let i = 0; i < flightIndex; i++) {
      expect(replannedJourney.stages[i].id).toBe(currentJourney.stages[i].id);
      expect(replannedJourney.stages[i].title).toBe(currentJourney.stages[i].title);
      expect(replannedJourney.stages[i].amount).toBe(currentJourney.stages[i].amount);
    }
    // The flight is now the other morning card.
    expect(replannedJourney.stages[flightIndex].title).toBe('Akasa Air QP 1331');
    expect(replannedJourney.stages[flightIndex].amount).toBe(19935);
  });

  it('Test 3: Root entrypoint POST /run matches POST /v1/run', async () => {
    const payload = {
      requestId: 'req_root_run_001',
      userId: 'usr_sanjeev',
      tripId: '6af810492701380becece7fb',
      agent: 'trip_planner_agent',
      mode: 'plan',
      message: 'I have an interview in Bangalore at 12:00 on 15 Nov, then a conference in Navi Mumbai at 10:00 on 16 Nov',
      context: {
        toolBaseUrl: toolGatewayBaseUrl,
        authToken: 'test_token',
      },
      approval: null,
    };

    const res = await fastifyApp.inject({
      method: 'POST',
      url: '/run',
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.status).toBe('success');
    expect(body.data.journey.stages).toHaveLength(10);
  });

  it('Test 4: Error Handling - Missing toolBaseUrl returns 503 NOT_CONFIGURED', async () => {
    const payload = {
      requestId: 'req_err_001',
      userId: 'usr_sanjeev',
      tripId: 'trip_no_tools',
      agent: 'trip_planner_agent',
      mode: 'plan',
      message: 'Plan my trip',
      context: {
        // Missing toolBaseUrl
      },
      approval: null,
    };

    const res = await fastifyApp.inject({
      method: 'POST',
      url: '/v1/run',
      payload,
    });

    expect(res.statusCode).toBe(503);
    const body = JSON.parse(res.payload);
    expect(body.code).toBe('NOT_CONFIGURED');
  });

  it('Test 5: Error Handling - Unreachable tool gateway returns status failed with the reason', async () => {
    const payload = {
      requestId: 'req_err_002',
      userId: 'usr_sanjeev',
      tripId: 'trip_unreachable',
      agent: 'trip_planner_agent',
      mode: 'plan',
      message: 'Plan my trip to interview in Bangalore at 12:00 on 15 Nov',
      context: {
        toolBaseUrl: 'http://127.0.0.1:59999', // Closed port
        authToken: 'xyz',
      },
      approval: null,
    };

    const res = await fastifyApp.inject({
      method: 'POST',
      url: '/v1/run',
      payload,
    });

    // Tool failures come back as an AgentResponse with status 'failed' and the reason in warnings.
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    expect(body.status).toBe('failed');
    expect(body.warnings.join(' ')).toMatch(/Failed to reach the tools endpoint/);
  });
});

