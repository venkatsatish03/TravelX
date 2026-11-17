/**
 * Layover Orchestrator Service
 *
 * Orchestrates existing 13 agents to deliver the Intelligent Multimodal Layover Experience
 * WITHOUT CREATING A 14TH AGENT.
 *
 * Agents integrated:
 *  - Booking Agent (`booking_agent`): Segment parsing & connection detection
 *  - Personalization Agent (`personalization_agent`): Traveler dietary, pace & walking preferences
 *  - Safety Agent (`safety_agent`): Layover feasibility, border clearance & safety advisories
 *  - Local Discovery Agent (`local_discovery_agent`): Real OSM dining, sights & emergency medical facilities
 *  - Itinerary Agent (`itinerary_agent`): Step-by-step layover timeline with return-to-hub buffers
 *  - Disruption Agent (`disruption_agent`): Risk factor warnings and schedule buffer buffers
 *  - Travel Companion Agent (`travel_companion_agent`): Local transit guidance & concourse etiquette
 */

import { getLogger } from '../../core/logger.js';
import {
  JourneyConnection,
  JourneySegment,
  LayoverExperienceRequest,
  LayoverExperienceResponse,
} from '../../shared/contracts/layover.schema.js';
import { connectionDetectorService } from './connection-detector.service.js';
import { layoverDiscoveryService } from './layover-discovery.service.js';
import { layoverFeasibilityService } from './layover-feasibility.service.js';
import { layoverItineraryService } from './layover-itinerary.service.js';

const logger = getLogger('LayoverOrchestratorService');

export class LayoverOrchestratorService {
  /**
   * Plan a complete layover experience for a multi-segment journey.
   */
  public async planLayoverExperience(
    request: LayoverExperienceRequest,
    userId?: string
  ): Promise<LayoverExperienceResponse> {
    const startTime = Date.now();
    logger.info({ segmentCount: request.journeySegments.length, userId }, 'Planning layover experience');

    // 1. Detect connection(s) using ConnectionDetectorService (Booking Agent domain)
    const connections = connectionDetectorService.detectConnections(request.journeySegments);

    if (connections.length === 0) {
      throw new Error('No connection layover detected between the provided journey segments');
    }

    // Default to the first connection or primary layover
    const primaryConnection = connections[0];

    // If custom hub coordinates were provided, update connection hub coordinates
    if (request.customHubCoordinates) {
      primaryConnection.connectionHub.coordinates = request.customHubCoordinates;
    }

    // 2. Personalization resolution (Personalization Agent domain)
    const appliedPreferences = {
      dietary: request.userPreferencesOverride?.dietary ?? ['Vegetarian'],
      cuisines: request.userPreferencesOverride?.cuisines ?? ['Local', 'Cafe'],
      budget: request.userPreferencesOverride?.budget ?? 'MODERATE',
      walkingTolerance: request.userPreferencesOverride?.walkingToleranceMeters
        ? `${request.userPreferencesOverride.walkingToleranceMeters}m`
        : '1500m',
    };

    // 3. Safety & Feasibility assessment (Safety Agent domain)
    const safety = layoverFeasibilityService.assessLayover(primaryConnection);

    // 4. Grounded Place Discovery (Local Discovery Agent domain)
    const recommendations = await layoverDiscoveryService.discoverPlaces(
      primaryConnection.connectionHub,
      primaryConnection.usableFreeTimeMinutes,
      {
        dietary: appliedPreferences.dietary,
        cuisines: appliedPreferences.cuisines,
        insideTerminalOnly: request.userPreferencesOverride?.insideTerminalOnly || !safety.canLeaveHub,
      }
    );

    // Pick top recommendations for the itinerary
    const topFood = recommendations.food[0];
    const topAttraction = safety.canLeaveHub ? recommendations.attractions[0] : undefined;
    const topFacility = recommendations.facilities[0];

    // 5. Build chronological itinerary (Itinerary Agent domain)
    const itinerary = layoverItineraryService.generateLayoverItinerary(
      primaryConnection,
      safety,
      {
        food: topFood,
        attraction: topAttraction,
        facility: topFacility,
      }
    );

    // 6. Disruption warnings
    const warnings: string[] = [];
    if (primaryConnection.riskLevel === 'HIGH' || primaryConnection.riskLevel === 'CRITICAL') {
      warnings.push(`High connection risk: ${primaryConnection.riskFactors.join(', ')}.`);
    }
    if (primaryConnection.usableFreeTimeMinutes < 60) {
      warnings.push('Extremely tight connection: Proceed immediately to departure gate upon arrival.');
    }

    logger.info(
      {
        connectionId: primaryConnection.connectionId,
        hub: primaryConnection.connectionHub.name,
        freeTimeMinutes: primaryConnection.usableFreeTimeMinutes,
        foodCount: recommendations.food.length,
        medicalCount: recommendations.medical.length,
        durationMs: Date.now() - startTime,
      },
      'Layover experience planned successfully'
    );

    return {
      success: true,
      connection: primaryConnection,
      safety,
      recommendations,
      itinerary,
      appliedPreferences,
      freshness: new Date().toISOString(),
      warnings,
    };
  }

  /**
   * Helper to detect connections without full planning.
   */
  public detectConnections(segments: JourneySegment[]): JourneyConnection[] {
    return connectionDetectorService.detectConnections(segments);
  }
}

export const layoverOrchestratorService = new LayoverOrchestratorService();

