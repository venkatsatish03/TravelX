import { DomainValidator } from '../../runtime/rsi/rsi-evaluator.js';
import { IDeficiency } from '../../data/models/rsi-evaluation.types.js';
import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';
import {
  DestinationAgentResult,
  mapAdvisoryToSafetyScore
} from '../../shared/contracts/domain-payloads.schema.js';

export class DestinationDomainValidator implements DomainValidator<DestinationAgentResult> {
  public readonly validatorName = 'DestinationDomainValidator';

  public async validate(
    candidate: DestinationAgentResult,
    request: AgentRequest
  ): Promise<IDeficiency[]> {
    const deficiencies: IDeficiency[] = [];

    // 1. Mandatory Level 4 Hard Exclusion Rule (Cannot be overridden by AI or user score)
    for (const dest of candidate.rankedDestinations) {
      if (dest.safetyAdvisory?.advisoryLevel === 'LEVEL_4_DO_NOT_TRAVEL') {
        deficiencies.push({
          category: 'CONSTRAINT',
          description: `CRITICAL SAFETY VIOLATION: Destination '${dest.name}' (${dest.destinationId}) has an active LEVEL_4_DO_NOT_TRAVEL advisory and must be hard-excluded from ranked results.`,
          fieldPath: `rankedDestinations[id=${dest.destinationId}].safetyAdvisory`,
          severity: 'BLOCKING'
        });
      }

      // 2. Safety Score Grounding Check
      const expectedSafetyScore = mapAdvisoryToSafetyScore(dest.safetyAdvisory);
      if (dest.scoringFactors.safetyScore !== expectedSafetyScore) {
        deficiencies.push({
          category: 'FACTUAL',
          description: `Safety score '${dest.scoringFactors.safetyScore}' does not match deterministic advisory mapping '${expectedSafetyScore}' for destination '${dest.name}'. Safety scores cannot be arbitrarily hallucinated.`,
          fieldPath: `rankedDestinations[id=${dest.destinationId}].scoringFactors.safetyScore`,
          severity: 'BLOCKING'
        });
      }

      // 3. Tradeoffs Check: Every destination must document at least one tradeoff
      if (!dest.tradeoffs || dest.tradeoffs.length === 0) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `Destination '${dest.name}' has no tradeoffs documented. Travelers require balanced tradeoff transparency.`,
          fieldPath: `rankedDestinations[id=${dest.destinationId}].tradeoffs`,
          severity: 'WARNING'
        });
      }

      // 4. Fit Score Range Check
      if (dest.overallFitScore < 0 || dest.overallFitScore > 1) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `Overall fit score '${dest.overallFitScore}' for '${dest.name}' is outside the valid [0, 1] range.`,
          fieldPath: `rankedDestinations[id=${dest.destinationId}].overallFitScore`,
          severity: 'BLOCKING'
        });
      }
    }

    // 5. Ranking Order Check (Monotonic non-increasing order)
    for (let i = 0; i < candidate.rankedDestinations.length - 1; i++) {
      const current = candidate.rankedDestinations[i];
      const next = candidate.rankedDestinations[i + 1];
      if (current && next && current.overallFitScore < next.overallFitScore - 0.001) {
        deficiencies.push({
          category: 'LOGICAL',
          description: `Destinations are not sorted in descending fit order: '${current.name}' (${current.overallFitScore}) appears before '${next.name}' (${next.overallFitScore}).`,
          fieldPath: 'rankedDestinations',
          severity: 'WARNING'
        });
        break;
      }
    }

    // 6. User Specific Constraint Check (if mobility constraints are given)
    const travelerMobility = request.relevantTripContext?.constraints?.mobilityNeeds;
    if (travelerMobility && travelerMobility.length > 0) {
      for (const dest of candidate.rankedDestinations) {
        if (dest.scoringFactors.accessibilityScore < 0.2) {
          deficiencies.push({
            category: 'CONSTRAINT',
            description: `Destination '${dest.name}' has accessibility score of ${dest.scoringFactors.accessibilityScore}, which fails traveler mobility needs: [${travelerMobility.join(', ')}].`,
            fieldPath: `rankedDestinations[id=${dest.destinationId}].scoringFactors.accessibilityScore`,
            severity: 'WARNING'
          });
        }
      }
    }

    return deficiencies;
  }
}
