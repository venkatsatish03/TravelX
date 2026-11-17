/**
 * Recommendation Ranking Engine for Agent 12 — Personalization Agent.
 * Evaluates candidate travel options against traveler PersonalizationContext,
 * applies hard constraint filtering, multi-dimensional weighted scoring,
 * feedback adaptation, controlled diversity, and explainability.
 */

import { getLogger } from '../../../core/logger.js';
import {
  AccommodationCandidate,
  ActivityCandidate,
  CandidateItem,
  CandidateType,
  DestinationCandidate,
  FlightCandidate,
  ItineraryCandidate,
  RankedCandidate,
  RankingOptions,
  RestaurantCandidate,
  TrainCandidate,
  TripContextInput,
} from '../recommendation-types.js';
import { constraintEvaluationService } from './constraint-evaluation.service.js';
import { diversityService } from './diversity.service.js';
import { feedbackService } from './feedback.service.js';
import { personalizationContextService } from './personalization-context.service.js';
import { recommendationExplainabilityService } from './recommendation-explainability.service.js';
import { scoringEngineService } from './scoring-engine.service.js';

const logger = getLogger('RecommendationRankingService');

export class RecommendationRankingService {
  /**
   * Generic ranking for any collection of candidate items.
   */
  async rankCandidates(
    userId: string,
    candidates: CandidateItem[],
    tripContext?: TripContextInput,
    options?: RankingOptions,
  ): Promise<RankedCandidate[]> {
    if (!candidates || candidates.length === 0) {
      logger.info({ userId }, 'Rank candidates called with empty candidate list.');
      return [];
    }

    // 1. Retrieve PersonalizationContext (handles privacy opt-out automatically)
    const context = await personalizationContextService.buildContext(
      userId,
      tripContext as Record<string, unknown>,
    );

    // 2. Query behavioral feedback signals if personalization is enabled
    const feedbackMap = new Map<string, number>();
    if (context.personalizationEnabled) {
      try {
        const pastFeedback = await feedbackService.getFeedbackHistory(userId, { limit: 100 });
        for (const ev of pastFeedback.items) {
          const key = ev.entityId.toLowerCase();
          const current = feedbackMap.get(key) || 0;
          if (ev.action === 'BOOK' || ev.action === 'LIKE' || ev.action === 'COMPLETE') {
            feedbackMap.set(key, Math.min(1.0, current + 0.35));
          } else if (ev.action === 'SAVE' || ev.action === 'SELECT') {
            feedbackMap.set(key, Math.min(1.0, current + 0.2));
          } else if (ev.action === 'DISLIKE') {
            feedbackMap.set(key, Math.max(-1.0, current - 0.5));
          } else if (ev.action === 'SKIP' || ev.action === 'CANCEL') {
            feedbackMap.set(key, Math.max(-1.0, current - 0.25));
          }
        }
      } catch (err) {
        logger.warn(
          { err: (err as Error).message },
          'Could not retrieve behavioral feedback; proceeding with neutral feedback weight.',
        );
      }
    }

    // 3. Process each candidate: evaluate constraints and compute scores
    const scoredList: Array<{
      candidate: CandidateItem;
      scores: ReturnType<typeof scoringEngineService.scoreCandidate>;
      constraintResult: ReturnType<typeof constraintEvaluationService.evaluateConstraints>;
      feedbackBoost: number;
    }> = [];

    for (const raw of candidates) {
      const candidate = this.normalizeCandidate(raw);
      const constraintResult = constraintEvaluationService.evaluateConstraints(
        candidate,
        context,
        tripContext,
      );

      const feedbackBoost = feedbackMap.get(candidate.id.toLowerCase()) || 0;

      const scores = scoringEngineService.scoreCandidate(
        candidate,
        context,
        constraintResult.overallStatus,
        tripContext,
        options?.weights,
        feedbackBoost,
      );

      scoredList.push({
        candidate,
        scores,
        constraintResult,
        feedbackBoost,
      });
    }

    // Sort initially by final ranking score and deterministically by candidate ID
    scoredList.sort((a, b) => {
      if (b.scores.finalRankingScore !== a.scores.finalRankingScore) {
        return b.scores.finalRankingScore - a.scores.finalRankingScore;
      }
      return a.candidate.id.localeCompare(b.candidate.id);
    });

    const topCandidateName = scoredList[0]?.candidate.name;

    // 4. Generate explanations
    const rankedCandidates: RankedCandidate[] = [];
    for (let i = 0; i < scoredList.length; i++) {
      const item = scoredList[i];
      const explanation = await recommendationExplainabilityService.generateExplanation(
        item.candidate,
        context,
        {
          rawMatchScore: item.scores.rawMatchScore,
          finalRankingScore: item.scores.finalRankingScore,
          dimensionScores: item.scores.dimensionScores,
          constraintStatus: item.constraintResult.overallStatus,
          passedConstraints: item.constraintResult.passed,
          failedConstraints: item.constraintResult.failed,
          unverifiedConstraints: item.constraintResult.unverified,
          unknownConstraints: item.constraintResult.unknown,
          scoreCoverage: item.scores.scoreCoverage,
        },
        tripContext,
        topCandidateName,
        item.feedbackBoost,
        options?.useLlm === true,
      );

      rankedCandidates.push({
        candidate: item.candidate,
        rank: i + 1,
        rawMatchScore: item.scores.rawMatchScore,
        constraintStatus: item.constraintResult.overallStatus,
        passedConstraints: item.constraintResult.passed,
        failedConstraints: item.constraintResult.failed,
        unverifiedConstraints: item.constraintResult.unverified,
        dimensionScores: item.scores.dimensionScores,
        confidenceScore: item.scores.confidenceScore,
        dataCompleteness: item.scores.dataCompleteness,
        scoreCoverage: item.scores.scoreCoverage,
        finalRankingScore: item.scores.finalRankingScore,
        matchPercentage: item.scores.matchPercentage,
        explanation,
      });
    }

    // 5. Apply controlled diversity (if requested or using default factor)
    const diversityFactor = options?.diversityFactor !== undefined ? options.diversityFactor : 0.2;
    const diversified = diversityService.applyDiversity(rankedCandidates, diversityFactor);

    // 6. Apply limit if requested
    const limit = options?.limit && options.limit > 0 ? options.limit : diversified.length;
    return diversified.slice(0, limit);
  }

