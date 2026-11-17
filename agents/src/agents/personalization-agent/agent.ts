/**
 * Production Personalization Agent for JOURNEY AI Engine in TypeScript.
 * Manages traveler profile, preference provenance, consent, and context synthesis.
 */

import { AgentExecutionStatus, AgentName } from '../../config/constants.js';
import { getLogger } from '../../core/logger.js';
import { groqClient } from '../../integrations/groq/index.js';
import { AbstractBaseAgent } from '../../orchestration/registry.js';
import { AgentResponse } from '../../orchestration/schemas.js';
import { TravelState } from '../../orchestration/state.js';
import { CandidateItem } from './recommendation-types.js';
import { PersonalizationInputSchema, PersonalizationOutputSchema } from './schemas.js';
import { personalizationContextService } from './services/personalization-context.service.js';
import { recommendationRankingService } from './services/recommendation-ranking.service.js';
import { orchestrationPersonalizationService } from './services/orchestration-personalization.service.js';

const logger = getLogger('PersonalizationAgent');

export class PersonalizationAgent extends AbstractBaseAgent {
  readonly agentName = AgentName.PERSONALIZATION;
  readonly description =
    'Generates tailored recommendations, itinerary tweaks, and dining ideas honoring user profile preferences.';
  readonly supportedIntents = ['personalized_recommendation', 'preference_update'];
  readonly inputSchema = PersonalizationInputSchema;
  readonly outputSchema = PersonalizationOutputSchema;

  async execute(state: TravelState): Promise<AgentResponse> {
    const userId = state.userId || 'anonymous-traveler';
    const tripContext = (state.tripContext as Record<string, unknown>) || {};
    const query = state.query || '';

    logger.info({ userId, query }, 'Executing PersonalizationAgent workflow');

    try {
      // 1. Build structured PersonalizationContext respecting privacy and provenance
      const context = await orchestrationPersonalizationService.resolveContextForState(state);

      // 2. Identify active preferences applied
      const userPreferencesApplied: string[] = [];
      if (context.budget.max) {
        userPreferencesApplied.push(`Budget limit: ${context.budget.currency} ${context.budget.max}`);
      }
      if (context.accommodation.preferredTypes.length > 0) {
        userPreferencesApplied.push(
          `Accommodation types: ${context.accommodation.preferredTypes.join(', ')}`,
        );
      }
      if (context.transportation.preferredModes.length > 0) {
        userPreferencesApplied.push(
          `Transportation: ${context.transportation.preferredModes.join(', ')}`,
        );
      }
      if (context.travelStyle.length > 0) {
        userPreferencesApplied.push(`Travel style: ${context.travelStyle.join(', ')}`);
      }
      if (context.activityInterests.length > 0) {
        userPreferencesApplied.push(
          `Activity interests: ${context.activityInterests.join(', ')}`,
        );
      }
      if (context.dietaryAndAccessibility.dietaryRestrictions.length > 0) {
        userPreferencesApplied.push(
          `Dietary: ${context.dietaryAndAccessibility.dietaryRestrictions.join(', ')}`,
        );
      }

      // 3. Generate tailored insights using Groq (Groq-only, strictly NO Gemini fallback)
      const tailoredInsights: string[] = [];
      const warnings: string[] = [];

      if (!context.personalizationEnabled) {
        warnings.push('Personalization is currently disabled by traveler preference.');
      } else {
        // Attempt Groq summary if query or destination is present
        if (groqClient.isConfigured() && !groqClient.isRateLimited() && (query || tripContext.destination)) {
          try {
            const prompt = [
              'You are the JOURNEY Personalization Agent.',
              'Given the following traveler preferences, provide exactly 2 concise, practical bullet points tailored to them:',
              `- Travel style: ${context.travelStyle.join(', ')}`,
              `- Pace: ${context.tripPace}`,
              `- Budget: ${context.budget.currency} max ${context.budget.max || 'unspecified'} (${context.budget.flexibility})`,
              `- Interests: ${context.activityInterests.join(', ')}`,
              tripContext.destination ? `- Destination: ${String(tripContext.destination)}` : '',
              query ? `- Traveler query: "${query}"` : '',
              'Respond with ONLY 2 concise bullet points starting with "- ". Do not invent personal data.',
            ]
              .filter(Boolean)
              .join('\n');

            const groqRes = await groqClient.generateText(prompt);
            const bullets = groqRes
              .split('\n')
              .map(l => l.trim().replace(/^[-*•]\s*/, ''))
              .filter(l => l.length > 5);

            if (bullets.length > 0) {
              tailoredInsights.push(...bullets.slice(0, 2));
            }
          } catch (err) {
            logger.warn({ err: (err as Error).message }, 'Groq tailored insights generation fell back to deterministic rules');
          }
        }

        // Deterministic fallback insights
        if (tailoredInsights.length === 0) {
          if (context.tripPace === 'relaxed') {
            tailoredInsights.push(
              'A relaxed pace is preferred: scheduling ample downtime between key attractions is recommended.',
            );
          } else if (context.tripPace === 'packed') {
            tailoredInsights.push(
              'A packed pace is prioritized: grouping geographically contiguous sights maximizes daily coverage.',
            );
          } else {
            tailoredInsights.push(
              'A balanced itinerary combining major highlights with flexible exploration fits your profile.',
            );
          }

          if (context.activityInterests.length > 0) {
            tailoredInsights.push(
              `Recommendations will prioritize: ${context.activityInterests.slice(0, 3).join(', ')}.`,
            );
          }
        }
      }

      // 4. Recommendation Ranking if candidate options are provided in state
      let rankedRecommendations: unknown[] | undefined;
      const candidatesToRank =
        (tripContext.candidates as CandidateItem[]) ||
        (tripContext.candidatesToRank as CandidateItem[]) ||
        ((state.userContext as Record<string, unknown>)?.candidates as CandidateItem[]);

      if (Array.isArray(candidatesToRank) && candidatesToRank.length > 0) {
        rankedRecommendations = await recommendationRankingService.rankCandidates(
          userId,
          candidatesToRank,
          tripContext,
        );
      }

      const confidence =
        context.confidenceLevel === 'high'
          ? 0.95
          : context.confidenceLevel === 'moderate'
            ? 0.75
            : context.confidenceLevel === 'low'
              ? 0.55
              : 0.3;

      const sources = [
        'personalization_agent:traveler_profile_repository',
        'personalization_agent:preference_engine',
      ];
      if (rankedRecommendations && rankedRecommendations.length > 0) {
        sources.push('personalization_agent:recommendation_ranking_engine');
      }

      return {
        agentName: this.agentName,
        status: AgentExecutionStatus.SUCCESS,
        result: {
          context,
          tailoredInsights,
          userPreferencesApplied,
          warnings,
          ...(rankedRecommendations ? { rankedRecommendations } : {}),
        },
        confidence,
        sources,
        retrievedAt: new Date().toISOString(),
        warnings,
        requiresUserAction: false,
        error: null,
      };

    } catch (err) {
      logger.error({ err }, 'PersonalizationAgent execution error');
      return {
        agentName: this.agentName,
        status: AgentExecutionStatus.FAILURE,
        result: {
          context: personalizationContextService.createDefaultContext(userId),
          tailoredInsights: [],
          userPreferencesApplied: [],
          warnings: ['Personalization failed, default non-personalized context applied.'],
        },
        confidence: 0.0,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: [(err as Error).message],
        requiresUserAction: false,
        error: (err as Error).message,
      };
    }
  }
}
