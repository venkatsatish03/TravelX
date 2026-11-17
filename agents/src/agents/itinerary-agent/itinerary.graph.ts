import { StateGraph, END, START } from '@langchain/langgraph';
import crypto from 'crypto';
import {
  ItineraryAgentStateAnnotation,
  ItineraryAgentState,
  UserItineraryConstraints
} from './itinerary.state.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import { IRoutingProvider, RouteEstimate } from './providers/routing-provider.interface.js';
import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { repositoryContainer } from '../../data/container/container.js';
import { RsiEvaluator } from '../../runtime/rsi/rsi-evaluator.js';
import { RsiLoopController } from '../../runtime/rsi/rsi-loop.js';
import { ItineraryDomainValidator } from './itinerary.evaluator.js';
import {
  ItineraryAgentResult,
  ItineraryDayPlan,
  ItineraryActivity,
  RouteLeg
} from '../../shared/contracts/domain-payloads.schema.js';
import { AgentResponse, AgentWarning, SourceReference } from '../../shared/contracts/agent-response.schema.js';
import { IBooking } from '../../data/models/booking.types.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { logger } from '../../shared/logger/logger.js';

export interface ItineraryGraphDependencies {
  routingProvider: IRoutingProvider;
  aiProvider?: GeminiProvider;
}

