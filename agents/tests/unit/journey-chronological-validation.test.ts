import { describe, it, expect } from 'vitest';
import {
  JourneyChronologicalValidator,
} from '../../src/runtime/journey/journey-validator.js';
import { Journey, JourneyStage } from '../../src/shared/contracts/journey.schema.js';
import { istDateOf, istClockOf, addMinutesIst, toIstIso } from '../../src/runtime/journey/ist-time.js';

function createMockJourney(stages: JourneyStage[], overrides: Partial<Journey> = {}): Journey {
  const nowIso = new Date().toISOString();
  return {
    journeyId: 'jrn_test_val_001',
    version: 1,
    userId: 'usr_test_val',
    title: 'Test Journey Validation',
    origin: {
      name: 'Hyderabad',
      code: 'HYD',
      city: 'Hyderabad',
      country: 'India',
      coordinates: { latitude: 17.2403, longitude: 78.4294 },
    },
    finalDestination: {
      name: 'Hyderabad',
      code: 'HYD',
      city: 'Hyderabad',
      country: 'India',
      coordinates: { latitude: 17.2403, longitude: 78.4294 },
    },
    startDate: '2026-11-20',
    endDate: '2026-11-22',
    currency: 'INR',
    travelerContext: { budgetCap: 25000 },
    extractedEvents: [],
    stages,
    summary: 'Mock Journey for strict chronological validation',
    totalEstimatedCost: stages.reduce((sum, s) => sum + (s.estimatedCost?.amount ?? 0), 0),
    constraints: {},
    warnings: [],
    planningMetadata: {
      generatorAgent: 'trip_planner_agent',
      generatedAt: nowIso,
      sources: [{ name: 'claude_transport_tools', retrievedAt: nowIso }],
      totalHopsProcessed: 2,
      totalExtrasGenerated: 0,
      replanCount: 0,
    },
    validationStatus: {
      isValid: true,
      checksPassed: [],
      conflicts: [],
      warnings: [],
    },
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

describe('JourneyChronologicalValidator (Regression Suite)', () => {
  const hydLoc = { name: 'Hyderabad', city: 'Hyderabad', country: 'India', code: 'HYD' };
  const maaLoc = { name: 'Chennai', city: 'Chennai', country: 'India', code: 'MAA' };
  const blrLoc = { name: 'Bengaluru', city: 'Bengaluru', country: 'India', code: 'BLR' };

  // Regression Test 1: Outbound transport arriving after the event begins
  it('fails validation when outbound transport arrives after the event begins', () => {
    const stages: JourneyStage[] = [
      {
        stageId: 'stg_tr_1',
        sequence: 1,
        stageType: 'TRANSPORT',
        title: 'Transit: Hyderabad to Chennai',
        description: 'Late Train',
        origin: hydLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T06:00:00+05:30',
        arrivalTime: '2026-11-20T14:30:00+05:30', // Arrives at 2:30 PM!
        durationMinutes: 510,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 1420, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ev_2',
        sequence: 2,
        stageType: 'EVENT',
        title: 'Client Meeting',
        description: 'Important meeting starting at 10 AM',
        origin: maaLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T10:00:00+05:30', // Meeting begins at 10:00 AM!
        arrivalTime: '2026-11-20T18:00:00+05:30',
        durationMinutes: 480,
        transportOptions: [],
        transportSegments: [],
        eventReferences: ['evt_1'],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
    ];

    const journey = createMockJourney(stages);
    const result = JourneyChronologicalValidator.validate(journey);

    expect(result.isValid).toBe(false);
    expect(result.checksPassed).not.toContain('CHRONOLOGICAL_SEQUENCE_VALID');
    expect(result.conflicts.some((c) => c.includes('OUTBOUND_ARRIVES_AFTER_EVENT_START') || c.includes('STAGE_OVERLAP'))).toBe(true);
  });

  // Regression Test 2: Return transport departing before outbound arrival
  it('fails validation when return transport departs before outbound arrival', () => {
    const stages: JourneyStage[] = [
      {
        stageId: 'stg_tr_1',
        sequence: 1,
        stageType: 'TRANSPORT',
        title: 'Transit: Hyderabad to Chennai',
        description: 'Outbound Express',
        origin: hydLoc,
        destination: maaLoc,
        departureTime: '2026-11-19T18:00:00+05:30',
        arrivalTime: '2026-11-20T07:55:00+05:30', // Arrives Nov 20 07:55 AM
        durationMinutes: 835,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 1420, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_tr_2',
        sequence: 2,
        stageType: 'TRANSPORT',
        title: 'Return: Chennai to Hyderabad',
        description: 'Invalid return departing before arrival',
        origin: maaLoc,
        destination: hydLoc,
        departureTime: '2026-11-20T05:00:00+05:30', // Departs 05:00 AM, before 07:55 AM arrival!
        arrivalTime: '2026-11-20T06:30:00+05:30',
        durationMinutes: 90,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 4250, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
    ];

    const journey = createMockJourney(stages);
    const result = JourneyChronologicalValidator.validate(journey);

    expect(result.isValid).toBe(false);
    expect(result.checksPassed).not.toContain('CHRONOLOGICAL_SEQUENCE_VALID');
    expect(result.conflicts.some((c) => c.includes('STAGE_OVERLAP') || c.includes('RETURN_BEFORE_OUTBOUND_ARRIVAL'))).toBe(true);
  });

  // Regression Test 3: Return date violating the user's requested date
  it('fails validation when return date departs on wrong date', () => {
    const stages: JourneyStage[] = [
      {
        stageId: 'stg_tr_1',
        sequence: 1,
        stageType: 'TRANSPORT',
        title: 'Transit: Hyderabad to Chennai',
        description: 'IndiGo 6E 512',
        origin: hydLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T06:20:00+05:30',
        arrivalTime: '2026-11-20T07:35:00+05:30',
        durationMinutes: 75,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 4250, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ev_2',
        sequence: 2,
        stageType: 'EVENT',
        title: 'Client Meeting',
        description: 'Meeting in Chennai',
        origin: maaLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T10:00:00+05:30',
        arrivalTime: '2026-11-20T18:00:00+05:30',
        durationMinutes: 480,
        transportOptions: [],
        transportSegments: [],
        eventReferences: ['evt_1'],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_tr_3',
        sequence: 3,
        stageType: 'TRANSPORT',
        title: 'Return: Chennai to Hyderabad',
        description: 'Premature return on Nov 20 instead of Nov 22',
        origin: maaLoc,
        destination: hydLoc,
        departureTime: '2026-11-20T19:30:00+05:30', // Departs Nov 20, but user requested Nov 22!
        arrivalTime: '2026-11-20T20:45:00+05:30',
        durationMinutes: 75,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 4250, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
    ];

    const journey = createMockJourney(stages, { endDate: '2026-11-22' });
    const result = JourneyChronologicalValidator.validate(journey, { requestedReturnDate: '2026-11-22' });

    expect(result.isValid).toBe(false);
    expect(result.checksPassed).not.toContain('CHRONOLOGICAL_SEQUENCE_VALID');
    expect(result.conflicts.some((c) => c.includes('RETURN_DATE_MISMATCH'))).toBe(true);
  });

  // Regression Test 4: Event overlap
  it('fails validation when two stages or events overlap in time', () => {
    const stages: JourneyStage[] = [
      {
        stageId: 'stg_ev_1',
        sequence: 1,
        stageType: 'EVENT',
        title: 'Morning Meeting',
        description: 'Meeting from 10 AM to 1 PM',
        origin: maaLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T10:00:00+05:30',
        arrivalTime: '2026-11-20T13:00:00+05:30',
        durationMinutes: 180,
        transportOptions: [],
        transportSegments: [],
        eventReferences: ['evt_1'],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ev_2',
        sequence: 2,
        stageType: 'EVENT',
        title: 'Conflicting Site Inspection',
        description: 'Starts at 12 PM, overlapping the morning meeting by 1 hour',
        origin: maaLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T12:00:00+05:30', // Overlaps stg_ev_1!
        arrivalTime: '2026-11-20T15:00:00+05:30',
        durationMinutes: 180,
        transportOptions: [],
        transportSegments: [],
        eventReferences: ['evt_2'],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
    ];

    const journey = createMockJourney(stages);
    const result = JourneyChronologicalValidator.validate(journey);

    expect(result.isValid).toBe(false);
    expect(result.checksPassed).not.toContain('CHRONOLOGICAL_SEQUENCE_VALID');
    expect(result.conflicts.some((c) => c.includes('STAGE_OVERLAP'))).toBe(true);
  });

  // Regression Test 5: Insufficient transfer buffers
  it('fails validation when transfer buffer is less than minimum 30 minutes', () => {
    const stages: JourneyStage[] = [
      {
        stageId: 'stg_tr_1',
        sequence: 1,
        stageType: 'TRANSPORT',
        title: 'Transit: Hyderabad to Chennai',
        description: 'Flight landing with only 10m buffer before meeting',
        origin: hydLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T08:00:00+05:30',
        arrivalTime: '2026-11-20T09:50:00+05:30', // Lands at 9:50 AM!
        durationMinutes: 110,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 4250, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ev_2',
        sequence: 2,
        stageType: 'EVENT',
        title: 'Client Meeting',
        description: 'Meeting at 10 AM (only 10 min transfer time)',
        origin: maaLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T10:00:00+05:30', // Only 10m buffer!
        arrivalTime: '2026-11-20T18:00:00+05:30',
        durationMinutes: 480,
        transportOptions: [],
        transportSegments: [],
        eventReferences: ['evt_1'],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
    ];

    const journey = createMockJourney(stages);
    const result = JourneyChronologicalValidator.validate(journey);

    expect(result.isValid).toBe(false);
    expect(result.checksPassed).not.toContain('CHRONOLOGICAL_SEQUENCE_VALID');
    expect(result.conflicts.some((c) => c.includes('INSUFFICIENT_TRANSFER_BUFFER') || c.includes('INSUFFICIENT_OUTBOUND_BUFFER'))).toBe(true);
  });

  // Regression Test 6: UTC / IST timezone handling
  it('correctly compares timestamps across UTC and IST formats without timezone confusion', () => {
    // 04:30:00 UTC is exactly 10:00:00 IST (+05:30)
    const istMeetingStart = '2026-11-20T10:00:00+05:30';
    const utcEquivalent = '2026-11-20T04:30:00.000Z';
    expect(Date.parse(istMeetingStart)).toBe(Date.parse(utcEquivalent));

    // Formatted IST calendar date and clock of UTC equivalent must match 2026-11-20 10:00
    expect(istDateOf(utcEquivalent)).toBe('2026-11-20');
    expect(istClockOf(utcEquivalent)).toBe('10:00');

    // A transport arriving at 07:35 IST (02:05 UTC) arrives 2h 25m (145 min) before 10:00 IST
    const arrIst = '2026-11-20T07:35:00+05:30';
    const diffMinutes = (Date.parse(istMeetingStart) - Date.parse(arrIst)) / 60000;
    expect(diffMinutes).toBe(145);
  });

  // Regression Test 7: Overnight journeys
  it('successfully validates overnight train departing on previous evening and arriving next morning', () => {
    const stages: JourneyStage[] = [
      {
        stageId: 'stg_tr_1',
        sequence: 1,
        stageType: 'TRANSPORT',
        title: 'Transit: Hyderabad to Chennai',
        description: '12760 Charminar SF Express (Overnight)',
        origin: hydLoc,
        destination: maaLoc,
        departureTime: '2026-11-19T18:00:00+05:30', // Departs Nov 19 6:00 PM
        arrivalTime: '2026-11-20T07:55:00+05:30',   // Arrives Nov 20 7:55 AM (Next morning!)
        durationMinutes: 835,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 1420, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ev_2',
        sequence: 2,
        stageType: 'EVENT',
        title: 'Client Meeting',
        description: 'Meeting from 10 AM to 6 PM (buffer: 2h 05m from train arrival)',
        origin: maaLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T10:00:00+05:30', // 125 min buffer after train arrival
        arrivalTime: '2026-11-20T18:00:00+05:30',
        durationMinutes: 480,
        transportOptions: [],
        transportSegments: [],
        eventReferences: ['evt_1'],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ov_3',
        sequence: 3,
        stageType: 'OVERNIGHT',
        title: 'Overnight Stay in Chennai',
        description: 'The Residency Towers Chennai',
        origin: maaLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T19:00:00+05:30',
        arrivalTime: '2026-11-22T11:00:00+05:30',
        durationMinutes: 2880,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 8400, currency: 'INR' },
        providerSource: 'claude_stays',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_tr_4',
        sequence: 4,
        stageType: 'TRANSPORT',
        title: 'Return: Chennai to Hyderabad',
        description: '12759 Charminar SF Express (Return overnight)',
        origin: maaLoc,
        destination: hydLoc,
        departureTime: '2026-11-22T18:10:00+05:30', // Departs Nov 22 6:10 PM
        arrivalTime: '2026-11-23T08:00:00+05:30',   // Arrives Nov 23 8:00 AM
        durationMinutes: 830,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 1420, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
    ];

    const journey = createMockJourney(stages, { startDate: '2026-11-19', endDate: '2026-11-22' });
    const result = JourneyChronologicalValidator.validate(journey, { requestedReturnDate: '2026-11-22', budgetCap: 25000 });

    expect(result.isValid).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(result.checksPassed).toContain('CHRONOLOGICAL_SEQUENCE_VALID');
    expect(result.checksPassed).toContain('TRANSFER_BUFFERS_SATISFIED');
    expect(result.checksPassed).toContain('BUDGET_CAP_HONORED');
    expect(result.recalculatedTotalCost).toBe(1420 + 8400 + 1420); // ₹11,240
  });

  // Regression Test 8: Multiple events across multiple cities
  it('correctly validates a multi-city multi-event journey', () => {
    const stages: JourneyStage[] = [
      // 1. HYD -> MAA
      {
        stageId: 'stg_1',
        sequence: 1,
        stageType: 'TRANSPORT',
        title: 'Transit: Hyderabad to Chennai',
        origin: hydLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T06:20:00+05:30',
        arrivalTime: '2026-11-20T07:35:00+05:30',
        durationMinutes: 75,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 4250, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      // 2. Event in Chennai
      {
        stageId: 'stg_2',
        sequence: 2,
        stageType: 'EVENT',
        title: 'Chennai Client Meeting',
        origin: maaLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T10:00:00+05:30',
        arrivalTime: '2026-11-20T16:00:00+05:30',
        durationMinutes: 360,
        transportOptions: [],
        transportSegments: [],
        eventReferences: ['evt_maa'],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      // 3. MAA -> BLR
      {
        stageId: 'stg_3',
        sequence: 3,
        stageType: 'TRANSPORT',
        title: 'Transit: Chennai to Bengaluru',
        origin: maaLoc,
        destination: blrLoc,
        departureTime: '2026-11-20T18:00:00+05:30',
        arrivalTime: '2026-11-20T22:30:00+05:30',
        durationMinutes: 270,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 850, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      // 4. Event in Bengaluru
      {
        stageId: 'stg_4',
        sequence: 4,
        stageType: 'EVENT',
        title: 'Bengaluru Tech Conference',
        origin: blrLoc,
        destination: blrLoc,
        departureTime: '2026-11-21T09:30:00+05:30',
        arrivalTime: '2026-11-21T17:00:00+05:30',
        durationMinutes: 450,
        transportOptions: [],
        transportSegments: [],
        eventReferences: ['evt_blr'],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      // 5. BLR -> HYD (Return)
      {
        stageId: 'stg_5',
        sequence: 5,
        stageType: 'TRANSPORT',
        title: 'Return: Bengaluru to Hyderabad',
        origin: blrLoc,
        destination: hydLoc,
        departureTime: '2026-11-21T19:05:00+05:30',
        arrivalTime: '2026-11-22T06:10:00+05:30',
        durationMinutes: 665,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 1420, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
    ];

    const journey = createMockJourney(stages, { startDate: '2026-11-20', endDate: '2026-11-21' });
    const result = JourneyChronologicalValidator.validate(journey, { requestedReturnDate: '2026-11-21', budgetCap: 25000 });

    expect(result.isValid).toBe(true);
    expect(result.checksPassed).toContain('CHRONOLOGICAL_SEQUENCE_VALID');
    expect(result.checksPassed).toContain('SPATIAL_CONTINUITY_VERIFIED');
  });

  // Regression Test 9: Budget overrun detection
  it('fails validation when total cost exceeds requested budget cap', () => {
    const stages: JourneyStage[] = [
      {
        stageId: 'stg_tr_1',
        sequence: 1,
        stageType: 'TRANSPORT',
        title: 'Luxury Flight',
        origin: hydLoc,
        destination: maaLoc,
        departureTime: '2026-11-20T06:00:00+05:30',
        arrivalTime: '2026-11-20T07:15:00+05:30',
        durationMinutes: 75,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 18000, currency: 'INR' }, // Expensive flight!
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_tr_2',
        sequence: 2,
        stageType: 'TRANSPORT',
        title: 'Return Luxury Flight',
        origin: maaLoc,
        destination: hydLoc,
        departureTime: '2026-11-22T19:00:00+05:30',
        arrivalTime: '2026-11-22T20:15:00+05:30',
        durationMinutes: 75,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 18000, currency: 'INR' }, // Total ₹36,000!
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
    ];

    const journey = createMockJourney(stages);
    const result = JourneyChronologicalValidator.validate(journey, { requestedReturnDate: '2026-11-22', budgetCap: 25000 });

    expect(result.isValid).toBe(false);
    expect(result.conflicts.some((c) => c.includes('BUDGET_EXCEEDED'))).toBe(true);
    expect(result.checksPassed).not.toContain('BUDGET_CAP_HONORED');
  });

  // Regression Test 10: Multi-day holiday itinerary (Hyderabad to Kodaikanal for 5 days)
  it('validates a complete 5-day holiday itinerary (Hyderabad to Kodaikanal) with 12 stages', () => {
    const kodLoc = { name: 'Kodaikanal', city: 'Kodaikanal', country: 'India', code: 'KOD' };
    const stages: JourneyStage[] = [
      {
        stageId: 'stg_tr_1',
        sequence: 1,
        stageType: 'TRANSPORT',
        title: 'Transit: Hyderabad to Kodaikanal',
        origin: hydLoc,
        destination: kodLoc,
        departureTime: '2026-12-11T07:15:00+05:30',
        arrivalTime: '2026-12-11T08:50:00+05:30',
        durationMinutes: 95,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 4850, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ev_2',
        sequence: 2,
        stageType: 'EVENT',
        title: 'Explore Kodaikanal (Day 1)',
        origin: kodLoc,
        destination: kodLoc,
        departureTime: '2026-12-11T10:00:00+05:30',
        arrivalTime: '2026-12-11T18:00:00+05:30',
        durationMinutes: 480,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ov_3',
        sequence: 3,
        stageType: 'OVERNIGHT',
        title: 'Overnight Stay (Night 1)',
        origin: kodLoc,
        destination: kodLoc,
        departureTime: '2026-12-11T19:00:00+05:30',
        arrivalTime: '2026-12-12T09:00:00+05:30',
        durationMinutes: 840,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 3800, currency: 'INR' },
        providerSource: 'claude_stays',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ev_4',
        sequence: 4,
        stageType: 'EVENT',
        title: 'Explore Kodaikanal (Day 2)',
        origin: kodLoc,
        destination: kodLoc,
        departureTime: '2026-12-12T10:00:00+05:30',
        arrivalTime: '2026-12-12T18:00:00+05:30',
        durationMinutes: 480,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'osm_overpass_nominatim',
        confidence: 0.9,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ov_5',
        sequence: 5,
        stageType: 'OVERNIGHT',
        title: 'Overnight Stay (Night 2)',
        origin: kodLoc,
        destination: kodLoc,
        departureTime: '2026-12-12T19:00:00+05:30',
        arrivalTime: '2026-12-13T09:00:00+05:30',
        durationMinutes: 840,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 3800, currency: 'INR' },
        providerSource: 'claude_stays',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ev_6',
        sequence: 6,
        stageType: 'EVENT',
        title: 'Explore Kodaikanal (Day 3)',
        origin: kodLoc,
        destination: kodLoc,
        departureTime: '2026-12-13T10:00:00+05:30',
        arrivalTime: '2026-12-13T18:00:00+05:30',
        durationMinutes: 480,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'osm_overpass_nominatim',
        confidence: 0.9,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ov_7',
        sequence: 7,
        stageType: 'OVERNIGHT',
        title: 'Overnight Stay (Night 3)',
        origin: kodLoc,
        destination: kodLoc,
        departureTime: '2026-12-13T19:00:00+05:30',
        arrivalTime: '2026-12-14T09:00:00+05:30',
        durationMinutes: 840,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 3800, currency: 'INR' },
        providerSource: 'claude_stays',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ev_8',
        sequence: 8,
        stageType: 'EVENT',
        title: 'Explore Kodaikanal (Day 4)',
        origin: kodLoc,
        destination: kodLoc,
        departureTime: '2026-12-14T10:00:00+05:30',
        arrivalTime: '2026-12-14T18:00:00+05:30',
        durationMinutes: 480,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'osm_overpass_nominatim',
        confidence: 0.9,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ov_9',
        sequence: 9,
        stageType: 'OVERNIGHT',
        title: 'Overnight Stay (Night 4)',
        origin: kodLoc,
        destination: kodLoc,
        departureTime: '2026-12-14T19:00:00+05:30',
        arrivalTime: '2026-12-15T09:00:00+05:30',
        durationMinutes: 840,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 3800, currency: 'INR' },
        providerSource: 'claude_stays',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ev_10',
        sequence: 10,
        stageType: 'EVENT',
        title: 'Explore Kodaikanal (Day 5)',
        origin: kodLoc,
        destination: kodLoc,
        departureTime: '2026-12-15T10:00:00+05:30',
        arrivalTime: '2026-12-15T18:00:00+05:30',
        durationMinutes: 480,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'osm_overpass_nominatim',
        confidence: 0.9,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_ov_11',
        sequence: 11,
        stageType: 'OVERNIGHT',
        title: 'Overnight Stay (Night 5)',
        origin: kodLoc,
        destination: kodLoc,
        departureTime: '2026-12-15T19:00:00+05:30',
        arrivalTime: '2026-12-16T11:00:00+05:30',
        durationMinutes: 960,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 3800, currency: 'INR' },
        providerSource: 'claude_stays',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_tr_12',
        sequence: 12,
        stageType: 'TRANSPORT',
        title: 'Return: Kodaikanal to Hyderabad',
        origin: kodLoc,
        destination: hydLoc,
        departureTime: '2026-12-16T17:40:00+05:30',
        arrivalTime: '2026-12-16T19:15:00+05:30',
        durationMinutes: 95,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 5120, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
    ];

    const journey = createMockJourney(stages, {
      startDate: '2026-12-11',
      endDate: '2026-12-16',
      travelerContext: { budgetCap: 35000 },
    });

    const result = JourneyChronologicalValidator.validate(journey, {
      requestedReturnDate: '2026-12-16',
      budgetCap: 35000,
    });

    expect(result.isValid).toBe(true);
    expect(result.conflicts).toHaveLength(0);
    expect(result.checksPassed).toContain('CHRONOLOGICAL_SEQUENCE_VALID');
    expect(result.checksPassed).toContain('TRANSFER_BUFFERS_SATISFIED');
    expect(result.checksPassed).toContain('BUDGET_CAP_HONORED');
  });

  // Regression Test 11: Fails validation on spatial discontinuity (missing airport-to-hill transfer)
  it('fails validation when flight lands at Madurai Airport but next stage starts in Kodaikanal without ground transfer', () => {
    const maduraiAirport = {
      name: 'Madurai Airport',
      code: 'IXM',
      city: 'Madurai',
      country: 'India',
      coordinates: { latitude: 9.8345, longitude: 78.0934 },
    };
    const kodaiResort = {
      name: 'Sterling Kodai Lake Resort',
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.2312, longitude: 77.4851 },
    };

    const stages: JourneyStage[] = [
      {
        stageId: 'stg_tr_1',
        sequence: 1,
        stageType: 'TRANSPORT',
        title: 'Transit: Hyderabad to Madurai Airport (IXM)',
        description: 'IndiGo 6E 7183',
        origin: hydLoc,
        destination: maduraiAirport, // Lands at Madurai Airport!
        departureTime: '2026-12-11T07:15:00+05:30',
        arrivalTime: '2026-12-11T08:50:00+05:30',
        durationMinutes: 95,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 4850, currency: 'INR' },
        providerSource: 'claude_transport_tools',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      // Missing 120km ghat transfer!
      {
        stageId: 'stg_ev_2',
        sequence: 2,
        stageType: 'EVENT',
        title: 'Explore Kodaikanal Hills',
        description: 'Teleportation to hill resort without 120km road transfer',
        origin: kodaiResort, // Starts in Kodaikanal (120 km away from Madurai Airport)!
        destination: kodaiResort,
        departureTime: '2026-12-11T10:00:00+05:30',
        arrivalTime: '2026-12-11T18:00:00+05:30',
        durationMinutes: 480,
        transportOptions: [],
        transportSegments: [],
        eventReferences: ['evt_1'],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
    ];

    const journey = createMockJourney(stages);
    const result = JourneyChronologicalValidator.validate(journey);

    expect(result.isValid).toBe(false);
    expect(result.checksPassed).not.toContain('SPATIAL_CONTINUITY_VERIFIED');
    expect(result.conflicts.some((c) => c.includes('SPATIAL_DISCONTINUITY'))).toBe(true);
  });

  // Regression Test 12: Fails validation when ground commute between distant attractions is omitted
  it('fails validation when consecutive attractions > 1.5 km apart lack a connecting commute stage', () => {
    const pillarRocks = {
      name: 'Pillar Rocks Viewpoint',
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.21, longitude: 77.465 },
    };
    const silverCascade = {
      name: 'Silver Cascade Falls',
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.245, longitude: 77.518 }, // ~7 km apart!
    };

    const stages: JourneyStage[] = [
      {
        stageId: 'stg_ev_1',
        sequence: 1,
        stageType: 'EVENT',
        title: 'Pillar Rocks Viewpoint',
        origin: pillarRocks,
        destination: pillarRocks,
        departureTime: '2026-12-13T10:00:00+05:30',
        arrivalTime: '2026-12-13T12:00:00+05:30',
        durationMinutes: 120,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
      // Missing 7 km commute between Pillar Rocks and Silver Cascade!
      {
        stageId: 'stg_ev_2',
        sequence: 2,
        stageType: 'EVENT',
        title: 'Silver Cascade Falls',
        origin: silverCascade, // Jumps to Silver Cascade without commute!
        destination: silverCascade,
        departureTime: '2026-12-13T13:00:00+05:30',
        arrivalTime: '2026-12-13T15:00:00+05:30',
        durationMinutes: 120,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 1.0,
        warnings: [],
        status: 'PLANNED',
      },
    ];

    const journey = createMockJourney(stages);
    const result = JourneyChronologicalValidator.validate(journey);

    expect(result.isValid).toBe(false);
    expect(result.checksPassed).not.toContain('SPATIAL_CONTINUITY_VERIFIED');
    expect(result.conflicts.some((c) => c.includes('SPATIAL_DISCONTINUITY'))).toBe(true);
  });

  // Regression Test 13: Validates the complete 36-stage physically continuous Kodaikanal journey
  it('validates the complete 36-stage physically continuous Kodaikanal journey with single accommodation reservation', () => {
    const hydHome = { name: 'Hyderabad City Home', city: 'Hyderabad', country: 'India', coordinates: { latitude: 17.385, longitude: 78.4867 } };
    const hydAirport = { name: 'Rajiv Gandhi International Airport', code: 'HYD', city: 'Hyderabad', country: 'India', coordinates: { latitude: 17.2403, longitude: 78.4294 } };
    const maduraiAirport = { name: 'Madurai Airport', code: 'IXM', city: 'Madurai', country: 'India', coordinates: { latitude: 9.8345, longitude: 78.0934 } };
    const resort = { name: 'Sterling Kodai Lake Resort', city: 'Kodaikanal', country: 'India', coordinates: { latitude: 10.2312, longitude: 77.4851 } };
    const lake = { name: 'Kodaikanal Lake Promenade', city: 'Kodaikanal', country: 'India', coordinates: { latitude: 10.235, longitude: 77.49 } };
    const bryantPark = { name: 'Bryant Park Botanical Gardens', city: 'Kodaikanal', country: 'India', coordinates: { latitude: 10.2325, longitude: 77.493 } };
    const coakersWalk = { name: "Coaker's Walk Panoramic Viewpoint", city: 'Kodaikanal', country: 'India', coordinates: { latitude: 10.232, longitude: 77.496 } };
    const kurinjiTemple = { name: 'Kurinji Andavar Temple', city: 'Kodaikanal', country: 'India', coordinates: { latitude: 10.252, longitude: 77.502 } };
    const pillarRocks = { name: 'Pillar Rocks Viewpoint', city: 'Kodaikanal', country: 'India', coordinates: { latitude: 10.21, longitude: 77.465 } };
    const gunaCaves = { name: "Guna Caves (Devil's Kitchen)", city: 'Kodaikanal', country: 'India', coordinates: { latitude: 10.213, longitude: 77.462 } };
    const pineForest = { name: 'Pine Forest Heritage Walk', city: 'Kodaikanal', country: 'India', coordinates: { latitude: 10.219, longitude: 77.472 } };
    const silverCascade = { name: 'Silver Cascade Falls', city: 'Kodaikanal', country: 'India', coordinates: { latitude: 10.245, longitude: 77.518 } };
    const dolphinsNose = { name: "Dolphin's Nose & Echo Rock", city: 'Kodaikanal', country: 'India', coordinates: { latitude: 10.205, longitude: 77.515 } };
    const berijamLake = { name: 'Berijam Lake Nature Reserve', city: 'Kodaikanal', country: 'India', coordinates: { latitude: 10.18, longitude: 77.39 } };

    const stages: JourneyStage[] = [
      // Day 1
      { stageId: 's1', sequence: 1, stageType: 'COMMUTE', title: 'Home to RGIA', origin: hydHome, destination: hydAirport, departureTime: '2026-12-11T05:20:00+05:30', arrivalTime: '2026-12-11T06:00:00+05:30', durationMinutes: 40, estimatedCost: { amount: 550, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's2', sequence: 2, stageType: 'TRANSPORT', title: 'HYD to IXM Flight', origin: hydAirport, destination: maduraiAirport, departureTime: '2026-12-11T07:15:00+05:30', arrivalTime: '2026-12-11T08:50:00+05:30', durationMinutes: 95, estimatedCost: { amount: 4850, currency: 'INR' }, providerSource: 'claude_transport_tools', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's3', sequence: 3, stageType: 'COMMUTE', title: 'Madurai to Kodai Resort', origin: maduraiAirport, destination: resort, departureTime: '2026-12-11T09:25:00+05:30', arrivalTime: '2026-12-11T12:25:00+05:30', durationMinutes: 180, estimatedCost: { amount: 1680, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's4', sequence: 4, stageType: 'COMMUTE', title: 'Resort to Lake', origin: resort, destination: lake, departureTime: '2026-12-11T13:45:00+05:30', arrivalTime: '2026-12-11T14:00:00+05:30', durationMinutes: 15, estimatedCost: { amount: 100, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's5', sequence: 5, stageType: 'EVENT', title: 'Lake Promenade', origin: lake, destination: lake, departureTime: '2026-12-11T14:00:00+05:30', arrivalTime: '2026-12-11T17:30:00+05:30', durationMinutes: 210, estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'osm', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's6', sequence: 6, stageType: 'COMMUTE', title: 'Lake to Resort', origin: lake, destination: resort, departureTime: '2026-12-11T17:30:00+05:30', arrivalTime: '2026-12-11T17:45:00+05:30', durationMinutes: 15, estimatedCost: { amount: 100, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's7', sequence: 7, stageType: 'OVERNIGHT', title: 'Night 1', origin: resort, destination: resort, departureTime: '2026-12-11T19:00:00+05:30', arrivalTime: '2026-12-12T09:00:00+05:30', durationMinutes: 840, reservationReference: 'res_kodai_001', estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'claude_stays', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      // Day 2
      { stageId: 's8', sequence: 8, stageType: 'COMMUTE', title: 'Resort to Bryant Park', origin: resort, destination: bryantPark, departureTime: '2026-12-12T09:30:00+05:30', arrivalTime: '2026-12-12T09:45:00+05:30', durationMinutes: 15, estimatedCost: { amount: 100, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's9', sequence: 9, stageType: 'EVENT', title: 'Bryant Park', origin: bryantPark, destination: bryantPark, departureTime: '2026-12-12T09:45:00+05:30', arrivalTime: '2026-12-12T11:45:00+05:30', durationMinutes: 120, estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'osm', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's10', sequence: 10, stageType: 'COMMUTE', title: "Bryant Park to Coaker's Walk", origin: bryantPark, destination: coakersWalk, departureTime: '2026-12-12T11:45:00+05:30', arrivalTime: '2026-12-12T11:50:00+05:30', durationMinutes: 5, estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's11', sequence: 11, stageType: 'EVENT', title: "Coaker's Walk", origin: coakersWalk, destination: coakersWalk, departureTime: '2026-12-12T11:50:00+05:30', arrivalTime: '2026-12-12T13:30:00+05:30', durationMinutes: 100, estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'osm', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's12', sequence: 12, stageType: 'COMMUTE', title: 'Coakers to Kurinji Temple', origin: coakersWalk, destination: kurinjiTemple, departureTime: '2026-12-12T14:15:00+05:30', arrivalTime: '2026-12-12T14:30:00+05:30', durationMinutes: 15, estimatedCost: { amount: 100, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's13', sequence: 13, stageType: 'EVENT', title: 'Kurinji Temple', origin: kurinjiTemple, destination: kurinjiTemple, departureTime: '2026-12-12T14:30:00+05:30', arrivalTime: '2026-12-12T16:30:00+05:30', durationMinutes: 120, estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'osm', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's14', sequence: 14, stageType: 'COMMUTE', title: 'Kurinji to Resort', origin: kurinjiTemple, destination: resort, departureTime: '2026-12-12T16:30:00+05:30', arrivalTime: '2026-12-12T16:50:00+05:30', durationMinutes: 20, estimatedCost: { amount: 100, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's15', sequence: 15, stageType: 'OVERNIGHT', title: 'Night 2', origin: resort, destination: resort, departureTime: '2026-12-12T19:00:00+05:30', arrivalTime: '2026-12-13T09:00:00+05:30', durationMinutes: 840, reservationReference: 'res_kodai_001', estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'claude_stays', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      // Day 3
      { stageId: 's16', sequence: 16, stageType: 'COMMUTE', title: 'Resort to Pillar Rocks', origin: resort, destination: pillarRocks, departureTime: '2026-12-13T09:30:00+05:30', arrivalTime: '2026-12-13T09:55:00+05:30', durationMinutes: 25, estimatedCost: { amount: 100, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's17', sequence: 17, stageType: 'EVENT', title: 'Pillar Rocks', origin: pillarRocks, destination: pillarRocks, departureTime: '2026-12-13T09:55:00+05:30', arrivalTime: '2026-12-13T11:45:00+05:30', durationMinutes: 110, estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'osm', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's18', sequence: 18, stageType: 'COMMUTE', title: 'Pillar Rocks to Guna Caves', origin: pillarRocks, destination: gunaCaves, departureTime: '2026-12-13T11:45:00+05:30', arrivalTime: '2026-12-13T11:55:00+05:30', durationMinutes: 10, estimatedCost: { amount: 80, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's19', sequence: 19, stageType: 'EVENT', title: 'Guna Caves', origin: gunaCaves, destination: gunaCaves, departureTime: '2026-12-13T11:55:00+05:30', arrivalTime: '2026-12-13T13:30:00+05:30', durationMinutes: 95, estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'osm', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's20', sequence: 20, stageType: 'COMMUTE', title: 'Guna Caves to Pine Forest', origin: gunaCaves, destination: pineForest, departureTime: '2026-12-13T14:20:00+05:30', arrivalTime: '2026-12-13T14:30:00+05:30', durationMinutes: 10, estimatedCost: { amount: 80, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's21', sequence: 21, stageType: 'EVENT', title: 'Pine Forest', origin: pineForest, destination: pineForest, departureTime: '2026-12-13T14:30:00+05:30', arrivalTime: '2026-12-13T16:45:00+05:30', durationMinutes: 135, estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'osm', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's22', sequence: 22, stageType: 'COMMUTE', title: 'Pine Forest to Resort', origin: pineForest, destination: resort, departureTime: '2026-12-13T16:45:00+05:30', arrivalTime: '2026-12-13T17:05:00+05:30', durationMinutes: 20, estimatedCost: { amount: 90, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's23', sequence: 23, stageType: 'OVERNIGHT', title: 'Night 3', origin: resort, destination: resort, departureTime: '2026-12-13T19:00:00+05:30', arrivalTime: '2026-12-14T09:00:00+05:30', durationMinutes: 840, reservationReference: 'res_kodai_001', estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'claude_stays', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      // Day 4
      { stageId: 's24', sequence: 24, stageType: 'COMMUTE', title: 'Resort to Silver Cascade', origin: resort, destination: silverCascade, departureTime: '2026-12-14T09:30:00+05:30', arrivalTime: '2026-12-14T09:55:00+05:30', durationMinutes: 25, estimatedCost: { amount: 120, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's25', sequence: 25, stageType: 'EVENT', title: 'Silver Cascade', origin: silverCascade, destination: silverCascade, departureTime: '2026-12-14T09:55:00+05:30', arrivalTime: '2026-12-14T11:45:00+05:30', durationMinutes: 110, estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'osm', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's26', sequence: 26, stageType: 'COMMUTE', title: 'Silver Cascade to Dolphins Nose', origin: silverCascade, destination: dolphinsNose, departureTime: '2026-12-14T12:30:00+05:30', arrivalTime: '2026-12-14T13:05:00+05:30', durationMinutes: 35, estimatedCost: { amount: 110, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's27', sequence: 27, stageType: 'EVENT', title: 'Dolphins Nose', origin: dolphinsNose, destination: dolphinsNose, departureTime: '2026-12-14T13:05:00+05:30', arrivalTime: '2026-12-14T16:30:00+05:30', durationMinutes: 205, estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'osm', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's28', sequence: 28, stageType: 'COMMUTE', title: 'Dolphins Nose to Resort', origin: dolphinsNose, destination: resort, departureTime: '2026-12-14T16:30:00+05:30', arrivalTime: '2026-12-14T17:00:00+05:30', durationMinutes: 30, estimatedCost: { amount: 120, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's29', sequence: 29, stageType: 'OVERNIGHT', title: 'Night 4', origin: resort, destination: resort, departureTime: '2026-12-14T19:00:00+05:30', arrivalTime: '2026-12-15T09:00:00+05:30', durationMinutes: 840, reservationReference: 'res_kodai_001', estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'claude_stays', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      // Day 5
      { stageId: 's30', sequence: 30, stageType: 'COMMUTE', title: 'Resort to Berijam Lake', origin: resort, destination: berijamLake, departureTime: '2026-12-15T09:00:00+05:30', arrivalTime: '2026-12-15T09:50:00+05:30', durationMinutes: 50, estimatedCost: { amount: 185, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's31', sequence: 31, stageType: 'EVENT', title: 'Berijam Lake', origin: berijamLake, destination: berijamLake, departureTime: '2026-12-15T09:50:00+05:30', arrivalTime: '2026-12-15T14:30:00+05:30', durationMinutes: 280, estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'osm', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's32', sequence: 32, stageType: 'COMMUTE', title: 'Berijam Lake to Resort', origin: berijamLake, destination: resort, departureTime: '2026-12-15T14:30:00+05:30', arrivalTime: '2026-12-15T15:20:00+05:30', durationMinutes: 50, estimatedCost: { amount: 185, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's33', sequence: 33, stageType: 'OVERNIGHT', title: 'Night 5', origin: resort, destination: resort, departureTime: '2026-12-15T19:00:00+05:30', arrivalTime: '2026-12-16T11:00:00+05:30', durationMinutes: 960, reservationReference: 'res_kodai_001', estimatedCost: { amount: 0, currency: 'INR' }, providerSource: 'claude_stays', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      // Day 6 (Return)
      { stageId: 's34', sequence: 34, stageType: 'COMMUTE', title: 'Resort to Madurai Airport', origin: resort, destination: maduraiAirport, departureTime: '2026-12-16T11:30:00+05:30', arrivalTime: '2026-12-16T14:30:00+05:30', durationMinutes: 180, estimatedCost: { amount: 1680, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's35', sequence: 35, stageType: 'TRANSPORT', title: 'IXM to HYD Flight', origin: maduraiAirport, destination: hydAirport, departureTime: '2026-12-16T17:40:00+05:30', arrivalTime: '2026-12-16T19:15:00+05:30', durationMinutes: 95, estimatedCost: { amount: 5120, currency: 'INR' }, providerSource: 'claude_transport_tools', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
      { stageId: 's36', sequence: 36, stageType: 'COMMUTE', title: 'RGIA to Home', origin: hydAirport, destination: hydHome, departureTime: '2026-12-16T19:50:00+05:30', arrivalTime: '2026-12-16T20:30:00+05:30', durationMinutes: 40, estimatedCost: { amount: 550, currency: 'INR' }, providerSource: 'claude_estimate_commute', transportOptions: [], transportSegments: [], eventReferences: [], extras: [], confidence: 1, warnings: [], status: 'PLANNED' },
    ];

    const singleReservation = {
      reservationId: 'res_kodai_001',
      hotelName: 'Sterling Kodai Lake Resort',
      checkIn: '2026-12-11',
      checkOut: '2026-12-16',
      nights: 5,
      pricePerNight: 3800,
      totalAmount: 19000,
      currency: 'INR',
      provider: 'claude_stays',
      providerSource: 'claude_stays',
      bookingStatus: 'CONFIRMED' as const,
      location: resort,
    };

    const costBreakdown = {
      transport: 4850 + 5120, // ₹9,970
      accommodation: 19000,   // ₹19,000 (5 nights @ ₹3,800)
      commute: 6030,          // ₹6,030
      activities: 0,
      taxesAndFees: 0,
      total: 35000,           // Exactly ₹35,000 INR
      currency: 'INR',
      isPartial: false,
      missingCategories: [],
    };

    const journey = createMockJourney(stages, {
      startDate: '2026-12-11',
      endDate: '2026-12-16',
      origin: hydHome,
      finalDestination: hydHome,
      travelerContext: { budgetCap: 35000 },
      accommodations: [singleReservation],
      costBreakdown,
      totalEstimatedCost: 35000,
    });

    const result = JourneyChronologicalValidator.validate(journey, {
      requestedReturnDate: '2026-12-16',
      budgetCap: 35000,
    });

    expect(result.isValid).toBe(true);
    expect(result.conflicts).toEqual([]);
    expect(result.checksPassed).toContain('CHRONOLOGICAL_SEQUENCE_VALID');
    expect(result.checksPassed).toContain('TRANSFER_BUFFERS_SATISFIED');
    expect(result.checksPassed).toContain('SPATIAL_CONTINUITY_VERIFIED');
    expect(result.checksPassed).toContain('ACCOMMODATION_RESERVATION_VALID');
    expect(result.checksPassed).toContain('BUDGET_CAP_HONORED');
    expect(result.recalculatedTotalCost).toBe(35000);
    expect(result.stageReports).toHaveLength(36);
  });
});