  /**
   * Specialized ranker for destinations.
   */
  async rankDestinations(
    userId: string,
    candidates: DestinationCandidate[],
    tripContext?: TripContextInput,
    options?: RankingOptions,
  ): Promise<RankedCandidate[]> {
    const typed = candidates.map(c => ({
      ...c,
      type: CandidateType.DESTINATION,
    }));
    return this.rankCandidates(userId, typed, tripContext, options);
  }

  /**
   * Specialized ranker for accommodation / hotels.
   */
  async rankAccommodations(
    userId: string,
    candidates: AccommodationCandidate[],
    tripContext?: TripContextInput,
    options?: RankingOptions,
  ): Promise<RankedCandidate[]> {
    const typed = candidates.map(c => ({
      ...c,
      type: CandidateType.ACCOMMODATION,
    }));
    return this.rankCandidates(userId, typed, tripContext, options);
  }

  /**
   * Specialized ranker for flights / trains / transport.
   */
  async rankTransportation(
    userId: string,
    candidates: Array<FlightCandidate | TrainCandidate>,
    tripContext?: TripContextInput,
    options?: RankingOptions,
  ): Promise<RankedCandidate[]> {
    return this.rankCandidates(userId, candidates, tripContext, options);
  }

  /**
   * Specialized ranker for activities and attractions.
   */
  async rankActivities(
    userId: string,
    candidates: ActivityCandidate[],
    tripContext?: TripContextInput,
    options?: RankingOptions,
  ): Promise<RankedCandidate[]> {
    const typed = candidates.map(c => ({
      ...c,
      type: CandidateType.ACTIVITY,
    }));
    return this.rankCandidates(userId, typed, tripContext, options);
  }

  /**
   * Specialized ranker for restaurants and dining.
   */
  async rankRestaurants(
    userId: string,
    candidates: RestaurantCandidate[],
    tripContext?: TripContextInput,
    options?: RankingOptions,
  ): Promise<RankedCandidate[]> {
    const typed = candidates.map(c => ({
      ...c,
      type: CandidateType.RESTAURANT,
    }));
    return this.rankCandidates(userId, typed, tripContext, options);
  }

  /**
   * Specialized ranker for complete itineraries.
   */
  async rankItineraries(
    userId: string,
    candidates: ItineraryCandidate[],
    tripContext?: TripContextInput,
    options?: RankingOptions,
  ): Promise<RankedCandidate[]> {
    const typed = candidates.map(c => ({
      ...c,
      type: CandidateType.ITINERARY,
    }));
    return this.rankCandidates(userId, typed, tripContext, options);
  }

  /**
   * Explain a single candidate against traveler context.
   */
  async explainCandidate(
    userId: string,
    candidate: CandidateItem,
    tripContext?: TripContextInput,
    options?: RankingOptions,
  ): Promise<RankedCandidate> {
    const results = await this.rankCandidates(userId, [candidate], tripContext, {
      ...options,
      useLlm: options?.useLlm ?? false,
    });
    return results[0];
  }


  /**
   * Normalize candidate object ensuring default structure and trimmed strings.
   */
  private normalizeCandidate(raw: CandidateItem): CandidateItem {
    const {
      id,
      name,
      type,
      description,
      price,
      location,
      availability,
      accessibility,
      tags,
      rating,
      metadata,
      ...rest
    } = raw;

    return {
      id: String(id || `cand-${Math.random().toString(36).substring(7)}`).trim(),
      name: String(name || 'Unnamed Option').trim(),
      type: type || CandidateType.ALTERNATIVE,
      description: description ? String(description).trim() : undefined,
      price: price ? { ...price } : undefined,
      location: location ? { ...location } : undefined,
      availability: availability ? { ...availability } : undefined,
      accessibility: accessibility ? { ...accessibility } : undefined,
      tags: Array.isArray(tags) ? tags.map(t => String(t).trim()) : [],
      rating: typeof rating === 'number' ? Math.max(0, Math.min(5, rating)) : undefined,
      metadata: metadata || {},
      ...rest,
    };
  }

}

export const recommendationRankingService = new RecommendationRankingService();
