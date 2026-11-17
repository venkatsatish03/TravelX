import { describe, it, expect } from 'vitest';
import {
  JourneyChronologicalValidator,
  haversineDistanceKm,
} from '../../src/runtime/journey/journey-validator.js';
import {
  Journey,
  JourneyStage,
  AccommodationReservation,
  StageAlternative,
} from '../../src/shared/contracts/journey.schema.js';
import { normalizeCanonicalPrice } from '../../../backend/src/shared/contracts/pricing.js';

describe('Tavira Master Fix — Alternative Discovery, Price Accuracy & Journey Intelligence', () => {
  describe('1. Canonical Price Normalization & Provenance', () => {
    it('normalizes live quote prices with taxes and fees without invalid division', () => {
      const norm = normalizeCanonicalPrice({
        amount: 5500,
        baseFare: 4850,
        taxes: 650,
        currency: 'INR',
        provider: 'serpapi_google_flights',
        retrievedAt: '2026-11-15T10:00:00.000Z',
      });

      expect(norm.amount).toBe(5500);
      expect(norm.baseFare).toBe(4850);
      expect(norm.taxesAndFees).toBe(650);
      expect(norm.priceType).toBe('LIVE_QUOTE');
      expect(norm.valueState).toBe('quote');
      expect(norm.currency).toBe('INR');
      expect(norm.provenance?.provider).toBe('serpapi_google_flights');
    });

    it('correctly labels estimated prices and preserves unknown costs', () => {
      const estimated = normalizeCanonicalPrice({
        amount: 1850,
        currency: 'INR',
        isEstimated: true,
        provider: 'estimate_commute',
        retrievedAt: '2026-11-15T10:00:00.000Z',
      });

      expect(estimated.amount).toBe(1850);
      expect(estimated.priceType).toBe('ESTIMATED');
      expect(estimated.valueState).toBe('estimate');

      const unknown = normalizeCanonicalPrice({
        currency: 'INR',
        provider: 'unknown',
        retrievedAt: '2026-11-15T10:00:00.000Z',
      });

      expect(unknown.priceType).toBe('UNKNOWN');
      expect(unknown.valueState).toBe('unknown');
    });
  });

  describe('2. Multi-Alternative Inventory & Ranking', () => {
    it('supports up to 5 ranked flight alternatives per stage', () => {
      const alternatives: StageAlternative[] = [
        {
          id: 'alt_flt_1',
          title: 'IndiGo 6E-512',
          subtitle: 'Economy · ₹5,200 · 1h 25m',
          mode: 'FLIGHT',
          amount: 5200,
          currency: 'INR',
          valueState: 'quote',
          departureTime: '2026-12-11T07:15:00+05:30',
          arrivalTime: '2026-12-11T08:40:00+05:30',
          durationMinutes: 85,
          providerSource: 'serpapi_google_flights',
          category: 'best',
          isRecommended: true,
        },
        {
          id: 'alt_flt_2',
          title: 'Air India Express IX-982',
          subtitle: 'Economy · ₹4,650 · 1h 35m',
          mode: 'FLIGHT',
          amount: 4650,
          currency: 'INR',
          valueState: 'quote',
          departureTime: '2026-12-11T09:30:00+05:30',
          arrivalTime: '2026-12-11T11:05:00+05:30',
          durationMinutes: 95,
          providerSource: 'serpapi_google_flights',
          category: 'cheapest',
        },
        {
          id: 'alt_flt_3',
          title: 'SpiceJet SG-3041',
          subtitle: 'Economy · ₹5,100 · 1h 20m',
          mode: 'FLIGHT',
          amount: 5100,
          currency: 'INR',
          valueState: 'quote',
          departureTime: '2026-12-11T13:45:00+05:30',
          arrivalTime: '2026-12-11T15:05:00+05:30',
          durationMinutes: 80,
          providerSource: 'serpapi_google_flights',
          category: 'fastest',
        },
        {
          id: 'alt_flt_4',
          title: 'Air India AI-542',
          subtitle: 'Premium Economy · ₹7,400 · 1h 30m',
          mode: 'FLIGHT',
          amount: 7400,
          currency: 'INR',
          valueState: 'quote',
          departureTime: '2026-12-11T16:00:00+05:30',
          arrivalTime: '2026-12-11T17:30:00+05:30',
          durationMinutes: 90,
          providerSource: 'serpapi_google_flights',
          category: 'comfort',
        },
        {
          id: 'alt_flt_5',
          title: 'Akasa Air QP-1382',
          subtitle: 'Economy · ₹4,900 · 1h 30m',
          mode: 'FLIGHT',
          amount: 4900,
          currency: 'INR',
          valueState: 'quote',
          departureTime: '2026-12-11T18:15:00+05:30',
          arrivalTime: '2026-12-11T19:45:00+05:30',
          durationMinutes: 90,
          providerSource: 'serpapi_google_flights',
          category: 'recommended',
        },
      ];

      expect(alternatives.length).toBe(5);
      expect(alternatives[0].category).toBe('best');
      expect(alternatives[1].category).toBe('cheapest');
      expect(alternatives[1].amount).toBeLessThan(alternatives[0].amount!);
      expect(alternatives[3].category).toBe('comfort');
    });

    it('rejects alternatives with invalid negative or NaN prices in validation', () => {
      const invalidAlt: StageAlternative = {
        id: 'alt_bad',
        title: 'Corrupt Carrier',
        amount: -500,
        currency: 'INR',
        valueState: 'quote',
      };

      const stage: JourneyStage = {
        stageId: 'stg_1',
        sequence: 1,
        stageType: 'TRANSPORT',
        title: 'Outbound Transit',
        origin: { name: 'Hyderabad', city: 'Hyderabad' },
        destination: { name: 'Chennai', city: 'Chennai' },
        departureTime: '2026-11-20T06:00:00+05:30',
        arrivalTime: '2026-11-20T07:30:00+05:30',
        durationMinutes: 90,
        transportMode: 'FLIGHT',
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        alternatives: [invalidAlt],
        estimatedCost: { amount: 4500, currency: 'INR' },
        providerSource: 'serpapi_google_flights',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      };

      const journey: Journey = {
        journeyId: 'jrn_test_alt',
        version: 1,
        userId: 'usr_test',
        title: 'Test Journey',
        origin: { name: 'Hyderabad', city: 'Hyderabad' },
        finalDestination: { name: 'Chennai', city: 'Chennai' },
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        currency: 'INR',
        extractedEvents: [],
        stages: [stage],
        accommodations: [],
        transportSelections: [],
        summary: 'Test',
        totalEstimatedCost: 4500,
        constraints: {},
        warnings: [],
        planningMetadata: {
          generatorAgent: 'trip_planner_agent',
          generatedAt: new Date().toISOString(),
          sources: [],
          totalHopsProcessed: 1,
          totalExtrasGenerated: 0,
          replanCount: 0,
        },
        validationStatus: { isValid: true, checksPassed: [], conflicts: [], warnings: [] },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const result = JourneyChronologicalValidator.validate(journey);
      expect(result.isValid).toBe(false);
      expect(result.conflicts.some((c) => c.includes('INVALID_ALTERNATIVE_AMOUNT'))).toBe(true);
      expect(result.verificationState).toBe('INVALID');
    });
  });

  describe('3. Accommodation Continuity & Single Continuous Reservation', () => {
    it('validates multi-night accommodation with single reservation reference', () => {
      const reservation: AccommodationReservation = {
        reservationId: 'res_kodai_001',
        hotelName: 'Sterling Kodai Valley',
        checkIn: '2026-12-11',
        checkOut: '2026-12-16',
        nights: 5,
        pricePerNight: 2800,
        totalAmount: 14000,
        currency: 'INR',
        provider: 'claude_stays',
        providerSource: 'claude_stays',
        bookingStatus: 'QUOTE',
      };

      // 5 nights with reservationReference
      const stages: JourneyStage[] = [
        {
          stageId: 'stg_tr_1',
          sequence: 1,
          stageType: 'TRANSPORT',
          title: 'Flight to Madurai',
          origin: { name: 'Hyderabad', city: 'Hyderabad' },
          destination: { name: 'Madurai Airport', city: 'Madurai' },
          departureTime: '2026-12-11T07:15:00+05:30',
          arrivalTime: '2026-12-11T08:40:00+05:30',
          durationMinutes: 85,
          transportMode: 'FLIGHT',
          transportOptions: [],
          transportSegments: [],
          eventReferences: [],
          extras: [],
          estimatedCost: { amount: 5200, currency: 'INR' },
          providerSource: 'serpapi_google_flights',
          confidence: 0.95,
          warnings: [],
          status: 'PLANNED',
        },
        {
          stageId: 'stg_cm_2',
          sequence: 2,
          stageType: 'COMMUTE',
          title: 'Ghat Taxi to Kodaikanal',
          origin: { name: 'Madurai Airport', city: 'Madurai' },
          destination: { name: 'Sterling Kodai Valley', city: 'Kodaikanal' },
          departureTime: '2026-12-11T09:30:00+05:30',
          arrivalTime: '2026-12-11T12:30:00+05:30',
          durationMinutes: 180,
          transportOptions: [],
          transportSegments: [],
          eventReferences: [],
          extras: [],
          estimatedCost: { amount: 2600, currency: 'INR' },
          providerSource: 'claude_estimate_commute',
          confidence: 0.95,
          warnings: [],
          status: 'PLANNED',
        },
      ];

      for (let i = 0; i < 5; i++) {
        const inDate = `2026-12-${String(11 + i).padStart(2, '0')}`;
        const outDate = `2026-12-${String(12 + i).padStart(2, '0')}`;
        stages.push({
          stageId: `stg_ov_${i + 3}`,
          sequence: i + 3,
          stageType: 'OVERNIGHT',
          title: `Overnight Night ${i + 1}`,
          origin: { name: 'Sterling Kodai Valley', city: 'Kodaikanal' },
          destination: { name: 'Sterling Kodai Valley', city: 'Kodaikanal' },
          departureTime: `${inDate}T19:00:00+05:30`,
          arrivalTime: `${outDate}T09:00:00+05:30`,
          durationMinutes: 840,
          transportOptions: [],
          transportSegments: [],
          eventReferences: [],
          reservationReference: 'res_kodai_001',
          extras: [],
          estimatedCost: { amount: 2800, currency: 'INR' },
          providerSource: 'claude_stays',
          confidence: 0.95,
          warnings: [],
          status: 'PLANNED',
        });
      }

      const journey: Journey = {
        journeyId: 'jrn_kodai_test',
        version: 1,
        userId: 'usr_test',
        title: 'Kodaikanal Holiday',
        origin: { name: 'Hyderabad', city: 'Hyderabad' },
        finalDestination: { name: 'Hyderabad', city: 'Hyderabad' },
        startDate: '2026-12-11',
        endDate: '2026-12-16',
        currency: 'INR',
        extractedEvents: [],
        stages,
        accommodations: [reservation],
        costBreakdown: {
          transport: 5200,
          accommodation: 14000,
          commute: 2600,
          activities: 0,
          taxesAndFees: 2304,
          total: 24104,
          currency: 'INR',
        },
        transportSelections: [],
        summary: 'Kodaikanal Test',
        totalEstimatedCost: 24104,
        constraints: {},
        warnings: [],
        planningMetadata: {
          generatorAgent: 'trip_planner_agent',
          generatedAt: new Date().toISOString(),
          sources: [],
          totalHopsProcessed: 2,
          totalExtrasGenerated: 0,
          replanCount: 0,
        },
        validationStatus: { isValid: true, checksPassed: [], conflicts: [], warnings: [] },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const result = JourneyChronologicalValidator.validate(journey, {
        budgetCap: 35000,
      });

      expect(result.isValid).toBe(true);
      expect(result.checksPassed).toContain('ACCOMMODATION_RESERVATION_VALID');
      expect(result.checksPassed).toContain('BUDGET_CAP_HONORED');
      expect(result.recalculatedTotalCost).toBe(24104);
      expect(result.verificationState).toBe('VERIFIED');
    });

    it('flags rate mismatch when accommodation reservation total does not equal nights * nightly rate', () => {
      const corruptReservation: AccommodationReservation = {
        reservationId: 'res_corrupt',
        hotelName: 'Corrupt Hotel',
        checkIn: '2026-12-11',
        checkOut: '2026-12-16',
        nights: 5,
        pricePerNight: 2800,
        totalAmount: 9000, // Should be 14000!
        currency: 'INR',
        provider: 'claude_stays',
        providerSource: 'claude_stays',
        bookingStatus: 'QUOTE',
      };

      const journey: Journey = {
        journeyId: 'jrn_bad_stay',
        version: 1,
        userId: 'usr_test',
        title: 'Bad Stay',
        origin: { name: 'Hyderabad', city: 'Hyderabad' },
        finalDestination: { name: 'Hyderabad', city: 'Hyderabad' },
        startDate: '2026-12-11',
        endDate: '2026-12-16',
        currency: 'INR',
        extractedEvents: [],
        stages: [
          {
            stageId: 'stg_1',
            sequence: 1,
            stageType: 'EVENT',
            title: 'Welcome',
            origin: { name: 'Hyderabad', city: 'Hyderabad' },
            destination: { name: 'Hyderabad', city: 'Hyderabad' },
            departureTime: '2026-12-11T10:00:00+05:30',
            arrivalTime: '2026-12-11T12:00:00+05:30',
            durationMinutes: 120,
            transportOptions: [],
            transportSegments: [],
            eventReferences: [],
            extras: [],
            estimatedCost: { amount: 0, currency: 'INR' },
            providerSource: 'osm',
            confidence: 0.95,
            warnings: [],
            status: 'PLANNED',
          },
        ],
        accommodations: [corruptReservation],
        transportSelections: [],
        summary: 'Test',
        totalEstimatedCost: 9000,
        constraints: {},
        warnings: [],
        planningMetadata: {
          generatorAgent: 'trip_planner_agent',
          generatedAt: new Date().toISOString(),
          sources: [],
          totalHopsProcessed: 0,
          totalExtrasGenerated: 0,
          replanCount: 0,
        },
        validationStatus: { isValid: true, checksPassed: [], conflicts: [], warnings: [] },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const result = JourneyChronologicalValidator.validate(journey);
      expect(result.isValid).toBe(false);
      expect(result.conflicts.some((c) => c.includes('ACCOMMODATION_RATE_MISMATCH'))).toBe(true);
    });
  });

  describe('4. Spatial Route Continuity', () => {
    it('detects missing ground commute between airport and distant hotel (> 1.5 km)', () => {
      const hydAirport = { latitude: 17.2403, longitude: 78.4294 };
      const hydCityCenter = { latitude: 17.385, longitude: 78.4867 };
      const dist = haversineDistanceKm(hydAirport, hydCityCenter);

      expect(dist).toBeGreaterThan(15);

      const journey: Journey = {
        journeyId: 'jrn_spatial_gap',
        version: 1,
        userId: 'usr_test',
        title: 'Gap Journey',
        origin: { name: 'Hyderabad Home', city: 'Hyderabad' },
        finalDestination: { name: 'Hyderabad Home', city: 'Hyderabad' },
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        currency: 'INR',
        extractedEvents: [],
        stages: [
          {
            stageId: 'stg_1',
            sequence: 1,
            stageType: 'TRANSPORT',
            title: 'Flight',
            origin: { name: 'Chennai Airport', city: 'Chennai' },
            destination: { name: 'Hyderabad Airport', city: 'Hyderabad', coordinates: hydAirport },
            departureTime: '2026-11-20T08:00:00+05:30',
            arrivalTime: '2026-11-20T09:15:00+05:30',
            durationMinutes: 75,
            transportMode: 'FLIGHT',
            transportOptions: [],
            transportSegments: [],
            eventReferences: [],
            extras: [],
            estimatedCost: { amount: 4800, currency: 'INR' },
            providerSource: 'serpapi_google_flights',
            confidence: 0.95,
            warnings: [],
            status: 'PLANNED',
          },
          {
            stageId: 'stg_2',
            sequence: 2,
            stageType: 'EVENT',
            title: 'Meeting in Banjara Hills',
            origin: { name: 'Banjara Hills Hotel', city: 'Hyderabad', coordinates: hydCityCenter },
            destination: { name: 'Banjara Hills Hotel', city: 'Hyderabad', coordinates: hydCityCenter },
            departureTime: '2026-11-20T11:00:00+05:30',
            arrivalTime: '2026-11-20T17:00:00+05:30',
            durationMinutes: 360,
            transportOptions: [],
            transportSegments: [],
            eventReferences: [],
            extras: [],
            estimatedCost: { amount: 0, currency: 'INR' },
            providerSource: 'osm',
            confidence: 0.95,
            warnings: [],
            status: 'PLANNED',
          },
        ],
        accommodations: [],
        transportSelections: [],
        summary: 'Test',
        totalEstimatedCost: 4800,
        constraints: {},
        warnings: [],
        planningMetadata: {
          generatorAgent: 'trip_planner_agent',
          generatedAt: new Date().toISOString(),
          sources: [],
          totalHopsProcessed: 1,
          totalExtrasGenerated: 0,
          replanCount: 0,
        },
        validationStatus: { isValid: true, checksPassed: [], conflicts: [], warnings: [] },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const result = JourneyChronologicalValidator.validate(journey);
      expect(result.isValid).toBe(false);
      expect(result.conflicts.some((c) => c.includes('SPATIAL_DISCONTINUITY'))).toBe(true);
    });
  });
});
