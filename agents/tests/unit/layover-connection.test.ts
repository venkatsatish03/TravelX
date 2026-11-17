import { describe, expect, it } from 'vitest';
import { connectionDetectorService } from '../../src/runtime/layover/connection-detector.service.js';
import { layoverFeasibilityService } from '../../src/runtime/layover/layover-feasibility.service.js';
import { layoverItineraryService } from '../../src/runtime/layover/layover-itinerary.service.js';
import { JourneySegment } from '../../src/shared/contracts/layover.schema.js';

describe('Intelligent Multimodal Layover Experience - Connection & Buffer Engine', () => {
  it('correctly calculates buffers and usable time for a standard domestic flight connection', () => {
    const segments: JourneySegment[] = [
      {
        segmentId: 'seg-1',
        transportMode: 'FLIGHT',
        operator: 'IndiGo',
        serviceNumber: '6E 201',
        origin: { name: 'Bengaluru Airport', code: 'BLR', terminal: 'T1', city: 'Bengaluru', country: 'India' },
        destination: { name: 'Mumbai Airport', code: 'BOM', terminal: 'T1', city: 'Mumbai', country: 'India' },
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
        serviceNumber: '6E 505',
        origin: { name: 'Mumbai Airport', code: 'BOM', terminal: 'T1', city: 'Mumbai', country: 'India' },
        destination: { name: 'Delhi Airport', code: 'DEL', terminal: 'T3', city: 'Delhi', country: 'India' },
        departureTime: '2026-11-20T14:40:00Z',
        arrivalTime: '2026-11-20T17:00:00Z',
        durationMinutes: 140,
        providerSource: 'SERPAPI',
        isSelfTransfer: false,
      },
    ];

    const connections = connectionDetectorService.detectConnections(segments);
    expect(connections).toHaveLength(1);

    const conn = connections[0];
    expect(conn.connectionHub.name).toBe('Mumbai Airport');
    expect(conn.scheduledLayoverMinutes).toBe(300); // 5 hours (09:40 to 14:40)

    // Formula: transfer(15) + security(40) + immigration(0) + baggage(0) + boarding(30) = 85 mins
    expect(conn.buffers.totalBufferMinutes).toBe(85);
    expect(conn.usableFreeTimeMinutes).toBe(215); // 300 - 85 = 215 mins (> 3.5 hours)
    expect(conn.riskLevel).toBe('LOW');
    expect(conn.isInternational).toBe(false);

    // Feasibility check
    const safety = layoverFeasibilityService.assessLayover(conn);
    expect(safety.status).toBe('SAFE_TO_EXPLORE');
    expect(safety.canLeaveHub).toBe(true);
    expect(safety.reEntryBufferMinutes).toBe(80); // security(40) + boarding(30) + 10
  });

  it('correctly assesses terminal change and self-transfer luggage re-check buffers', () => {
    const segments: JourneySegment[] = [
      {
        segmentId: 'seg-1',
        transportMode: 'FLIGHT',
        operator: 'SpiceJet',
        serviceNumber: 'SG 112',
        origin: { name: 'Goa Airport', code: 'GOI', city: 'Goa', country: 'India' },
        destination: { name: 'Delhi Airport', code: 'DEL', terminal: 'T1', city: 'Delhi', country: 'India' },
        departureTime: '2026-11-20T10:00:00Z',
        arrivalTime: '2026-11-20T12:30:00Z',
        durationMinutes: 150,
        providerSource: 'SERPAPI',
        isSelfTransfer: true,
      },
      {
        segmentId: 'seg-2',
        transportMode: 'FLIGHT',
        operator: 'Air India',
        serviceNumber: 'AI 101',
        origin: { name: 'Delhi Airport', code: 'DEL', terminal: 'T3', city: 'Delhi', country: 'India' },
        destination: { name: 'New York JFK', code: 'JFK', terminal: 'T4', city: 'New York', country: 'United States' },
        departureTime: '2026-11-20T16:30:00Z',
        arrivalTime: '2026-11-21T07:00:00Z',
        durationMinutes: 930,
        providerSource: 'SERPAPI',
        isSelfTransfer: true,
      },
    ];

    const connections = connectionDetectorService.detectConnections(segments);
    expect(connections).toHaveLength(1);

    const conn = connections[0];
    expect(conn.isTerminalChange).toBe(true); // T1 -> T3
    expect(conn.isInternational).toBe(true); // India -> US
    expect(conn.riskFactors).toContain('TERMINAL_CHANGE');
    expect(conn.riskFactors).toContain('SELF_TRANSFER');
    expect(conn.riskFactors).toContain('INTERNATIONAL_IMMIGRATION');

    // Buffers: transfer(35 for terminal change) + security(60 for intl flight) + immigration(45) + baggage(45 for self-transfer) + boarding(30) = 215 min
    expect(conn.buffers.transferBufferMinutes).toBe(35);
    expect(conn.buffers.securityBufferMinutes).toBe(60);
    expect(conn.buffers.immigrationBufferMinutes).toBe(45);
    expect(conn.buffers.baggageBufferMinutes).toBe(45);
    expect(conn.buffers.boardingBufferMinutes).toBe(30);
    expect(conn.buffers.totalBufferMinutes).toBe(215);

    // Layover duration: 12:30 to 16:30 = 240 min. Usable: 240 - 215 = 25 min.
    expect(conn.scheduledLayoverMinutes).toBe(240);
    expect(conn.usableFreeTimeMinutes).toBe(25);

    const safety = layoverFeasibilityService.assessLayover(conn);
    expect(safety.status).toBe('DO_NOT_LEAVE_HUB');
    expect(safety.canLeaveHub).toBe(false);
  });

  it('correctly identifies tight connection and prevents leaving the hub', () => {
    const segments: JourneySegment[] = [
      {
        segmentId: 'seg-1',
        transportMode: 'FLIGHT',
        operator: 'Vistara',
        serviceNumber: 'UK 801',
        origin: { name: 'Chennai Airport', code: 'MAA', city: 'Chennai', country: 'India' },
        destination: { name: 'Mumbai Airport', code: 'BOM', terminal: 'T2', city: 'Mumbai', country: 'India' },
        departureTime: '2026-11-20T08:00:00Z',
        arrivalTime: '2026-11-20T10:00:00Z',
        durationMinutes: 120,
        providerSource: 'SERPAPI',
        isSelfTransfer: false,
      },
      {
        segmentId: 'seg-2',
        transportMode: 'FLIGHT',
        operator: 'Vistara',
        serviceNumber: 'UK 802',
        origin: { name: 'Mumbai Airport', code: 'BOM', terminal: 'T2', city: 'Mumbai', country: 'India' },
        destination: { name: 'Jaipur Airport', code: 'JAI', city: 'Jaipur', country: 'India' },
        departureTime: '2026-11-20T11:15:00Z',
        arrivalTime: '2026-11-20T13:00:00Z',
        durationMinutes: 105,
        providerSource: 'SERPAPI',
        isSelfTransfer: false,
      },
    ];

    const connections = connectionDetectorService.detectConnections(segments);
    const conn = connections[0];
    expect(conn.scheduledLayoverMinutes).toBe(75); // 1h 15m
    expect(conn.riskFactors).toContain('TIGHT_CONNECTION');
    expect(conn.usableFreeTimeMinutes).toBeLessThanOrEqual(0);

    const safety = layoverFeasibilityService.assessLayover(conn);
    expect(safety.status).toBe('DO_NOT_LEAVE_HUB');
    expect(safety.canLeaveHub).toBe(false);
  });

  it('correctly detects multimodal connection (Flight to Train) with station transfer buffer', () => {
    const segments: JourneySegment[] = [
      {
        segmentId: 'seg-1',
        transportMode: 'FLIGHT',
        operator: 'IndiGo',
        serviceNumber: '6E 123',
        origin: { name: 'Hyderabad Airport', code: 'HYD', city: 'Hyderabad', country: 'India' },
        destination: { name: 'Delhi Airport', code: 'DEL', terminal: 'T3', city: 'Delhi', country: 'India' },
        departureTime: '2026-11-20T06:00:00Z',
        arrivalTime: '2026-11-20T08:15:00Z',
        durationMinutes: 135,
        providerSource: 'SERPAPI',
        isSelfTransfer: false,
      },
      {
        segmentId: 'seg-2',
        transportMode: 'TRAIN',
        operator: 'Indian Railways',
        serviceNumber: '12002',
        origin: { name: 'New Delhi Railway Station', code: 'NDLS', city: 'Delhi', country: 'India' },
        destination: { name: 'Agra Cantt', code: 'AGC', city: 'Agra', country: 'India' },
        departureTime: '2026-11-20T14:00:00Z',
        arrivalTime: '2026-11-20T16:00:00Z',
        durationMinutes: 120,
        providerSource: 'SEARCH_PROVIDER',
        isSelfTransfer: false,
      },
    ];

    const connections = connectionDetectorService.detectConnections(segments);
    expect(connections).toHaveLength(1);

    const conn = connections[0];
    expect(conn.isHubChange).toBe(true);
    expect(conn.connectionHub.hubType).toBe('MULTIMODAL_HUB');
    // Buffer for airport to railway station in Delhi: 90 min transfer buffer
    expect(conn.buffers.transferBufferMinutes).toBe(90);
    expect(conn.scheduledLayoverMinutes).toBe(345); // 08:15 to 14:00 = 5h 45m
    expect(conn.usableFreeTimeMinutes).toBeGreaterThan(150);
  });

  it('generates a strict chronological layover itinerary with mandatory return buffers', () => {
    const segments: JourneySegment[] = [
      {
        segmentId: 'seg-1',
        transportMode: 'FLIGHT',
        operator: 'Air France',
        serviceNumber: 'AF 110',
        origin: { name: 'Bangalore BLR', code: 'BLR', city: 'Bangalore', country: 'India' },
        destination: { name: 'Paris CDG', code: 'CDG', terminal: '2E', city: 'Paris', country: 'France' },
        departureTime: '2026-11-20T01:00:00Z',
        arrivalTime: '2026-11-20T07:30:00Z',
        durationMinutes: 570,
        providerSource: 'SERPAPI',
        isSelfTransfer: false,
      },
      {
        segmentId: 'seg-2',
        transportMode: 'FLIGHT',
        operator: 'Air France',
        serviceNumber: 'AF 111',
        origin: { name: 'Paris CDG', code: 'CDG', terminal: '2E', city: 'Paris', country: 'France' },
        destination: { name: 'New York JFK', code: 'JFK', terminal: 'T1', city: 'New York', country: 'United States' },
        departureTime: '2026-11-20T16:00:00Z',
        arrivalTime: '2026-11-20T18:30:00Z',
        durationMinutes: 510,
        providerSource: 'SERPAPI',
        isSelfTransfer: false,
      },
    ];

    const connections = connectionDetectorService.detectConnections(segments);
    const conn = connections[0];
    const safety = layoverFeasibilityService.assessLayover(conn);

    const mockAttraction = {
      placeId: 'att-louvre',
      name: 'Louvre Museum',
      category: 'ATTRACTION' as const,
      subcategory: 'Museum',
      location: {
        address: 'Rue de Rivoli, Paris',
        coordinates: { latitude: 48.8606, longitude: 2.3376 },
        isInsideHub: false,
        distanceMeters: 28000,
        travelTimeMinutes: 45,
        transitMode: 'TRANSIT' as const,
      },
      visitDurationMinutes: 90,
      returnTravelMinutes: 45,
      totalTimeRequiredMinutes: 180,
      dataFreshness: new Date().toISOString(),
      source: 'OpenStreetMap Overpass Engine',
      verifiedDietaryClaims: false,
      verifiedMedicalClaims: false,
    };

    const mockFood = {
      placeId: 'food-bistro',
      name: 'Le Cafe Transit',
      category: 'FOOD_AND_DINING' as const,
      subcategory: 'Cafe',
      location: {
        address: 'Near Louvre, Paris',
        coordinates: { latitude: 48.861, longitude: 2.338 },
        isInsideHub: false,
        distanceMeters: 28100,
        travelTimeMinutes: 45,
        transitMode: 'TRANSIT' as const,
      },
      dietarySuitability: ['Vegetarian'],
      cuisine: 'French Cafe',
      visitDurationMinutes: 45,
      returnTravelMinutes: 45,
      totalTimeRequiredMinutes: 135,
      dataFreshness: new Date().toISOString(),
      source: 'OpenStreetMap Overpass Engine',
      verifiedDietaryClaims: true,
      verifiedMedicalClaims: false,
    };

    const itinerary = layoverItineraryService.generateLayoverItinerary(conn, safety, {
      attraction: mockAttraction,
      food: mockFood,
    });

    expect(itinerary.items.length).toBeGreaterThanOrEqual(4);
    expect(itinerary.items[0].itemType).toBe('ARRIVAL_PROCEDURES');
    expect(itinerary.items[itinerary.items.length - 1].itemType).toBe('DEPARTURE_PROCEDURES');
    expect(itinerary.returnToHubBy).toBeDefined();
    expect(itinerary.disclaimer).toContain('departure displays');
  });
});

