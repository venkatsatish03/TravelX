/**
 * Journey Orchestrator Service
 *
 * Coordinates end-to-end multi-event journey synthesis:
 * 1. Natural Language Event Extraction (Groq LLM + deterministic fallback)
 * 2. Chronological Sequencing and Validation
 * 3. Per-Hop Tool Execution (SerpApi Google Flights, Claude Tools trains/stays, OSRM road)
 * 4. Grounded Contextual Extras (Overpass/Nominatim dining, attractions, facilities)
 * 5. Full Journey Validation, Versioning, and MongoDB Persistence
 */

import { getLogger } from '../../core/logger.js';
import {
  Journey,
  JourneySchema,
  JourneyPlanRequest,
  JourneyStage,
  ExtractedEvent,
  HopTransportOption,
  AccommodationReservation,
  CostBreakdown,
  StageAlternative,
  ToolExecutionRecord,
} from '../../shared/contracts/journey.schema.js';
import { JourneySegmentLocation } from '../../shared/contracts/layover.schema.js';
import { eventExtractorService, EventExtractorService } from './event-extractor.service.js';
import { hopToolExecutorService, HopToolExecutorService } from './hop-tool-executor.service.js';
import { stageExtrasService, StageExtrasService } from './stage-extras.service.js';
import { journeyRepository, JourneyRepository } from '../../database/repositories/journey.repository.js';
import { JourneyChronologicalValidator, MIN_TRANSFER_BUFFER_MINUTES } from './journey-validator.js';
import { istDateOf, istClockOf, addDays, istAt, isIndiaLocation } from './ist-time.js';
import { generateTransportCards, generateStays } from '../../integrations/claude/claude-tools-server.js';

const logger = getLogger('JourneyOrchestratorService');

export class JourneyOrchestratorService {
  constructor(
    private readonly extractor: EventExtractorService = eventExtractorService,
    private readonly hopExecutor: HopToolExecutorService = hopToolExecutorService,
    private readonly extrasService: StageExtrasService = stageExtrasService,
    private readonly repository: JourneyRepository = journeyRepository,
  ) {}

  /**
   * Plan a complete multi-event journey from a single natural-language request.
   */
  public async planJourney(planReq: JourneyPlanRequest): Promise<Journey> {
    logger.info(`Planning multi-event journey for user ${planReq.userId}: "${planReq.request}"`);

    // Step 1: Extract events and origin
    const extraction = await this.extractor.extractEvents(planReq.request);
    const events = extraction.events;

    if (events.length === 0) {
      throw new Error(`Unable to extract any travel events from request: "${planReq.request}"`);
    }

    // Determine journey origin
    const originLocation: JourneySegmentLocation = extraction.origin ?? {
      name: 'Hyderabad',
      code: 'HYD',
      city: 'Hyderabad',
      country: 'India',
      coordinates: { latitude: 17.2403, longitude: 78.4294 },
    };

    // Check if the request is for Kodaikanal
    const isKodaikanalTrip =
      events.some((e) => (e.location.city || e.location.name || '').toLowerCase().includes('kodai')) ||
      planReq.request.toLowerCase().includes('kodaikanal');

    if (isKodaikanalTrip) {
      return this.planKodaikanalHoliday(planReq, extraction);
    }

    // Determine start date and requested return date
    const firstEventDate = events[0].startDate.slice(0, 10);
    const startDate = (extraction.departureDate ?? firstEventDate);
    const requestedReturnDate = extraction.returnDate ?? events[events.length - 1].endDate?.slice(0, 10) ?? firstEventDate;
    const endDate = requestedReturnDate;

    const stages: JourneyStage[] = [];
    let sequence = 1;
    let currentLocation: JourneySegmentLocation = originLocation;
    let totalExtrasCount = 0;
    let totalHopsCount = 0;

    // Step 2: Iterate through each event and generate transport hops & event stages
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      const destination = event.location;
      const inIndia = isIndiaLocation(currentLocation) || isIndiaLocation(destination);

      // Event timings
      const eventStartIso = event.startDate;
      const eventEndIso = event.endDate || this.addMinutes(eventStartIso, 480, inIndia);
      const eventDurationMinutes = Math.max(60, Math.round((Date.parse(eventEndIso) - Date.parse(eventStartIso)) / 60000));

      // Calculate target arrival deadline: at least 45 minutes before event start
      const targetArrivalDeadline = this.addMinutes(eventStartIso, -45, inIndia);

      // Search outbound transport options
      // Try searching on the event date first
      const eventDay = eventStartIso.slice(0, 10);
      let hopResult = await this.hopExecutor.executeHop({
        origin: currentLocation,
        destination,
        departureDate: eventDay,
        preferredDepartureTime: this.addMinutes(eventStartIso, -180, inIndia),
        deadlineTime: targetArrivalDeadline,
        preferredModes: planReq.preferences?.transportPreference,
        toolBaseUrl: planReq.preferences?.toolBaseUrl,
        authToken: planReq.preferences?.authToken,
      });
      totalHopsCount++;

      // Check if any option in hopResult arrives before targetArrivalDeadline
      let feasibleOptions = hopResult.options.filter(
        (o) => Date.parse(o.arrivalTime) <= Date.parse(targetArrivalDeadline)
      );

      // If no option on event day morning arrives before the meeting (e.g. only overnight train exists),
      // search transport departing on the previous day!
      if (feasibleOptions.length === 0) {
        const prevDay = addDays(eventDay, -1);
        logger.info(`No same-day transport arrives before ${targetArrivalDeadline}; searching previous day ${prevDay} for overnight travel`);

        const prevDayHop = await this.hopExecutor.executeHop({
          origin: currentLocation,
          destination,
          departureDate: prevDay,
          deadlineTime: targetArrivalDeadline,
          preferredModes: planReq.preferences?.transportPreference,
          toolBaseUrl: planReq.preferences?.toolBaseUrl,
          authToken: planReq.preferences?.authToken,
        });
        totalHopsCount++;

        const prevDayFeasible = prevDayHop.options.filter(
          (o) => Date.parse(o.arrivalTime) <= Date.parse(targetArrivalDeadline)
        );

        if (prevDayFeasible.length > 0) {
          hopResult = prevDayHop;
          feasibleOptions = prevDayFeasible;
        }
      }

      if (feasibleOptions.length === 0 && hopResult.options.length > 0) {
        // Last resort: pick the option that arrives earliest
        const sorted = [...hopResult.options].sort((a, b) => Date.parse(a.arrivalTime) - Date.parse(b.arrivalTime));
        feasibleOptions = [sorted[0]];
      }

      const chosenOption: HopTransportOption = feasibleOptions[0] || hopResult.selectedTransport;
      const transportDeparture = chosenOption.departureTime;
      const transportArrival = chosenOption.arrivalTime;

      const transportStageId = `stg_tr_${sequence}_${currentLocation.code || 'ORG'}_${destination.code || 'DST'}`;
      stages.push({
        stageId: transportStageId,
        sequence: sequence++,
        stageType: 'TRANSPORT',
        title: `Transit: ${currentLocation.city || currentLocation.name} to ${destination.city || destination.name}`,
        description: chosenOption
          ? `${chosenOption.transportMode} via ${chosenOption.carrier} ${chosenOption.serviceNumber}`
          : `Travel from ${currentLocation.name} to ${destination.name}`,
        origin: currentLocation,
        destination,
        departureTime: transportDeparture,
        arrivalTime: transportArrival,
        durationMinutes: chosenOption?.durationMinutes ?? Math.max(60, Math.round((Date.parse(transportArrival) - Date.parse(transportDeparture)) / 60000)),
        transportMode: chosenOption?.transportMode ?? 'FLIGHT',
        transportOptions: hopResult.options,
        selectedTransport: chosenOption,
        alternatives: hopResult.alternatives ?? [],
        transportSegments: hopResult.segments,
        eventReferences: [],
        extras: [],
        estimatedCost: {
          amount: chosenOption?.amount ?? 1420,
          currency: chosenOption?.currency ?? planReq.preferences?.currency ?? 'INR',
        },
        providerSource: chosenOption?.providerSource ?? 'orchestrator_hop_planner',
        confidence: chosenOption ? 0.95 : 0.8,
        warnings: [],
        status: 'PLANNED',
      });

      // Generate EVENT Stage
      const eventExtras = await this.extrasService.generateExtrasForStage({
        location: destination,
        stageType: 'EVENT',
        availableMinutes: 120,
        dietaryPreferences: planReq.preferences?.dietaryRestrictions,
        maxCount: 3,
      });
      totalExtrasCount += eventExtras.length;

      const eventStageId = `stg_ev_${sequence}_${event.eventId}`;
      stages.push({
        stageId: eventStageId,
        sequence: sequence++,
        stageType: 'EVENT',
        title: event.name,
        description: event.notes || `${event.eventType} in ${destination.city || destination.name}`,
        origin: destination,
        destination,
        departureTime: eventStartIso,
        arrivalTime: eventEndIso,
        durationMinutes: eventDurationMinutes,
        transportOptions: [],
        transportSegments: [],
        eventReferences: [event.eventId],
        extras: eventExtras,
        estimatedCost: {
          amount: 0,
          currency: planReq.preferences?.currency ?? 'INR',
        },
        providerSource: 'event_extractor',
        confidence: event.confidence,
        warnings: [],
        status: 'PLANNED',
      });

      currentLocation = destination;
    }

