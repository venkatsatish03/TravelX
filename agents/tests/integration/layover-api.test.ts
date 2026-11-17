import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildApp } from '../../src/app.js';
import { FastifyInstance } from 'fastify';

describe('Layover API Endpoints (/v1/layover)', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.resetAllMocks();
    app = await buildApp();
  });

  afterEach(async () => {
    await app.close();
  });

  it('POST /api/v1/layover/detect validates payload and returns 400 on malformed input', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/layover/detect',
      payload: {
        journeySegments: [], // Requires at least 1 segment
      },
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(false);
    expect(body.error).toContain('Validation failed');
  });

  it('POST /api/v1/layover/detect successfully detects connection layover and buffers', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/layover/detect',
      payload: {
        journeySegments: [
          {
            segmentId: 'seg-1',
            transportMode: 'FLIGHT',
            operator: 'IndiGo',
            serviceNumber: '6E 501',
            origin: { name: 'Bengaluru Airport', code: 'BLR', terminal: 'T1', city: 'Bengaluru', country: 'India' },
            destination: { name: 'Mumbai Airport', code: 'BOM', terminal: 'T2', city: 'Mumbai', country: 'India' },
            departureTime: '2026-11-20T08:00:00Z',
            arrivalTime: '2026-11-20T09:40:00Z',
            durationMinutes: 100,
            providerSource: 'SERPAPI',
            isSelfTransfer: false,
          },
          {
            segmentId: 'seg-2',
            transportMode: 'FLIGHT',
            operator: 'IndiGo',
            serviceNumber: '6E 502',
            origin: { name: 'Mumbai Airport', code: 'BOM', terminal: 'T2', city: 'Mumbai', country: 'India' },
            destination: { name: 'Delhi Airport', code: 'DEL', terminal: 'T3', city: 'Delhi', country: 'India' },
            departureTime: '2026-11-20T14:40:00Z',
            arrivalTime: '2026-11-20T17:00:00Z',
            durationMinutes: 140,
            providerSource: 'SERPAPI',
            isSelfTransfer: false,
          },
        ],
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.totalConnections).toBe(1);
    expect(body.connections[0].connectionHub.name).toBe('Mumbai Airport');
    expect(body.connections[0].scheduledLayoverMinutes).toBe(300);
    expect(body.connections[0].usableFreeTimeMinutes).toBeGreaterThan(150);
  });

  it('POST /api/v1/layover/plan returns comprehensive layover experience', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/layover/plan',
      payload: {
        journeySegments: [
          {
            segmentId: 'seg-1',
            transportMode: 'FLIGHT',
            operator: 'Air India',
            serviceNumber: 'AI 101',
            origin: { name: 'Chennai Airport', code: 'MAA', city: 'Chennai', country: 'India' },
            destination: { name: 'Delhi Airport', code: 'DEL', terminal: 'T3', city: 'Delhi', country: 'India' },
            departureTime: '2026-11-20T07:00:00Z',
            arrivalTime: '2026-11-20T09:45:00Z',
            durationMinutes: 165,
            providerSource: 'SERPAPI',
            isSelfTransfer: false,
          },
          {
            segmentId: 'seg-2',
            transportMode: 'FLIGHT',
            operator: 'Air India',
            serviceNumber: 'AI 102',
            origin: { name: 'Delhi Airport', code: 'DEL', terminal: 'T3', city: 'Delhi', country: 'India' },
            destination: { name: 'London Heathrow', code: 'LHR', terminal: 'T2', city: 'London', country: 'United Kingdom' },
            departureTime: '2026-11-20T15:30:00Z',
            arrivalTime: '2026-11-20T20:15:00Z',
            durationMinutes: 525,
            providerSource: 'SERPAPI',
            isSelfTransfer: false,
          },
        ],
        userPreferencesOverride: {
          dietary: ['Vegetarian'],
          budget: 'MODERATE',
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.connection).toBeDefined();
    expect(body.safety).toBeDefined();
    expect(body.safety.canLeaveHub).toBeDefined();
    expect(body.recommendations).toBeDefined();
    expect(body.recommendations.facilities.length).toBeGreaterThan(0);
    expect(body.itinerary).toBeDefined();
    expect(body.itinerary.items.length).toBeGreaterThan(0);
    expect(body.itinerary.returnToHubBy).toBeDefined();
    expect(body.appliedPreferences.dietary).toContain('Vegetarian');
  });
});

