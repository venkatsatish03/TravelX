import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SerpApiFlightSearchProvider } from '../../src/integrations/transport/serpapi-flight-search.provider.js';
import { FlightSearchInput } from '../../src/shared/contracts/flight-search.schema.js';

describe('SerpApiFlightSearchProvider', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetAllMocks();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  describe('Configuration & Initialization', () => {
    it('reports NOT_CONFIGURED when SERPAPI_API_KEY is missing or empty', () => {
      delete process.env.SERPAPI_API_KEY;
      const provider = new SerpApiFlightSearchProvider('');
      expect(provider.isConfigured()).toBe(false);
    });

    it('reports isConfigured() === true when valid key is provided', () => {
      const provider = new SerpApiFlightSearchProvider('mock_serpapi_key_12345');
      expect(provider.isConfigured()).toBe(true);
    });

    it('returns NOT_CONFIGURED response structure when key is absent', async () => {
      const provider = new SerpApiFlightSearchProvider('');
      const result = await provider.searchFlights({
        origin: 'HYD',
        destination: 'DEL',
        departureDate: '2026-12-15',
      });

      expect(result.success).toBe(false);
      expect(result.searchStatus).toBe('NOT_CONFIGURED');
      expect(result.bookingStatus).toBe('NOT_SUPPORTED');
      expect(result.flights).toHaveLength(0);
      expect(result.warnings[0]).toContain('not configured');
    });
  });

  describe('Input Validation & Parameter Mapping', () => {
    it('rejects invalid or missing origin and destination', async () => {
      const provider = new SerpApiFlightSearchProvider('mock_key');
      const result = await provider.searchFlights({
        origin: '',
        destination: 'DEL',
        departureDate: '2026-12-15',
      });

      expect(result.success).toBe(false);
      expect(result.searchStatus).toBe('ERROR');
      expect(result.error).toContain('Invalid flight search input');
    });

    it('rejects invalid departure date format', async () => {
      const provider = new SerpApiFlightSearchProvider('mock_key');
      const result = await provider.searchFlights({
        origin: 'HYD',
        destination: 'DEL',
        departureDate: '15-12-2026', // Invalid format
      });

      expect(result.success).toBe(false);
      expect(result.searchStatus).toBe('ERROR');
    });

    it('correctly maps one-way query parameters', async () => {
      const provider = new SerpApiFlightSearchProvider('test_key_123');

      let capturedUrl = '';
      vi.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
        capturedUrl = url.toString();
        return {
          ok: true,
          json: async () => ({
            search_metadata: { id: 'search_001', status: 'Success' },
            best_flights: [],
            other_flights: [],
          }),
        } as any;
      });

      await provider.searchFlights({
        origin: 'HYD',
        destination: 'DEL',
        departureDate: '2026-12-15',
        tripType: 'ONE_WAY',
        adults: 2,
        cabinClass: 'BUSINESS',
        currency: 'INR',
        nonStop: true,
      });

      expect(capturedUrl).toContain('engine=google_flights');
      expect(capturedUrl).toContain('departure_id=HYD');
      expect(capturedUrl).toContain('arrival_id=DEL');
      expect(capturedUrl).toContain('outbound_date=2026-12-15');
      expect(capturedUrl).toContain('type=2'); // 2 = one-way
      expect(capturedUrl).toContain('adults=2');
      expect(capturedUrl).toContain('travel_class=3'); // 3 = Business
      expect(capturedUrl).toContain('currency=INR');
      expect(capturedUrl).toContain('gl=in');
      expect(capturedUrl).toContain('stops=1'); // nonStop
    });

    it('correctly maps round-trip query parameters', async () => {
      const provider = new SerpApiFlightSearchProvider('test_key_123');

      let capturedUrl = '';
      vi.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
        capturedUrl = url.toString();
        return {
          ok: true,
          json: async () => ({
            search_metadata: { id: 'search_002', status: 'Success' },
            best_flights: [],
            other_flights: [],
          }),
        } as any;
      });

      await provider.searchFlights({
        origin: 'SFO',
        destination: 'HND',
        departureDate: '2026-12-15',
        returnDate: '2026-12-25',
        tripType: 'ROUND_TRIP',
        adults: 1,
        cabinClass: 'ECONOMY',
        currency: 'USD',
      });

      expect(capturedUrl).toContain('type=1'); // 1 = round-trip
      expect(capturedUrl).toContain('return_date=2026-12-25');
      expect(capturedUrl).toContain('currency=USD');
      expect(capturedUrl).toContain('gl=us');
      expect(capturedUrl).toContain('travel_class=1'); // 1 = Economy
    });
  });

  describe('Response Normalization & Collection Handling', () => {
    it('normalizes best_flights and other_flights correctly', async () => {
      const provider = new SerpApiFlightSearchProvider('test_key');

      const mockSerpApiResponse = {
        search_metadata: {
          id: 'srch_tokyo_test',
          status: 'Success',
          google_flights_url: 'https://www.google.com/travel/flights?q=SFO-HND',
        },
        best_flights: [
          {
            flights: [
              {
                departure_airport: { name: 'San Francisco Intl', id: 'SFO', time: '2026-12-15 11:30' },
                arrival_airport: { name: 'Haneda Airport', id: 'HND', time: '2026-12-16 15:20' },
                duration: 650,
                airplane: 'Boeing 787-9',
                airline: 'All Nippon Airways',
                airline_logo: 'https://images.serpapi.com/ana.png',
                travel_class: 'Economy',
                flight_number: 'NH 107',
                extensions: ['Wi-Fi available', 'In-seat power'],
              },
            ],
            total_duration: 650,
            carbon_emissions: {
              this_flight: 350000,
              typical_for_this_route: 400000,
              difference_percent: -12,
            },
            price: 850,
            type: 'Round trip',
            booking_token: 'tok_booking_ana_001',
          },
        ],
        other_flights: [
          {
            flights: [
              {
                departure_airport: { name: 'San Francisco Intl', id: 'SFO', time: '2026-12-15 08:00' },
                arrival_airport: { name: 'Incheon Intl', id: 'ICN', time: '2026-12-16 13:00' },
                duration: 720,
                airline: 'Korean Air',
                flight_number: 'KE 024',
              },
              {
                departure_airport: { name: 'Incheon Intl', id: 'ICN', time: '2026-12-16 15:30' },
                arrival_airport: { name: 'Haneda Airport', id: 'HND', time: '2026-12-16 17:50' },
                duration: 140,
                airline: 'Korean Air',
                flight_number: 'KE 719',
              },
            ],
            layovers: [
              { name: 'Incheon Intl', id: 'ICN', duration: 150, overnight: false },
            ],
            total_duration: 1010,
            price: 720,
          },
        ],
        price_insights: {
          lowest_price: 720,
          price_level: 'low',
          typical_price_range: [750, 980],
        },
      };

      vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => mockSerpApiResponse,
      } as any);

      const res = await provider.searchFlights({
        origin: 'SFO',
        destination: 'HND',
        departureDate: '2026-12-15',
        currency: 'USD',
      });

      expect(res.success).toBe(true);
      expect(res.searchStatus).toBe('COMPLETED');
      expect(res.bookingStatus).toBe('NOT_SUPPORTED');
      expect(res.totalResults).toBe(2);
      expect(res.flights).toHaveLength(2);

      // Best flight assertions
      const flight1 = res.flights[0];
      expect(flight1.offerId).toContain('srch_tokyo_test');
      expect(flight1.airline.name).toBe('All Nippon Airways');
      expect(flight1.flightNumber).toBe('NH 107');
      expect(flight1.departure.airportCode).toBe('SFO');
      expect(flight1.arrival.airportCode).toBe('HND');
      expect(flight1.stops).toBe(0);
      expect(flight1.duration.formatted).toBe('10h 50m');
      expect(flight1.price.amount).toBe(850);
      expect(flight1.price.currency).toBe('USD');
      expect(flight1.carbonEmissions?.differencePercent).toBe(-12);
      expect(flight1.bookingUrl).toContain('tok_booking_ana_001');
      expect(flight1.searchStatus).toBe('SEARCH_RESULT');
      expect(flight1.priceStatus).toBe('PRICE_UNVERIFIED');
      expect(flight1.bookingStatus).toBe('NOT_SUPPORTED');
      expect(flight1.bookingLinkStatus).toBe('BOOKING_LINK_AVAILABLE');

      // Other flight (connecting) assertions
      const flight2 = res.flights[1];
      expect(flight2.airline.name).toBe('Korean Air');
      expect(flight2.stops).toBe(1);
      expect(flight2.layovers).toHaveLength(1);
      expect(flight2.layovers[0].airportCode).toBe('ICN');
      expect(flight2.layovers[0].durationMinutes).toBe(150);
      expect(flight2.type).toBe('other_flight');
      expect(flight2.price.amount).toBe(720);

      // Price insights assertions
      expect(res.priceInsights?.lowestPrice).toBe(720);
      expect(res.priceInsights?.priceLevel).toBe('low');
    });

    it('gracefully handles missing optional fields without fabricating data', async () => {
      const provider = new SerpApiFlightSearchProvider('test_key');

      const minimalOption = {
        search_metadata: { id: 'srch_minimal' },
        best_flights: [
          {
            flights: [
              {
                departure_airport: { id: 'HYD', time: '2026-12-15 06:00' },
                arrival_airport: { id: 'DEL', time: '2026-12-15 08:15' },
                duration: 135,
                airline: 'IndiGo',
              },
            ],
            price: 5200,
          },
        ],
      };

      vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => minimalOption,
      } as any);

      const res = await provider.searchFlights({
        origin: 'HYD',
        destination: 'DEL',
        departureDate: '2026-12-15',
      });

      expect(res.success).toBe(true);
      const flt = res.flights[0];
      expect(flt.flightNumber).toBeNull();
      expect(flt.airline.logo).toBeNull();
      expect(flt.aircraft).toBeNull();
      expect(flt.carbonEmissions).toBeNull();
      expect(flt.stops).toBe(0);
      expect(flt.price.amount).toBe(5200);
      expect(flt.price.currency).toBe('INR');
      expect(flt.bookingStatus).toBe('NOT_SUPPORTED');
      expect(flt.priceStatus).toBe('PRICE_UNVERIFIED');
    });

    it('returns NO_FLIGHTS_FOUND status when provider returns empty collections', async () => {
      const provider = new SerpApiFlightSearchProvider('test_key');

      vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          search_metadata: { id: 'srch_empty', status: 'Success' },
          best_flights: [],
          other_flights: [],
        }),
      } as any);

      const res = await provider.searchFlights({
        origin: 'HYD',
        destination: 'IXA',
        departureDate: '2026-12-15',
      });

      expect(res.success).toBe(true);
      expect(res.searchStatus).toBe('NO_FLIGHTS_FOUND');
      expect(res.flights).toHaveLength(0);
      expect(res.warnings[0]).toContain('No flights found');
    });
  });

  describe('Error & Failure Handling', () => {
    it('handles SerpApi authentication rejection (401/403) honestly without crashing', async () => {
      const provider = new SerpApiFlightSearchProvider('invalid_key');

      vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        text: async () => '{"error": "Invalid API key"}',
      } as any);

      const res = await provider.searchFlights({
        origin: 'HYD',
        destination: 'DEL',
        departureDate: '2026-12-15',
      });

      expect(res.success).toBe(false);
      expect(res.searchStatus).toBe('ERROR');
      expect(res.warnings[0]).toContain('authentication');
    });

    it('handles SerpApi monthly search quota exhausted', async () => {
      const provider = new SerpApiFlightSearchProvider('valid_key');

      vi.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          error: 'Your account has run out of searches.',
        }),
      } as any);

      const res = await provider.searchFlights({
        origin: 'HYD',
        destination: 'DEL',
        departureDate: '2026-12-15',
      });

      expect(res.success).toBe(false);
      expect(res.searchStatus).toBe('ERROR');
      expect(res.warnings[0]).toContain('quota exhausted');
    });

    it('handles rate limiting (429) and network timeouts', async () => {
      const provider = new SerpApiFlightSearchProvider('valid_key');

      vi.spyOn(global, 'fetch').mockRejectedValue(new Error('Network connection timeout'));

      const res = await provider.searchFlights({
        origin: 'HYD',
        destination: 'DEL',
        departureDate: '2026-12-15',
      });

      expect(res.success).toBe(false);
      expect(res.searchStatus).toBe('ERROR');
      expect(res.error).toBeDefined();
    });
  });

  describe('BookingAgent ProviderOffer Conversion', () => {
    it('converts NormalizedFlight objects into ProviderOffer contracts', () => {
      const provider = new SerpApiFlightSearchProvider('test_key');

      const mockFlights = [
        {
          id: 'flt_1',
          offerId: 'flt_1',
          provider: 'SERPAPI' as const,
          airline: { name: 'IndiGo', code: '6E', logo: null },
          flightNumber: '6E 502',
          departure: { airport: 'Rajiv Gandhi Intl', airportCode: 'HYD', terminal: null, time: '2026-12-15 06:00', date: '2026-12-15' },
          arrival: { airport: 'Indira Gandhi Intl', airportCode: 'DEL', terminal: null, time: '2026-12-15 08:15', date: '2026-12-15' },
          duration: { totalMinutes: 135, formatted: '2h 15m' },
          stops: 0,
          layovers: [],
          aircraft: 'A320neo',
          travelClass: 'Economy',
          price: { amount: 4800, currency: 'INR', formatted: '₹4,800' },
          carbonEmissions: null,
          bookingUrl: 'https://flights.google.com/test',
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
      ];

      const offers = provider.toProviderOffers(mockFlights);
      expect(offers).toHaveLength(1);

      const offer = offers[0];
      expect(offer.segmentType).toBe('FLIGHT');
      expect(offer.providerId).toBe('serpapi_google_flights');
      expect(offer.providerName).toContain('IndiGo');
      expect(offer.totalPrice).toBe(4800);
      expect(offer.currency).toBe('INR');
      expect(offer.bookingCapability).toBe('VERIFIED_EXTERNAL_HANDOFF');
      expect(offer.deepLinkUrl).toBe('https://flights.google.com/test');
      expect(offer.isLiveQuote).toBe(true);
    });
  });
});

