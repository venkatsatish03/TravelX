import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BookingAgent } from '../../src/agents/booking-agent/booking.agent.js';
import { IBookingProvider, ProviderQuoteResult } from '../../src/agents/booking-agent/providers/booking-provider.interface.js';
import { intentRouter } from '../../src/orchestration/intent-router.js';
import { AgentName, TravelIntent } from '../../src/config/constants.js';

describe('Booking Agent & Supervisor Flight Search Integration', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('Supervisor Intent Routing', () => {
    it('routes flight queries to booking_agent', () => {
      const flightQueries = [
        'search flights from HYD to DEL',
        'find flights to Tokyo',
        'flight options from SFO to HND',
        'book flight to London',
        'google flights from Hyderabad',
      ];

      for (const q of flightQueries) {
        const decision = intentRouter.routeDeterministic(q);
        expect(decision.intent).toBe(TravelIntent.BOOKING_RESERVATION);
        expect(decision.selectedAgents).toContain(AgentName.BOOKING);
      }
    });
  });

  describe('BookingAgent Flight Workflow Execution', () => {
    it('understands natural-language flight search requests and returns ranked options with disclaimers', async () => {
      const mockOffers = [
        {
          offerId: 'serp_flt_101',
          segmentType: 'FLIGHT' as const,
          providerId: 'serpapi_google_flights',
          providerName: 'IndiGo 6E 502',
          bookingCapability: 'VERIFIED_EXTERNAL_HANDOFF' as const,
          deepLinkUrl: 'https://www.google.com/travel/flights/booking?token=abc',
          departureTime: '2026-12-15T06:00:00Z',
          arrivalTime: '2026-12-15T08:15:00Z',
          totalPrice: 4800,
          currency: 'INR',
          taxesAndFees: 576,
          fareClass: 'Economy',
          baggageAllowance: '15kg',
          cancellationPolicy: { refundable: false },
          isLiveQuote: true,
          quoteExpiresAt: '2026-12-15T08:00:00Z',
        },
        {
          offerId: 'serp_flt_102',
          segmentType: 'FLIGHT' as const,
          providerId: 'serpapi_google_flights',
          providerName: 'Air India AI 544',
          bookingCapability: 'VERIFIED_EXTERNAL_HANDOFF' as const,
          deepLinkUrl: 'https://www.google.com/travel/flights/booking?token=def',
          departureTime: '2026-12-15T09:30:00Z',
          arrivalTime: '2026-12-15T11:55:00Z',
          totalPrice: 5600,
          currency: 'INR',
          taxesAndFees: 672,
          fareClass: 'Economy',
          baggageAllowance: '20kg',
          cancellationPolicy: { refundable: false },
          isLiveQuote: true,
          quoteExpiresAt: '2026-12-15T08:00:00Z',
        },
      ];

      const mockProvider: IBookingProvider = {
        providerId: 'serpapi_google_flights',
        providerName: 'SerpApi Google Flights',
        searchOffers: vi.fn().mockResolvedValue({
          success: true,
          offers: mockOffers,
          provider: 'SerpApi Google Flights',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
        } as ProviderQuoteResult),
        revalidateOffer: vi.fn(),
        executeBooking: vi.fn(),
      };

      const agent = new BookingAgent({
        bookingProvider: mockProvider,
        verificationKey: 'test_secret_key_min_32_characters_long_12345',
      });

      const response = await agent.execute({
        requestId: 'req_flight_test_001',
        userId: 'usr_flight_tester',
        sessionId: 'sess_flight_001',
        authenticatedUserContext: {
          userId: 'usr_flight_tester',
          email: 'traveler@journey.test',
          role: 'TRAVELER',
          consentedScopes: ['read:profile', 'action:booking'],
          timezone: 'UTC',
          preferredCurrency: 'INR',
        },
        agent: 'booking_agent',
        userMessage: 'Find flights from HYD to DEL on 2026-12-15 for 1 adult',
        relevantTripContext: {
          origin: { address: 'HYD' },
          destination: { name: 'DEL' },
          dateRange: { startDate: '2026-12-15', endDate: '2026-12-16' },
          party: { adults: 1, children: 0, elderly: 0 },
        },
        explicitActionApprovals: [],
        metadata: {},
      });

      expect(response.status).toBe('success');
      expect(response.structuredResult.availableOffers).toHaveLength(2);

      // Verify Natural Language response content
      const nl = response.naturalLanguageResponse;
      expect(nl).toContain('SerpApi Google Flights');
      expect(nl).toContain('IndiGo 6E 502');
      expect(nl).toContain('Air India AI 544');
      expect(nl).toContain('Recommended Pick');
      expect(nl).toContain('Book Online');
      expect(nl).toContain('Price & Availability Notice');
      expect(nl).toContain('Actual ticket booking is not supported directly in-app');
    });

    it('handles search when no flights are returned by provider', async () => {
      const mockProvider: IBookingProvider = {
        providerId: 'serpapi_google_flights',
        providerName: 'SerpApi Google Flights',
        searchOffers: vi.fn().mockResolvedValue({
          success: true,
          offers: [],
          provider: 'SerpApi Google Flights',
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
        }),
        revalidateOffer: vi.fn(),
        executeBooking: vi.fn(),
      };

      const agent = new BookingAgent({
        bookingProvider: mockProvider,
        verificationKey: 'test_secret_key_min_32_characters_long_12345',
      });

      const response = await agent.execute({
        requestId: 'req_empty_test_002',
        userId: 'usr_flight_tester',
        sessionId: 'sess_flight_002',
        authenticatedUserContext: {
          userId: 'usr_flight_tester',
          email: 'traveler@journey.test',
          role: 'TRAVELER',
          consentedScopes: ['read:profile', 'action:booking'],
          timezone: 'UTC',
          preferredCurrency: 'INR',
        },
        agent: 'booking_agent',
        userMessage: 'Search flights from SFO to XYZ on 2026-12-15',
        relevantTripContext: {
          origin: { address: 'SFO' },
          destination: { name: 'XYZ' },
          dateRange: { startDate: '2026-12-15', endDate: '2026-12-16' },
        },
        explicitActionApprovals: [],
        metadata: {},
      });

      expect(response.status).toBe('success');
      expect(response.structuredResult.availableOffers).toHaveLength(0);
    });
  });
});
