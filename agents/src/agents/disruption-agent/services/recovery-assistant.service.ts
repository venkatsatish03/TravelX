/**
 * Disruption Recovery Assistant Service.
 * Formulates multi-step recovery strategies, alternative routes, and impact mitigation.
 */

import { getLogger } from '../../../core/logger.js';
import { geminiClient, GeminiClient } from '../../../integrations/gemini/client.js';
import { groqClient, GroqClient } from '../../../integrations/groq/index.js';
import { DISRUPTION_SYSTEM_PROMPT } from '../prompts.js';
import { AlternativeOption, DisruptionRecoveryPlan, Itinerary } from '../types.js';
import { alternativeRouteService, AlternativeRouteService } from './alternative-route.service.js';
import { itineraryImpactService, ItineraryImpactService } from './itinerary-impact.service.js';

const logger = getLogger('RecoveryAssistantService');

export class RecoveryAssistantService {
  constructor(
    private readonly impactService: ItineraryImpactService = itineraryImpactService,
    private readonly routeService: AlternativeRouteService = alternativeRouteService,
    private readonly groq: GroqClient = groqClient,
    private readonly gemini: GeminiClient = geminiClient,
  ) {}

  async createRecoveryPlan(params: {
    itinerary?: Itinerary;
    disruptedSegmentId?: string;
    userLocation?: string;
    userGoal: string;
    authorizeBooking?: boolean;
    userId?: string;
  }): Promise<DisruptionRecoveryPlan> {
    const recoveryId = `REC-${Date.now()}`;
    const userLocation = params.userLocation ?? 'Tokyo';
    const destination = 'Osaka';

    // 1. Analyze itinerary if provided
    let impactSummary = 'General transit interruption affecting forward journey.';
    if (params.itinerary) {
      const knownDelays: Record<string, { delayMinutes: number; isCancelled: boolean }> = {};
      if (params.disruptedSegmentId) {
        knownDelays[params.disruptedSegmentId] = { delayMinutes: 120, isCancelled: true };
      }
      const impact = await this.impactService.analyzeItinerary(params.itinerary, knownDelays);
      if (impact.cascadeConsequences.length > 0) {
        impactSummary = impact.cascadeConsequences.join(' ');
      }
    }

    // 2. Retrieve alternatives
    const altResult = await this.routeService.findAlternatives({
      origin: userLocation,
      destination,
      departureAfter: new Date().toISOString(),
      urgency: 'critical',
    });
    const options: AlternativeOption[] = altResult.alternatives;

    // 3. AI explanation with Groq (Primary) / Gemini (Fallback) and deterministic fallback
    let consequencesExplanation =
      `Your connecting transit to ${destination} is compromised. ` +
      `Recommended immediate action is taking high-speed rail or alternate carrier. ` +
      `Hotel and transfer dispatch must be notified of your revised ETA.`;

    const aiClient =
      this.groq.isConfigured() && !this.groq.isRateLimited()
        ? this.groq
        : this.gemini.isConfigured() && !this.gemini.isQuotaExhausted()
          ? this.gemini
          : null;

    if (aiClient) {
      try {
        const prompt =
          `User goal: "${params.userGoal}". ` +
          `Location: ${userLocation}. Destination: ${destination}. ` +
          `Disruption details: ${impactSummary}. ` +
          `Available alternatives count: ${options.length}. ` +
          `Please generate a concise 2-sentence recovery strategy for the traveler.`;
        consequencesExplanation = await aiClient.generateText(prompt, DISRUPTION_SYSTEM_PROMPT);
      } catch (err) {
        logger.debug(`AI recovery generation failed, using fallback: ${(err as Error).message}`);
      }
    }

    const steps = [
      {
        stepNumber: 1,
        action: 'Secure Carrier Endorsement / Refund',
        actor: 'traveler' as const,
        description:
          'Approach the operating carrier service desk or airline app to request rule 240 / involuntary reroute endorsement or full refund.',
      },
      {
        stepNumber: 2,
        action: 'Review and Confirm Preferred Alternative',
        actor: 'traveler' as const,
        description:
          'Select either the high-speed rail option (downtown arrival) or next available flight. Authorization required before booking.',
      },
      {
        stepNumber: 3,
        action: 'Notify Accommodation of Late Check-In',
        actor: 'agent' as const,
        description:
          'Dispatch automated late arrival notice to destination hotel to preserve reservation against no-show cancellation.',
      },
      {
        stepNumber: 4,
        action: 'Reschedule Ground Transfer',
        actor: 'agent' as const,
        description:
          'Update airport transfer pickup time to synchronize with revised arrival schedule.',
      },
    ];

    return {
      recoveryId,
      itineraryId: params.itinerary?.itineraryId,
      userId: params.userId,
      disruptionSummary: `Disruption reported: "${params.userGoal}". Impact: ${impactSummary}`,
      consequencesExplanation,
      recommendedOptions: options,
      steps,
      requiresUserApproval: true,
      authorizationGranted: Boolean(params.authorizeBooking),
    };
  }
}

export const recoveryAssistantService = new RecoveryAssistantService();