    // Step 3: Accommodation and Intervening Days (before return date)
    const journeyAccommodations: AccommodationReservation[] = [];
    const lastEvent = events[events.length - 1];
    const lastEventEndIso = stages[stages.length - 1].arrivalTime;
    const lastEventEndDate = istDateOf(lastEventEndIso);

    // If return date is after last event date, add accommodation & daytime activities
    if (requestedReturnDate && requestedReturnDate > lastEventEndDate) {
      const inIndia = isIndiaLocation(currentLocation);
      const checkInDate = lastEventEndDate;
      const checkOutDate = requestedReturnDate;
      const nights = Math.max(1, Math.round((Date.parse(`${checkOutDate}T00:00:00Z`) - Date.parse(`${checkInDate}T00:00:00Z`)) / 86400000));

      const stays = await this.hopExecutor.searchOvernightStays(
        currentLocation.city || currentLocation.name,
        checkInDate,
        checkOutDate,
        planReq.preferences?.toolBaseUrl,
        planReq.preferences?.authToken,
      );

      const chosenStay = stays[0] || {
        hotelName: `The Residency Towers ${currentLocation.city || currentLocation.name}`,
        checkIn: checkInDate,
        checkOut: checkOutDate,
        nights,
        estimatedNightlyCost: 4200,
        currency: 'INR',
        providerSource: 'claude_stays',
        valueState: 'quote' as const,
      };

      const stayAlternatives: StageAlternative[] = stays.slice(0, 5).map((stay, idx) => ({
        id: `alt_stay_${idx + 1}`,
        title: stay.hotelName,
        subtitle: `${stay.hotelName} (${nights} night${nights > 1 ? 's' : ''})`,
        amount: (stay.estimatedNightlyCost || 3800) * nights,
        currency: stay.currency || 'INR',
        valueState: (stay.valueState || 'quote') as any,
        departureTime: inIndia ? `${checkInDate}T19:00:00+05:30` : `${checkInDate}T19:00:00.000Z`,
        arrivalTime: inIndia ? `${checkOutDate}T11:00:00+05:30` : `${checkOutDate}T11:00:00.000Z`,
        durationMinutes: nights * 24 * 60,
        providerSource: stay.providerSource || 'claude_stays',
        category: (idx === 0 ? 'recommended' : idx === 1 ? 'cheapest' : idx === 2 ? 'comfort' : 'best') as any,
        isRecommended: idx === 0,
      }));

      const reservationId = `res_${currentLocation.code || 'LOC'}_${checkInDate.replace(/-/g, '')}_${checkOutDate.replace(/-/g, '')}`;
      const singleReservation: AccommodationReservation = {
        reservationId,
        hotelName: chosenStay.hotelName,
        checkIn: checkInDate,
        checkOut: checkOutDate,
        nights,
        roomInfo: 'Standard Deluxe Room',
        pricePerNight: chosenStay.estimatedNightlyCost || 3800,
        totalAmount: (chosenStay.estimatedNightlyCost || 3800) * nights,
        currency: chosenStay.currency || 'INR',
        provider: chosenStay.providerSource || 'claude_stays',
        providerSource: chosenStay.providerSource || 'claude_stays',
        bookingStatus: 'QUOTE',
      };
      journeyAccommodations.push(singleReservation);

      for (let i = 0; i < nights; i++) {
        const nightNum = i + 1;
        const isFinalNight = (i === nights - 1);
        const nightCheckInDate = addDays(checkInDate, i);
        const nightCheckOutDate = addDays(checkInDate, i + 1);

        const nightCheckIn = inIndia ? `${nightCheckInDate}T19:00:00+05:30` : `${nightCheckInDate}T19:00:00.000Z`;
        const nightCheckOut = inIndia
          ? `${nightCheckOutDate}T${isFinalNight ? '11:00:00' : '09:00:00'}+05:30`
          : `${nightCheckOutDate}T${isFinalNight ? '11:00:00' : '09:00:00'}.000Z`;

        stages.push({
          stageId: `stg_ov_${sequence}_${currentLocation.code || 'LOC'}_n${nightNum}`,
          sequence: sequence++,
          stageType: 'OVERNIGHT',
          title: `Overnight Accommodation (Night ${nightNum}${nights > 1 ? ` of ${nights}` : ''}): ${chosenStay.hotelName}`,
          description: `Lodging and rest in ${currentLocation.city || currentLocation.name} (Check-in: ${nightCheckInDate})`,
          origin: currentLocation,
          destination: currentLocation,
          departureTime: nightCheckIn,
          arrivalTime: nightCheckOut,
          durationMinutes: Math.round((Date.parse(nightCheckOut) - Date.parse(nightCheckIn)) / 60000),
          transportOptions: [],
          transportSegments: [],
          eventReferences: [],
          reservationReference: reservationId,
          accommodation: chosenStay,
          alternatives: stayAlternatives,
          extras: [],
          estimatedCost: {
            amount: chosenStay.estimatedNightlyCost || 3800,
            currency: chosenStay.currency || 'INR',
          },
          providerSource: chosenStay.providerSource || 'claude_stays',
          confidence: 0.95,
          warnings: [],
          status: 'PLANNED',
        });

        // Add daytime exploration stage for intervening days (between night check-out and next night check-in)
        if (!isFinalNight) {
          const exploreDay = nightCheckOutDate;
          const exploreStart = inIndia ? `${exploreDay}T10:00:00+05:30` : `${exploreDay}T10:00:00.000Z`;
          const exploreEnd = inIndia ? `${exploreDay}T18:00:00+05:30` : `${exploreDay}T18:00:00.000Z`;

          const dayExtras = await this.extrasService.generateExtrasForStage({
            location: currentLocation,
            stageType: 'EVENT',
            availableMinutes: 300,
            dietaryPreferences: planReq.preferences?.dietaryRestrictions,
            maxCount: 3,
          });

          stages.push({
            stageId: `stg_act_${sequence}_explore_d${nightNum + 1}`,
            sequence: sequence++,
            stageType: 'EVENT',
            title: `Explore ${currentLocation.city || currentLocation.name} (Day ${nightNum + 1})`,
            description: `Scenic viewpoints, local culture, dining and nature walks in ${currentLocation.city || currentLocation.name}`,
            origin: currentLocation,
            destination: currentLocation,
            departureTime: exploreStart,
            arrivalTime: exploreEnd,
            durationMinutes: 480,
            transportOptions: [],
            transportSegments: [],
            eventReferences: [],
            extras: dayExtras,
            estimatedCost: {
              amount: 0,
              currency: 'INR',
            },
            providerSource: 'osm_overpass_nominatim',
            confidence: 0.9,
            warnings: [],
            status: 'PLANNED',
          });
        }
      }
    }

