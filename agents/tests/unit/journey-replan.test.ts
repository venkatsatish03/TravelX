import { describe, it, expect, beforeEach } from 'vitest';
import { JourneyReplanService } from '../../src/runtime/journey/journey-replan.service.js';
import { JourneyRepository } from '../../src/database/repositories/journey.repository.js';
import { HopToolExecutorService } from '../../src/runtime/journey/hop-tool-executor.service.js';
import { Journey } from '../../src/shared/contracts/journey.schema.js';

describe('Journey Replan Service (Unit Tests)', () => {
  let repository: JourneyRepository;
  let hopExecutor: HopToolExecutorService;
  let replanService: JourneyReplanService;

  const mockBaseJourney: Journey = {
    journeyId: 'jrn_test_123',
    version: 1,
    userId: 'usr_traveler_1',
    title: 'Multi-Event Journey: Hyderabad -> Singapore -> Kuala Lumpur -> Hyderabad',
    origin: { name: 'Hyderabad', code: 'HYD', coordinates: { latitude: 17.385, longitude: 78.4867 } },
    finalDestination: { name: 'Hyderabad', code: 'HYD', coordinates: { latitude: 17.385, longitude: 78.4867 } },
    startDate: '2026-10-15',
    endDate: '2026-10-21',
    currency: 'INR',
    travelerContext: {},
    extractedEvents: [
      {
        eventId: 'ev_sin_1',
        name: 'Fintech Summit',
        eventType: 'CONFERENCE',
        location: { name: 'Singapore', code: 'SIN', coordinates: { latitude: 1.3521, longitude: 103.8198 } },
        startDate: '2026-10-15',
        startTime: '09:00',
        endTime: '17:00',
        priority: 'HIGH',
        isHardConstraint: true,
        sourceText: 'Fintech Summit',
        confidence: 0.95,
        missingInfo: [],
        isResolved: true,
      },
      {
        eventId: 'ev_kl_2',
        name: 'Tech In Asia',
        eventType: 'CONFERENCE',
        location: { name: 'Kuala Lumpur', code: 'KUL', coordinates: { latitude: 3.139, longitude: 101.6869 } },
        startDate: '2026-10-20',
        startTime: '10:00',
        endTime: '18:00',
        priority: 'HIGH',
        isHardConstraint: true,
        sourceText: 'Tech In Asia',
        confidence: 0.95,
        missingInfo: [],
        isResolved: true,
      },
    ],
    stages: [
      {
        stageId: 'stg_1_hyd_sin',
        sequence: 1,
        stageType: 'TRANSPORT',
        title: 'Transit: Hyderabad to Singapore',
        origin: { name: 'Hyderabad', code: 'HYD', coordinates: { latitude: 17.385, longitude: 78.4867 } },
        destination: { name: 'Singapore', code: 'SIN', coordinates: { latitude: 1.3521, longitude: 103.8198 } },
        departureTime: '2026-10-15T06:00:00Z',
        arrivalTime: '2026-10-15T10:30:00Z',
        durationMinutes: 270,
        transportMode: 'FLIGHT',
        transportOptions: [
          {
            optionId: 'opt_flt_1',
            transportMode: 'FLIGHT',
            carrier: 'Singapore Airlines',
            serviceNumber: 'SQ 523',
            departureTime: '2026-10-15T06:00:00Z',
            arrivalTime: '2026-10-15T10:30:00Z',
            durationMinutes: 270,
            amount: 14500,
            currency: 'INR',
            stops: 0,
            providerSource: 'serpapi_google_flights',
            valueState: 'quote',
            isRecommended: true,
          },
          {
            optionId: 'opt_flt_2',
            transportMode: 'FLIGHT',
            carrier: 'IndiGo',
            serviceNumber: '6E 1005',
            departureTime: '2026-10-15T07:15:00Z',
            arrivalTime: '2026-10-15T12:00:00Z',
            durationMinutes: 285,
            amount: 9800,
            currency: 'INR',
            stops: 0,
            providerSource: 'serpapi_google_flights',
            valueState: 'quote',
            isRecommended: false,
          },
        ],
        selectedTransport: {
          optionId: 'opt_flt_1',
          transportMode: 'FLIGHT',
          carrier: 'Singapore Airlines',
          serviceNumber: 'SQ 523',
          departureTime: '2026-10-15T06:00:00Z',
          arrivalTime: '2026-10-15T10:30:00Z',
          durationMinutes: 270,
          amount: 14500,
          currency: 'INR',
          stops: 0,
          providerSource: 'serpapi_google_flights',
          valueState: 'quote',
          isRecommended: true,
        },
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 14500, currency: 'INR' },
        providerSource: 'serpapi_google_flights',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_2_event_sin',
        sequence: 2,
        stageType: 'EVENT',
        title: 'Fintech Summit',
        description: 'Global fintech convention',
        origin: { name: 'Singapore', code: 'SIN', coordinates: { latitude: 1.3521, longitude: 103.8198 } },
        destination: { name: 'Singapore', code: 'SIN', coordinates: { latitude: 1.3521, longitude: 103.8198 } },
        departureTime: '2026-10-15T11:00:00Z',
        arrivalTime: '2026-10-18T18:00:00Z',
        durationMinutes: 4740,
        transportOptions: [],
        transportSegments: [],
        eventReferences: ['ev_sin_1'],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_3_sin_kul',
        sequence: 3,
        stageType: 'TRANSPORT',
        title: 'Transit: Singapore to Kuala Lumpur',
        origin: { name: 'Singapore', code: 'SIN', coordinates: { latitude: 1.3521, longitude: 103.8198 } },
        destination: { name: 'Kuala Lumpur', code: 'KUL', coordinates: { latitude: 3.139, longitude: 101.6869 } },
        departureTime: '2026-10-19T09:00:00Z',
        arrivalTime: '2026-10-19T10:15:00Z',
        durationMinutes: 75,
        transportMode: 'FLIGHT',
        transportOptions: [
          {
            optionId: 'opt_flt_sin_kul',
            transportMode: 'FLIGHT',
            carrier: 'AirAsia',
            serviceNumber: 'AK 704',
            departureTime: '2026-10-19T09:00:00Z',
            arrivalTime: '2026-10-19T10:15:00Z',
            durationMinutes: 75,
            amount: 2800,
            currency: 'INR',
            stops: 0,
            providerSource: 'serpapi_google_flights',
            valueState: 'quote',
            isRecommended: true,
          },
        ],
        selectedTransport: {
          optionId: 'opt_flt_sin_kul',
          transportMode: 'FLIGHT',
          carrier: 'AirAsia',
          serviceNumber: 'AK 704',
          departureTime: '2026-10-19T09:00:00Z',
          arrivalTime: '2026-10-19T10:15:00Z',
          durationMinutes: 75,
          amount: 2800,
          currency: 'INR',
          stops: 0,
          providerSource: 'serpapi_google_flights',
          valueState: 'quote',
          isRecommended: true,
        },
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 2800, currency: 'INR' },
        providerSource: 'serpapi_google_flights',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_4_event_kul',
        sequence: 4,
        stageType: 'EVENT',
        title: 'Tech In Asia',
        description: 'Tech conference KL',
        origin: { name: 'Kuala Lumpur', code: 'KUL', coordinates: { latitude: 3.139, longitude: 101.6869 } },
        destination: { name: 'Kuala Lumpur', code: 'KUL', coordinates: { latitude: 3.139, longitude: 101.6869 } },
        departureTime: '2026-10-20T10:00:00Z',
        arrivalTime: '2026-10-20T18:00:00Z',
        durationMinutes: 480,
        transportOptions: [],
        transportSegments: [],
        eventReferences: ['ev_kl_2'],
        extras: [],
        estimatedCost: { amount: 0, currency: 'INR' },
        providerSource: 'event_extractor',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
      {
        stageId: 'stg_5_kul_hyd',
        sequence: 5,
        stageType: 'TRANSPORT',
        title: 'Return: Kuala Lumpur to Hyderabad',
        origin: { name: 'Kuala Lumpur', code: 'KUL', coordinates: { latitude: 3.139, longitude: 101.6869 } },
        destination: { name: 'Hyderabad', code: 'HYD', coordinates: { latitude: 17.385, longitude: 78.4867 } },
        departureTime: '2026-10-21T08:00:00Z',
        arrivalTime: '2026-10-21T11:45:00Z',
        durationMinutes: 225,
        transportMode: 'FLIGHT',
        transportOptions: [],
        transportSegments: [],
        eventReferences: [],
        extras: [],
        estimatedCost: { amount: 11200, currency: 'INR' },
        providerSource: 'serpapi_google_flights',
        confidence: 0.95,
        warnings: [],
        status: 'PLANNED',
      },
    ],
    summary: 'Trip covering Singapore and Kuala Lumpur',
    totalEstimatedCost: 28500,
    constraints: {},
    warnings: [],
    planningMetadata: {
      generatorAgent: 'trip_planner_agent',
      generatedAt: '2026-10-01T12:00:00Z',
      sources: [{ name: 'serpapi', retrievedAt: '2026-10-01T12:00:00Z' }],
      totalHopsProcessed: 3,
      totalExtrasGenerated: 4,
      replanCount: 0,
    },
    validationStatus: {
      isValid: true,
      checksPassed: ['CHRONOLOGICAL_SEQUENCE_VALID'],
      conflicts: [],
      warnings: [],
    },
    createdAt: '2026-10-01T12:00:00Z',
    updatedAt: '2026-10-01T12:00:00Z',
  };

  beforeEach(async () => {
    repository = new JourneyRepository();
    hopExecutor = new HopToolExecutorService();
    replanService = new JourneyReplanService(repository, hopExecutor);
    await repository.save(mockBaseJourney);
  });

  it('replans stage 3 (ALTERNATIVE transport) while keeping stages 1 & 2 strictly immutable', async () => {
    // Freeze snapshot of stage 1 and stage 2
    const originalStage1 = JSON.stringify(mockBaseJourney.stages[0]);
    const originalStage2 = JSON.stringify(mockBaseJourney.stages[1]);

    const result = await replanService.replanStage({
      journeyId: 'jrn_test_123',
      stageId: 'stg_3_sin_kul',
      action: 'ALTERNATIVE',
      hint: 'prefer cheaper option',
    });

    expect(result.success).toBe(true);
    expect(result.journey.version).toBe(2);
    expect(result.replanMetadata?.immutabilityVerified).toBe(true);

    // Strict immutability assertion: stages 0 & 1 must be byte-for-byte identical to original
    expect(JSON.stringify(result.journey.stages[0])).toBe(originalStage1);
    expect(JSON.stringify(result.journey.stages[1])).toBe(originalStage2);

    // Target stage was replanned
    const replannedStage3 = result.journey.stages[2];
    expect(replannedStage3.stageId).toBe('stg_3_sin_kul');
    expect(replannedStage3.status).toBe('REPLANNED');

    // Audit metadata checks
    expect(result.replanMetadata?.preservedStageIds).toEqual(['stg_1_hyd_sin', 'stg_2_event_sin']);
    expect(result.replanMetadata?.targetStageId).toBe('stg_3_sin_kul');
    expect(result.replanMetadata?.previousVersion).toBe(1);
    expect(result.replanMetadata?.newVersion).toBe(2);
  });

  it('replans stage 4 (REMOVE event) and bridges the journey connectivity', async () => {
    const originalStage1 = JSON.stringify(mockBaseJourney.stages[0]);
    const originalStage2 = JSON.stringify(mockBaseJourney.stages[1]);
    const originalStage3 = JSON.stringify(mockBaseJourney.stages[2]);

    const result = await replanService.replanStage({
      journeyId: 'jrn_test_123',
      stageId: 'stg_4_event_kul',
      action: 'REMOVE',
      hint: 'Cancel KL meeting',
    });

    expect(result.success).toBe(true);
    expect(result.journey.version).toBe(2);

    // Stages before target (0, 1, 2) must be strictly immutable
    expect(JSON.stringify(result.journey.stages[0])).toBe(originalStage1);
    expect(JSON.stringify(result.journey.stages[1])).toBe(originalStage2);
    expect(JSON.stringify(result.journey.stages[2])).toBe(originalStage3);

    // Target stage was removed
    const foundRemoved = result.journey.stages.find((s) => s.stageId === 'stg_4_event_kul');
    expect(foundRemoved).toBeUndefined();

    // Sequence must be strictly 1..N
    result.journey.stages.forEach((stg, idx) => {
      expect(stg.sequence).toBe(idx + 1);
    });

    expect(result.replanMetadata?.removedStageIds).toContain('stg_4_event_kul');
  });

  it('throws an error if non-existent stageId is provided', async () => {
    await expect(
      replanService.replanStage({
        journeyId: 'jrn_test_123',
        stageId: 'non_existent_stage_xyz',
        action: 'ALTERNATIVE',
      })
    ).rejects.toThrow('Stage with ID "non_existent_stage_xyz" not found');
  });
});
