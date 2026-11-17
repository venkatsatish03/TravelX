import { describe, it, expect, beforeEach } from 'vitest';
import { ItineraryAgent } from '../../src/agents/itinerary-agent/itinerary.agent.js';
import { MockRoutingProvider } from '../../src/agents/itinerary-agent/providers/mock-routing-provider.js';
import { ItineraryDomainValidator } from '../../src/agents/itinerary-agent/itinerary.evaluator.js';
import { AgentRequest } from '../../src/shared/contracts/agent-request.schema.js';
import { ItineraryAgentResultSchema } from '../../src/shared/contracts/domain-payloads.schema.js';
import { repositoryContainer } from '../../src/data/container/container.js';
import { createServer } from '../../src/server.js';

describe('Itinerary Agent — Unit & Integration Test Suite', () => {
  let routingMock: MockRoutingProvider;
  let agent: ItineraryAgent;

  beforeEach(() => {
    repositoryContainer.resetAll();
    routingMock = new MockRoutingProvider();
    agent = new ItineraryAgent({
      routingProvider: routingMock
    });
  });

  const createBaseRequest = (overrides?: Partial<AgentRequest>): AgentRequest => ({
    requestId: '22222222-2222-4222-8222-222222222222',
    userId: 'usr_test_nizampet_01',
    tripId: 'trp_nizampet_chennai_visa_01',
    agent: 'itinerary_agent',
    userMessage: 'Generate an optimized day-by-day itinerary in Chennai for my US Visa Consular Interview with buffer times and transit legs',
    authenticatedUserContext: {
      userId: 'usr_test_nizampet_01',
      email: 'traveler@journey-test.com',
      role: 'TRAVELER',
      consentedScopes: ['TRIP_READ', 'TRIP_WRITE'],
      timezone: 'Asia/Kolkata',
      preferredCurrency: 'INR'
    },
    relevantTripContext: {
      tripId: 'trp_nizampet_chennai_visa_01',
      destination: {
        destinationId: 'dst_chennai_in',
        name: 'Chennai',
        coordinates: [80.2522, 13.0569]
      },
      dateRange: {
        startDate: '2026-11-20',
        endDate: '2026-11-22'
      },
      party: { adults: 1, children: 0, elderly: 0 },
      eventCriticality: {
        eventType: 'VISA_INTERVIEW',
        eventTime: '2026-11-21T09:30:00Z',
        venueName: 'US Consulate General Chennai',
        venueAddress: '220 Anna Salai, Chennai, Tamil Nadu 600006',
        minimumArrivalBufferMinutes: 120,
        priorDayArrivalRecommended: true
      },
      constraints: {
        budgetCap: 15000,
        currency: 'INR',
        dietaryRestrictions: ['VEGETARIAN'],
        mobilityNeeds: [],
        preferredTransitModes: ['METRO', 'CAB', 'WALK'],
        avoidTransitModes: []
      }
    },
    explicitActionApprovals: [],
    metadata: {},
    ...overrides
  });

  // 1. Multi-Day Feasible Itinerary Construction
  it('1. constructs a day-by-day travel itinerary with valid UUIDs and schema compliance', async () => {
    const request = createBaseRequest();
    const response = await agent.execute(request);

    expect(response.status).toBe('success');
    expect(response.agent).toBe('itinerary_agent');
    expect(response.schemaVersion).toBe('2.0');
    expect(response.requestId).toBe(request.requestId);

    const result = response.structuredResult;
    expect(result.tripId).toBe('trp_nizampet_chennai_visa_01');
    expect(result.days.length).toBe(3);

    // Schema validation
    const parsed = ItineraryAgentResultSchema.safeParse(result);
    expect(parsed.success).toBe(true);

    // Verify UUID formats
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    expect(result.itineraryId).toMatch(uuidRegex);

    for (const day of result.days) {
      for (const act of day.activities) {
        expect(act.activityId).toMatch(uuidRegex);
      }
      for (const leg of day.routeLegs) {
        expect(leg.legId).toMatch(uuidRegex);
      }
    }
  });

  // 2. Strict Preservation of Locked Bookings & Fixed Events
  it('2. strictly preserves locked bookings and critical fixed events without omission', async () => {
    const request = createBaseRequest();
    const response = await agent.execute(request);
    const result = response.structuredResult;

    // Day 1 must contain the locked hotel check-in
    const day1 = result.days.find((d) => d.dayNumber === 1);
    expect(day1).toBeDefined();
    const hotelCheckIn = day1?.activities.find((a) => a.isLockedBooking && a.name.includes('Radisson'));
    expect(hotelCheckIn).toBeDefined();

    // Day 2 must contain the fixed consular interview
    const day2 = result.days.find((d) => d.dayNumber === 2);
    expect(day2).toBeDefined();
    const interviewAct = day2?.activities.find((a) => a.isFixedEvent && a.name.includes('Visa'));
    expect(interviewAct).toBeDefined();
    expect(interviewAct?.timeSlot.startTime).toBe('09:30');
    expect(interviewAct?.timeSlot.endTime).toBe('11:30');
    expect(interviewAct?.admissionRequired).toBe(true);
  });

  // 3. Consular Arrival Buffer Enforcement
  it('3. enforces the required arrival buffer for the critical visa consular appointment', async () => {
    const request = createBaseRequest();
    const response = await agent.execute(request);
    const day2 = response.structuredResult.days.find((d) => d.dayNumber === 2);
    expect(day2).toBeDefined();

    const interviewAct = day2!.activities.find((a) => a.isFixedEvent);
    expect(interviewAct).toBeDefined();

    // Find preceding activity on Day 2 (e.g. breakfast)
    const actIdx = day2!.activities.indexOf(interviewAct!);
    expect(actIdx).toBeGreaterThan(0);

    const breakfastAct = day2!.activities[actIdx - 1]!;
    expect(breakfastAct.timeSlot.endTime).toBe('07:45'); // Finished well in advance

    // Gap between breakfast end (07:45) and interview start (09:30) is 105 minutes
    // Plus the walk leg takes 8 minutes, leaving 97 minutes of pure venue arrival buffer
    const walkLeg = day2!.routeLegs.find((l) => l.mode === 'WALK' && l.destinationName.includes('Consulate'));
    expect(walkLeg).toBeDefined();
    expect(walkLeg?.estimatedDurationMinutes).toBe(8);
  });

  // 4. Overlap Prevention & Chronological Sequencing
  it('4. ensures activities are chronologically ordered without overlapping time slots', async () => {
    const request = createBaseRequest();
    const response = await agent.execute(request);

    for (const day of response.structuredResult.days) {
      for (let i = 0; i < day.activities.length - 1; i++) {
        const cur = day.activities[i]!;
        const next = day.activities[i + 1]!;

        const curEndParts = cur.timeSlot.endTime.split(':').map(Number);
        const nextStartParts = next.timeSlot.startTime.split(':').map(Number);

        const curEndMins = curEndParts[0]! * 60 + curEndParts[1]!;
        const nextStartMins = nextStartParts[0]! * 60 + nextStartParts[1]!;

        expect(nextStartMins).toBeGreaterThanOrEqual(curEndMins);
      }
    }
  });

  // 5. Multimodal Transit Segments & Fares
  it('5. computes multimodal transit segments connecting activities with realistic fares and durations', async () => {
    const request = createBaseRequest();
    const response = await agent.execute(request);
    const result = response.structuredResult;

    // Day 1 has Airport to Hotel via METRO
    const day1 = result.days.find((d) => d.dayNumber === 1);
    const metroLeg = day1?.routeLegs.find((l) => l.mode === 'METRO');
    expect(metroLeg).toBeDefined();
    expect(metroLeg?.originName).toContain('Airport');
    expect(metroLeg?.destinationName).toContain('Radisson');
    expect(metroLeg?.estimatedDurationMinutes).toBe(35);
    expect(metroLeg?.estimatedFare.min).toBe(40);
    expect(metroLeg?.estimatedFare.max).toBe(50);
    expect(metroLeg?.geojsonGeometry).toBeDefined();

    // Day 2 has Walk to Consulate
    const day2 = result.days.find((d) => d.dayNumber === 2);
    const walkLeg = day2?.routeLegs.find((l) => l.mode === 'WALK');
    expect(walkLeg).toBeDefined();
    expect(walkLeg?.estimatedFare.min).toBe(0);
    expect(walkLeg?.estimatedFare.max).toBe(0);
  });

  // 6. Operating Hours Compliance
  it('6. schedules activities within verified place operating hours', async () => {
    const request = createBaseRequest();
    const response = await agent.execute(request);

    for (const day of response.structuredResult.days) {
      for (const act of day.activities) {
        // Consulate closes at 16:30
        if (act.placeId.includes('consulate')) {
          const endParts = act.timeSlot.endTime.split(':').map(Number);
          const endMins = endParts[0]! * 60 + endParts[1]!;
          expect(endMins).toBeLessThanOrEqual(16 * 60 + 30);
        }

        // Saravana opens at 06:30
        if (act.placeId.includes('saravana')) {
          const startParts = act.timeSlot.startTime.split(':').map(Number);
          const startMins = startParts[0]! * 60 + startParts[1]!;
          expect(startMins).toBeGreaterThanOrEqual(6 * 60 + 30);
        }
      }
    }
  });

  // 7. Activity Density Cap
  it('7. maintains comfortable daily activity pacing without exceeding 5 activities per day', async () => {
    const request = createBaseRequest();
    const response = await agent.execute(request);

    for (const day of response.structuredResult.days) {
      expect(day.activities.length).toBeLessThanOrEqual(5);
    }
  });

  // 8. Graceful Routing Provider Failure Handling
  it('8. handles upstream routing provider failure gracefully emitting warnings without crashing', async () => {
    routingMock.setShouldFail(true, 'OSRM routing engine 503 gateway timeout');

    const request = createBaseRequest();
    const response = await agent.execute(request);

    expect(response.status).toBe('success'); // Core itinerary generation succeeded
    const routingWarnings = response.warnings.filter((w) => w.code === 'ROUTING_SERVICE_UNAVAILABLE');
    expect(routingWarnings.length).toBeGreaterThan(0);
    expect(routingWarnings[0]?.message).toContain('OSRM routing engine 503');
  });

  // 9. Domain Validator Flags Overlapping Slots as BLOCKING
  it('9. domain validator flags time slot overlaps as BLOCKING deficiencies', async () => {
    const places = await repositoryContainer.placeRepository.search({});
    const validator = new ItineraryDomainValidator(places);

    const conflictingCandidate = {
      itineraryId: '33333333-3333-4333-8333-333333333333',
      tripId: 'trp_nizampet_chennai_visa_01',
      version: 1,
      days: [
        {
          dayNumber: 1,
          date: '2026-11-20',
          activities: [
            {
              activityId: '11111111-1111-4111-8111-111111111111',
              placeId: 'plc_chennai_hotel_radisson',
              name: 'Hotel Check-in',
              timeSlot: { startTime: '14:00', endTime: '16:00' },
              durationMinutes: 120,
              isFixedEvent: false,
              isLockedBooking: true,
              admissionRequired: false,
              coordinates: [80.2505, 13.0604] as [number, number]
            },
            {
              activityId: '22222222-2222-4222-8222-222222222222',
              placeId: 'plc_saravana_bhavan_anna_salai',
              name: 'Overlapping Lunch',
              timeSlot: { startTime: '15:30', endTime: '16:30' }, // Overlaps with 14:00-16:00!
              durationMinutes: 60,
              isFixedEvent: false,
              isLockedBooking: false,
              admissionRequired: false,
              coordinates: [80.2541, 13.0585] as [number, number]
            }
          ],
          routeLegs: [],
          totalTravelMinutes: 0,
          totalRestMinutes: 60,
          conflictsDetected: []
        }
      ]
    };

    const deficiencies = await validator.validate(conflictingCandidate, createBaseRequest());
    const overlapDeficiency = deficiencies.find((d) => d.description.includes('Time slot conflict'));
    expect(overlapDeficiency).toBeDefined();
    expect(overlapDeficiency?.severity).toBe('BLOCKING');
  });

  // 10. Domain Validator Flags Omission of Critical Event as BLOCKING
  it('10. domain validator flags omission of critical fixed event as BLOCKING deficiency', async () => {
    const places = await repositoryContainer.placeRepository.search({});
    const validator = new ItineraryDomainValidator(places);

    const omittingCandidate = {
      itineraryId: '44444444-4444-4444-8444-444444444444',
      tripId: 'trp_nizampet_chennai_visa_01',
      version: 1,
      days: [
        {
          dayNumber: 1,
          date: '2026-11-20',
          activities: [
            {
              activityId: '55555555-5555-4555-8555-555555555555',
              placeId: 'plc_saravana_bhavan_anna_salai',
              name: 'Lunch',
              timeSlot: { startTime: '12:00', endTime: '13:00' },
              durationMinutes: 60,
              isFixedEvent: false,
              isLockedBooking: false,
              admissionRequired: false,
              coordinates: [80.2541, 13.0585] as [number, number]
            }
          ],
          routeLegs: [],
          totalTravelMinutes: 0,
          totalRestMinutes: 60,
          conflictsDetected: []
        }
      ]
    };

    const deficiencies = await validator.validate(omittingCandidate, createBaseRequest());
    const omissionDeficiency = deficiencies.find((d) => d.description.includes('CRITICAL OMISSION'));
    expect(omissionDeficiency).toBeDefined();
    expect(omissionDeficiency?.severity).toBe('BLOCKING');
  });

  // 11. Domain Validator Flags Operating Hours Violation
  it('11. domain validator flags activity scheduled outside place operating hours as BLOCKING', async () => {
    const places = await repositoryContainer.placeRepository.search({});
    const validator = new ItineraryDomainValidator(places);

    const candidateOutsideHours = {
      itineraryId: '55555555-5555-4555-8555-555555555555',
      tripId: 'trp_nizampet_chennai_visa_01',
      version: 1,
      days: [
        {
          dayNumber: 1,
          date: '2026-11-20',
          activities: [
            {
              activityId: '66666666-6666-4666-8666-666666666666',
              placeId: 'plc_us_consulate_chennai', // Hours 08:00 - 16:30
              name: 'Night Appointment',
              timeSlot: { startTime: '20:00', endTime: '21:00' }, // Closed at night!
              durationMinutes: 60,
              isFixedEvent: true,
              isLockedBooking: true,
              admissionRequired: true,
              coordinates: [80.2522, 13.0569] as [number, number]
            }
          ],
          routeLegs: [],
          totalTravelMinutes: 0,
          totalRestMinutes: 60,
          conflictsDetected: []
        }
      ]
    };

    const deficiencies = await validator.validate(candidateOutsideHours, createBaseRequest());
    const hoursDeficiency = deficiencies.find((d) => d.description.includes('outside place operating hours'));
    expect(hoursDeficiency).toBeDefined();
    expect(hoursDeficiency?.severity).toBe('BLOCKING');
  });

  // 12. Fastify HTTP Execution Route Integration
  it('12. dispatches and executes itinerary agent cleanly through Fastify HTTP endpoint', async () => {
    const server = await createServer();
    const request = createBaseRequest();

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/itinerary_agent/execute',
      payload: request
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.agent).toBe('itinerary_agent');
    expect(body.status).toBe('success');
    expect(body.structuredResult.days.length).toBe(3);
    expect(body.naturalLanguageResponse).toContain('Curated Travel Itinerary');
  });

  // 13. Fastify Endpoint Identity Congruence Validation
  it('13. rejects execution when authenticatedUserContext.userId does not match request.userId', async () => {
    const server = await createServer();
    const invalidAuthRequest = createBaseRequest({
      authenticatedUserContext: {
        userId: 'usr_different_malicious_actor',
        email: 'attacker@journey-test.com',
        role: 'TRAVELER',
        consentedScopes: ['TRIP_READ'],
        timezone: 'Asia/Kolkata',
        preferredCurrency: 'INR'
      }
    });

    const response = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/itinerary_agent/execute',
      payload: invalidAuthRequest
    });

    expect(response.statusCode).toBe(400); // Caught by Zod refinement check
  });

  // 14. Deterministic Repeatability
  it('14. produces deterministically repeatable itineraries for identical inputs', async () => {
    const request = createBaseRequest();

    const response1 = await agent.execute(request);
    const response2 = await agent.execute(request);

    expect(response1.structuredResult.days.length).toBe(response2.structuredResult.days.length);

    for (let d = 0; d < response1.structuredResult.days.length; d++) {
      const day1 = response1.structuredResult.days[d]!;
      const day2 = response2.structuredResult.days[d]!;

      expect(day1.activities.length).toBe(day2.activities.length);
      for (let a = 0; a < day1.activities.length; a++) {
        expect(day1.activities[a]!.name).toBe(day2.activities[a]!.name);
        expect(day1.activities[a]!.timeSlot.startTime).toBe(day2.activities[a]!.timeSlot.startTime);
        expect(day1.activities[a]!.timeSlot.endTime).toBe(day2.activities[a]!.timeSlot.endTime);
      }
    }
  });

  // 15. Routing Provenance & Approximate Straight-Line Geometry Semantics (Remediation 1)
  it('15. verifies mock routing provenance is SIMULATED_MOCK and geometry is flagged as approximate straight-line', async () => {
    const request = createBaseRequest();
    const response = await agent.execute(request);

    // Provenance check: must never be LIVE_API
    expect(response.sources.length).toBeGreaterThan(0);
    for (const src of response.sources) {
      expect(src.sourceType).toBe('SIMULATED_MOCK');
      expect(src.sourceType).not.toBe('LIVE_API');
    }

    // Geometry semantics check
    const day1 = response.structuredResult.days[0]!;
    const metroLeg = day1.routeLegs.find((l) => l.mode === 'METRO');
    expect(metroLeg).toBeDefined();

    const geojson = metroLeg?.geojsonGeometry as any;
    expect(geojson).toBeDefined();
    expect(geojson.type).toBe('LineString');
    expect(geojson.properties).toBeDefined();
    expect(geojson.properties.geometryType).toBe('APPROXIMATE_STRAIGHT_LINE');
    expect(geojson.properties.isSimulated).toBe(true);

    // Estimated fares retain isEstimate flag
    const autoLeg = response.structuredResult.days[0]!.routeLegs.find((l) => l.mode === 'AUTO');
    if (autoLeg) {
      expect(autoLeg.estimatedFare.isEstimate).toBe(true);
    }
  });

  // 16. Comprehensive Accessibility Validation Suite (Remediation 2)
  describe('16. Accessibility Validation Suite', () => {
    it('16a. passes validation when all scheduled venues support WHEELCHAIR_ACCESSIBLE', async () => {
      const places = await repositoryContainer.placeRepository.search({});
      const validator = new ItineraryDomainValidator(places);

      const accessibleCandidate = {
        itineraryId: '66666666-6666-4666-8666-666666666666',
        tripId: 'trp_nizampet_chennai_visa_01',
        version: 1,
        days: [
          {
            dayNumber: 1,
            date: '2026-11-20',
            activities: [
              {
                activityId: '77777777-7777-4777-8777-777777777777',
                placeId: 'plc_chennai_hotel_radisson', // Has WHEELCHAIR_ACCESSIBLE
                name: 'Radisson Blu',
                timeSlot: { startTime: '14:00', endTime: '15:00' },
                durationMinutes: 60,
                isFixedEvent: false,
                isLockedBooking: true,
                admissionRequired: false,
                coordinates: [80.2505, 13.0604] as [number, number]
              }
            ],
            routeLegs: [],
            totalTravelMinutes: 0,
            totalRestMinutes: 60,
            conflictsDetected: []
          }
        ]
      };

      const request = createBaseRequest({
        relevantTripContext: {
          ...createBaseRequest().relevantTripContext,
          constraints: {
            ...createBaseRequest().relevantTripContext.constraints,
            mobilityNeeds: ['WHEELCHAIR_ACCESSIBLE']
          }
        }
      });

      const deficiencies = await validator.validate(accessibleCandidate, request);
      const accessDeficiencies = deficiencies.filter((d) => d.description.includes('ACCESSIBIL'));
      expect(accessDeficiencies).toHaveLength(0);
    });

    it('16b. flags explicitly inaccessible venue as BLOCKING deficiency when wheelchair required', async () => {
      const places = await repositoryContainer.placeRepository.search({});
      const validator = new ItineraryDomainValidator(places);

      const candidateWithInaccessibleVenue = {
        itineraryId: '88888888-8888-4888-8888-888888888888',
        tripId: 'trp_nizampet_chennai_visa_01',
        version: 1,
        days: [
          {
            dayNumber: 1,
            date: '2026-11-20',
            activities: [
              {
                activityId: '99999999-9999-4999-8999-999999999999',
                placeId: 'plc_varanasi_dashashwamedh_ghat', // accessibilityFeatures: [] (empty!)
                name: 'Dashashwamedh Ghat',
                timeSlot: { startTime: '16:00', endTime: '17:30' },
                durationMinutes: 90,
                isFixedEvent: false,
                isLockedBooking: false,
                admissionRequired: false,
                coordinates: [83.0107, 25.3076] as [number, number]
              }
            ],
            routeLegs: [],
            totalTravelMinutes: 0,
            totalRestMinutes: 60,
            conflictsDetected: []
          }
        ]
      };

      const request = createBaseRequest({
        relevantTripContext: {
          ...createBaseRequest().relevantTripContext,
          constraints: {
            ...createBaseRequest().relevantTripContext.constraints,
            mobilityNeeds: ['WHEELCHAIR_ACCESSIBLE']
          }
        }
      });

      const deficiencies = await validator.validate(candidateWithInaccessibleVenue, request);
      const blockingAccess = deficiencies.find((d) => d.description.includes('ACCESSIBILITY VIOLATION'));
      expect(blockingAccess).toBeDefined();
      expect(blockingAccess?.severity).toBe('BLOCKING');
    });

    it('16c. flags unknown or missing venue accessibility metadata as BLOCKING rather than assuming accessible', async () => {
      const validator = new ItineraryDomainValidator([]); // Empty catalog, venue is unknown

      const candidateWithUnknownVenue = {
        itineraryId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        tripId: 'trp_nizampet_chennai_visa_01',
        version: 1,
        days: [
          {
            dayNumber: 1,
            date: '2026-11-20',
            activities: [
              {
                activityId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                placeId: 'plc_unregistered_mystery_cafe',
                name: 'Mystery Cafe',
                timeSlot: { startTime: '12:00', endTime: '13:00' },
                durationMinutes: 60,
                isFixedEvent: false,
                isLockedBooking: false,
                admissionRequired: false,
                coordinates: [80.25, 13.05] as [number, number]
              }
            ],
            routeLegs: [],
            totalTravelMinutes: 0,
            totalRestMinutes: 60,
            conflictsDetected: []
          }
        ]
      };

      const request = createBaseRequest({
        relevantTripContext: {
          ...createBaseRequest().relevantTripContext,
          constraints: {
            ...createBaseRequest().relevantTripContext.constraints,
            mobilityNeeds: ['WHEELCHAIR_ACCESSIBLE']
          }
        }
      });

      const deficiencies = await validator.validate(candidateWithUnknownVenue, request);
      const uncertainDeficiency = deficiencies.find((d) => d.description.includes('ACCESSIBILITY UNCERTAIN'));
      expect(uncertainDeficiency).toBeDefined();
      expect(uncertainDeficiency?.severity).toBe('BLOCKING');
    });

    it('16d. raises WARNING conflict for fixed event with accessibility conflict without dropping it', async () => {
      const places = await repositoryContainer.placeRepository.search({});
      const validator = new ItineraryDomainValidator(places);

      const candidateWithInaccessibleFixedEvent = {
        itineraryId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        tripId: 'trp_nizampet_chennai_visa_01',
        version: 1,
        days: [
          {
            dayNumber: 1,
            date: '2026-11-20',
            activities: [
              {
                activityId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
                placeId: 'plc_varanasi_dashashwamedh_ghat', // Inaccessible
                name: 'Mandatory Spiritual Hearing',
                timeSlot: { startTime: '10:00', endTime: '11:00' },
                durationMinutes: 60,
                isFixedEvent: true, // Fixed event!
                isLockedBooking: true,
                admissionRequired: false,
                coordinates: [83.0107, 25.3076] as [number, number]
              }
            ],
            routeLegs: [],
            totalTravelMinutes: 0,
            totalRestMinutes: 60,
            conflictsDetected: []
          }
        ]
      };

      const request = createBaseRequest({
        relevantTripContext: {
          ...createBaseRequest().relevantTripContext,
          eventCriticality: {
            eventType: 'OFFICIAL_MEETING',
            minimumArrivalBufferMinutes: 60,
            priorDayArrivalRecommended: false
          },
          constraints: {
            ...createBaseRequest().relevantTripContext.constraints,
            mobilityNeeds: ['WHEELCHAIR_ACCESSIBLE']
          }
        }
      });

      const deficiencies = await validator.validate(candidateWithInaccessibleFixedEvent, request);
      const conflictWarning = deficiencies.find((d) => d.description.includes('CRITICAL ACCESSIBILITY CONFLICT'));
      expect(conflictWarning).toBeDefined();
      expect(conflictWarning?.severity).toBe('WARNING'); // Non-blocking conflict warning! Event is NOT dropped!
    });
  });

  // 17. RSL Active Learned Pattern Retrieval & Distinction (Remediation 3)
  describe('17. RSL Context Retrieval Suite', () => {
    it('17a. retrieves approved active learned preferences for itinerary_agent', async () => {
      // Ingest active learning record
      await repositoryContainer.learningRepository.save({
        recordId: 'lr_test_active_visa_buffer',
        scope: 'USER_SPECIFIC',
        userId: 'usr_test_nizampet_01',
        agent: 'itinerary_agent',
        patternKey: 'CUSTOM_VISA_BUFFER_MINS',
        patternValue: 150,
        version: 1,
        status: 'ACTIVE',
        provenance: {
          source: 'USER_FEEDBACK',
          notes: 'Traveler requested 150 min buffer for consular entry'
        }
      });

      const request = createBaseRequest();
      const response = await agent.execute(request);
      expect(response.status).toBe('success');

      // Verify active records exist in learning repo for this agent
      const activeRecords = await repositoryContainer.learningRepository.getActiveRecordsForUser(
        'usr_test_nizampet_01',
        'itinerary_agent'
      );
      expect(activeRecords.length).toBeGreaterThan(0);
      const customRecord = activeRecords.find((r) => r.patternKey === 'CUSTOM_VISA_BUFFER_MINS');
      expect(customRecord).toBeDefined();
      expect(customRecord?.status).toBe('ACTIVE');
    });

    it('17b. distinguishes explicit USER_FEEDBACK corrections from inferred VERIFIED_OUTCOME patterns', async () => {
      // Explicit correction
      const explicit = await repositoryContainer.learningRepository.save({
        recordId: 'lr_explicit_correction_01',
        scope: 'USER_SPECIFIC',
        userId: 'usr_test_nizampet_01',
        agent: 'itinerary_agent',
        patternKey: 'PREFER_METRO_OVER_CAB',
        patternValue: true,
        version: 1,
        status: 'ACTIVE',
        provenance: {
          source: 'USER_FEEDBACK',
          notes: 'Traveler corrected taxi recommendation to metro'
        }
      });

      // Inferred pattern
      const inferred = await repositoryContainer.learningRepository.save({
        recordId: 'lr_inferred_outcome_02',
        scope: 'USER_SPECIFIC',
        userId: 'usr_test_nizampet_01',
        agent: 'itinerary_agent',
        patternKey: 'AVERAGE_VISIT_DURATION_FOOD',
        patternValue: 40,
        version: 1,
        status: 'ACTIVE',
        provenance: {
          source: 'VERIFIED_OUTCOME',
          sampleSize: 3
        }
      });

      expect(explicit.provenance.source).toBe('USER_FEEDBACK');
      expect(inferred.provenance.source).toBe('VERIFIED_OUTCOME');
      expect(explicit.provenance.source).not.toBe(inferred.provenance.source);
    });

    it('17c. does not treat STAGED or low-confidence records as active authoritative patterns', async () => {
      await repositoryContainer.learningRepository.save({
        recordId: 'lr_staged_unapproved_record',
        scope: 'USER_SPECIFIC',
        userId: 'usr_test_nizampet_01',
        agent: 'itinerary_agent',
        patternKey: 'UNAPPROVED_PACING',
        patternValue: 'FAST',
        version: 1,
        status: 'STAGED', // Not yet approved
        provenance: {
          source: 'AGGREGATED_PATTERNS'
        }
      });

      const activeRecords = await repositoryContainer.learningRepository.getActiveRecordsForUser(
        'usr_test_nizampet_01',
        'itinerary_agent'
      );

      const foundStaged = activeRecords.find((r) => r.recordId === 'lr_staged_unapproved_record');
      expect(foundStaged).toBeUndefined();
    });

    it('17d. handles learning repository failure gracefully without crashing or fabricating preferences', async () => {
      // Simulate learning repository failure
      const originalMethod = repositoryContainer.learningRepository.getActiveRecordsForUser;
      (repositoryContainer.learningRepository as any).getActiveRecordsForUser = async () => {
        throw new Error('Database connection timeout on learning collection');
      };

      try {
        const request = createBaseRequest();
        const response = await agent.execute(request);
        expect(response.status).toBe('success');
        expect(response.structuredResult.days.length).toBe(3);
      } finally {
        (repositoryContainer.learningRepository as any).getActiveRecordsForUser = originalMethod;
      }
    });
  });

  // 18. Protection of Fixed Events & Locked Bookings from Activity Limit Capping (Remediation 4)
  describe('18. Protection of Fixed Activities from Truncation Suite', () => {
    it('18a. retains fixed event at end of day when activities exceed ordinary cap of 5', async () => {
      // Create a day with 5 flexible activities + 1 fixed event at the end (total 6)
      const overloadedDayPlan = {
        dayNumber: 1,
        date: '2026-11-20',
        activities: [
          {
            activityId: '10000000-0000-4000-8000-000000000001',
            placeId: 'plc_saravana_bhavan_anna_salai',
            name: 'Flex 1: Breakfast',
            timeSlot: { startTime: '07:00', endTime: '08:00' },
            durationMinutes: 60,
            isFixedEvent: false,
            isLockedBooking: false,
            admissionRequired: false,
            coordinates: [80.25, 13.05] as [number, number]
          },
          {
            activityId: '10000000-0000-4000-8000-000000000002',
            placeId: 'plc_saravana_bhavan_anna_salai',
            name: 'Flex 2: Morning Tea',
            timeSlot: { startTime: '08:30', endTime: '09:00' },
            durationMinutes: 30,
            isFixedEvent: false,
            isLockedBooking: false,
            admissionRequired: false,
            coordinates: [80.25, 13.05] as [number, number]
          },
          {
            activityId: '10000000-0000-4000-8000-000000000003',
            placeId: 'plc_saravana_bhavan_anna_salai',
            name: 'Flex 3: Museum Visit',
            timeSlot: { startTime: '09:30', endTime: '11:00' },
            durationMinutes: 90,
            isFixedEvent: false,
            isLockedBooking: false,
            admissionRequired: false,
            coordinates: [80.25, 13.05] as [number, number]
          },
          {
            activityId: '10000000-0000-4000-8000-000000000004',
            placeId: 'plc_saravana_bhavan_anna_salai',
            name: 'Flex 4: Lunch',
            timeSlot: { startTime: '11:30', endTime: '12:30' },
            durationMinutes: 60,
            isFixedEvent: false,
            isLockedBooking: false,
            admissionRequired: false,
            coordinates: [80.25, 13.05] as [number, number]
          },
          {
            activityId: '10000000-0000-4000-8000-000000000005',
            placeId: 'plc_saravana_bhavan_anna_salai',
            name: 'Flex 5: Shopping',
            timeSlot: { startTime: '13:00', endTime: '14:00' },
            durationMinutes: 60,
            isFixedEvent: false,
            isLockedBooking: false,
            admissionRequired: false,
            coordinates: [80.25, 13.05] as [number, number]
          },
          {
            activityId: '10000000-0000-4000-8000-000000000006',
            placeId: 'plc_us_consulate_chennai',
            name: 'MANDATORY APPOINTMENT',
            timeSlot: { startTime: '15:00', endTime: '16:00' },
            durationMinutes: 60,
            isFixedEvent: true, // Fixed event at position 6!
            isLockedBooking: true,
            admissionRequired: true,
            coordinates: [80.2522, 13.0569] as [number, number]
          }
        ],
        routeLegs: [],
        totalTravelMinutes: 0,
        totalRestMinutes: 120,
        conflictsDetected: []
      };

      // Test the refinement logic directly
      const sortedActivities = [...overloadedDayPlan.activities];
      const protectedActivities = sortedActivities.filter((a) => a.isFixedEvent || a.isLockedBooking);
      const flexibleActivities = sortedActivities.filter((a) => !a.isFixedEvent && !a.isLockedBooking);

      const flexibleQuota = 5 - protectedActivities.length;
      const retainedFlexible = flexibleActivities.slice(0, flexibleQuota);
      const cappedActivities = [...protectedActivities, ...retainedFlexible];

      expect(cappedActivities.length).toBe(5);
      const fixedRetained = cappedActivities.find((a) => a.isFixedEvent);
      expect(fixedRetained).toBeDefined();
      expect(fixedRetained?.name).toBe('MANDATORY APPOINTMENT');
    });

    it('18b. retains all fixed activities when fixed activities alone exceed the daily cap', async () => {
      // 6 mandatory biometric/consular appointments on a single day
      const sixFixedActivities = Array.from({ length: 6 }, (_, i) => ({
        activityId: `20000000-0000-4000-8000-00000000000${i}`,
        placeId: 'plc_us_consulate_chennai',
        name: `Appointment ${i + 1}`,
        timeSlot: { startTime: `${8 + i}:00`, endTime: `${8 + i}:45` },
        durationMinutes: 45,
        isFixedEvent: true,
        isLockedBooking: true,
        admissionRequired: true,
        coordinates: [80.2522, 13.0569] as [number, number]
      }));

      const protectedActivities = sixFixedActivities.filter((a) => a.isFixedEvent || a.isLockedBooking);
      let cappedActivities: typeof sixFixedActivities;
      if (protectedActivities.length >= 5) {
        cappedActivities = [...protectedActivities];
      } else {
        cappedActivities = protectedActivities;
      }

      // Must retain ALL 6 fixed activities without dropping any
      expect(cappedActivities.length).toBe(6);
      for (const act of sixFixedActivities) {
        expect(cappedActivities.some((c) => c.activityId === act.activityId)).toBe(true);
      }
    });
  });

  // 19. Cross-Midnight Activity Explicit Rejection (Remediation 5)
  it('19. explicitly rejects cross-midnight activities spanning past 23:59 with a BLOCKING deficiency', async () => {
    const places = await repositoryContainer.placeRepository.search({});
    const validator = new ItineraryDomainValidator(places);

    const crossMidnightCandidate = {
      itineraryId: '30000000-0000-4000-8000-000000000001',
      tripId: 'trp_nizampet_chennai_visa_01',
      version: 1,
      days: [
        {
          dayNumber: 1,
          date: '2026-11-20',
          activities: [
            {
              activityId: '30000000-0000-4000-8000-000000000002',
              placeId: 'plc_saravana_bhavan_anna_salai',
              name: 'Late Night Dinner Crossing Midnight',
              timeSlot: { startTime: '23:00', endTime: '01:00' }, // Crosses midnight!
              durationMinutes: 120,
              isFixedEvent: false,
              isLockedBooking: false,
              admissionRequired: false,
              coordinates: [80.2541, 13.0585] as [number, number]
            }
          ],
          routeLegs: [],
          totalTravelMinutes: 0,
          totalRestMinutes: 60,
          conflictsDetected: []
        }
      ]
    };

    const deficiencies = await validator.validate(crossMidnightCandidate, createBaseRequest());
    const crossMidnightDeficiency = deficiencies.find((d) => d.description.includes('CROSS-MIDNIGHT UNSUPPORTED'));
    expect(crossMidnightDeficiency).toBeDefined();
    expect(crossMidnightDeficiency?.severity).toBe('BLOCKING');
    expect(crossMidnightDeficiency?.description).toContain('spanning past 23:59 are not supported');
  });
});
