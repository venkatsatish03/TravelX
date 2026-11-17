/**
 * Weighted Preference Scoring Engine for Agent 12 — Personalization Agent.
 * Evaluates candidate travel options across 9 weighted dimensions.
 * Integrates provenance confidence, missing data coverage, and deterministic penalties.
 */

import {
  CandidateDimensionScores,
  CandidateItem,
  ConstraintOutcome,
  DEFAULT_SCORING_WEIGHTS,
  ScoringDimensionWeights,
  TripContextInput,
} from '../recommendation-types.js';
import { PersonalizationContext } from '../types.js';

export interface ScoredCandidateResult {
  rawMatchScore: number; // 0 to 100
  finalRankingScore: number; // 0 to 100
  matchPercentage: number; // 0 to 100
  confidenceScore: number; // 0.0 to 1.0
  dataCompleteness: number; // 0 to 100
  scoreCoverage: number; // 0 to 100
  dimensionScores: CandidateDimensionScores;
  activeWeights: ScoringDimensionWeights;
  penaltiesApplied: string[];
}

export class ScoringEngineService {
  /**
   * Validate and normalize scoring weights so they sum to 1.0.
   */
  resolveWeights(customWeights?: Partial<ScoringDimensionWeights>): ScoringDimensionWeights {
    const merged: ScoringDimensionWeights = {
      ...DEFAULT_SCORING_WEIGHTS,
      ...(customWeights || {}),
    };

    const sum =
      merged.budgetMatch +
      merged.travelStyle +
      merged.activityInterests +
      merged.accommodation +
      merged.transportation +
      merged.tripPace +
      merged.destinationEnvironment +
      merged.convenience +
      merged.feedback;

    if (sum <= 0) {
      return { ...DEFAULT_SCORING_WEIGHTS };
    }

    // Normalize to exactly 1.0
    return {
      budgetMatch: merged.budgetMatch / sum,
      travelStyle: merged.travelStyle / sum,
      activityInterests: merged.activityInterests / sum,
      accommodation: merged.accommodation / sum,
      transportation: merged.transportation / sum,
      tripPace: merged.tripPace / sum,
      destinationEnvironment: merged.destinationEnvironment / sum,
      convenience: merged.convenience / sum,
      feedback: merged.feedback / sum,
    };
  }

