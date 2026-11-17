/**
 * Deterministic Problem Severity and Urgency Scoring Engine.
 * Evaluates evidence, time horizons, safety implications, and disruption cascading.
 */

import { ProblemCategory, ProblemSeverity, ProblemSubtype, ProblemUrgency } from '../types.js';

export interface SeverityEvaluation {
  severity: ProblemSeverity;
  urgency: ProblemUrgency;
  score: number; // 0-100
  factors: string[];
  immediateActionRequired: boolean;
}

export class ProblemSeverityService {
  public evaluate(
    category: ProblemCategory,
    subtype: ProblemSubtype,
    text: string,
    context?: {
      departureInHours?: number;
      isAloneAtNight?: boolean;
      hasAlternativeStay?: boolean;
      hasSafeLodgingTonight?: boolean;
      isNightTime?: boolean;
      alternativeRoomOffered?: boolean;
      isStranded?: boolean;
      vulnerableTravelers?: boolean;
      cannotAffordAlternative?: boolean;
      isSameDayArrival?: boolean;
      daysUntilTravel?: number;
    },
  ): SeverityEvaluation {
    const clean = text.toLowerCase();
    const factors: string[] = [];
    let score = 25; // Base score

    // 1. Critical Life Safety Checks (Score 85-100)
    if (
      category === 'safety' ||
      subtype === 'medical_emergency' ||
      subtype === 'accident' ||
      subtype === 'natural_disaster' ||
      subtype === 'urgent_assistance' ||
      /(bleeding|heart attack|unconscious|assault|danger|police|ambulance|hospital|earthquake|tsunami)/i.test(
        clean,
      )
    ) {
      score = 95;
      factors.push('Immediate personal safety or medical emergency detected.');
      return {
        severity: 'critical',
        urgency: 'CRITICAL',
        score,
        factors,
        immediateActionRequired: true,
      };
    }

    // 2. High-Impact Documents & Immigration (Score 75-85)
    if (
      subtype === 'lost_passport' ||
      subtype === 'immigration_questioning' ||
      /(passport lost|stolen passport|detained)/i.test(clean)
    ) {
      score = 80;
      factors.push(
        'Loss of primary international identity document or border clearance impediment.',
      );
    }

    // 3. Imminent Travel / Flight Cancellations & Missed Connections (Score 70-85)
    if (
      category === 'flight' &&
      (subtype === 'flight_cancellation' ||
        subtype === 'missed_connection' ||
        subtype === 'denied_boarding')
    ) {
      score = Math.max(score, 75);
      factors.push('Core flight segment cancelled or connecting journey severed.');
      if (context?.departureInHours !== undefined && context.departureInHours <= 2) {
        score = 85;
        factors.push('Connection departs in under 2 hours — critical time sensitivity.');
      }
    }

    // 4. Accommodation Risk Tiers (Critical, High, Moderate, Low)
    if (
      category === 'accommodation' ||
      subtype === 'hotel_reservation_not_found' ||
      subtype === 'accommodation_overbooking' ||
      subtype === 'checkin_denied' ||
      subtype === 'room_unavailable' ||
      subtype === 'accommodation_cancellation' ||
      subtype === 'incorrect_room_category' ||
      subtype === 'unexpected_charges'
    ) {
      const hasNightIndicator = Boolean(
        context?.isNightTime ||
        context?.isAloneAtNight ||
        /(11:30\s*(?:pm)?|midnight|late at night|late arrival|\b(?:1[0-2]|[8-9]):[0-5][0-9]\s*pm|\b[0-4]:[0-5][0-9]\s*am|\b[1-4]\s*am|at night|middle of (the )?night)/i.test(
          clean,
        ),
      );
      const hasNoStayIndicator = Boolean(
        context?.isStranded ||
        /(stranded|nowhere to stay|no safe place|no place to stay|no alternative room|cannot afford another|on the street|sleep on street)/i.test(
          clean,
        ),
      );
      const isStrandedTonight =
        (hasNightIndicator && hasNoStayIndicator) ||
        /(stranded tonight|stranded overnight|stranded with nowhere to stay)/i.test(clean);

      const hasSafeLodgingExplicitlyDenied = /(no safe (place|accommodation|lodging)|nowhere safe to stay|nowhere to stay|no alternative (room|accommodation|lodging)|no accommodation.*arranged|without safe lodging|without shelter|no relocation|without relocation|no place to stay|no other room)/i.test(clean);

      const hasSafeLodging = !hasSafeLodgingExplicitlyDenied && Boolean(
        context?.hasSafeLodgingTonight ||
        context?.hasAlternativeStay ||
        context?.alternativeRoomOffered ||
        /(safe (place|accommodation|lodging)|safe accommodation is available|safe alternative accommodation|have a place to stay|booked another place|staying with friend|confirmed alternative room|provided a (confirmed )?alternative room|alternative room provided|place to sleep|hotel-funded relocation|i am safe)/i.test(
          clean,
        ),
      );
      const vulnerable = Boolean(
        context?.vulnerableTravelers ||
        /(traveling with (infant|baby|child|children|elderly|family|toddler)|handicap|disabled|pregnant)/i.test(
          clean,
        ),
      );
      const cannotAfford = Boolean(
        context?.cannotAffordAlternative ||
        /(no money|cannot afford|out of cash|broke|zero funds|no funds|insufficient funds|cannot afford another)/i.test(
          clean,
        ),
      );
      const altOffered = !hasSafeLodgingExplicitlyDenied && Boolean(
        context?.alternativeRoomOffered ||
        /(provided a (confirmed )?alternative room|hotel offered alternative|offered another room|downgraded to|given alternative|substitute room|relocation offered|hotel-funded relocation|relocated to sister property)/i.test(
          clean,
        ),
      );
      const isFutureBooking = Boolean(
        (context?.daysUntilTravel !== undefined && context.daysUntilTravel > 1) ||
        /(next week|next month|upcoming trip|in 2 weeks|in two weeks|in 3 weeks|future reservation)/i.test(
          clean,
        ),
      );

      const isRoomUnavailable =
        subtype === 'hotel_reservation_not_found' ||
        subtype === 'accommodation_overbooking' ||
        subtype === 'checkin_denied' ||
        subtype === 'room_unavailable' ||
        subtype === 'accommodation_cancellation' ||
        /(reservation not found|reservation cannot be found|cannot be found|cannot find.*reservation|no reservation|room unavailable|cannot find booking|overbooked|checkin denied|denied check-in)/i.test(
          clean,
        );

      if (isRoomUnavailable && isStrandedTonight && !hasSafeLodging) {
        // Critical Tier (Score 85-95)
        score = Math.max(score, 90);
        factors.push(
          'Critical accommodation emergency: traveler stranded overnight without safe lodging.',
        );
        if (vulnerable) {
          factors.push('Vulnerable traveler or dependent involved without safe accommodation.');
        }
        if (cannotAfford) {
          score = Math.max(score, 95);
          factors.push('Traveler lacks financial means for independent same-day accommodation.');
        }
      } else if (hasSafeLodging && subtype === 'incorrect_room_category') {
        // Low Tier (Score 25-30) for room discrepancy with safe lodging
        score = 30;
        factors.push(
          'Low-risk accommodation discrepancy: room-category difference with confirmed alternative lodging secured.',
        );
      } else if (hasSafeLodging && isRoomUnavailable && !isStrandedTonight) {
        // Moderate Tier (Score 55) for daytime missing reservation with safe lodging / funds
        score = 55;
        factors.push(
          'Moderate accommodation issue: hotel reservation not found but traveler has safe lodging or fallback during daytime.',
        );
      } else if (hasSafeLodging || altOffered) {
        // Moderate Tier (Score 45-55) for room issues with confirmed alternative
        score = 55;
        factors.push(
          'Moderate accommodation issue: confirmed alternative lodging or safe accommodation available.',
        );
      } else if (isRoomUnavailable && !altOffered && !isFutureBooking && !hasSafeLodging) {
        // High Tier (Score 70-75)
        score = Math.max(score, 75);
        factors.push(
          'High-risk lodging disruption: hotel reservation not found or denied upon arrival without immediate alternative.',
        );
      } else if (subtype === 'incorrect_room_category' || subtype === 'unexpected_charges') {
        // Moderate Tier (Score 45-50)
        score = Math.max(score, 45);
        factors.push(
          'Moderate accommodation issue: room discrepancy or billing dispute under review.',
        );
      } else if (isFutureBooking) {
        // Low Tier (Score 25-30)
        score = Math.max(score, 30);
        factors.push(
          'Low-risk accommodation inquiry: advance reservation with sufficient resolution window.',
        );
      } else {
        score = Math.max(score, 45);
        factors.push('General accommodation issue under review.');
      }
    }

    // 5. Total Financial Blockage Abroad
    if (
      subtype === 'card_blocked' ||
      /(card blocked|no money|atm swallowed|declined everywhere)/i.test(clean)
    ) {
      score = Math.max(score, 65);
      factors.push('Complete access impediment to monetary funds abroad.');
    }

    // 6. Lost / Delayed Baggage
    if (category === 'baggage') {
      score = Math.max(score, 50);
      factors.push('Luggage delay or misplacement under airline custody.');
    }

    // 7. General / Minor Issues
    if (
      category === 'general' &&
      (subtype === 'no_internet' || subtype === 'language_barrier' || subtype === 'missed_activity')
    ) {
      score = Math.min(score, 45);
      factors.push('Informational or communicative barrier without imminent physical jeopardy.');
    }

    if (category === 'unknown') {
      score = 30;
      factors.push('Unclassified inquiry.');
    }

    // Map score to Urgency and Severity
    let severity: ProblemSeverity = 'minor';
    let urgency: ProblemUrgency = 'LOW';
    let immediateActionRequired = false;

    if (score >= 85) {
      severity = 'critical';
      urgency = 'CRITICAL';
      immediateActionRequired = true;
    } else if (score >= 70) {
      severity = 'major';
      urgency = 'HIGH';
      immediateActionRequired = true;
    } else if (score >= 45) {
      severity = 'moderate';
      urgency = 'MODERATE';
    } else {
      severity = 'minor';
      urgency = 'LOW';
    }

    return {
      severity,
      urgency,
      score,
      factors,
      immediateActionRequired,
    };
  }
}

export const problemSeverityService = new ProblemSeverityService();
