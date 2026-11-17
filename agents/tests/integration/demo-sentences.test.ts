import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { groqClient } from '../../src/integrations/groq/groq.client.js';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { buildApp } from '../../src/app.js';
import { AgentResponse } from '../../src/shared/contracts/agent.js';
import { withBackendEnvelope } from '../helpers/backend-envelope.js';

describe('Demo Proof Sentences Integration Tests', () => {
  let toolGatewayServer: http.Server;
  let toolGatewayBaseUrl: string;
  let fastifyApp: any;

  beforeAll(async () => {
    toolGatewayServer = http.createServer(
      withBackendEnvelope((req, res) => {
        let bodyStr = '';
        req.on('data', (chunk) => {
          bodyStr += chunk;
        });

        req.on('end', () => {
          let body: any = {};
          try {
            body = bodyStr ? JSON.parse(bodyStr) : {};
          } catch {
            // ignore
          }

          const url = req.url || '';

          if (url.includes('/internal/tools/search_transport')) {
            const toStr = JSON.stringify(body.to).toLowerCase();
            const fromStr = JSON.stringify(body.from).toLowerCase();

            if (toStr.includes('chennai')) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(
                JSON.stringify({
                  title: 'Flight options to Chennai',
                  subtitle: 'Direct flight schedules',
                  filters: ['All Flights'],
                  cards: [
                    {
                      id: 'flt_6e_452',
                      mode: 'flight',
                      name: 'IndiGo 6E 452',
                      travelClass: 'Economy',
                      amount: 4150,
                      depart: '06:15',
                      arrive: '07:25',
                      departAt: '2026-11-20T06:15:00+05:30',
                      arriveAt: '2026-11-20T07:25:00+05:30',
                      duration: '1h 10m',
                      durationMin: 70,
                      from: 'RGIA Hyderabad',
                      tag: 'Non-stop Morning',
                      tone: 'ok',
                      note: 'Direct flight',
                      valueState: 'quote',
                      retrievedAt: '2026-11-14T10:00:00.000Z',
                      fromPoint: { name: 'RGIA Hyderabad', lat: 17.2403, lng: 78.4294 },
                      toPoint: { name: 'Chennai International Airport', lat: 12.9941, lng: 80.1709 },
                    },
                  ],
                }),
              );
            }

            if (toStr.includes('pune')) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(
                JSON.stringify({
                  title: 'Train options to Pune',
                  subtitle: 'Official RailRadar published schedules',
                  filters: ['All Trains'],
                  cards: [
                    {
                      id: 'trn_12702',
                      mode: 'train',
                      name: '12702 Hussainsagar Express',
                      travelClass: '3A',
                      amount: 1120,
                      depart: '14:50',
                      arrive: '03:10',
                      departAt: '2026-11-20T14:50:00+05:30',
                      arriveAt: '2026-11-21T03:10:00+05:30',
                      duration: '12h 20m',
                      durationMin: 740,
                      from: 'Hyderabad Deccan',
                      tag: 'Overnight Superfast',
                      tone: 'ok',
                      note: 'Overnight express',
                      valueState: 'estimate',
                      retrievedAt: '2026-11-14T10:00:00.000Z',
                      fromPoint: { name: 'Hyderabad Deccan', lat: 17.392, lng: 78.468 },
                      toPoint: { name: 'Pune Junction', lat: 18.528, lng: 73.874 },
                    },
                  ],
                }),
              );
            }

            if (toStr.includes('mumbai')) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(
                JSON.stringify({
                  title: 'Train options: Pune to Mumbai',
                  subtitle: 'Intercity rail schedules',
                  filters: ['All Trains'],
                  cards: [
                    {
                      id: 'trn_12124',
                      mode: 'train',
                      name: '12124 Deccan Queen Superfast Express',
                      travelClass: 'CC',
                      amount: 385,
                      depart: '11:15',
                      arrive: '14:30',
                      departAt: '2026-11-21T11:15:00+05:30',
                      arriveAt: '2026-11-21T14:30:00+05:30',
                      duration: '3h 15m',
                      durationMin: 195,
                      from: 'Pune Junction',
                      tag: 'Intercity Express',
                      tone: 'ok',
                      note: 'Superfast express connection',
                      valueState: 'estimate',
                      retrievedAt: '2026-11-14T10:00:00.000Z',
                      fromPoint: { name: 'Pune Junction', lat: 18.528, lng: 73.874 },
                      toPoint: { name: 'CSMT Mumbai', lat: 18.940, lng: 72.835 },
                    },
                  ],
                }),
              );
            }

            if (toStr.includes('araku')) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              return res.end(
                JSON.stringify({
                  title: 'Train options to Araku',
                  subtitle: 'Overnight connectivity schedules',
                  filters: ['All Trains'],
                  cards: [
                    {
                      id: 'trn_18046',
                      mode: 'train',
                      name: '18046 East Coast Express',
                      travelClass: 'SL',
                      amount: 420,
                      depart: '05:00',
                      arrive: '19:30',
                      departAt: '2026-11-27T05:00:00+05:30',
                      arriveAt: '2026-11-27T19:30:00+05:30',
                      duration: '14h 30m',
                      durationMin: 870,
                      from: 'Secunderabad Junction',
                      tag: 'Overnight Express',
                      tone: 'ok',
                      note: 'Overnight train',
                      valueState: 'estimate',
                      retrievedAt: '2026-11-14T10:00:00.000Z',
                      fromPoint: { name: 'Secunderabad Junction', lat: 17.434, lng: 78.501 },
                      toPoint: { name: 'Araku Railway Station', lat: 18.327, lng: 82.876 },
                    },
                  ],
                }),
              );
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(
              JSON.stringify({
                title: 'No options',
                subtitle: 'No matching schedules',
                filters: [],
                cards: [],
              }),
            );
          }

          if (url.includes('/internal/tools/estimate_commute')) {
            // Resolve place names like the real gateway does (the planner decides local vs intercity by distance).
            const cities: Record<string, { name: string; lat: number; lng: number }> = {
              hyderabad: { name: 'Hyderabad', lat: 17.385, lng: 78.486 },
              chennai: { name: 'Chennai', lat: 13.0827, lng: 80.2707 },
              pune: { name: 'Pune', lat: 18.5204, lng: 73.8567 },
              mumbai: { name: 'Mumbai', lat: 18.94, lng: 72.835 },
              araku: { name: 'Araku', lat: 18.327, lng: 82.876 },
            };
            const point = (p: unknown, fallback: { name: string; lat: number; lng: number }) =>
              typeof p === 'object' && p !== null
                ? p
                : Object.entries(cities).find(([k]) => String(p).toLowerCase().includes(k))?.[1] ?? fallback;
            // Distance-based like the real gateway, so a 476 km "cab" can never pass as a 15 min ride.
            const fromPoint = point(body.from, { name: 'Point A', lat: 17.385, lng: 78.486 }) as { lat: number; lng: number };
            const toPoint = point(body.to, { name: 'Point B', lat: 17.389, lng: 78.499 }) as { lat: number; lng: number };
            const rad = (d: number) => (d * Math.PI) / 180;
            const h = Math.sin(rad(toPoint.lat - fromPoint.lat) / 2) ** 2 + Math.cos(rad(fromPoint.lat)) * Math.cos(rad(toPoint.lat)) * Math.sin(rad(toPoint.lng - fromPoint.lng) / 2) ** 2;
            const km = Math.max(5.2, Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 1.3 * 10) / 10);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(
              JSON.stringify({
                fromPoint,
                toPoint,
                km,
                minutes: Math.max(15, Math.round((km / 40) * 60)),
                amount: Math.round(100 + km * 12),
                valueState: 'estimate',
              }),
            );
          }

          if (url.includes('/internal/tools/search_stays')) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(
              JSON.stringify({
                stays: [],
              }),
            );
          }

          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Endpoint not found' }));
        });
      }),
    );

    await new Promise<void>((resolve) => {
      toolGatewayServer.listen(0, '127.0.0.1', () => {
        const addr = toolGatewayServer.address() as AddressInfo;
        toolGatewayBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    fastifyApp = await buildApp({ logger: false });
    await fastifyApp.ready();
  });

  afterAll(async () => {
    await fastifyApp?.close();
    await new Promise<void>((resolve) => toolGatewayServer.close(() => resolve()));
  });

  it('Proof Sentence 1: "Visa interview in Chennai on 2026-11-20 at 10 AM"', async () => {
    vi.spyOn(groqClient, 'generateText').mockResolvedValueOnce(
      JSON.stringify({
        title: 'Hyderabad → Chennai',
        origin: 'Hyderabad',
        travellers: 1,
        isLeisure: false,
        events: [
          { label: 'Visa interview', at: '2026-11-20T10:00:00+05:30', placeText: 'Chennai' },
        ],
      }) as never,
    );

    const payload = {
      requestId: 'req_proof_1',
      userId: 'usr_demo',
      tripId: 'trip_proof_1',
      agent: 'trip_planner_agent',
      mode: 'plan',
      message: 'Visa interview in Chennai on 2026-11-20 at 10 AM',
      context: {
        toolBaseUrl: toolGatewayBaseUrl,
        authToken: 'test_token',
      },
      approval: null,
    };

    const res = await fastifyApp.inject({
      method: 'POST',
      url: '/v1/run',
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    const validated = AgentResponse.parse(body);

    expect(validated.status, JSON.stringify(validated.warnings)).toBe('success');
    expect(validated.data.journey).toBeDefined();
    expect(validated.data.trip.events).toHaveLength(1);
    expect(validated.data.trip.events[0].label).toBe('Visa interview');
    expect(validated.data.journey.stages.some((s: any) => s.kind === 'event')).toBe(true);
    expect(validated.data.journey.stages.some((s: any) => s.kind === 'transport')).toBe(true);
  });

  it('Proof Sentence 2: "Exam in Pune at 9 AM on 2026-11-21, then a meeting in Mumbai at 4 PM the same day"', async () => {
    vi.spyOn(groqClient, 'generateText').mockResolvedValueOnce(
      JSON.stringify({
        title: 'Hyderabad → Pune → Mumbai',
        origin: 'Hyderabad',
        travellers: 1,
        isLeisure: false,
        events: [
          { label: 'Exam', at: '2026-11-21T09:00:00+05:30', placeText: 'Pune' },
          { label: 'Meeting', at: '2026-11-21T16:00:00+05:30', placeText: 'Mumbai' },
        ],
      }) as never,
    );

    const payload = {
      requestId: 'req_proof_2',
      userId: 'usr_demo',
      tripId: 'trip_proof_2',
      agent: 'trip_planner_agent',
      mode: 'plan',
      message: 'Exam in Pune at 9 AM on 2026-11-21, then a meeting in Mumbai at 4 PM the same day',
      context: {
        toolBaseUrl: toolGatewayBaseUrl,
        authToken: 'test_token',
      },
      approval: null,
    };

    const res = await fastifyApp.inject({
      method: 'POST',
      url: '/v1/run',
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    const validated = AgentResponse.parse(body);

    expect(validated.status, JSON.stringify(validated.warnings)).toBe('success');
    expect(validated.data.journey).toBeDefined();
    expect(validated.data.trip.events).toHaveLength(2);
    expect(validated.data.trip.events[0].label).toBe('Exam');
    expect(validated.data.trip.events[1].label).toBe('Meeting');

    // Both events should be present in order in stages
    const eventStages = validated.data.journey.stages.filter((s: any) => s.kind === 'event');
    expect(eventStages).toHaveLength(2);
    expect(eventStages[0].title).toBe('Exam');
    expect(eventStages[1].title).toBe('Meeting');
  });

  it('Proof Sentence 3: "Weekend trip to Araku with 3 friends from 2026-11-27 to 2026-11-29"', async () => {
    vi.spyOn(groqClient, 'generateText').mockResolvedValueOnce(
      JSON.stringify({
        title: 'Hyderabad → Araku',
        origin: 'Hyderabad',
        destination: 'Araku',
        travellers: 4,
        startDate: '2026-11-27',
        endDate: '2026-11-29',
        isLeisure: true,
        events: [],
      }) as never,
    );

    const payload = {
      requestId: 'req_proof_3',
      userId: 'usr_demo',
      tripId: 'trip_proof_3',
      agent: 'trip_planner_agent',
      mode: 'plan',
      message: 'Weekend trip to Araku with 3 friends from 2026-11-27 to 2026-11-29',
      context: {
        toolBaseUrl: toolGatewayBaseUrl,
        authToken: 'test_token',
      },
      approval: null,
    };

    const res = await fastifyApp.inject({
      method: 'POST',
      url: '/v1/run',
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    const validated = AgentResponse.parse(body);

    expect(validated.status, JSON.stringify(validated.warnings)).toBe('success');
    expect(validated.data.journey).toBeDefined();
    expect(validated.data.trip.travellers).toBe(4);
    expect(validated.data.journey.travellers).toBe(4);

    // Leisure trip anchor event
    const eventStages = validated.data.journey.stages.filter((s: any) => s.kind === 'event');
    expect(eventStages).toHaveLength(1);
    expect(eventStages[0].title).toBe('Arrive in Araku');
    expect(validated.data.journey.stages.every((st: { kind: string; durationMin: number }) => st.kind !== 'commute' || st.durationMin <= 360)).toBe(true);
  });

  it('Proof Sentence 4: Sentence with no time -> asks a question (needs_input)', async () => {
    vi.spyOn(groqClient, 'generateText').mockResolvedValueOnce(
      JSON.stringify({
        title: 'Hyderabad → Chennai',
        origin: 'Hyderabad',
        travellers: 1,
        isLeisure: false,
        missingTime: true,
        missingTimeQuestion: 'What time is your visa interview in Chennai?',
        events: [],
      }) as never,
    );

    const payload = {
      requestId: 'req_proof_4',
      userId: 'usr_demo',
      tripId: 'trip_proof_4',
      agent: 'trip_planner_agent',
      mode: 'plan',
      message: 'Visa interview in Chennai on 2026-11-20',
      context: {
        toolBaseUrl: toolGatewayBaseUrl,
        authToken: 'test_token',
      },
      approval: null,
    };

    const res = await fastifyApp.inject({
      method: 'POST',
      url: '/v1/run',
      payload,
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.payload);
    const validated = AgentResponse.parse(body);

    expect(validated.status).toBe('needs_input');
    expect(validated.data.question).toMatch(/What time is your visa interview in Chennai\?/);
  });
});