  /**
   * Compute multi-dimensional score for candidate.
   */
  scoreCandidate(
    candidate: CandidateItem,
    context: PersonalizationContext,
    constraintStatus: ConstraintOutcome,
    tripContext?: TripContextInput,
    customWeights?: Partial<ScoringDimensionWeights>,
    feedbackInfluence = 0, // -1.0 to 1.0 from feedback service
  ): ScoredCandidateResult {
    const weights = this.resolveWeights(customWeights);
    const penaltiesApplied: string[] = [];

    // Check opt-out state: if opted out, produce neutral baseline scores without personal preference influence
    if (!context.personalizationEnabled) {
      return this.scoreNeutralCandidate(candidate, constraintStatus, weights);
    }

    const availableDimensions: Record<keyof ScoringDimensionWeights, boolean> = {
      budgetMatch: false,
      travelStyle: false,
      activityInterests: false,
      accommodation: false,
      transportation: false,
      tripPace: false,
      destinationEnvironment: false,
      convenience: false,
      feedback: false,
    };

    // 1. Budget Match (0 - 100)
    const { score: budgetScore, available: budgetAvailable } = this.calculateBudgetMatch(
      candidate,
      context,
      tripContext,
    );
    availableDimensions.budgetMatch = budgetAvailable;

    // 2. Travel Style Match (0 - 100)
    const { score: travelStyleScore, available: styleAvailable } = this.calculateTravelStyleMatch(
      candidate,
      context,
      tripContext,
    );
    availableDimensions.travelStyle = styleAvailable;

    // 3. Activity Interests Match (0 - 100)
    const { score: activityScore, available: activityAvailable } = this.calculateActivityMatch(
      candidate,
      context,
    );
    availableDimensions.activityInterests = activityAvailable;

    // 4. Accommodation Match (0 - 100)
    const { score: accommodationScore, available: accomAvailable } = this.calculateAccommodationMatch(
      candidate,
      context,
    );
    availableDimensions.accommodation = accomAvailable;

    // 5. Transportation Match (0 - 100)
    const { score: transportScore, available: transportAvailable } = this.calculateTransportationMatch(
      candidate,
      context,
    );
    availableDimensions.transportation = transportAvailable;

    // 6. Trip Pace Match (0 - 100)
    const { score: paceScore, available: paceAvailable } = this.calculatePaceMatch(
      candidate,
      context,
      tripContext,
    );
    availableDimensions.tripPace = paceAvailable;

    // 7. Destination / Environment Match (0 - 100)
    const { score: envScore, available: envAvailable } = this.calculateEnvironmentMatch(
      candidate,
      context,
    );
    availableDimensions.destinationEnvironment = envAvailable;

    // 8. Convenience Match (0 - 100)
    const { score: convenienceScore, available: convAvailable } = this.calculateConvenienceMatch(
      candidate,
    );
    availableDimensions.convenience = convAvailable;

    // 9. Feedback Match (0 - 100)
    // Baseline is 50. Positive feedback adds up to +50, negative feedback subtracts up to -50.
    const feedbackScore = Math.max(0, Math.min(100, Math.round(50 + feedbackInfluence * 50)));
    availableDimensions.feedback = feedbackInfluence !== 0;

    const dimensionScores: CandidateDimensionScores = {
      budgetMatch: budgetScore,
      travelStyle: travelStyleScore,
      activityInterests: activityScore,
      accommodation: accommodationScore,
      transportation: transportScore,
      tripPace: paceScore,
      destinationEnvironment: envScore,
      convenience: convenienceScore,
      feedback: feedbackScore,
    };

    // Calculate score coverage (% of total weight for dimensions with actual candidate data)
    let coveredWeight = 0;
    let totalFieldsExpected = 0;
    let totalFieldsPresent = 0;

    for (const [dim, isAvailable] of Object.entries(availableDimensions)) {
      totalFieldsExpected += 1;
      if (isAvailable) {
        coveredWeight += weights[dim as keyof ScoringDimensionWeights];
        totalFieldsPresent += 1;
      }
    }

    const scoreCoverage = Math.round(coveredWeight * 100);
    const dataCompleteness = Math.round((totalFieldsPresent / totalFieldsExpected) * 100);

    // Calculate Raw Match Score
    const rawMatchScore = Math.round(
      dimensionScores.budgetMatch * weights.budgetMatch +
        dimensionScores.travelStyle * weights.travelStyle +
        dimensionScores.activityInterests * weights.activityInterests +
        dimensionScores.accommodation * weights.accommodation +
        dimensionScores.transportation * weights.transportation +
        dimensionScores.tripPace * weights.tripPace +
        dimensionScores.destinationEnvironment * weights.destinationEnvironment +
        dimensionScores.convenience * weights.convenience +
        dimensionScores.feedback * weights.feedback,
    );

    // Calculate Confidence Score from context provenance and data completeness
    let provenanceWeight = 0.6; // default inferred
    if (context.confidenceLevel === 'high') provenanceWeight = 0.95;
    else if (context.confidenceLevel === 'moderate') provenanceWeight = 0.75;
    else if (context.confidenceLevel === 'low') provenanceWeight = 0.55;

    const confidenceScore = Number(
      Math.min(1.0, (provenanceWeight * 0.7 + (scoreCoverage / 100) * 0.3)).toFixed(2),
    );

    // Final Ranking Score calculation respecting Hard Constraints
    let finalRankingScore = rawMatchScore;

    if (constraintStatus === ConstraintOutcome.FAIL) {
      // Hard constraint failure: candidate cannot rank highly under any circumstances
      finalRankingScore = Math.min(10, Math.round(rawMatchScore * 0.1));
      penaltiesApplied.push('Hard constraint failure: score penalized heavily to bottom tier.');
    } else if (constraintStatus === ConstraintOutcome.NEEDS_VERIFICATION) {
      // Unverified provider data risk penalty (15%)
      finalRankingScore = Math.round(rawMatchScore * 0.85);
      penaltiesApplied.push('Unverified constraint penalty (-15%): requires live provider check.');
    } else if (constraintStatus === ConstraintOutcome.UNKNOWN) {
      // Missing constraint data risk penalty (20%)
      finalRankingScore = Math.round(rawMatchScore * 0.8);
      penaltiesApplied.push('Missing constraint data penalty (-20%): incomplete candidate data.');
    } else {
      // Verified PASS: slight confidence scaling
      finalRankingScore = Math.round(rawMatchScore * (0.85 + 0.15 * confidenceScore));
    }

    // Clamp 0 to 100
    finalRankingScore = Math.max(0, Math.min(100, finalRankingScore));
    const matchPercentage = Math.max(0, Math.min(100, rawMatchScore));

    return {
      rawMatchScore,
      finalRankingScore,
      matchPercentage,
      confidenceScore,
      dataCompleteness,
      scoreCoverage,
      dimensionScores,
      activeWeights: weights,
      penaltiesApplied,
    };
  }

