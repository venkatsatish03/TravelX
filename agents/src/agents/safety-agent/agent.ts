import { AgentExecutionStatus, AgentName } from '../../config/constants.js';
import { getLogger } from '../../core/logger.js';
import { AbstractBaseAgent } from '../../orchestration/registry.js';
import { AgentResponse } from '../../orchestration/schemas.js';
import { TravelState } from '../../orchestration/state.js';
import { SafetyInput, SafetyInputSchema, SafetyOutputSchema } from './schemas.js';
import { destinationSafetyService } from './services/destination-safety.service.js';
import { SafetyAssessmentStatus } from './types.js';

const logger = getLogger('SafetyAgent');

export class SafetyAgent extends AbstractBaseAgent {
  readonly agentName = AgentName.SAFETY;
  readonly description =
    'Assesses destination safety, government travel advisories, emergency contacts, local scams, and tailored personal security precautions.';
  readonly supportedIntents = ['safety_inquiry', 'emergency_assistance', 'health_advisory'];
  readonly inputSchema = SafetyInputSchema;
  readonly outputSchema = SafetyOutputSchema;

  async execute(state: TravelState): Promise<AgentResponse> {
    const startTime = Date.now();
    logger.info(`Executing ${this.agentName} (Production Agent)`);

    try {
      const query = state.query || '';
      const userContext = (state.userContext as Record<string, unknown>) || {};
      const tripContext = (state.tripContext as Record<string, unknown>) || {};

      // 1. Resolve destination and traveler profile from state
      const destination =
        (tripContext.destination as string) ||
        (userContext.city as string) ||
        this.extractDestinationFromQuery(query) ||
        'Unknown';

      const travelerProfile: SafetyInput['travelerProfile'] = {
        travelerType:
          typeof userContext.travelerType === 'string' &&
          ['solo', 'family', 'group', 'senior', 'business'].includes(userContext.travelerType)
            ? (userContext.travelerType as 'solo' | 'family' | 'group' | 'senior' | 'business')
            : query.toLowerCase().includes('alone') || query.toLowerCase().includes('solo')
              ? 'solo'
              : undefined,
        hasChildren: Boolean(
          userContext.hasChildren ||
          query.toLowerCase().includes('children') ||
          query.toLowerCase().includes('family'),
        ),
        nationality: (userContext.nationality as string) || (userContext.country as string),
        plannedNightTravel:
          query.toLowerCase().includes('night') || query.toLowerCase().includes('tonight'),
        travelMode:
          typeof tripContext.transportType === 'string' &&
          ['public_transit', 'walking', 'rental_car', 'rideshare'].includes(
            tripContext.transportType,
          )
            ? (tripContext.transportType as
                'public_transit' | 'walking' | 'rental_car' | 'rideshare')
            : undefined,
      };

      const safetyInput = SafetyInputSchema.parse({
        destination,
        country: (tripContext.country as string) || undefined,
        city: (tripContext.city as string) || undefined,
        area:
          (tripContext.neighborhood as string) ||
          (tripContext.area as string) ||
          this.extractAreaFromQuery(query),
        checkAdvisories: true,
        timeOfDay: travelerProfile.plannedNightTravel ? 'night' : 'any',
        travelerProfile,
      });

      // 2. Execute full destination safety assessment
      const safetyOutput = await destinationSafetyService.assessDestination(
        safetyInput,
        state.userId,
      );

      // 3. Map status to AgentExecutionStatus
      let executionStatus: AgentExecutionStatus = AgentExecutionStatus.SUCCESS;
      if (safetyOutput.status === SafetyAssessmentStatus.ERROR) {
        executionStatus = AgentExecutionStatus.FAILURE;
      } else if (safetyOutput.status === SafetyAssessmentStatus.UNAVAILABLE) {
        executionStatus = AgentExecutionStatus.REQUIRES_ACTION;
      }

      // 4. Map confidence
      let confidence = 0.95;
      if (safetyOutput.overallRisk.confidence === 'medium') {
        confidence = 0.8;
      } else if (safetyOutput.overallRisk.confidence === 'low') {
        confidence = 0.6;
      }

      const elapsed = Date.now() - startTime;
      logger.info(
        `SafetyAgent execution finished in ${elapsed}ms with status '${executionStatus}' (Risk: ${safetyOutput.overallRisk.level})`,
      );

      return {
        agentName: this.agentName,
        status: executionStatus,
        result: safetyOutput,
        confidence,
        sources: safetyOutput.sources,
        retrievedAt: safetyOutput.lastCheckedAt,
        warnings: safetyOutput.limitations,
        requiresUserAction: executionStatus === AgentExecutionStatus.REQUIRES_ACTION,
        error: null,
      };
    } catch (err) {
      logger.error(`SafetyAgent unhandled failure: ${(err as Error).message}`);
      return {
        agentName: this.agentName,
        status: AgentExecutionStatus.FAILURE,
        result: null,
        confidence: 0.0,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: ['Safety assessment failed to process complete evidence.'],
        requiresUserAction: false,
        error: `Safety Agent error: ${(err as Error).message}`,
      };
    }
  }

  private extractDestinationFromQuery(query: string): string | null {
    const knownLocations = [
      'France',
      'Paris',
      'Japan',
      'Tokyo',
      'Kyoto',
      'United Kingdom',
      'London',
      'Spain',
      'Madrid',
      'Barcelona',
      'India',
      'Delhi',
      'Mumbai',
      'Germany',
      'Frankfurt',
      'Berlin',
      'Mexico',
      'Rome',
      'Italy',
    ];

    for (const loc of knownLocations) {
      if (new RegExp(`\\b${loc}\\b`, 'i').test(query)) {
        return loc;
      }
    }
    return null;
  }

  private extractAreaFromQuery(query: string): string | undefined {
    const knownAreas = ['Montmartre', 'Châtelet', 'Roppongi', 'Shinjuku', 'Gothic Quarter'];
    for (const area of knownAreas) {
      if (new RegExp(`\\b${area}\\b`, 'i').test(query)) {
        return area;
      }
    }
    return undefined;
  }
}