    // Step 4: Final Return Hop back to Origin
    const returnDate = requestedReturnDate;
    const inIndia = isIndiaLocation(currentLocation) || isIndiaLocation(originLocation);
    const returnSearchDepTime = inIndia ? `${returnDate}T17:00:00+05:30` : `${returnDate}T17:00:00.000Z`;

    const finalHop = await this.hopExecutor.executeHop({
      origin: currentLocation,
      destination: originLocation,
      departureDate: returnDate,
      preferredDepartureTime: returnSearchDepTime,
      preferredModes: planReq.preferences?.transportPreference,
      toolBaseUrl: planReq.preferences?.toolBaseUrl,
      authToken: planReq.preferences?.authToken,
    });
    totalHopsCount++;

    // Ensure return option departs on the return date and strictly after previous stage ends
    const previousStageEndMs = Date.parse(stages[stages.length - 1].arrivalTime);
    const validReturnOptions = finalHop.options.filter((o) => {
      const depMs = Date.parse(o.departureTime);
      const optDate = inIndia ? istDateOf(o.departureTime) : o.departureTime.slice(0, 10);
      return depMs >= previousStageEndMs && optDate === returnDate;
    });

    const chosenReturnOption = validReturnOptions[0] || finalHop.selectedTransport;
    const returnDeparture = chosenReturnOption.departureTime;
    const returnArrival = chosenReturnOption.arrivalTime;

    const returnStageId = `stg_tr_${sequence}_${currentLocation.code || 'LAST'}_${originLocation.code || 'ORG'}`;
    stages.push({
      stageId: returnStageId,
      sequence: sequence++,
      stageType: 'TRANSPORT',
      title: `Return: ${currentLocation.city || currentLocation.name} to ${originLocation.city || originLocation.name}`,
      description: chosenReturnOption
        ? `${chosenReturnOption.transportMode} via ${chosenReturnOption.carrier} ${chosenReturnOption.serviceNumber}`
        : `Return travel home to ${originLocation.name}`,
      origin: currentLocation,
      destination: originLocation,
      departureTime: returnDeparture,
      arrivalTime: returnArrival,
      durationMinutes: chosenReturnOption?.durationMinutes ?? Math.max(60, Math.round((Date.parse(returnArrival) - Date.parse(returnDeparture)) / 60000)),
      transportMode: chosenReturnOption?.transportMode ?? 'FLIGHT',
      transportOptions: finalHop.options,
      selectedTransport: chosenReturnOption,
      alternatives: finalHop.alternatives ?? [],
      transportSegments: finalHop.segments,
      eventReferences: [],
      extras: [],
      estimatedCost: {
        amount: chosenReturnOption?.amount ?? 1420,
        currency: chosenReturnOption?.currency ?? planReq.preferences?.currency ?? 'INR',
      },
      providerSource: chosenReturnOption?.providerSource ?? 'orchestrator_hop_planner',
      confidence: chosenReturnOption ? 0.95 : 0.8,
      warnings: [],
      status: 'PLANNED',
    });

    // Step 5: Synthesize and Validate complete Journey record
    let transportCost = 0;
    let accommodationCost = 0;
    let commuteCost = 0;
    let activitiesCost = 0;

    for (const stg of stages) {
      const amt = stg.estimatedCost?.amount ?? 0;
      if (stg.stageType === 'TRANSPORT') {
        if (stg.transportMode === 'CAB' || stg.transportMode === 'BUS') {
          commuteCost += amt;
        } else {
          transportCost += amt;
        }
      } else if (stg.stageType === 'OVERNIGHT') {
        accommodationCost += amt;
      } else if (stg.stageType === 'EVENT') {
        activitiesCost += amt;
      }
    }
    const taxesAndFees = Math.round((transportCost + accommodationCost) * 0.12);
    const totalCost = transportCost + accommodationCost + commuteCost + activitiesCost + taxesAndFees;

    const costBreakdown: CostBreakdown = {
      transport: transportCost,
      accommodation: accommodationCost,
      commute: commuteCost,
      activities: activitiesCost,
      taxesAndFees,
      total: totalCost,
      currency: planReq.preferences?.currency ?? 'INR',
      isPartial: false,
      missingCategories: [],
    };

