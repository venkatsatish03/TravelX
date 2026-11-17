/**
 * Controlled Diversity & Discovery Service for Agent 12 — Personalization Agent.
 * Ensures recommendation sets present varied options across categories, price tiers, and styles
 * without EVER violating hard constraints.
 * Deterministic for identical inputs.
 */

import { CandidateItem, ConstraintOutcome, RankedCandidate } from '../recommendation-types.js';

export class DiversityService {
  /**
   * Apply controlled diversity to ranked candidate list using an MMR-inspired penalty on redundant traits.
   * Hard constraints are NEVER relaxed or overridden.
   */
  applyDiversity(
    rankedList: RankedCandidate[],
    diversityFactor = 0.2, // 0.0 = pure score, 1.0 = max diversity
  ): RankedCandidate[] {
    if (rankedList.length <= 2 || diversityFactor <= 0) {
      return this.assignRanksAndSort(rankedList);
    }

    // Separate candidates into valid (PASS / UNKNOWN / NEEDS_VERIFICATION) vs hard FAIL
    const eligible = rankedList.filter(r => r.constraintStatus !== ConstraintOutcome.FAIL);
    const failed = rankedList.filter(r => r.constraintStatus === ConstraintOutcome.FAIL);

    if (eligible.length <= 1) {
      return this.assignRanksAndSort(rankedList);
    }

    const selected: RankedCandidate[] = [];
    const remaining = [...eligible];

    // Top 1 always remains the highest scored eligible candidate to anchor relevance
    remaining.sort((a, b) => {
      if (b.finalRankingScore !== a.finalRankingScore) {
        return b.finalRankingScore - a.finalRankingScore;
      }
      return a.candidate.id.localeCompare(b.candidate.id); // Deterministic tie-break
    });

    selected.push(remaining.shift()!);

    while (remaining.length > 0) {
      let bestIdx = 0;
      let highestAdjustedScore = -Infinity;

      for (let i = 0; i < remaining.length; i++) {
        const candidate = remaining[i];
        const relevance = candidate.finalRankingScore;

        // Calculate max similarity with already selected items
        const maxSim = this.computeMaxSimilarity(candidate.candidate, selected.map(s => s.candidate));
        const adjustedScore = (1 - diversityFactor) * relevance - diversityFactor * (maxSim * 100);

        if (adjustedScore > highestAdjustedScore) {
          highestAdjustedScore = adjustedScore;
          bestIdx = i;
        } else if (Math.abs(adjustedScore - highestAdjustedScore) < 0.0001) {
          // Tie-break deterministically by ID
          if (candidate.candidate.id.localeCompare(remaining[bestIdx].candidate.id) < 0) {
            bestIdx = i;
          }
        }
      }

      selected.push(remaining.splice(bestIdx, 1)[0]);
    }

    // Append failed constraint candidates at the bottom
    const combined = [...selected, ...this.assignRanksAndSort(failed)];
    return combined.map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));
  }

  /**
   * Compute similarity [0.0 - 1.0] between a candidate and an existing set.
   */
  private computeMaxSimilarity(target: CandidateItem, existing: CandidateItem[]): number {
    let maxSim = 0;
    const targetRecord = target as unknown as Record<string, unknown>;
    const targetCategory = targetRecord.category || targetRecord.hotelCategory || target.type;
    const targetTier = target.price?.tier || targetRecord.budgetTier;
    const targetTags = new Set((target.tags || []).map(t => t.toLowerCase()));

    for (const item of existing) {
      let sim = 0;
      const itemRecord = item as unknown as Record<string, unknown>;
      const itemCategory = itemRecord.category || itemRecord.hotelCategory || item.type;
      const itemTier = item.price?.tier || itemRecord.budgetTier;
      const itemTags = (item.tags || []).map(t => t.toLowerCase());

      // Identical category / hotel category
      if (targetCategory && itemCategory && targetCategory === itemCategory) {
        sim += 0.4;
      }

      // Identical price tier
      if (targetTier && itemTier && targetTier === itemTier) {
        sim += 0.2;
      }

      // Shared tags (Jaccard similarity)
      if (targetTags.size > 0 && itemTags.length > 0) {
        let intersection = 0;
        for (const t of itemTags) {
          if (targetTags.has(t)) intersection++;
        }
        const union = new Set([...targetTags, ...itemTags]).size;
        sim += (intersection / union) * 0.4;
      }

      if (sim > maxSim) maxSim = sim;
    }

    return Math.min(1.0, maxSim);
  }

  private assignRanksAndSort(items: RankedCandidate[]): RankedCandidate[] {
    items.sort((a, b) => {
      if (b.finalRankingScore !== a.finalRankingScore) {
        return b.finalRankingScore - a.finalRankingScore;
      }
      return a.candidate.id.localeCompare(b.candidate.id);
    });

    return items.map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));
  }
}

export const diversityService = new DiversityService();