  /**
   * Neutral baseline scoring for travelers who opted out of personalization.
   */
  private scoreNeutralCandidate(
    candidate: CandidateItem,
    constraintStatus: ConstraintOutcome,
    weights: ScoringDimensionWeights,
  ): ScoredCandidateResult {
    // Score based strictly on candidate general quality (star rating) and completeness, NO personal preferences
    const baseQuality = candidate.rating ? Math.round((candidate.rating / 5.0) * 100) : 60;

    const dimensionScores: CandidateDimensionScores = {
      budgetMatch: 50,
      travelStyle: 50,
      activityInterests: 50,
      accommodation: 50,
      transportation: 50,
      tripPace: 50,
      destinationEnvironment: 50,
      convenience: 50,
      feedback: 50,
    };

    const rawMatchScore = baseQuality;
    let finalRankingScore = baseQuality;
    const penaltiesApplied: string[] = ['Neutral ranking applied: traveler opted out of personalization.'];

    if (constraintStatus === ConstraintOutcome.FAIL) {
      finalRankingScore = Math.min(5, Math.round(rawMatchScore * 0.05));
      penaltiesApplied.push('Hard constraint failure penalty.');
    } else if (constraintStatus === ConstraintOutcome.NEEDS_VERIFICATION) {
      finalRankingScore = Math.round(rawMatchScore * 0.85);
      penaltiesApplied.push('Unverified status penalty (-15%).');
    }

    return {
      rawMatchScore,
      finalRankingScore,
      matchPercentage: rawMatchScore,
      confidenceScore: 0.5,
      dataCompleteness: candidate.description ? 80 : 50,
      scoreCoverage: 100,
      dimensionScores,
      activeWeights: weights,
      penaltiesApplied,
    };
  }

  // =========================================================================
  // DIMENSION SCORERS (Deterministic & Safe Missing-Data Policy)
  // =========================================================================