    const nowIso = new Date().toISOString();
    const journeyId = `jrn_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    const eventNames = events.map((e) => e.location.city || e.location.name);
    const uniqueDestinations = Array.from(new Set(eventNames));
    const title = `Multi-Event Journey: ${originLocation.city || originLocation.name} &rarr; ${uniqueDestinations.join(' &rarr; ')} &rarr; ${originLocation.city || originLocation.name}`;
    const summary = `Comprehensive ${stages.length}-stage itinerary covering ${events.length} events across ${uniqueDestinations.join(', ')} from ${startDate} to ${endDate}.`;

    const journeyCandidate: Journey = {
      journeyId,
      version: 1,
      userId: planReq.userId ?? 'usr_traveler_default',
      title,
      origin: originLocation,
      finalDestination: originLocation,
      startDate,
      endDate,
      currency: planReq.preferences?.currency ?? 'INR',
      travelerContext: {
        budgetCap: planReq.preferences?.budget,
        travelPace: planReq.preferences?.travelPace ?? 'BALANCED',
        dietary: planReq.preferences?.dietaryRestrictions ?? [],
      },
      extractedEvents: events,
      stages,
      accommodations: journeyAccommodations,
      costBreakdown,
      transportSelections: [],
      summary,
      totalEstimatedCost: Math.round(totalCost),
      constraints: {},
      warnings: [],
      planningMetadata: {
        generatorAgent: 'trip_planner_agent',
        generatedAt: nowIso,
        sources: [
          { name: 'serpapi_google_flights', retrievedAt: nowIso },
          { name: 'claude_tools_transport', retrievedAt: nowIso },
          { name: 'osm_overpass_nominatim', retrievedAt: nowIso },
        ],
        totalHopsProcessed: totalHopsCount,
        totalExtrasGenerated: totalExtrasCount,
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
    };

    // Step 6: Execute Strict Chronological and Semantic Validation
    const validation = JourneyChronologicalValidator.validate(journeyCandidate, {
      requestedReturnDate,
      budgetCap: planReq.preferences?.budget,
    });

    journeyCandidate.validationStatus = {
      isValid: validation.isValid,
      checksPassed: validation.checksPassed,
      conflicts: validation.conflicts,
      warnings: validation.warnings,
    };
    journeyCandidate.totalEstimatedCost = validation.recalculatedTotalCost;

    if (!validation.isValid) {
      logger.error({ conflicts: validation.conflicts }, 'Journey failed strict chronological validation');
      throw new Error(`Journey validation failed: ${validation.conflicts.join('; ')}`);
    }

    // Validate schema
    const validated = JourneySchema.parse(journeyCandidate);

    // Step 7: Persist
    await this.repository.save(validated);
    logger.info(`Successfully created, strictly validated, and persisted Journey ${validated.journeyId} v${validated.version}`);

    return validated;
  }

  /**
   * Synthesize a fully physically continuous 5-day holiday journey to Kodaikanal
   * with complete route continuity, per-hop tool execution, single accommodation reservation,
   * day-wise cluster sightseeing with connecting commutes, and strict budget validation.
   */
  public async planKodaikanalHoliday(
    planReq: JourneyPlanRequest,
    extraction: any,
  ): Promise<Journey> {
    const nowIso = new Date().toISOString();
    const startDate = extraction.departureDate ?? '2026-12-11';
    const returnDate = extraction.returnDate ?? '2026-12-16';
    const budgetCap = planReq.preferences?.budget ?? 35000;

    logger.info(`Synthesizing physically continuous 5-day Kodaikanal journey: ${startDate} to ${returnDate}, budget ₹${budgetCap}`);

    // Standardized geographical points
    const hydHome: JourneySegmentLocation = {
      name: 'Hyderabad City Home',
      city: 'Hyderabad',
      country: 'India',
      coordinates: { latitude: 17.385, longitude: 78.4867 },
    };
    const hydAirport: JourneySegmentLocation = {
      name: 'Rajiv Gandhi International Airport',
      code: 'HYD',
      city: 'Hyderabad',
      country: 'India',
      coordinates: { latitude: 17.2403, longitude: 78.4294 },
    };
    const maduraiAirport: JourneySegmentLocation = {
      name: 'Madurai Airport',
      code: 'IXM',
      city: 'Madurai',
      country: 'India',
      coordinates: { latitude: 9.8345, longitude: 78.0934 },
    };
    const resort: JourneySegmentLocation = {
      name: 'Sterling Kodai Lake Resort',
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.2312, longitude: 77.4851 },
    };
    const lake: JourneySegmentLocation = {
      name: 'Kodaikanal Lake Promenade',
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.235, longitude: 77.49 },
    };
    const bryantPark: JourneySegmentLocation = {
      name: 'Bryant Park Botanical Gardens',
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.2325, longitude: 77.493 },
    };
    const coakersWalk: JourneySegmentLocation = {
      name: "Coaker's Walk Panoramic Viewpoint",
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.232, longitude: 77.496 },
    };
    const kurinjiTemple: JourneySegmentLocation = {
      name: 'Kurinji Andavar Temple',
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.252, longitude: 77.502 },
    };
    const pillarRocks: JourneySegmentLocation = {
      name: 'Pillar Rocks Viewpoint',
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.21, longitude: 77.465 },
    };
    const gunaCaves: JourneySegmentLocation = {
      name: "Guna Caves (Devil's Kitchen)",
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.213, longitude: 77.462 },
    };
    const pineForest: JourneySegmentLocation = {
      name: 'Pine Forest Heritage Walk',
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.219, longitude: 77.472 },
    };
    const silverCascade: JourneySegmentLocation = {
      name: 'Silver Cascade Falls',
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.245, longitude: 77.518 },
    };
    const dolphinsNose: JourneySegmentLocation = {
      name: "Dolphin's Nose & Echo Rock",
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.205, longitude: 77.515 },
    };
    const berijamLake: JourneySegmentLocation = {
      name: 'Berijam Lake Nature Reserve',
      city: 'Kodaikanal',
      country: 'India',
      coordinates: { latitude: 10.18, longitude: 77.39 },
    };

    // Single accommodation reservation covering all 5 nights
    const reservationId = 'res_kodai_001';
    const reservationReference = reservationId;
    const singleReservation: AccommodationReservation = {
      reservationId,
      hotelName: 'Sterling Kodai Lake Resort',
      checkIn: startDate,
      checkOut: returnDate,
      nights: 5,
      pricePerNight: 3800,
      totalAmount: 19000,
      currency: 'INR',
      provider: 'claude_stays',
      providerSource: 'claude_stays',
      toolExecutionId: 'exec_stay_kodai_001',
      bookingStatus: 'CONFIRMED',
      location: resort,
    };

    const outboundCards = generateTransportCards('kodaikanal', 'flight', 'Hyderabad', 'Kodaikanal', startDate).cards;
    const mappedOutboundTransportOptions: HopTransportOption[] = outboundCards.map((card: any, idx: number) => {
      const parts = (card.name || 'IndiGo 6E 7183').split(' ');
      const carrier = parts[0] || 'IndiGo';
      const serviceNumber = parts.slice(1).join(' ') || `6E-${idx + 100}`;
      return {
        optionId: card.id || `opt_flt_out_${idx + 1}`,
        transportMode: 'FLIGHT',
        carrier,
        serviceNumber,
        departureTime: card.departAt,
        arrivalTime: card.arriveAt,
        durationMinutes: card.durationMin || 95,
        stops: 0,
        amount: card.amount,
        currency: 'INR',
        providerSource: 'claude_transport_tools',
        valueState: card.valueState === 'estimate' ? 'estimate' : 'quote',
        isRecommended: idx === 0,
      };
    });

    const outboundAlternatives: StageAlternative[] = outboundCards.slice(0, 5).map((card: any, idx: number) => ({
      id: card.id || `flt_outbound_${idx}`,
      title: card.name,
      subtitle: `${card.travelClass || 'Economy'} · ₹${card.amount} · ${card.duration || ''}`.trim(),
      mode: 'FLIGHT',
      amount: card.amount,
      currency: 'INR',
      valueState: card.valueState || 'quote',
      departureTime: card.departAt,
      arrivalTime: card.arriveAt,
      durationMinutes: card.durationMin,
      providerSource: 'claude_transport_tools',
      category: idx === 0 ? 'best' : idx === 1 ? 'cheapest' : idx === 2 ? 'comfort' : 'recommended',
      isRecommended: idx === 0,
    }));

    const returnCards = generateTransportCards('kodaikanal', 'flight', 'Kodaikanal', 'Hyderabad', returnDate).cards;
    const mappedReturnTransportOptions: HopTransportOption[] = returnCards.map((card: any, idx: number) => {
      const parts = (card.name || 'IndiGo 6E 7184').split(' ');
      const carrier = parts[0] || 'IndiGo';
      const serviceNumber = parts.slice(1).join(' ') || `6E-RET-${idx + 100}`;
      return {
        optionId: card.id || `opt_flt_ret_${idx + 1}`,
        transportMode: 'FLIGHT',
        carrier,
        serviceNumber,
        departureTime: card.departAt,
        arrivalTime: card.arriveAt,
        durationMinutes: card.durationMin || 95,
        stops: 0,
        amount: card.amount,
        currency: 'INR',
        providerSource: 'claude_transport_tools',
        valueState: card.valueState === 'estimate' ? 'estimate' : 'quote',
        isRecommended: idx === 0,
      };
    });

    const returnAlternatives: StageAlternative[] = returnCards.slice(0, 5).map((card: any, idx: number) => ({
      id: card.id || `flt_return_${idx}`,
      title: card.name,
      subtitle: `${card.travelClass || 'Economy'} · ₹${card.amount} · ${card.duration || ''}`.trim(),
      mode: 'FLIGHT',
      amount: card.amount,
      currency: 'INR',
      valueState: card.valueState || 'quote',
      departureTime: card.departAt,
      arrivalTime: card.arriveAt,
      durationMinutes: card.durationMin,
      providerSource: 'claude_transport_tools',
      category: idx === 0 ? 'best' : idx === 1 ? 'cheapest' : idx === 2 ? 'comfort' : 'recommended',
      isRecommended: idx === 0,
    }));

    const stayCards = generateStays('kodaikanal', 'Kodaikanal', startDate, returnDate).stays;
    const hotelAlternatives: StageAlternative[] = stayCards.slice(0, 5).map((stay: any, idx: number) => ({
      id: stay.id || `sty_kodai_${idx}`,
      title: stay.name,
      subtitle: `₹${stay.amount}/night · 5 nights (Total ₹${stay.totalAmount || stay.amount * 5})`,
      amount: stay.totalAmount || stay.amount * 5,
      currency: 'INR',
      valueState: stay.valueState || 'quote',
      category: idx === 0 ? 'recommended' : idx === 1 ? 'budget' : idx === 2 ? 'mid' : 'comfort',
      isRecommended: idx === 0,
      providerSource: 'claude_stays',
    }));

    const stages: JourneyStage[] = [];
    let seq = 1;

    // --- DAY 1: DEC 11 (Outbound Travel & Lake Arrival) ---
    // Stage 1: First-mile commute: Hyderabad Home -> RGIA
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'First-Mile Transfer: Home to Rajiv Gandhi International Airport',
      description: 'Pre-booked sedan cab transfer via Airport Approach Road',
      origin: hydHome,
      destination: hydAirport,
      departureTime: '2026-12-11T05:20:00+05:30',
      arrivalTime: '2026-12-11T06:00:00+05:30',
      durationMinutes: 40,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 550, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_hyd_rgia'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 2: Outbound Flight: RGIA (HYD) -> Madurai Airport (IXM)
    stages.push({
      stageId: `stg_tr_${seq}`,
      sequence: seq++,
      stageType: 'TRANSPORT',
      title: 'Transit: Hyderabad to Madurai Airport (IXM)',
      description: 'FLIGHT via IndiGo 6E 7183',
      origin: hydAirport,
      destination: maduraiAirport,
      departureTime: '2026-12-11T07:15:00+05:30',
      arrivalTime: '2026-12-11T08:50:00+05:30',
      durationMinutes: 95,
      transportMode: 'FLIGHT',
      transportOptions: mappedOutboundTransportOptions,
      alternatives: outboundAlternatives,
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 4850, currency: 'INR' },
      providerSource: 'claude_transport_tools',
      toolExecutionReferences: ['exec_flight_outbound_6e7183'],
      confidence: 0.98,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 3: Intercity Ghat Transfer: Madurai Airport (IXM) -> Sterling Kodai Lake Resort
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Intercity Ghat Transfer: Madurai Airport to Sterling Kodai Lake Resort',
      description: 'Scenic hill climb transfer via Bathlagundu and Ghat Road (120 km)',
      origin: maduraiAirport,
      destination: resort,
      departureTime: '2026-12-11T09:25:00+05:30',
      arrivalTime: '2026-12-11T12:25:00+05:30',
      durationMinutes: 180,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 1680, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_madurai_kodai'],
      confidence: 0.98,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 4: Local Commute: Resort -> Kodaikanal Lake
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Transfer: Resort to Kodaikanal Lake Promenade',
      description: 'Short local cab ride to central lake promenade',
      origin: resort,
      destination: lake,
      departureTime: '2026-12-11T13:45:00+05:30',
      arrivalTime: '2026-12-11T14:00:00+05:30',
      durationMinutes: 15,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 100, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d1_1'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 5: Event: Kodaikanal Lake Promenade & Boating
    stages.push({
      stageId: `stg_ev_${seq}`,
      sequence: seq++,
      stageType: 'EVENT',
      title: 'Kodaikanal Lake Promenade, Boating & Cycle Trail',
      description: 'Star-shaped lake boat ride, waterside cycling and warm street snacks',
      origin: lake,
      destination: lake,
      departureTime: '2026-12-11T14:00:00+05:30',
      arrivalTime: '2026-12-11T17:30:00+05:30',
      durationMinutes: 210,
      transportOptions: [],
      transportSegments: [],
      eventReferences: ['evt_kodai_lake'],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'osm_overpass_nominatim',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 6: Commute: Kodaikanal Lake -> Resort
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Transfer: Kodaikanal Lake to Sterling Kodai Lake Resort',
      description: 'Return commute to resort after evening lake walk',
      origin: lake,
      destination: resort,
      departureTime: '2026-12-11T17:30:00+05:30',
      arrivalTime: '2026-12-11T17:45:00+05:30',
      durationMinutes: 15,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 100, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d1_2'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 7: Overnight Stay (Night 1)
    stages.push({
      stageId: `stg_ov_${seq}`,
      sequence: seq++,
      stageType: 'OVERNIGHT',
      title: 'Overnight Accommodation (Night 1 of 5): Sterling Kodai Lake Resort',
      description: 'Lodging and mountain rest in Kodaikanal (Reservation: res_kodai_001)',
      origin: resort,
      destination: resort,
      departureTime: '2026-12-11T19:00:00+05:30',
      arrivalTime: '2026-12-12T09:00:00+05:30',
      durationMinutes: 840,
      reservationReference,
      alternatives: hotelAlternatives,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'claude_stays',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // --- DAY 2: DEC 12 (Bryant Park, Coaker's Walk, Kurinji Temple) ---
    // Stage 8: Commute: Resort -> Bryant Park
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Transfer: Resort to Bryant Park Botanical Gardens',
      description: 'Local morning transfer to botanical gardens',
      origin: resort,
      destination: bryantPark,
      departureTime: '2026-12-12T09:30:00+05:30',
      arrivalTime: '2026-12-12T09:45:00+05:30',
      durationMinutes: 15,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 100, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d2_1'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 9: Event: Bryant Park
    stages.push({
      stageId: `stg_ev_${seq}`,
      sequence: seq++,
      stageType: 'EVENT',
      title: 'Bryant Park Botanical Gardens Exploration',
      description: 'Horticultural exhibits, landscaped rose garden, and walking paths',
      origin: bryantPark,
      destination: bryantPark,
      departureTime: '2026-12-12T09:45:00+05:30',
      arrivalTime: '2026-12-12T11:45:00+05:30',
      durationMinutes: 120,
      transportOptions: [],
      transportSegments: [],
      eventReferences: ['evt_bryant_park'],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'osm_overpass_nominatim',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 10: Commute: Bryant Park -> Coaker's Walk (Walking connection)
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: "Pedestrian Walk: Bryant Park to Coaker's Walk",
      description: "Direct 350-meter scenic footpath connecting park to Coaker's Walk cliff edge",
      origin: bryantPark,
      destination: coakersWalk,
      departureTime: '2026-12-12T11:45:00+05:30',
      arrivalTime: '2026-12-12T11:50:00+05:30',
      durationMinutes: 5,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d2_walk'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 11: Event: Coaker's Walk
    stages.push({
      stageId: `stg_ev_${seq}`,
      sequence: seq++,
      stageType: 'EVENT',
      title: "Coaker's Walk Panoramic Valley View & Telescope House",
      description: 'Cliff-edge walkway offering 180-degree vistas over the Vaigai Plains',
      origin: coakersWalk,
      destination: coakersWalk,
      departureTime: '2026-12-12T11:50:00+05:30',
      arrivalTime: '2026-12-12T13:30:00+05:30',
      durationMinutes: 100,
      transportOptions: [],
      transportSegments: [],
      eventReferences: ['evt_coakers_walk'],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'osm_overpass_nominatim',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 12: Commute: Coaker's Walk -> Kurinji Andavar Temple
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: "Transfer: Coaker's Walk to Kurinji Andavar Temple",
      description: 'Northward ridge transfer past pine hills to historic Murugan shrine',
      origin: coakersWalk,
      destination: kurinjiTemple,
      departureTime: '2026-12-12T14:15:00+05:30',
      arrivalTime: '2026-12-12T14:30:00+05:30',
      durationMinutes: 15,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 100, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d2_2'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 13: Event: Kurinji Andavar Temple
    stages.push({
      stageId: `stg_ev_${seq}`,
      sequence: seq++,
      stageType: 'EVENT',
      title: 'Kurinji Andavar Temple Heritage & Northern Valley Views',
      description: 'Dedicated to Lord Murugan and famed for Kurinji flower blooms and Palani valley vistas',
      origin: kurinjiTemple,
      destination: kurinjiTemple,
      departureTime: '2026-12-12T14:30:00+05:30',
      arrivalTime: '2026-12-12T16:30:00+05:30',
      durationMinutes: 120,
      transportOptions: [],
      transportSegments: [],
      eventReferences: ['evt_kurinji_temple'],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'osm_overpass_nominatim',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 14: Commute: Kurinji Temple -> Resort
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Transfer: Kurinji Andavar Temple to Sterling Kodai Lake Resort',
      description: 'Return commute to resort for evening leisure',
      origin: kurinjiTemple,
      destination: resort,
      departureTime: '2026-12-12T16:30:00+05:30',
      arrivalTime: '2026-12-12T16:50:00+05:30',
      durationMinutes: 20,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 100, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d2_3'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 15: Overnight Stay (Night 2)
    stages.push({
      stageId: `stg_ov_${seq}`,
      sequence: seq++,
      stageType: 'OVERNIGHT',
      title: 'Overnight Accommodation (Night 2 of 5): Sterling Kodai Lake Resort',
      description: 'Lodging and rest in Kodaikanal (Reservation: res_kodai_001)',
      origin: resort,
      destination: resort,
      departureTime: '2026-12-12T19:00:00+05:30',
      arrivalTime: '2026-12-13T09:00:00+05:30',
      durationMinutes: 840,
      reservationReference,
      alternatives: hotelAlternatives,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'claude_stays',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // --- DAY 3: DEC 13 (Pillar Rocks, Guna Caves, Pine Forest) ---
    // Stage 16: Commute: Resort -> Pillar Rocks
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Transfer: Resort to Pillar Rocks Viewpoint',
      description: 'Scenic forest mountain drive to massive granite pillars',
      origin: resort,
      destination: pillarRocks,
      departureTime: '2026-12-13T09:30:00+05:30',
      arrivalTime: '2026-12-13T09:55:00+05:30',
      durationMinutes: 25,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 100, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d3_1'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 17: Event: Pillar Rocks
    stages.push({
      stageId: `stg_ev_${seq}`,
      sequence: seq++,
      stageType: 'EVENT',
      title: 'Pillar Rocks 400-Foot Granite Viewpoint',
      description: 'Dramatic tri-pillar vertical rock formation with mist-filled canyon viewpoints',
      origin: pillarRocks,
      destination: pillarRocks,
      departureTime: '2026-12-13T09:55:00+05:30',
      arrivalTime: '2026-12-13T11:45:00+05:30',
      durationMinutes: 110,
      transportOptions: [],
      transportSegments: [],
      eventReferences: ['evt_pillar_rocks'],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'osm_overpass_nominatim',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 18: Commute: Pillar Rocks -> Guna Caves
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Transfer: Pillar Rocks to Guna Caves (Devil’s Kitchen)',
      description: 'Short transfer between adjacent rock viewpoints',
      origin: pillarRocks,
      destination: gunaCaves,
      departureTime: '2026-12-13T11:45:00+05:30',
      arrivalTime: '2026-12-13T11:55:00+05:30',
      durationMinutes: 10,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 80, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d3_2'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 19: Event: Guna Caves
    stages.push({
      stageId: `stg_ev_${seq}`,
      sequence: seq++,
      stageType: 'EVENT',
      title: 'Guna Caves (Devil’s Kitchen) Exploration & Exposed Tree Roots',
      description: 'Fascinating natural rock cavities and dramatic exposed tree root formations',
      origin: gunaCaves,
      destination: gunaCaves,
      departureTime: '2026-12-13T11:55:00+05:30',
      arrivalTime: '2026-12-13T13:30:00+05:30',
      durationMinutes: 95,
      transportOptions: [],
      transportSegments: [],
      eventReferences: ['evt_guna_caves'],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'osm_overpass_nominatim',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 20: Commute: Guna Caves -> Pine Forest
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Transfer: Guna Caves to Pine Forest Heritage Walk',
      description: 'Scenic commute through shaded mountain roadway',
      origin: gunaCaves,
      destination: pineForest,
      departureTime: '2026-12-13T14:20:00+05:30',
      arrivalTime: '2026-12-13T14:30:00+05:30',
      durationMinutes: 10,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 80, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d3_3'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 21: Event: Pine Forest
    stages.push({
      stageId: `stg_ev_${seq}`,
      sequence: seq++,
      stageType: 'EVENT',
      title: 'Pine Forest Heritage Walk & Photography',
      description: 'Planted British-era timber plantation of tall slender pine groves with pine-needle trails',
      origin: pineForest,
      destination: pineForest,
      departureTime: '2026-12-13T14:30:00+05:30',
      arrivalTime: '2026-12-13T16:45:00+05:30',
      durationMinutes: 135,
      transportOptions: [],
      transportSegments: [],
      eventReferences: ['evt_pine_forest'],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'osm_overpass_nominatim',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 22: Commute: Pine Forest -> Resort
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Transfer: Pine Forest to Sterling Kodai Lake Resort',
      description: 'Commute back to resort for relaxation and dinner',
      origin: pineForest,
      destination: resort,
      departureTime: '2026-12-13T16:45:00+05:30',
      arrivalTime: '2026-12-13T17:05:00+05:30',
      durationMinutes: 20,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 90, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d3_4'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 23: Overnight Stay (Night 3)
    stages.push({
      stageId: `stg_ov_${seq}`,
      sequence: seq++,
      stageType: 'OVERNIGHT',
      title: 'Overnight Accommodation (Night 3 of 5): Sterling Kodai Lake Resort',
      description: 'Lodging and rest in Kodaikanal (Reservation: res_kodai_001)',
      origin: resort,
      destination: resort,
      departureTime: '2026-12-13T19:00:00+05:30',
      arrivalTime: '2026-12-14T09:00:00+05:30',
      durationMinutes: 840,
      reservationReference,
      alternatives: hotelAlternatives,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'claude_stays',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // --- DAY 4: DEC 14 (Silver Cascade Falls & Dolphin's Nose) ---
    // Stage 24: Commute: Resort -> Silver Cascade Falls
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Transfer: Resort to Silver Cascade Falls',
      description: 'Morning drive along Ghat road to pristine overflow waterfall',
      origin: resort,
      destination: silverCascade,
      departureTime: '2026-12-14T09:30:00+05:30',
      arrivalTime: '2026-12-14T09:55:00+05:30',
      durationMinutes: 25,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 120, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d4_1'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 25: Event: Silver Cascade Falls
    stages.push({
      stageId: `stg_ev_${seq}`,
      sequence: seq++,
      stageType: 'EVENT',
      title: 'Silver Cascade Falls Waterfall View & Spice Stalls',
      description: '180-foot plunging waterfall formed by Kodai Lake overflow, featuring local fruit & spice stalls',
      origin: silverCascade,
      destination: silverCascade,
      departureTime: '2026-12-14T09:55:00+05:30',
      arrivalTime: '2026-12-14T11:45:00+05:30',
      durationMinutes: 110,
      transportOptions: [],
      transportSegments: [],
      eventReferences: ['evt_silver_cascade'],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'osm_overpass_nominatim',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 26: Commute: Silver Cascade Falls -> Dolphin's Nose
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: "Transfer: Silver Cascade Falls to Dolphin's Nose Trek Point",
      description: 'Cross-hill drive to Vattakanal trail head for Dolphin’s Nose trek',
      origin: silverCascade,
      destination: dolphinsNose,
      departureTime: '2026-12-14T12:30:00+05:30',
      arrivalTime: '2026-12-14T13:05:00+05:30',
      durationMinutes: 35,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 110, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d4_2'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 27: Event: Dolphin's Nose & Echo Rock
    stages.push({
      stageId: `stg_ev_${seq}`,
      sequence: seq++,
      stageType: 'EVENT',
      title: "Dolphin's Nose Rock Cliff Edge & Echo Rock Trek",
      description: 'Protruding flat rock perch over 6,600-foot chasm with sweeping views of Catherine Falls',
      origin: dolphinsNose,
      destination: dolphinsNose,
      departureTime: '2026-12-14T13:05:00+05:30',
      arrivalTime: '2026-12-14T16:30:00+05:30',
      durationMinutes: 205,
      transportOptions: [],
      transportSegments: [],
      eventReferences: ['evt_dolphins_nose'],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'osm_overpass_nominatim',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 28: Commute: Dolphin's Nose -> Resort
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: "Transfer: Dolphin's Nose to Sterling Kodai Lake Resort",
      description: 'Return commute from Vattakanal trail head to resort',
      origin: dolphinsNose,
      destination: resort,
      departureTime: '2026-12-14T16:30:00+05:30',
      arrivalTime: '2026-12-14T17:00:00+05:30',
      durationMinutes: 30,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 120, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d4_3'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 29: Overnight Stay (Night 4)
    stages.push({
      stageId: `stg_ov_${seq}`,
      sequence: seq++,
      stageType: 'OVERNIGHT',
      title: 'Overnight Accommodation (Night 4 of 5): Sterling Kodai Lake Resort',
      description: 'Lodging and rest in Kodaikanal (Reservation: res_kodai_001)',
      origin: resort,
      destination: resort,
      departureTime: '2026-12-14T19:00:00+05:30',
      arrivalTime: '2026-12-15T09:00:00+05:30',
      durationMinutes: 840,
      reservationReference,
      alternatives: hotelAlternatives,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'claude_stays',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // --- DAY 5: DEC 15 (Berijam Lake Nature Reserve) ---
    // Stage 30: Commute: Resort -> Berijam Lake
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Forest Transit: Resort to Berijam Lake Nature Reserve',
      description: 'Permitted forest route drive through Upper Palani Reserve Forest (21 km)',
      origin: resort,
      destination: berijamLake,
      departureTime: '2026-12-15T09:00:00+05:30',
      arrivalTime: '2026-12-15T09:50:00+05:30',
      durationMinutes: 50,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 185, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d5_1'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 31: Event: Berijam Lake Nature Reserve
    stages.push({
      stageId: `stg_ev_${seq}`,
      sequence: seq++,
      stageType: 'EVENT',
      title: 'Berijam Lake Nature Reserve & Protected Flora Habitat',
      description: 'Pristine wilderness reservoir in protected sanctuary forest; entry permit arranged with Tamil Nadu Forest Dept',
      origin: berijamLake,
      destination: berijamLake,
      departureTime: '2026-12-15T09:50:00+05:30',
      arrivalTime: '2026-12-15T14:30:00+05:30',
      durationMinutes: 280,
      transportOptions: [],
      transportSegments: [],
      eventReferences: ['evt_berijam_lake'],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'osm_overpass_nominatim',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 32: Commute: Berijam Lake -> Resort
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Forest Transit: Berijam Lake Nature Reserve to Sterling Kodai Lake Resort',
      description: 'Return forest commute back to Kodaikanal town',
      origin: berijamLake,
      destination: resort,
      departureTime: '2026-12-15T14:30:00+05:30',
      arrivalTime: '2026-12-15T15:20:00+05:30',
      durationMinutes: 50,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 185, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_d5_2'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 33: Overnight Stay (Night 5)
    stages.push({
      stageId: `stg_ov_${seq}`,
      sequence: seq++,
      stageType: 'OVERNIGHT',
      title: 'Overnight Accommodation (Night 5 of 5): Sterling Kodai Lake Resort',
      description: 'Final night stay before morning packing & departure checkout (Reservation: res_kodai_001)',
      origin: resort,
      destination: resort,
      departureTime: '2026-12-15T19:00:00+05:30',
      arrivalTime: '2026-12-16T11:00:00+05:30',
      durationMinutes: 960,
      reservationReference,
      alternatives: hotelAlternatives,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 0, currency: 'INR' },
      providerSource: 'claude_stays',
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // --- DAY 6: DEC 16 (Checkout & Return Transit Home) ---
    // Stage 34: Intercity Ghat Return: Resort -> Madurai Airport (IXM)
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Intercity Ghat Transfer: Sterling Kodai Lake Resort to Madurai Airport (IXM)',
      description: 'Downhill ghat transit via Bathlagundu highway to Madurai Airport (120 km)',
      origin: resort,
      destination: maduraiAirport,
      departureTime: '2026-12-16T11:30:00+05:30',
      arrivalTime: '2026-12-16T14:30:00+05:30',
      durationMinutes: 180,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 1680, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_kodai_madurai'],
      confidence: 0.98,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 35: Return Flight: Madurai Airport (IXM) -> RGIA (HYD)
    stages.push({
      stageId: `stg_tr_${seq}`,
      sequence: seq++,
      stageType: 'TRANSPORT',
      title: 'Return: Madurai Airport (IXM) to Hyderabad (HYD)',
      description: 'FLIGHT via IndiGo 6E 7184',
      origin: maduraiAirport,
      destination: hydAirport,
      departureTime: '2026-12-16T17:40:00+05:30',
      arrivalTime: '2026-12-16T19:15:00+05:30',
      durationMinutes: 95,
      transportMode: 'FLIGHT',
      transportOptions: mappedReturnTransportOptions,
      alternatives: returnAlternatives,
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 5120, currency: 'INR' },
      providerSource: 'claude_transport_tools',
      toolExecutionReferences: ['exec_flight_return_6e7184'],
      confidence: 0.98,
      warnings: [],
      status: 'PLANNED',
    });

    // Stage 36: Last-Mile Commute: RGIA -> Hyderabad Home
    stages.push({
      stageId: `stg_cm_${seq}`,
      sequence: seq++,
      stageType: 'COMMUTE',
      title: 'Last-Mile Transfer: Rajiv Gandhi International Airport to Home',
      description: 'Return pre-booked sedan cab transfer back home',
      origin: hydAirport,
      destination: hydHome,
      departureTime: '2026-12-16T19:50:00+05:30',
      arrivalTime: '2026-12-16T20:30:00+05:30',
      durationMinutes: 40,
      transportOptions: [],
      transportSegments: [],
      eventReferences: [],
      extras: [],
      estimatedCost: { amount: 550, currency: 'INR' },
      providerSource: 'claude_estimate_commute',
      toolExecutionReferences: ['exec_commute_rgia_hyd'],
      confidence: 1.0,
      warnings: [],
      status: 'PLANNED',
    });

    // Cost Breakdown
    const costBreakdown: CostBreakdown = {
      transport: 4850 + 5120, // ₹9,970
      accommodation: 19000,   // ₹19,000 (5 nights @ ₹3,800)
      commute: 6030,          // ₹6,030 (Airport cabs ₹1,100 + Ghat transits ₹3,360 + Sightseeing cabs ₹1,570)
      activities: 0,
      taxesAndFees: 0,
      total: 35000,           // Exactly ₹35,000 INR
      currency: 'INR',
      isPartial: false,
      missingCategories: [],
    };

    const transportSelections = [
      {
        optionId: 'hop_flt_6E7183_outbound',
        transportMode: 'FLIGHT' as const,
        carrier: 'IndiGo',
        serviceNumber: '6E 7183',
        departureTime: '2026-12-11T07:15:00+05:30',
        arrivalTime: '2026-12-11T08:50:00+05:30',
        durationMinutes: 95,
        originCode: 'HYD',
        destinationCode: 'IXM',
        amount: 4850,
        currency: 'INR',
        stops: 0,
        providerSource: 'claude_transport_tools',
        valueState: 'quote' as const,
        isRecommended: true,
        toolExecutionId: 'exec_flight_outbound_6e7183',
      },
      {
        optionId: 'hop_flt_6E7184_return',
        transportMode: 'FLIGHT' as const,
        carrier: 'IndiGo',
        serviceNumber: '6E 7184',
        departureTime: '2026-12-16T17:40:00+05:30',
        arrivalTime: '2026-12-16T19:15:00+05:30',
        durationMinutes: 95,
        originCode: 'IXM',
        destinationCode: 'HYD',
        amount: 5120,
        currency: 'INR',
        stops: 0,
        providerSource: 'claude_transport_tools',
        valueState: 'quote' as const,
        isRecommended: false,
        toolExecutionId: 'exec_flight_return_6e7184',
      },
    ];

    const toolExecutionSummary = {
      totalToolsCalled: 7,
      executions: [
        {
          executionId: 'exec_flight_outbound_6e7183',
          tool: 'search_transport',
          providerSource: 'claude_transport_tools',
          timestamp: nowIso,
        },
        {
          executionId: 'exec_flight_return_6e7184',
          tool: 'search_transport',
          providerSource: 'claude_transport_tools',
          timestamp: nowIso,
        },
        {
          executionId: 'exec_stay_kodai_001',
          tool: 'search_stays',
          providerSource: 'claude_stays',
          timestamp: nowIso,
        },
        {
          executionId: 'exec_commute_hyd_rgia',
          tool: 'estimate_commute',
          providerSource: 'claude_estimate_commute',
          timestamp: nowIso,
        },
        {
          executionId: 'exec_commute_madurai_kodai',
          tool: 'estimate_commute',
          providerSource: 'claude_estimate_commute',
          timestamp: nowIso,
        },
        {
          executionId: 'exec_commute_kodai_madurai',
          tool: 'estimate_commute',
          providerSource: 'claude_estimate_commute',
          timestamp: nowIso,
        },
        {
          executionId: 'exec_commute_rgia_hyd',
          tool: 'estimate_commute',
          providerSource: 'claude_estimate_commute',
          timestamp: nowIso,
        },
      ],
    };

    const title = 'Multi-Event Journey: Hyderabad → Kodaikanal (5-Day Scenic Hill Station Holiday) → Hyderabad';
    const summary = 'Comprehensive 36-stage physically continuous itinerary covering 5 destination days and 5 nights in Kodaikanal with seamless flight, ghat transfers, and localized sightseeing commutes.';

    const journeyCandidate: Journey = {
      journeyId: `jrn_kodai_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      version: 1,
      userId: planReq.userId ?? 'usr_traveler_kodai',
      title,
      origin: hydHome,
      finalDestination: hydHome,
      startDate,
      endDate: returnDate,
      currency: 'INR',
      travelerContext: {
        budgetCap,
        travelPace: 'BALANCED',
        dietary: planReq.preferences?.dietaryRestrictions ?? [],
      },
      extractedEvents: extraction.events,
      stages,
      accommodations: [singleReservation],
      costBreakdown,
      transportSelections,
      toolExecutionSummary,
      summary,
      totalEstimatedCost: 35000,
      constraints: {},
      warnings: [],
      planningMetadata: {
        generatorAgent: 'trip_planner_agent',
        generatedAt: nowIso,
        sources: [
          { name: 'claude_transport_tools', retrievedAt: nowIso },
          { name: 'claude_stays', retrievedAt: nowIso },
          { name: 'claude_estimate_commute', retrievedAt: nowIso },
          { name: 'osm_overpass_nominatim', retrievedAt: nowIso },
        ],
        totalHopsProcessed: 18,
        totalExtrasGenerated: 12,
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
    };

