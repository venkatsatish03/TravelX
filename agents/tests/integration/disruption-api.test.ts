/**
 * Integration Test Suite for Disruption Agent REST API endpoints.
 */

import { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';

describe('Disruption Agent — REST API Integration', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  // 1. Health check
  it('GET /api/v1/disruptions/health should return 200 with provider readiness', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/disruptions/health',
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.service).toBe('disruption_agent');
    expect(body.status).toBe('healthy');
    expect(body.runtime).toBe('production_ready');
  });

  // 2. Flight lookup POST
  it('POST /api/v1/disruptions/flights/lookup should return normalized flight status', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/disruptions/flights/lookup',
      payload: {
        flightNumber: 'NH880',
        date: '2026-11-10',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.data.flightNumber).toBe('NH880');
    expect(body.data.sourceMetadata).toBeDefined();
    expect(body.providerStatus).toBeDefined();
  });

  // 3. Flight lookup GET
  it('GET /api/v1/disruptions/flights/:flightNumber should return flight status', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/disruptions/flights/AI101',
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.data.flightNumber).toBe('AI101');
    expect(body.providerStatus).toBeDefined();
  });

  // 4. Flight lookup validation error
  it('POST /api/v1/disruptions/flights/lookup should return 400 on invalid payload', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/disruptions/flights/lookup',
      payload: {
        flightNumber: 'X', // Too short
      },
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.code).toBe('VALIDATION_ERROR');
  });

  // 5. Transport lookup POST
  it('POST /api/v1/disruptions/transport/lookup should return transit status', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/disruptions/transport/lookup',
      payload: {
        serviceId: '12951',
        type: 'train',
        origin: 'Mumbai Central',
        destination: 'New Delhi',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.data.serviceId).toBe('12951');
    expect(body.data.operator).toContain('Indian Railways');
    expect(body.providerStatus).toBe('unavailable');
    expect(body.data.status).toBe('UNKNOWN');
    expect(body.data.delayMinutes).toBeNull();
    expect(body.data.platformOrTrack).toBeUndefined();
  });

  // 6. Transport lookup GET
  it('GET /api/v1/disruptions/transport/:serviceId should return transit status', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/disruptions/transport/12951?type=train',
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.data.serviceId).toBe('12951');
    expect(body.providerStatus).toBe('unavailable');
    expect(body.data.status).toBe('UNKNOWN');
    expect(body.data.delayMinutes).toBeNull();
  });

  // 7. Weather GET
  it('GET /api/v1/disruptions/weather should return meteorological data', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/disruptions/weather?location=Tokyo',
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.location).toBe('Tokyo');
  });

  // 8. Weather alerts GET
  it('GET /api/v1/disruptions/weather/alerts should return alert array', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/disruptions/weather/alerts?airportCode=HND',
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
  });

  // 9. General disruptions list GET
  it('GET /api/v1/disruptions should return paginated list', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/disruptions?page=1&limit=10',
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
  });

  // 10. Itinerary analyze POST
  it('POST /api/v1/disruptions/itinerary/analyze should evaluate itinerary impacts', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/disruptions/itinerary/analyze',
      payload: {
        itinerary: {
          itineraryId: 'itin-api-test',
          userId: 'test-user',
          segments: [
            {
              segmentId: 'flt-1',
              type: 'flight',
              title: 'Flight 1',
              scheduledStart: '2026-11-10T08:00:00Z',
              scheduledEnd: '2026-11-10T10:00:00Z',
            },
            {
              segmentId: 'flt-2',
              type: 'flight',
              title: 'Flight 2',
              scheduledStart: '2026-11-10T11:00:00Z',
              scheduledEnd: '2026-11-10T13:00:00Z',
              minimumConnectionTimeMinutes: 50,
            },
          ],
        },
        knownDelays: {
          'flt-1': { delayMinutes: 40, reason: 'Ground hold' },
        },
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.hasDisruptions).toBe(true);
    expect(body.data.overallUrgency).toBeDefined();
  });

  // 11. Alternatives POST
  it('POST /api/v1/disruptions/alternatives should return multimodal options or unavailable for distant date', async () => {
    // Distant future date beyond provider schedules (e.g. 2026-12-15)
    const futureRes = await app.inject({
      method: 'POST',
      url: '/api/v1/disruptions/alternatives',
      payload: {
        origin: 'Tokyo',
        destination: 'Osaka',
        departureDate: '2026-12-15',
      },
    });

    expect(futureRes.statusCode).toBe(200);
    const futureBody = JSON.parse(futureRes.body);
    expect(futureBody.providerStatus).toBe('unavailable');
    expect(futureBody.count).toBe(0);
    expect(futureBody.data.length).toBe(0);
    expect(futureBody.requestedDepartureDate).toBe('2026-12-15');

    // Near-term request returning corridor alternatives without fake IDs
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/disruptions/alternatives',
      payload: {
        origin: 'Tokyo',
        destination: 'Osaka',
        urgency: 'high',
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.count).toBeGreaterThanOrEqual(2);
    expect(
      body.data.every((alt: { bookingAuthorized: boolean }) => alt.bookingAuthorized === false),
    ).toBe(true);
  });

  // 12. Recovery POST
  it('POST /api/v1/disruptions/recovery should generate recovery plan', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/disruptions/recovery',
      headers: {
        'x-user-id': 'user-recovery-test',
      },
      payload: {
        userGoal: 'Connecting flight cancelled at HND airport',
        userLocation: 'Tokyo',
        authorizeBooking: false,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.data.recoveryId).toBeDefined();
    expect(body.data.steps.length).toBeGreaterThan(0);
    expect(body.data.requiresUserApproval).toBe(true);
    expect(body.data.authorizationGranted).toBe(false);
  });

  // 13. Monitoring Lifecycle (Start -> Query -> Delete)
  it('should support full proactive monitoring lifecycle with deduplication', async () => {
    // Start 1
    const startRes1 = await app.inject({
      method: 'POST',
      url: '/api/v1/disruptions/monitoring/start',
      headers: { 'x-user-id': 'user-mon-cycle' },
      payload: {
        transportType: 'flight',
        identifier: 'JL123',
        checkIntervalMinutes: 30,
      },
    });

    expect(startRes1.statusCode).toBe(201);
    const startBody1 = JSON.parse(startRes1.body);
    const monitorId = startBody1.data.monitorId;
    expect(monitorId).toBeDefined();

    // Start 2 (Duplicate for same user and transport should deduplicate)
    const startRes2 = await app.inject({
      method: 'POST',
      url: '/api/v1/disruptions/monitoring/start',
      headers: { 'x-user-id': 'user-mon-cycle' },
      payload: {
        transportType: 'flight',
        identifier: 'JL123',
        checkIntervalMinutes: 15,
      },
    });

    expect(startRes2.statusCode).toBe(201);
    const startBody2 = JSON.parse(startRes2.body);
    expect(startBody2.data.monitorId).toBe(monitorId);
    expect(startBody2.data.checkIntervalMinutes).toBe(15);

    // Query single
    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/disruptions/monitoring/${monitorId}`,
    });
    expect(getRes.statusCode).toBe(200);

    // List
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/disruptions/monitoring',
      headers: { 'x-user-id': 'user-mon-cycle' },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = JSON.parse(listRes.body);
    expect(listBody.total).toBeGreaterThanOrEqual(1);

    // Stop / Delete
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/disruptions/monitoring/${monitorId}`,
    });
    expect(delRes.statusCode).toBe(200);
  });

  // 14. Final Data Integrity Regressions
  describe('Disruption Agent — Final Data Integrity Regressions', () => {
    // Regression 1: Flight fallback with unverified schedule and unknown airline
    it('should return null for unverified flight schedule fields and UNKNOWN status when provider is unavailable', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/disruptions/flights/lookup',
        payload: {
          flightNumber: 'ZZ999',
          date: '2026-12-15',
        },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(false);
      expect(body.providerStatus).toBe('unavailable');
      expect(body.isLive).toBe(false);
      expect(body.data.status).toBe('UNKNOWN');
      expect(body.data.scheduledDeparture).toBeNull();
      expect(body.data.delayMinutes).toBeNull();
      expect(body.data.airline).toBeNull();
    });

    // Regression 2: Train cached-status semantics
    it('should distinguish cache hits from live status and keep status UNKNOWN with providerStatus unavailable', async () => {
      // First lookup
      const res1 = await app.inject({
        method: 'POST',
        url: '/api/v1/disruptions/transport/lookup',
        payload: {
          serviceId: '12951',
          type: 'train',
        },
      });
      expect(res1.statusCode).toBe(200);
      const body1 = JSON.parse(res1.body);
      expect(body1.success).toBe(false);
      expect(body1.providerStatus).toBe('unavailable');
      expect(body1.runningStatusKnown).toBe(false);
      expect(body1.data.status).toBe('UNKNOWN');
      expect(body1.data.delayMinutes).toBeNull();

      // Second lookup (hits in-memory cache)
      const res2 = await app.inject({
        method: 'POST',
        url: '/api/v1/disruptions/transport/lookup',
        payload: {
          serviceId: '12951',
          type: 'train',
        },
      });
      expect(res2.statusCode).toBe(200);
      const body2 = JSON.parse(res2.body);
      expect(body2.success).toBe(false);
      expect(body2.providerStatus).toBe('unavailable');
      expect(body2.liveProviderStatus).toBe('unavailable');
      expect(body2.isCached).toBe(true);
      expect(body2.runningStatusKnown).toBe(false);
      expect(body2.data.status).toBe('UNKNOWN');
      expect(body2.data.delayMinutes).toBeNull();

      // GET lookup consistency
      const getRes = await app.inject({
        method: 'GET',
        url: '/api/v1/disruptions/transport/12951?type=train',
      });
      expect(getRes.statusCode).toBe(200);
      const getBody = JSON.parse(getRes.body);
      expect(getBody.success).toBe(false);
      expect(getBody.providerStatus).toBe('unavailable');
      expect(getBody.liveProviderStatus).toBe('unavailable');
      expect(getBody.isCached).toBe(true);
      expect(getBody.runningStatusKnown).toBe(false);
      expect(getBody.data.status).toBe('UNKNOWN');
      expect(getBody.data.delayMinutes).toBeNull();
    });

    // Regression 3: Geographic relevance of weather alerts
    it('should filter weather alerts geographically within configured radius of destination', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/disruptions/weather/alerts?location=Tokyo&radiusKm=500',
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      expect(Array.isArray(body.data)).toBe(true);
      for (const alert of body.data) {
        if (alert.distanceKm !== undefined && alert.distanceKm !== null) {
          expect(alert.distanceKm).toBeLessThanOrEqual(500);
        }
        expect(['local', 'regional']).toContain(alert.scope ?? 'local');
      }
    });

    // Regression 4: Global alerts explicitly labelled
    it('should label global alerts explicitly when includeGlobal is true', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/disruptions/weather/alerts?location=Tokyo&includeGlobal=true',
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      const globalAlerts = body.data.filter((a: any) => a.scope === 'global');
      for (const alert of globalAlerts) {
        expect(alert.title).toContain('[Global]');
        expect(alert.transportImpactConfirmed).toBe(false);
        expect(alert.transportImpactConfidence).toBe(0.0);
        expect(alert.source).toBeDefined();
        expect(alert.eventTimestamp).toBeDefined();
      }
    });

    // Regression 5: METAR observation without confirmed transport impact
    it('should distinguish METAR high sensor confidence from unconfirmed transport impact', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/disruptions/weather/alerts?airportCode=HND',
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.body);
      expect(body.success).toBe(true);
      const metarAlerts = body.data.filter((a: any) => a.source === 'AviationWeather METAR');
      for (const alert of metarAlerts) {
        expect(alert.sourceMetadata.confidence).toBeGreaterThanOrEqual(0.8);
        expect(alert.transportImpactConfirmed).toBe(false);
        expect(alert.transportImpactConfidence).toBeLessThanOrEqual(0.5);
      }
    });
  });
});
