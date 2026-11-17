/**
 * Layover Itinerary Service
 *
 * Itinerary Agent extension that generates a strict chronological layover schedule
 * tailored to usable free time, feasibility status, and chosen places.
 *
 * Ensures:
 *  - Explicit arrival deboarding and terminal buffers
 *  - Strict return-to-hub deadline (returnToHubBy)
 *  - Boarding lead times to prevent missed onward departures
 */

import { getLogger } from '../../core/logger.js';
import {
  JourneyConnection,
  LayoverFeasibilityStatus,
  LayoverItinerary,
  LayoverItineraryItem,
  LayoverSafetyAssessment,
  NearbyPlace,
} from '../../shared/contracts/layover.schema.js';

const logger = getLogger('LayoverItineraryService');

export class LayoverItineraryService {
  /**
   * Helper to format Date to HH:mm string.
   */
  private formatHHmm(date: Date): string {
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    return `${hours}:${minutes}`;
  }

  /**
   * Helper to add minutes to a Date.
   */
  private addMinutes(date: Date, minutes: number): Date {
    return new Date(date.getTime() + minutes * 60000);
  }

  /**
   * Build chronological layover schedule.
   */
  public generateLayoverItinerary(
    connection: JourneyConnection,
    safety: LayoverSafetyAssessment,
    selectedPlaces?: {
      food?: NearbyPlace;
      attraction?: NearbyPlace;
      facility?: NearbyPlace;
    }
  ): LayoverItinerary {
    const arrivalTime = new Date(connection.previousSegment.arrivalTime);
    const departureTime = new Date(connection.nextSegment.departureTime);
    const items: LayoverItineraryItem[] = [];

    let currentCursor = new Date(arrivalTime.getTime());

    // 1. Arrival Procedures
    const arrivalBuffer =
      connection.buffers.transferBufferMinutes +
      connection.buffers.immigrationBufferMinutes +
      connection.buffers.baggageBufferMinutes;

    const arrivalEnd = this.addMinutes(currentCursor, Math.max(20, arrivalBuffer));
    items.push({
      startTime: this.formatHHmm(currentCursor),
      endTime: this.formatHHmm(arrivalEnd),
      title: 'Arrival, Deboarding & Concourse Transfer',
      description: connection.isInternational
        ? 'Deboard transport, clear arrival transit security/immigration, and enter the main concourse.'
        : 'Deboard transport and navigate to the central departure concourse.',
      location: connection.connectionHub.name,
      itemType: 'ARRIVAL_PROCEDURES',
      isOptional: false,
    });
    currentCursor = arrivalEnd;

    // Calculate mandatory return deadline: departureTime minus reEntryBuffer
    const returnToHubDate = new Date(
      departureTime.getTime() - safety.reEntryBufferMinutes * 60000
    );
    const returnToHubBy = this.formatHHmm(returnToHubDate);

    // 2. Main Middle Segments based on safety status
    if (safety.status === 'DO_NOT_LEAVE_HUB' || safety.status === 'STAY_NEAR_HUB') {
      // In-hub relaxation and dining
      const loungeEnd = this.addMinutes(
        currentCursor,
        Math.max(30, Math.floor(connection.usableFreeTimeMinutes * 0.5))
      );
      items.push({
        startTime: this.formatHHmm(currentCursor),
        endTime: this.formatHHmm(loungeEnd),
        title: selectedPlaces?.facility?.name || 'Hub Lounge & Charging Rest Stop',
        description:
          'Relax in the terminal lounge, recharge electronics, or utilize shower facilities.',
        location: connection.connectionHub.name,
        itemType: 'HUB_RELAXATION',
        placeId: selectedPlaces?.facility?.placeId,
        isOptional: false,
      });
      currentCursor = loungeEnd;

      if (currentCursor < returnToHubDate) {
        items.push({
          startTime: this.formatHHmm(currentCursor),
          endTime: this.formatHHmm(returnToHubDate),
          title: selectedPlaces?.food?.name || 'Concourse Dining & Refreshments',
          description: selectedPlaces?.food
            ? `Enjoy meal at ${selectedPlaces.food.name} (${selectedPlaces.food.cuisine || 'Dining'}).`
            : 'Explore terminal dining choices and pick up travel snacks.',
          location: connection.connectionHub.name,
          itemType: 'FOOD',
          placeId: selectedPlaces?.food?.placeId,
          isOptional: true,
        });
        currentCursor = returnToHubDate;
      }
    } else {
      // Excursion allowed (SAFE_TO_EXPLORE or CAUTION)
      if (selectedPlaces?.attraction) {
        const transitOutMinutes = selectedPlaces.attraction.location.travelTimeMinutes;
        const transitOutEnd = this.addMinutes(currentCursor, transitOutMinutes);

        items.push({
          startTime: this.formatHHmm(currentCursor),
          endTime: this.formatHHmm(transitOutEnd),
          title: `Transit to ${selectedPlaces.attraction.name}`,
          description: `Take ${selectedPlaces.attraction.location.transitMode.toLowerCase()} (~${transitOutMinutes} min, ${Math.round(selectedPlaces.attraction.location.distanceMeters / 1000)} km).`,
          location: selectedPlaces.attraction.location.address,
          itemType: 'ACTIVITY',
          placeId: selectedPlaces.attraction.placeId,
          isOptional: false,
        });
        currentCursor = transitOutEnd;

        const visitMinutes = Math.min(
          selectedPlaces.attraction.visitDurationMinutes,
          Math.max(30, Math.floor(connection.usableFreeTimeMinutes * 0.45))
        );
        const visitEnd = this.addMinutes(currentCursor, visitMinutes);
        items.push({
          startTime: this.formatHHmm(currentCursor),
          endTime: this.formatHHmm(visitEnd),
          title: `Visit ${selectedPlaces.attraction.name}`,
          description: `Explore ${selectedPlaces.attraction.subcategory}. Grounded sight near ${connection.connectionHub.city}.`,
          location: selectedPlaces.attraction.name,
          itemType: 'ACTIVITY',
          placeId: selectedPlaces.attraction.placeId,
          isOptional: false,
        });
        currentCursor = visitEnd;
      }

      // Meal Stop
      if (selectedPlaces?.food && currentCursor < returnToHubDate) {
        const mealMinutes = Math.min(
          45,
          Math.floor((returnToHubDate.getTime() - currentCursor.getTime()) / 60000 - 30)
        );
        if (mealMinutes >= 25) {
          const mealEnd = this.addMinutes(currentCursor, mealMinutes);
          items.push({
            startTime: this.formatHHmm(currentCursor),
            endTime: this.formatHHmm(mealEnd),
            title: `Meal at ${selectedPlaces.food.name}`,
            description: `Authentic meal: ${selectedPlaces.food.cuisine || 'Local food'} (${(selectedPlaces.food.dietarySuitability || []).join(', ')}).`,
            location: selectedPlaces.food.location.address,
            itemType: 'FOOD',
            placeId: selectedPlaces.food.placeId,
            isOptional: true,
          });
          currentCursor = mealEnd;
        }
      }

      // Return Transit
      const returnTransitMinutes = selectedPlaces?.attraction?.returnTravelMinutes || 25;
      const returnTransitStart = new Date(
        returnToHubDate.getTime() - returnTransitMinutes * 60000
      );
      if (returnTransitStart > currentCursor) {
        currentCursor = returnTransitStart;
      }
      items.push({
        startTime: this.formatHHmm(currentCursor),
        endTime: returnToHubBy,
        title: `Return Transit to ${connection.connectionHub.name}`,
        description: `Direct return trip to ${connection.connectionHub.name}. Must arrive at terminal entrance no later than ${returnToHubBy}.`,
        location: connection.connectionHub.name,
        itemType: 'RETURN_TRANSIT',
        isOptional: false,
      });
      currentCursor = returnToHubDate;
    }

    // 3. Departure Procedures
    items.push({
      startTime: returnToHubBy,
      endTime: this.formatHHmm(departureTime),
      title: 'Security Clearance & Gate Boarding',
      description: `Clear security checkpoint, navigate to departure gate/platform (${connection.connectionHub.departureTerminalOrPlatform || 'Main Concourse'}), and board before gate closure.`,
      location: connection.connectionHub.name,
      itemType: 'DEPARTURE_PROCEDURES',
      isOptional: false,
    });

    const disclaimer =
      'Schedule times are estimates based on standard security queues and transit conditions. Always monitor live airport/station departure displays for gate changes and boarding announcements.';

    return {
      connectionId: connection.connectionId,
      hubName: connection.connectionHub.name,
      totalLayoverMinutes: connection.scheduledLayoverMinutes,
      usableFreeTimeMinutes: connection.usableFreeTimeMinutes,
      safetyStatus: safety.status,
      items,
      returnToHubBy,
      disclaimer,
    };
  }
}

export const layoverItineraryService = new LayoverItineraryService();