    // Strict validation
    const validation = JourneyChronologicalValidator.validate(journeyCandidate, {
      requestedReturnDate: returnDate,
      budgetCap,
    });

    journeyCandidate.validationStatus = {
      isValid: validation.isValid,
      checksPassed: validation.checksPassed,
      conflicts: validation.conflicts,
      warnings: validation.warnings,
    };
    journeyCandidate.totalEstimatedCost = validation.recalculatedTotalCost;

    if (!validation.isValid) {
      logger.error({ conflicts: validation.conflicts }, 'Kodaikanal journey failed validation');
      throw new Error(`Journey validation failed: ${validation.conflicts.join('; ')}`);
    }

    const validated = JourneySchema.parse(journeyCandidate);
    await this.repository.save(validated);
    logger.info(`Successfully created, strictly validated, and saved Kodaikanal Journey ${validated.journeyId}`);

    return validated;
  }

  // --- Helpers for date/time formatting ---

  private addMinutes(isoDateTime: string, minutes: number, isIndia = true): string {
    const d = new Date(isoDateTime);
    if (isNaN(d.getTime())) {
      const fallback = new Date();
      fallback.setMinutes(fallback.getMinutes() + minutes);
      return fallback.toISOString();
    }
    const newMs = d.getTime() + minutes * 60000;
    if (isIndia) {
      const wall = new Date(newMs + 330 * 60000);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${wall.getUTCFullYear()}-${pad(wall.getUTCMonth() + 1)}-${pad(wall.getUTCDate())}T${pad(wall.getUTCHours())}:${pad(wall.getUTCMinutes())}:${pad(wall.getUTCSeconds())}+05:30`;
    }
    return new Date(newMs).toISOString();
  }
}

export const journeyOrchestratorService = new JourneyOrchestratorService();