  private calculateBudgetMatch(
    candidate: CandidateItem,
    context: PersonalizationContext,
    tripContext?: TripContextInput,
  ): { score: number; available: boolean } {
    const candRecord = candidate as unknown as Record<string, unknown>;
    const priceAmount = candidate.price?.amount;
    const maxBudget =
      tripContext?.explicitConstraints?.maxBudget ??
      tripContext?.currentTripBudget?.max ??
      context.budget.max;

    if (priceAmount === undefined && !candidate.price?.tier && !candRecord.budgetTier) {
      return { score: 50, available: false }; // Missing price data, neutral baseline
    }

    if (maxBudget !== undefined && priceAmount !== undefined) {
      if (priceAmount > maxBudget) {
        return { score: 0, available: true };
      }
      // Linear scaling: ideal is within 50% to 90% of budget
      const ratio = priceAmount / maxBudget;
      if (ratio <= 0.85) return { score: 95, available: true };
      if (ratio <= 1.0) return { score: 80, available: true };
    }

    // Tier matching
    const candTier = (candidate.price?.tier || candRecord.budgetTier) as string | undefined;
    const userTier = context.budget.tier?.toLowerCase() || 'moderate';

    if (candTier) {
      if (candTier.toLowerCase() === userTier) return { score: 90, available: true };
      if (userTier === 'luxury' && candTier === 'moderate') return { score: 70, available: true };
      if (userTier === 'budget' && candTier === 'moderate') return { score: 60, available: true };
    }

    return { score: 75, available: true };
  }


  private calculateTravelStyleMatch(
    candidate: CandidateItem,
    context: PersonalizationContext,
    tripContext?: TripContextInput,
  ): { score: number; available: boolean } {
    const activeStyle =
      tripContext?.currentTripTravelStyle?.toLowerCase() ||
      (context.travelStyle.length > 0 ? context.travelStyle[0].toLowerCase() : null);

    if (!activeStyle) return { score: 50, available: false };

    const tags = (candidate.tags || []).map(t => t.toLowerCase());
    const desc = (candidate.description || '').toLowerCase();
    const candName = candidate.name.toLowerCase();

    let matches = 0;
    if (tags.some(t => t.includes(activeStyle))) matches += 2;
    if (desc.includes(activeStyle) || candName.includes(activeStyle)) matches += 1;

    // Check style synonyms
    if (activeStyle === 'luxury' && (tags.includes('boutique') || tags.includes('5-star') || desc.includes('luxury'))) {
      matches += 2;
    }
    if (activeStyle === 'adventure' && (tags.includes('hiking') || tags.includes('outdoor') || tags.includes('trek'))) {
      matches += 2;
    }
    if (activeStyle === 'cultural' && (tags.includes('heritage') || tags.includes('historic') || tags.includes('museum'))) {
      matches += 2;
    }

    if (tags.length === 0 && !candidate.description) {
      return { score: 50, available: false };
    }

    return {
      score: matches > 0 ? Math.min(100, 60 + matches * 15) : 40,
      available: true,
    };
  }

  private calculateActivityMatch(
    candidate: CandidateItem,
    context: PersonalizationContext,
  ): { score: number; available: boolean } {
    const userInterests = context.activityInterests.map(i => i.toLowerCase());
    if (userInterests.length === 0) return { score: 50, available: false };

    const candRecord = candidate as unknown as Record<string, unknown>;
    const candInterests = [
      ...((candRecord.interests as string[]) || []),
      ...(candidate.tags || []),
      (candRecord.category as string) || '',
    ]
      .map((s: string) => s.toLowerCase())
      .filter(Boolean);

    if (candInterests.length === 0) return { score: 50, available: false };

    let hits = 0;
    for (const interest of userInterests) {
      if (candInterests.some(ci => ci.includes(interest) || interest.includes(ci))) {
        hits++;
      }
    }

    return {
      score: hits > 0 ? Math.min(100, 50 + hits * 20) : 35,
      available: true,
    };
  }

  private calculateAccommodationMatch(
    candidate: CandidateItem,
    context: PersonalizationContext,
  ): { score: number; available: boolean } {
    const candRecord = candidate as unknown as Record<string, unknown>;
    if (candidate.type !== 'accommodation' && !candRecord.hotelCategory) {
      return { score: 50, available: false };
    }

    const preferredTypes = context.accommodation.preferredTypes.map(t => t.toLowerCase());
    const candCategory = ((candRecord.hotelCategory as string) || '').toLowerCase();
    const candAmenities = (((candRecord.amenities as string[]) || []) as string[]).map(a =>
      a.toLowerCase(),
    );

    let score = 60;
    if (preferredTypes.length > 0 && candCategory) {
      if (preferredTypes.some(pt => candCategory.includes(pt) || pt.includes(candCategory))) {
        score += 25;
      }
    }

    if (context.accommodation.requiredAmenities.length > 0) {
      const matchCount = context.accommodation.requiredAmenities.filter(req =>
        candAmenities.some(ca => ca.includes(req.toLowerCase())),
      ).length;
      score += Math.min(15, matchCount * 5);
    }

    return { score: Math.min(100, score), available: true };
  }

