import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { buildApp } from '../../src/app.js';
import { FastifyInstance } from 'fastify';
import { serpApiFlightSearchProvider } from '../../src/integrations/transport/serpapi-flight-search.provider.js';

describe('Flights Search API Endpoints', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.resetAllMocks();
    app = await buildApp();
  });

  afterEach(async () => {
    await app.close();
  });

  it('validates required fields and returns 400 for malformed payload', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/flights/search',
      payload: {
        origin: 'H', // too short
        destination: '',
      },
    });

    expect(res.statusCode).toBe(400);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(false);
    expect(body.searchStatus).toBe('ERROR');
    expect(body.bookingStatus).toBe('NOT_SUPPORTED');
    expect(body.warnings.length).toBeGreaterThan(0);
  });

  it('successfully returns normalized flights through /api/v1/flights/search', async () => {
    const mockSearchResponse = {
      success: true,
      provider: 'SERPAPI' as const,
      searchStatus: 'COMPLETED' as const,
      bookingStatus: 'NOT_SUPPORTED' as const,
      searchTimestamp: new Date().toISOString(),
      currency: 'INR',
      totalResults: 1,
      flights: [
        {
          id: 'serp_flt_101',
          offerId: 'serp_flt_101',
          provider: 'SERPAPI' as const,
          airline: { name: 'IndiGo', code: '6E', logo: 'https://images.serpapi.com/6e.png' },
          flightNumber: '6E 502',
          departure: { airport: 'Rajiv Gandhi Intl', airportCode: 'HYD', terminal: 'T1', time: '2026-12-15 06:00', date: '2026-12-15' },
          arrival: { airport: 'Indira Gandhi Intl', airportCode: 'DEL', terminal: 'T3', time: '2026-12-15 08:15', date: '2026-12-15' },
          duration: { totalMinutes: 135, formatted: '2h 15m' },
          stops: 0,
          layovers: [],
          aircraft: 'Airbus A320neo',
          travelClass: 'Economy',
          price: { amount: 4800, currency: 'INR', formatted: '₹4,800' },
          carbonEmissions: { thisFlightGrams: 120000, typicalForRouteGrams: 140000, differencePercent: -14 },
          bookingUrl: 'https://flights.google.com/test-booking',
          searchTimestamp: new Date().toISOString(),
          resultSource: 'LIVE_API' as const,
          searchStatus: 'SEARCH_RESULT' as const,
          priceStatus: 'PRICE_UNVERIFIED' as const,
          bookingStatus: 'NOT_SUPPORTED' as const,
          bookingLinkStatus: 'BOOKING_LINK_AVAILABLE' as const,
          legs: [],
          extensions: [],
          type: 'best_flight' as const,
        },
      ],
      warnings: [],
    };

    vi.spyOn(serpApiFlightSearchProvider, 'searchFlights').mockResolvedValueOnce(mockSearchResponse as any);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/flights/search',
      payload: {
        origin: 'HYD',
        destination: 'DEL',
        departureDate: '2026-12-15',
        tripType: 'ONE_WAY',
        adults: 1,
        cabinClass: 'ECONOMY',
        currency: 'INR',
        nonStop: true,
      },
    });

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.success).toBe(true);
    expect(body.provider).toBe('SERPAPI');
    expect(body.searchStatus).toBe('COMPLETED');
    expect(body.bookingStatus).toBe('NOT_SUPPORTED');
    expect(body.flights).toHaveLength(1);
    expect(body.flights[0].price.formatted).toBe('₹4,800');
    expect(body.flights[0].bookingUrl).toBe('https://flights.google.com/test-booking');
  });

  it('supports endpoint mounting on both /v1/flights/search and root /flights/search', async () => {
    vi.spyOn(serpApiFlightSearchProvider, 'searchFlights').mockResolvedValueOnce({
      success: true,
      provider: 'SERPAPI',
      searchStatus: 'NO_FLIGHTS_FOUND',
      bookingStatus: 'NOT_SUPPORTED',
      searchTimestamp: new Date().toISOString(),
      currency: 'INR',
      totalResults: 0,
      flights: [],
      warnings: ['No flights found'],
    } as any);

    const resV1 = await app.inject({
      method: 'POST',
      url: '/v1/flights/search',
      payload: {
        origin: 'HYD',
        destination: 'DEL',
        departureDate: '2026-12-15',
      },
    });
    expect(resV1.statusCode).toBe(200);

    vi.spyOn(serpApiFlightSearchProvider, 'searchFlights').mockResolvedValueOnce({
      success: true,
      provider: 'SERPAPI',
      searchStatus: 'NO_FLIGHTS_FOUND',
      bookingStatus: 'NOT_SUPPORTED',
      searchTimestamp: new Date().toISOString(),
      currency: 'INR',
      totalResults: 0,
      flights: [],
      warnings: ['No flights found'],
    } as any);

    const resRoot = await app.inject({
      method: 'POST',
      url: '/flights/search',
      payload: {
        origin: 'HYD',
        destination: 'DEL',
        departureDate: '2026-12-15',
      },
    });
    expect(resRoot.statusCode).toBe(200);
  });
});

