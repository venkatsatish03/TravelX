/**
 * Hard constraint evaluation engine for Agent 12 — Personalization Agent.
 * Evaluates candidate travel options against explicit hard constraints.
 * Distinguishes PASS, FAIL, UNKNOWN, and NEEDS_VERIFICATION.
 * Never treats UNKNOWN as PASS.
 */

import { getLogger } from '../../../core/logger.js';
import {
  CandidateItem,
  CandidateConstraintEvaluation,
  ConstraintOutcome,
  TripContextInput,
} from '../recommendation-types.js';
import { PersonalizationContext } from '../types.js';

const logger = getLogger('ConstraintEvaluationService');

export interface EvaluatedConstraintsResult {
  overallStatus: ConstraintOutcome;
  evaluations: CandidateConstraintEvaluation[];
  passed: string[];
  failed: string[];
  unverified: string[];
  unknown: string[];
}

export class ConstraintEvaluationService {
  /**
   * Evaluate all applicable hard constraints for a candidate.
   */
  evaluateConstraints(
    candidate: CandidateItem,
    context: PersonalizationContext,
    tripContext?: TripContextInput,
  ): EvaluatedConstraintsResult {
    const evaluations: CandidateConstraintEvaluation[] = [];

    // If personalization is disabled, evaluate only basic sanity/trip constraints (e.g. availability, trip-explicit budget)
    const isOptedOut = !context.personalizationEnabled;

    // 1. Availability constraint (if specified)
    if (candidate.availability) {
      if (candidate.availability.status === 'UNAVAILABLE') {
        evaluations.push({
          constraintName: 'availability',
          outcome: ConstraintOutcome.FAIL,
          reason: 'Candidate is explicitly marked as UNAVAILABLE.',
          verified: Boolean(candidate.availability.verified),
        });
      } else if (candidate.availability.status === 'AVAILABLE' && candidate.availability.verified) {
        evaluations.push({
          constraintName: 'availability',
          outcome: ConstraintOutcome.PASS,
          reason: 'Live provider confirmed availability.',
          verified: true,
        });
      } else {
        evaluations.push({
          constraintName: 'availability',
          outcome: ConstraintOutcome.NEEDS_VERIFICATION,
          reason: 'Availability is unconfirmed and requires live provider verification.',
          verified: false,
        });
      }
    }

    // 2. Maximum Budget Constraint
    // Current trip context budget takes priority over long-term context
    const maxBudget =
      tripContext?.explicitConstraints?.maxBudget ??
      tripContext?.currentTripBudget?.max ??
      (isOptedOut ? undefined : context.budget.max);

    if (maxBudget !== undefined && maxBudget > 0) {
      const priceAmount = candidate.price?.amount;
      if (priceAmount !== undefined) {
        if (priceAmount > maxBudget) {
          evaluations.push({
            constraintName: 'max_budget',
            outcome: ConstraintOutcome.FAIL,
            reason: `Price ${priceAmount} exceeds max budget constraint of ${maxBudget}.`,
            verified: true,
          });
        } else {
          evaluations.push({
            constraintName: 'max_budget',
            outcome: ConstraintOutcome.PASS,
            reason: `Price ${priceAmount} is within max budget constraint of ${maxBudget}.`,
            verified: true,
          });
        }
      } else {
        // Price not provided on candidate
        evaluations.push({
          constraintName: 'max_budget',
          outcome: ConstraintOutcome.UNKNOWN,
          reason: `Candidate price is missing; cannot verify against max budget of ${maxBudget}.`,
          verified: false,
        });
      }
    }

    // 3. Minimum Required Accessibility (Hard safety constraint)
    const requiredAccessibility = [
      ...(tripContext?.explicitConstraints?.requiredAccessibility || []),
      ...(isOptedOut ? [] : context.dietaryAndAccessibility.accessibilityNeeds || []),
    ];

    if (requiredAccessibility.length > 0) {
      const needsWheelchair = requiredAccessibility.some(a =>
        /wheelchair|mobility|step-free|accessible/i.test(a),
      );
      if (needsWheelchair) {
        if (!candidate.accessibility) {
          evaluations.push({
            constraintName: 'accessibility_wheelchair',
            outcome: ConstraintOutcome.NEEDS_VERIFICATION,
            reason: 'Accessibility information is omitted from candidate; requires provider verification.',
            verified: false,
          });
        } else if (
          candidate.accessibility.wheelchairAccessible === true ||
          candidate.accessibility.stepFree === true
        ) {
          evaluations.push({
            constraintName: 'accessibility_wheelchair',
            outcome: candidate.accessibility.verified
              ? ConstraintOutcome.PASS
              : ConstraintOutcome.NEEDS_VERIFICATION,
            reason: candidate.accessibility.verified
              ? 'Verified wheelchair/step-free accessibility.'
              : 'Claims wheelchair accessibility but requires provider verification.',
            verified: Boolean(candidate.accessibility.verified),
          });
        } else if (candidate.accessibility.wheelchairAccessible === false) {
          evaluations.push({
            constraintName: 'accessibility_wheelchair',
            outcome: ConstraintOutcome.FAIL,
            reason: 'Candidate explicitly lacks wheelchair accessibility.',
            verified: true,
          });
        } else {
          evaluations.push({
            constraintName: 'accessibility_wheelchair',
            outcome: ConstraintOutcome.NEEDS_VERIFICATION,
            reason: 'Wheelchair accessibility status is unverified.',
            verified: false,
          });
        }
      }
    }

    const candRecord = candidate as unknown as Record<string, unknown>;

    // 4. Mandatory Accommodation Amenities
    const requiredAmenities = [
      ...(tripContext?.explicitConstraints?.requiredAmenities || []),
      ...(isOptedOut ? [] : context.accommodation.requiredAmenities || []),
    ];

    if (
      requiredAmenities.length > 0 &&
      (candidate.type === 'accommodation' || candRecord.hotelCategory)
    ) {
      const candidateAmenities = candRecord.amenities as string[] | undefined;
      if (!candidateAmenities) {
        evaluations.push({
          constraintName: 'mandatory_amenities',
          outcome: ConstraintOutcome.UNKNOWN,
          reason: 'Candidate amenities list is missing; cannot verify mandatory amenities.',
          verified: false,
        });
      } else {
        const lowerCandidate = candidateAmenities.map(a => a.toLowerCase());
        const missing = requiredAmenities.filter(
          req => !lowerCandidate.some(cand => cand.includes(req.toLowerCase())),
        );

        if (missing.length > 0) {
          evaluations.push({
            constraintName: 'mandatory_amenities',
            outcome: ConstraintOutcome.FAIL,
            reason: `Missing mandatory amenity: ${missing.join(', ')}.`,
            verified: true,
          });
        } else {
          evaluations.push({
            constraintName: 'mandatory_amenities',
            outcome: ConstraintOutcome.PASS,
            reason: `All mandatory amenities confirmed: ${requiredAmenities.join(', ')}.`,
            verified: true,
          });
        }
      }
    }

    // 5. Explicit Exclusions (Chain or Operator Exclusions)
    const excludedChains = [
      ...(tripContext?.explicitConstraints?.excludedChains || []),
      ...(((context.otherPreferences?.chainExclusions as string[]) || []).map(s => s.toLowerCase())),
    ];

    if (excludedChains.length > 0 && candRecord.chain) {
      const candChain = String(candRecord.chain).toLowerCase();
      const isExcluded = excludedChains.some(ex => candChain.includes(ex));
      if (isExcluded) {
        evaluations.push({
          constraintName: 'chain_exclusion',
          outcome: ConstraintOutcome.FAIL,
          reason: `Candidate belongs to explicitly excluded chain: ${String(candRecord.chain)}.`,
          verified: true,
        });
      } else {
        evaluations.push({
          constraintName: 'chain_exclusion',
          outcome: ConstraintOutcome.PASS,
          reason: `Candidate is not in excluded chains.`,
          verified: true,
        });
      }
    }

    // 6. Direct Transport Only Requirement
    const directOnly =
      tripContext?.explicitConstraints?.directOnly ??
      (isOptedOut ? false : context.transportation.directOnly);

    if (
      directOnly &&
      (candidate.type === 'flight' ||
        candidate.type === 'train' ||
        candidate.type === 'transport' ||
        candRecord.stops !== undefined)
    ) {
      const candStops = candRecord.stops as number | undefined;
      const candDirect = candRecord.direct as boolean | undefined;

      if (candDirect === true || candStops === 0) {
        evaluations.push({
          constraintName: 'direct_transport_only',
          outcome: ConstraintOutcome.PASS,
          reason: 'Verified direct transport with zero stops.',
          verified: true,
        });
      } else if (candDirect === false || (candStops !== undefined && candStops > 0)) {
        evaluations.push({
          constraintName: 'direct_transport_only',
          outcome: ConstraintOutcome.FAIL,
          reason: `Direct transport required, but option has ${candStops ?? 1} stop(s).`,
          verified: true,
        });
      } else {
        evaluations.push({
          constraintName: 'direct_transport_only',
          outcome: ConstraintOutcome.UNKNOWN,
          reason: 'Direct/transit stop details are missing from candidate.',
          verified: false,
        });
      }
    }

    // 7. Explicit Dietary Restrictions & Severe Allergies (Safety-critical constraint)
    const requiredDietary = [
      ...(tripContext?.explicitConstraints?.requiredDietary || []),
      ...(isOptedOut ? [] : context.dietaryAndAccessibility.dietaryRestrictions || []),
      ...(isOptedOut ? [] : context.dietaryAndAccessibility.allergies || []),
    ];

    if (
      requiredDietary.length > 0 &&
      (candidate.type === 'restaurant' ||
        candidate.type === 'activity' ||
        candRecord.cuisine ||
        candRecord.dietaryOptions)
    ) {
      const candDietary = (
        (candRecord.dietaryOptions as string[]) ||
        (candRecord.dietaryAccommodated as string[]) ||
        []
      ).map(d => d.toLowerCase());
      const allergenFree = ((candRecord.allergenFree as string[]) || []).map(a =>
        a.toLowerCase(),
      );


      if (candDietary.length === 0 && allergenFree.length === 0) {
        evaluations.push({
          constraintName: 'explicit_dietary_safety',
          outcome: ConstraintOutcome.NEEDS_VERIFICATION,
          reason: 'Dietary/allergen information is not verified for this food establishment.',
          verified: false,
        });
      } else {
        const unaccommodated = requiredDietary.filter(req => {
          const lower = req.toLowerCase();
          const hasDietary = candDietary.some(d => d.includes(lower));
          const isAllergenSafe = allergenFree.some(a => a.includes(lower));
          return !hasDietary && !isAllergenSafe;
        });

        if (unaccommodated.length > 0) {
          evaluations.push({
            constraintName: 'explicit_dietary_safety',
            outcome: ConstraintOutcome.FAIL,
            reason: `Candidate cannot accommodate required dietary/allergy safety: ${unaccommodated.join(', ')}.`,
            verified: true,
          });
        } else {
          evaluations.push({
            constraintName: 'explicit_dietary_safety',
            outcome: ConstraintOutcome.PASS,
            reason: `Confirmed accommodation for dietary requirements: ${requiredDietary.join(', ')}.`,
            verified: true,
          });
        }
      }
    }

    // Aggregate overall constraint status
    const passed: string[] = [];
    const failed: string[] = [];
    const unverified: string[] = [];
    const unknown: string[] = [];

    for (const ev of evaluations) {
      if (ev.outcome === ConstraintOutcome.PASS) passed.push(ev.constraintName);
      else if (ev.outcome === ConstraintOutcome.FAIL) failed.push(ev.constraintName);
      else if (ev.outcome === ConstraintOutcome.NEEDS_VERIFICATION) unverified.push(ev.constraintName);
      else if (ev.outcome === ConstraintOutcome.UNKNOWN) unknown.push(ev.constraintName);
    }

    let overallStatus: ConstraintOutcome = ConstraintOutcome.PASS;
    if (failed.length > 0) {
      overallStatus = ConstraintOutcome.FAIL;
    } else if (unverified.length > 0) {
      overallStatus = ConstraintOutcome.NEEDS_VERIFICATION;
    } else if (unknown.length > 0) {
      overallStatus = ConstraintOutcome.UNKNOWN;
    }

    logger.debug(
      {
        candidateId: candidate.id,
        overallStatus,
        failed,
        unverified,
        unknown,
      },
      'Candidate constraint evaluation complete',
    );

    return {
      overallStatus,
      evaluations,
      passed,
      failed,
      unverified,
      unknown,
    };
  }
}

export const constraintEvaluationService = new ConstraintEvaluationService();
