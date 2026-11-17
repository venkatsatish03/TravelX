/**
 * Explainability Service for Agent 12 — Personalization Agent.
 * Generates transparent, concise, user-friendly explanations for ranked candidates.
 * Explains key preference matches, constraint validations, penalties, and comparative rank positioning.
 * Provides deterministic fallbacks and optional Groq natural language summaries.
 * Strictly ZERO Gemini invocations.
 */

import { getLogger } from '../../../core/logger.js';
import { groqClient } from '../../../integrations/groq/index.js';
import {
  CandidateDimensionScores,
  CandidateItem,
  ConstraintOutcome,
  RecommendationExplanation,
  TripContextInput,
} from '../recommendation-types.js';
import { PersonalizationContext } from '../types.js';

const logger = getLogger('RecommendationExplainabilityService');

export class RecommendationExplainabilityService {
  /**
   * Generate explanation for a scored candidate.
   */
  async generateExplanation(
    candidate: CandidateItem,
    context: PersonalizationContext,
    scores: {
      rawMatchScore: number;
      finalRankingScore: number;
      dimensionScores: CandidateDimensionScores;
      constraintStatus: ConstraintOutcome;
      passedConstraints: string[];
      failedConstraints: string[];
      unverifiedConstraints: string[];
      unknownConstraints?: string[];
      scoreCoverage: number;
    },
    tripContext?: TripContextInput,
    topCandidateName?: string,
    behavioralBoost = 0,
    useLlm = false,
  ): Promise<RecommendationExplanation> {
    const keyMatches: string[] = [];
    const penaltiesOrGaps: string[] = [];

    // If opted out
    if (!context.personalizationEnabled) {
      return {
        summary: `Neutral baseline recommendation. Personalization is currently disabled for your profile.`,
        keyMatches: ['Baseline option based on standard catalog listing.'],
        penaltiesOrGaps: [],
        constraintsSummary: {
          passed: scores.passedConstraints,
          failed: scores.failedConstraints,
          unverified: scores.unverifiedConstraints,
        },
        behavioralInfluence: {
          applied: false,
          detail: 'Personalization is disabled; no behavioral history was consulted.',
        },
      };
    }

    // 1. Budget match analysis
    if (scores.dimensionScores.budgetMatch >= 80) {
      const maxBudget =
        tripContext?.explicitConstraints?.maxBudget ??
        tripContext?.currentTripBudget?.max ??
        context.budget.max;
      keyMatches.push(
        maxBudget
          ? `Fits comfortably within your ${context.budget.currency} ${maxBudget} budget limit.`
          : 'Matches your declared budget preferences.',
      );
    } else if (scores.dimensionScores.budgetMatch <= 40) {
      penaltiesOrGaps.push('Price tier is higher or less flexible than your ideal budget tier.');
    }

    // 2. Travel style analysis
    if (scores.dimensionScores.travelStyle >= 75) {
      const activeStyle =
        tripContext?.currentTripTravelStyle ||
        (context.travelStyle.length > 0 ? context.travelStyle[0] : null);
      if (activeStyle) {
        keyMatches.push(`Aligns closely with your ${activeStyle} travel style.`);
      }
    }

    // 3. Activity interest analysis
    if (scores.dimensionScores.activityInterests >= 70 && context.activityInterests.length > 0) {
      keyMatches.push(
        `Highlights activities matching your declared interests in ${context.activityInterests.slice(0, 2).join(' and ')}.`,
      );
    }

    // 4. Pace match analysis
    const pace = tripContext?.currentTripPace || context.tripPace;
    if (scores.dimensionScores.tripPace >= 80) {
      keyMatches.push(`Structured for your preferred ${pace} trip pace.`);
    } else if (scores.dimensionScores.tripPace <= 40) {
      penaltiesOrGaps.push(`Pace may be more strenuous or less relaxed than your desired ${pace} pace.`);
    }

    // 5. Constraints analysis
    if (scores.failedConstraints.length > 0) {
      penaltiesOrGaps.push(`Failed hard constraints: ${scores.failedConstraints.join(', ')}.`);
    }
    if (scores.unverifiedConstraints.length > 0) {
      penaltiesOrGaps.push(
        `Requires live verification: ${scores.unverifiedConstraints.join(', ')}.`,
      );
    }

    // 6. Missing information
    if (scores.scoreCoverage < 60) {
      penaltiesOrGaps.push('Several candidate attributes were missing from the listing.');
    }

    // 7. Behavioral history influence
    const behavioralApplied = behavioralBoost !== 0;
    const behavioralDetail = behavioralApplied
      ? behavioralBoost > 0
        ? 'Rank elevated based on consistent past bookings and positive feedback for similar options.'
        : 'Score adjusted down due to past skip or negative feedback signals.'
      : undefined;

    // 8. Comparative note with top candidate
    let comparisonWithTop: string | undefined;
    if (topCandidateName && topCandidateName !== candidate.name) {
      comparisonWithTop = `'${topCandidateName}' ranked higher due to stronger verified constraint alignment and closer budget fit.`;
    }

    // Build deterministic summary
    let summary: string;
    if (scores.constraintStatus === ConstraintOutcome.FAIL) {
      summary = `Not recommended: '${candidate.name}' failed mandatory requirements (${scores.failedConstraints.join(', ')}).`;
    } else if (keyMatches.length > 0) {
      summary = `Recommended: '${candidate.name}' ${keyMatches[0].charAt(0).toLowerCase() + keyMatches[0].slice(1)}${
        keyMatches[1] ? ` Additionally, it ${keyMatches[1].charAt(0).toLowerCase() + keyMatches[1].slice(1)}` : ''
      }`;
    } else {
      summary = `'${candidate.name}' provides a balanced match for your travel criteria.`;
    }

    // Optional Groq natural language synthesis if explicitly requested, configured, and healthy
    if (
      useLlm &&
      groqClient.isConfigured() &&
      !groqClient.isRateLimited() &&
      scores.constraintStatus !== ConstraintOutcome.FAIL &&
      keyMatches.length > 0
    ) {
      try {
        const prompt = [
          'You are the JOURNEY Recommendation Engine explanation generator.',
          `Explain in exactly 1 clear, friendly sentence (maximum 28 words) why '${candidate.name}' was recommended to the traveler.`,
          `Key matches: ${keyMatches.join('; ')}`,
          penaltiesOrGaps.length > 0 ? `Caveats: ${penaltiesOrGaps[0]}` : '',
          'Do not mention internal algorithms, weights, or scores.',
        ]
          .filter(Boolean)
          .join('\n');

        const groqSummary = await groqClient.generateText(prompt);
        const clean = groqSummary.trim().replace(/^["']|["']$/g, '');
        if (clean.length > 10 && clean.length < 250) {
          summary = clean;
        }
      } catch (err) {
        logger.debug(
          { err: (err as Error).message },
          'Groq explanation synthesis fell back to deterministic summary',
        );
      }
    }

    return {
      summary,
      keyMatches: keyMatches.length > 0 ? keyMatches : ['General profile compatibility.'],
      penaltiesOrGaps,
      constraintsSummary: {
        passed: scores.passedConstraints,
        failed: scores.failedConstraints,
        unverified: scores.unverifiedConstraints,
      },
      behavioralInfluence: {
        applied: behavioralApplied,
        detail: behavioralDetail,
      },
      comparisonWithTop,
    };
  }
}

export const recommendationExplainabilityService = new RecommendationExplainabilityService();