  private calculateTransportationMatch(
    candidate: CandidateItem,
    context: PersonalizationContext,
  ): { score: number; available: boolean } {
    if (
      candidate.type !== 'flight' &&
      candidate.type !== 'train' &&
      candidate.type !== 'transport'
    ) {
      return { score: 50, available: false };
    }

    const candRecord = candidate as unknown as Record<string, unknown>;
    let score = 60;
    const preferredModes = context.transportation.preferredModes.map(m => m.toLowerCase());
    const candMode = (candidate.type || '').toLowerCase();

    if (preferredModes.some(pm => pm.includes(candMode) || candMode.includes(pm))) {
      score += 20;
    }

    // Direct flight / train preference
    if (context.transportation.directOnly && (candRecord.direct || candRecord.stops === 0)) {
      score += 15;
    }

    // Preferred airline match
    const candAirline = (((candRecord.airline as string) || (candRecord.operator as string) || '') as string).toLowerCase();
    if (
      candAirline &&
      context.transportation.preferredAirlines.some(pa => pa.toLowerCase().includes(candAirline))
    ) {
      score += 15;
    }

    return { score: Math.min(100, score), available: true };
  }

  private calculatePaceMatch(
    candidate: CandidateItem,
    context: PersonalizationContext,
    tripContext?: TripContextInput,
  ): { score: number; available: boolean } {
    const desiredPace = tripContext?.currentTripPace || context.tripPace || 'balanced';
    const candRecord = candidate as unknown as Record<string, unknown>;
    const candPace = candRecord.pace as string | undefined;

    if (!candPace) return { score: 60, available: false };

    if (candPace === desiredPace) return { score: 95, available: true };
    if (
      (desiredPace === 'balanced' && (candPace === 'relaxed' || candPace === 'packed')) ||
      (candPace === 'balanced')
    ) {
      return { score: 75, available: true };
    }

    // Direct mismatch: relaxed traveler offered packed pace or vice versa
    return { score: 40, available: true };
  }

  private calculateEnvironmentMatch(
    candidate: CandidateItem,
    context: PersonalizationContext,
  ): { score: number; available: boolean } {
    const climatePref = ((context.otherPreferences?.preferredClimate as string) || '').toLowerCase();
    const candRecord = candidate as unknown as Record<string, unknown>;
    const candClimate = ((candRecord.climate as string) || '').toLowerCase();

    if (!climatePref && !candClimate) return { score: 50, available: false };

    if (climatePref && candClimate && (candClimate.includes(climatePref) || climatePref.includes(candClimate))) {
      return { score: 90, available: true };
    }

    return { score: 60, available: Boolean(candClimate) };
  }

  private calculateConvenienceMatch(candidate: CandidateItem): {
    score: number;
    available: boolean;
  } {
    const candRecord = candidate as unknown as Record<string, unknown>;
    let score = 50;
    let dataPresent = false;

    if (candRecord.cancellationPolicy === 'free_cancellation') {
      score += 25;
      dataPresent = true;
    }
    if (candRecord.direct === true || candRecord.stops === 0) {
      score += 20;
      dataPresent = true;
    }
    if (candidate.location?.city || candRecord.locationType === 'city_center') {
      score += 15;
      dataPresent = true;
    }

    return { score: Math.min(100, score), available: dataPresent };
  }

}

export const scoringEngineService = new ScoringEngineService();