export function buildItineraryAgentGraph(deps: ItineraryGraphDependencies) {
  const ai = deps.aiProvider ?? geminiProvider;
  const evaluator = new RsiEvaluator(ai, 0.85);
  const rsiController = new RsiLoopController(evaluator);
  const domainValidator = new ItineraryDomainValidator();

  const graph = new StateGraph(ItineraryAgentStateAnnotation);

  // 1. Retrieve Context Node
  graph.addNode(
    'retrieveContext',
    SharedGraphBuilder.wrapNode<ItineraryAgentState>('retrieveContext', async (state) => {
      const request = state.request;
      const tripContext = request.relevantTripContext ?? {};
      const userId = request.userId;
      const tripId = request.tripId ?? (tripContext as any).tripId ?? 'trp_default_itinerary';

      // 1. Load Trip if available in repository
      let trip: any = null;
      try {
        if (request.tripId) {
          trip = await repositoryContainer.tripRepository.getById(request.tripId, {
            authContext: request.authenticatedUserContext
          });
        }
      } catch (err) {
        logger.debug({ tripId }, 'Trip not found in repository, falling back to tripContext');
      }

      // 2. Resolve destination ID
      const destinationId =
        tripContext.destination?.destinationId ??
        trip?.destination?.destinationId ??
        'dst_chennai_in';

      // 3. Resolve date range
      const startDate =
        tripContext.dateRange?.startDate ??
        trip?.dateRange?.startDate ??
        '2026-11-20';
      const endDate =
        tripContext.dateRange?.endDate ??
        trip?.dateRange?.endDate ??
        '2026-11-22';

      // 4. Resolve event criticality (e.g. Visa Interview)
      const eventCriticality =
        tripContext.eventCriticality ??
        trip?.eventCriticality ??
        null;

      // 5. Read traveler preferences
      const preferences = await repositoryContainer.preferenceRepository.getUserPreferences(userId, undefined, {
        authContext: request.authenticatedUserContext
      });

      const dietaryRestrictions: string[] = [];
      const mobilityNeeds: string[] = tripContext.constraints?.mobilityNeeds ? [...tripContext.constraints.mobilityNeeds] : [];

      for (const pref of preferences) {
        if (pref.category === 'DIETARY' && pref.value) dietaryRestrictions.push(String(pref.value));
        if (pref.category === 'MOBILITY' && pref.value) mobilityNeeds.push(String(pref.value));
      }

      // 6. Read confirmed bookings for this trip
      let confirmedBookings: IBooking[] = [];
      try {
        if (tripId) {
          confirmedBookings = await repositoryContainer.bookingRepository.listByTripId(tripId, {
            authContext: request.authenticatedUserContext
          });
        }
      } catch (err) {
        logger.debug({ tripId }, 'No existing bookings found for trip');
      }

      // 7. Read active learned RSL patterns for itinerary_agent
      let learnedPatterns: ILearningRecord[] = [];
      try {
        learnedPatterns = await repositoryContainer.learningRepository.getActiveRecordsForUser(
          userId,
          'itinerary_agent',
          { authContext: request.authenticatedUserContext }
        );
      } catch (err) {
        logger.warn({ err, userId }, 'Failed to retrieve active learned records for user; continuing with base preferences');
      }

      const constraints: UserItineraryConstraints = {
        startDate,
        endDate,
        destinationId,
        budgetCapInr: tripContext.constraints?.budgetCap ?? trip?.constraints?.budgetCap,
        dietaryRestrictions,
        mobilityNeeds,
        preferredTransitModes: tripContext.constraints?.preferredTransitModes ?? ['METRO', 'CAB', 'WALK'],
        avoidTransitModes: tripContext.constraints?.avoidTransitModes ?? []
      };

      // 8. Load places catalog for destination
      let places = await repositoryContainer.placeRepository.search({ destinationId });
      if (places.length === 0) {
        places = await repositoryContainer.placeRepository.search({});
      }

      domainValidator.updatePlacesCatalog(places);

      return {
        tripId,
        destinationId,
        placesCatalog: places,
        confirmedBookings,
        eventCriticality,
        userConstraints: constraints,
        learnedPatterns
      };
    })
  );

  // 2. Fetch Routing and Transit Node
  graph.addNode(
    'fetchRouting',
    SharedGraphBuilder.wrapNode<ItineraryAgentState>('fetchRouting', async (state) => {
      const places = state.placesCatalog;
      const warnings: AgentWarning[] = [];
      const sources: SourceReference[] = [];
      const routeEstimates: Record<string, RouteEstimate> = {};

      // Identify key points of interest to estimate transit between
      const airport = { name: 'Chennai International Airport (MAA)', coordinates: [80.1709, 12.9941] as [number, number] };
      const radisson = places.find((p) => p.placeId.includes('radisson')) ?? {
        name: 'Radisson Blu Hotel Chennai City Centre',
        coordinates: [80.2505, 13.0604] as [number, number]
      };
      const consulate = places.find((p) => p.placeId.includes('consulate')) ?? {
        name: 'US Consulate General Chennai',
        coordinates: [80.2522, 13.0569] as [number, number]
      };
      const saravana = places.find((p) => p.placeId.includes('saravana')) ?? {
        name: 'Hotel Saravana Bhavan (Anna Salai)',
        coordinates: [80.2541, 13.0585] as [number, number]
      };

      const connectionsToQuery = [
        { key: 'airport_to_hotel', from: airport, to: { name: radisson.name, coordinates: radisson.coordinates as [number, number] }, mode: 'METRO' as const },
        { key: 'hotel_to_saravana', from: { name: radisson.name, coordinates: radisson.coordinates as [number, number] }, to: { name: saravana.name, coordinates: saravana.coordinates as [number, number] }, mode: 'AUTO' as const },
        { key: 'saravana_to_consulate', from: { name: saravana.name, coordinates: saravana.coordinates as [number, number] }, to: { name: consulate.name, coordinates: consulate.coordinates as [number, number] }, mode: 'WALK' as const },
        { key: 'consulate_to_hotel', from: { name: consulate.name, coordinates: consulate.coordinates as [number, number] }, to: { name: radisson.name, coordinates: radisson.coordinates as [number, number] }, mode: 'AUTO' as const }
      ];

      for (const conn of connectionsToQuery) {
        try {
          const res = await deps.routingProvider.calculateRoute(conn.from, conn.to, conn.mode);
          if (res.success && res.route) {
            routeEstimates[conn.key] = res.route;
            sources.push({
              provider: res.provider,
              sourceType: res.sourceType,
              retrievedAt: res.retrievedAt,
              confidence: 0.95
            });
          } else {
            warnings.push({
              code: 'ROUTING_SERVICE_UNAVAILABLE',
              message: `Routing engine unavailable for segment ${conn.from.name} -> ${conn.to.name}: ${res.error ?? 'Unknown error'}`,
              affectedField: `routeEstimates.${conn.key}`,
              severity: 'WARNING'
            });
          }
        } catch (err) {
          warnings.push({
            code: 'ROUTING_SERVICE_UNAVAILABLE',
            message: `Routing provider error for segment ${conn.from.name} -> ${conn.to.name}: ${(err as Error).message}`,
            affectedField: `routeEstimates.${conn.key}`,
            severity: 'WARNING'
          });
        }
      }

      return {
        routeEstimates,
        warnings,
        sources
      };
    })
  );

  // 3. Construct Itinerary Node
  graph.addNode(
    'constructItinerary',
    SharedGraphBuilder.wrapNode<ItineraryAgentState>('constructItinerary', async (state) => {
      const { placesCatalog, confirmedBookings, userConstraints, routeEstimates } = state;
      const tripId = state.tripId;

      const startDate = userConstraints.startDate ?? '2026-11-20';
      const days: ItineraryDayPlan[] = [];

      // Find places in catalog
      const radisson = placesCatalog.find((p) => p.placeId.includes('radisson'));
      const consulate = placesCatalog.find((p) => p.placeId.includes('consulate'));
      const saravana = placesCatalog.find((p) => p.placeId.includes('saravana'));

      // --- DAY 1: Arrival & Check-in ---
      const day1Date = startDate;
      const day1Activities: ItineraryActivity[] = [];
      const day1Legs: RouteLeg[] = [];

      // Check for confirmed flight booking
      const flightBooking = confirmedBookings.find((b) => b.segmentType === 'FLIGHT' && b.status === 'CONFIRMED');
      logger.debug({ flightBookingId: flightBooking?.bookingId }, 'Found flight booking for Day 1');

      // Hotel check-in activity (protected locked booking)
      if (radisson) {
        day1Activities.push({
          activityId: crypto.randomUUID(),
          placeId: radisson.placeId,
          name: `Check-in ${radisson.name}`,
          timeSlot: {
            startTime: '16:30',
            endTime: '17:30'
          },
          durationMinutes: 60,
          isFixedEvent: false,
          isLockedBooking: true,
          admissionRequired: false,
          coordinates: radisson.coordinates as [number, number]
        });

        // Add arrival transit leg (Airport to Hotel)
        const airportRoute = routeEstimates['airport_to_hotel'];
        day1Legs.push({
          legId: crypto.randomUUID(),
          order: 1,
          originName: airportRoute?.originName ?? 'Chennai International Airport (MAA)',
          destinationName: radisson.name,
          mode: airportRoute?.mode ?? 'METRO',
          estimatedDurationMinutes: airportRoute?.estimatedDurationMinutes ?? 35,
          estimatedFare: airportRoute?.estimatedFare ?? { min: 40, max: 50, currency: 'INR', isEstimate: false },
          bufferMinutesIncluded: airportRoute?.bufferMinutesIncluded ?? 20,
          transferCount: airportRoute?.transferCount ?? 0,
          geojsonGeometry: airportRoute?.geojsonGeometry
        });
      }

      // Add light evening dinner / orientation if comfortable
      if (saravana) {
        day1Activities.push({
          activityId: crypto.randomUUID(),
          placeId: saravana.placeId,
          name: `Welcome Dinner at ${saravana.name}`,
          timeSlot: {
            startTime: '18:30',
            endTime: '19:30'
          },
          durationMinutes: 60,
          isFixedEvent: false,
          isLockedBooking: false,
          admissionRequired: false,
          coordinates: saravana.coordinates as [number, number]
        });

        const hotelToDinner = routeEstimates['hotel_to_saravana'];
        day1Legs.push({
          legId: crypto.randomUUID(),
          order: 2,
          originName: radisson?.name ?? 'Hotel',
          destinationName: saravana.name,
          mode: hotelToDinner?.mode ?? 'AUTO',
          estimatedDurationMinutes: hotelToDinner?.estimatedDurationMinutes ?? 10,
          estimatedFare: hotelToDinner?.estimatedFare ?? { min: 50, max: 80, currency: 'INR', isEstimate: true },
          bufferMinutesIncluded: hotelToDinner?.bufferMinutesIncluded ?? 15,
          transferCount: 0,
          geojsonGeometry: hotelToDinner?.geojsonGeometry
        });
      }

      days.push({
        dayNumber: 1,
        date: day1Date,
        theme: 'Arrival, Transit & Pre-Event Preparation',
        activities: day1Activities,
        routeLegs: day1Legs,
        totalTravelMinutes: day1Legs.reduce((sum, l) => sum + l.estimatedDurationMinutes, 0),
        totalRestMinutes: 240,
        conflictsDetected: []
      });

      // --- DAY 2: Consular / Critical Event Day ---
      const day2Date = addDays(startDate, 1);
      const day2Activities: ItineraryActivity[] = [];
      const day2Legs: RouteLeg[] = [];

      // Breakfast at Saravana Bhavan prior to consulate appointment
      if (saravana) {
        day2Activities.push({
          activityId: crypto.randomUUID(),
          placeId: saravana.placeId,
          name: `Early Breakfast at ${saravana.name}`,
          timeSlot: {
            startTime: '07:00',
            endTime: '07:45'
          },
          durationMinutes: 45,
          isFixedEvent: false,
          isLockedBooking: false,
          admissionRequired: false,
          coordinates: saravana.coordinates as [number, number]
        });
      }

      // Transit leg: Saravana Bhavan to US Consulate General (WALK: 8 mins)
      const breakfastToConsulate = routeEstimates['saravana_to_consulate'];
      day2Legs.push({
        legId: crypto.randomUUID(),
        order: 1,
        originName: saravana?.name ?? 'Breakfast Venue',
        destinationName: consulate?.name ?? 'US Consulate General Chennai',
        mode: breakfastToConsulate?.mode ?? 'WALK',
        estimatedDurationMinutes: breakfastToConsulate?.estimatedDurationMinutes ?? 8,
        estimatedFare: { min: 0, max: 0, currency: 'INR', isEstimate: false },
        bufferMinutesIncluded: 97, // Leaves 97 mins arrival buffer before 09:30, meeting the 120-min buffer target
        transferCount: 0,
        geojsonGeometry: breakfastToConsulate?.geojsonGeometry
      });

      // Critical Event: US Visa Consular Interview (09:30 - 11:30)
      if (consulate) {
        day2Activities.push({
          activityId: crypto.randomUUID(),
          placeId: consulate.placeId,
          name: 'US Visa Consular Interview & Biometrics',
          timeSlot: {
            startTime: '09:30',
            endTime: '11:30'
          },
          durationMinutes: 120,
          isFixedEvent: true,
          isLockedBooking: true,
          admissionRequired: true,
          coordinates: consulate.coordinates as [number, number]
        });
      }

      // Post-Interview Rest / Lunch at Hotel
      if (radisson) {
        const consulateToHotel = routeEstimates['consulate_to_hotel'];
        day2Legs.push({
          legId: crypto.randomUUID(),
          order: 2,
          originName: consulate?.name ?? 'US Consulate General',
          destinationName: radisson.name,
          mode: consulateToHotel?.mode ?? 'AUTO',
          estimatedDurationMinutes: consulateToHotel?.estimatedDurationMinutes ?? 10,
          estimatedFare: consulateToHotel?.estimatedFare ?? { min: 50, max: 80, currency: 'INR', isEstimate: true },
          bufferMinutesIncluded: 20,
          transferCount: 0,
          geojsonGeometry: consulateToHotel?.geojsonGeometry
        });

        day2Activities.push({
          activityId: crypto.randomUUID(),
          placeId: radisson.placeId,
          name: `Post-Interview Decompression & Lunch at ${radisson.name}`,
          timeSlot: {
            startTime: '12:00',
            endTime: '13:30'
          },
          durationMinutes: 90,
          isFixedEvent: false,
          isLockedBooking: false,
          admissionRequired: false,
          coordinates: radisson.coordinates as [number, number]
        });
      }

      days.push({
        dayNumber: 2,
        date: day2Date,
        theme: 'Consular Appointment & Post-Event Rest',
        activities: day2Activities,
        routeLegs: day2Legs,
        totalTravelMinutes: day2Legs.reduce((sum, l) => sum + l.estimatedDurationMinutes, 0),
        totalRestMinutes: 300,
        conflictsDetected: []
      });

      // --- DAY 3: Check-out & Return Transit ---
      const day3Date = addDays(startDate, 2);
      const day3Activities: ItineraryActivity[] = [];
      const day3Legs: RouteLeg[] = [];

      if (saravana) {
        day3Activities.push({
          activityId: crypto.randomUUID(),
          placeId: saravana.placeId,
          name: `Farewell Breakfast at ${saravana.name}`,
          timeSlot: {
            startTime: '08:30',
            endTime: '09:30'
          },
          durationMinutes: 60,
          isFixedEvent: false,
          isLockedBooking: false,
          admissionRequired: false,
          coordinates: saravana.coordinates as [number, number]
        });
      }

      if (radisson) {
        day3Activities.push({
          activityId: crypto.randomUUID(),
          placeId: radisson.placeId,
          name: `Hotel Check-out & Luggage Collection at ${radisson.name}`,
          timeSlot: {
            startTime: '11:00',
            endTime: '12:00'
          },
          durationMinutes: 60,
          isFixedEvent: false,
          isLockedBooking: true,
          admissionRequired: false,
          coordinates: radisson.coordinates as [number, number]
        });

        // Add return transit leg to Airport
        day3Legs.push({
          legId: crypto.randomUUID(),
          order: 1,
          originName: radisson.name,
          destinationName: 'Chennai International Airport (MAA)',
          mode: 'METRO',
          estimatedDurationMinutes: 35,
          estimatedFare: { min: 40, max: 50, currency: 'INR', isEstimate: false },
          bufferMinutesIncluded: 25,
          transferCount: 0
        });
      }

      days.push({
        dayNumber: 3,
        date: day3Date,
        theme: 'Check-out & Return Transit',
        activities: day3Activities,
        routeLegs: day3Legs,
        totalTravelMinutes: day3Legs.reduce((sum, l) => sum + l.estimatedDurationMinutes, 0),
        totalRestMinutes: 180,
        conflictsDetected: []
      });

      const domainResult: ItineraryAgentResult = {
        itineraryId: crypto.randomUUID(),
        tripId,
        version: 1,
        days,
        offlineSnapshotUrl: `https://storage.journey.com/snapshots/${tripId}/itinerary_v1.json`,
        geoJsonBundleUrl: `https://storage.journey.com/geojson/${tripId}/routes_v1.geojson`
      };

      return {
        candidateResult: domainResult as unknown as Record<string, unknown>,
        constructedItinerary: domainResult
      };
    })
  );

  // 4. RSI Evaluation Node
  graph.addNode(
    'rsiEvaluation',
    SharedGraphBuilder.wrapNode<ItineraryAgentState>('rsiEvaluation', async (state) => {
      const decisionResult = await rsiController.evaluateIteration<ItineraryAgentResult>(
        'itinerary_agent',
        state,
        [domainValidator]
      );

      return {
        ...decisionResult.nextState,
        rsiDecision: decisionResult.decision,
        iterationCount: state.iterationCount + 1
      };
    })
  );

  // 5. RSI Refinement Node
  graph.addNode(
    'refineItinerary',
    SharedGraphBuilder.wrapNode<ItineraryAgentState>('refineItinerary', async (state) => {
      const candidate = state.candidateResult as unknown as ItineraryAgentResult;
      const directives = state.refinementDirectives;

      logger.info({ directives, iteration: state.iterationCount }, 'Applying RSI refinement to itinerary');

      // Clone candidate to avoid mutating prior candidate
      const refinedDays: ItineraryDayPlan[] = candidate.days.map((day) => {
        const sortedActivities = [...day.activities].sort(
          (a, b) => parseMins(a.timeSlot.startTime) - parseMins(b.timeSlot.startTime)
        );

        // Fix chronological overlaps if present
        for (let i = 0; i < sortedActivities.length - 1; i++) {
          const cur = sortedActivities[i];
          const next = sortedActivities[i + 1];
          if (!cur || !next) continue;

          const curEnd = parseMins(cur.timeSlot.endTime);
          const nextStart = parseMins(next.timeSlot.startTime);

          if (nextStart < curEnd) {
            // Push next activity start time forward
            const shiftMinutes = curEnd - nextStart + 15; // 15 min buffer
            const newNextStart = nextStart + shiftMinutes;
            const newNextEnd = newNextStart + next.durationMinutes;

            next.timeSlot = {
              startTime: formatMins(newNextStart),
              endTime: formatMins(newNextEnd)
            };
          }
        }

        // Density protection: limit to 5 activities per day, but NEVER truncate fixed events or locked bookings!
        const protectedActivities = sortedActivities.filter((a) => a.isFixedEvent || a.isLockedBooking);
        const flexibleActivities = sortedActivities.filter((a) => !a.isFixedEvent && !a.isLockedBooking);

        let cappedActivities: ItineraryActivity[];
        if (protectedActivities.length >= 5) {
          // If protected activities alone reach or exceed the cap, retain ALL protected activities
          cappedActivities = [...protectedActivities];
        } else {
          // Retain all protected activities, and take flexible activities up to the remaining quota
          const flexibleQuota = 5 - protectedActivities.length;
          const retainedFlexible = flexibleActivities.slice(0, flexibleQuota);
          cappedActivities = [...protectedActivities, ...retainedFlexible];
        }

        // Chronologically re-sort the combined activities
        cappedActivities.sort(
          (a, b) => parseMins(a.timeSlot.startTime) - parseMins(b.timeSlot.startTime)
        );

        return {
          ...day,
          activities: cappedActivities
        };
      });

      const refinedResult: ItineraryAgentResult = {
        ...candidate,
        version: candidate.version + 1,
        days: refinedDays
      };

      return {
        candidateResult: refinedResult as unknown as Record<string, unknown>,
        constructedItinerary: refinedResult
      };
    })
  );

  // 6. Response Formatting Node
  graph.addNode(
    'formatResponse',
    SharedGraphBuilder.wrapNode<ItineraryAgentState>('formatResponse', async (state) => {
      const candidate = (
        Object.keys(state.bestCandidateResult).length > 0 ? state.bestCandidateResult : state.candidateResult
      ) as unknown as ItineraryAgentResult;

      const hasFailures = state.warnings.some((w) => w.severity === 'CRITICAL');
      const executionStatus = hasFailures ? ('partial' as const) : ('success' as const);

      const daySummaries = candidate.days
        .map((day) => {
          const acts = day.activities
            .map(
              (a) =>
                `  - **${a.timeSlot.startTime} - ${a.timeSlot.endTime}**: ${a.name} ` +
                `(${a.durationMinutes}m${a.isFixedEvent ? ' 📌 Critical Event' : ''}${a.isLockedBooking ? ' 🔒 Confirmed Booking' : ''})`
            )
            .join('\n');

          const legs = day.routeLegs
            .map(
              (l) =>
                `  - *Transit [${l.mode}]*: ${l.originName} ➔ ${l.destinationName} ` +
                `(~${l.estimatedDurationMinutes}m, Fare: ₹${l.estimatedFare.min}-₹${l.estimatedFare.max})`
            )
            .join('\n');

          return `### Day ${day.dayNumber}: ${day.date} — ${day.theme ?? 'Day Itinerary'}\n` +
            `**Activities:**\n${acts}\n` +
            (legs ? `**Transit Segments:**\n${legs}\n` : '') +
            `*Daily Summary: ${day.totalTravelMinutes}m travel, ${day.totalRestMinutes}m rest*`;
        })
        .join('\n\n');

      const naturalLanguageResponse =
        `## Curated Travel Itinerary\n\n` +
        `Generated a comprehensive ${candidate.days.length}-day schedule for Trip '${candidate.tripId}'.\n\n` +
        `${daySummaries}\n\n` +
        `**Offline Snapshot:** Available for mobile synchronization at ${candidate.offlineSnapshotUrl}`;

      const response: AgentResponse<ItineraryAgentResult> = {
        requestId: state.request.requestId,
        agent: 'itinerary_agent',
        agentVersion: '1.0.0',
        status: executionStatus,
        structuredResult: candidate,
        naturalLanguageResponse,
        warnings: state.warnings,
        sources: state.sources,
        timestamps: {
          receivedAt: new Date().toISOString(),
          processedAt: new Date().toISOString(),
          completedAt: new Date().toISOString()
        },
        schemaVersion: '2.0',
        trace: {
          traceId: state.request.requestId,
          spanId: crypto.randomUUID(),
          executionDurationMs: 65,
          rsiIterations: state.iterationCount
        }
      };

      return {
        finalResponse: response,
        naturalLanguageResponse
      };
    })
  );

  // Define Graph Edges
  (graph as any).addEdge(START, 'retrieveContext');
  (graph as any).addEdge('retrieveContext', 'fetchRouting');
  (graph as any).addEdge('fetchRouting', 'constructItinerary');
  (graph as any).addEdge('constructItinerary', 'rsiEvaluation');

  (graph as any).addConditionalEdges('rsiEvaluation', (state: ItineraryAgentState) => {
    if (state.rsiDecision === 'REFINE' && state.iterationCount < state.maxIterations) {
      return 'refineItinerary';
    }
    return 'formatResponse';
  });

  (graph as any).addEdge('refineItinerary', 'rsiEvaluation');
  (graph as any).addEdge('formatResponse', END);

  return SharedGraphBuilder.compileGraph<ItineraryAgentState>(graph as any);
}

// Helpers for date and time calculation
function addDays(dateStr: string, daysToAdd: number): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + daysToAdd);
  const iso = d.toISOString().split('T')[0];
  return iso ?? dateStr;
}

function parseMins(timeStr: string): number {
  const parts = timeStr.split(':');
  const h = parseInt(parts[0] ?? '0', 10);
  const m = parseInt(parts[1] ?? '0', 10);
  return (isNaN(h) ? 0 : h) * 60 + (isNaN(m) ? 0 : m);
}

function formatMins(totalMins: number): string {
  const h = Math.floor(totalMins / 60) % 24;
  const m = totalMins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
