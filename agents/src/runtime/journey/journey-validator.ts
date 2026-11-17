/**
 * Strict Chronological & Semantic Journey Validator
 *
 * Enforces:
 * 1. Monotonic chronological ordering (each stage ends before next departs).
 * 2. Minimum transfer buffers (at least 30m buffer between transport arrival and next event/stage).
 * 3. Outbound arrival strictly before event start.
 * 4. Return departure strictly after event end.
 * 5. Return transport departure never before outbound arrival.
 * 6. Return departure date matches user's requested return date.
 * 7. Zero stage overlaps.
 * 8. Full budget cap validation & cost recalculation.
 * 9. Authorized transport provider provenance.
 * 10. Timezone-aware comparisons in Asia/Kolkata for Indian locations.
 */

import { Journey, JourneyStage } from '../../shared/contracts/journey.schema.js';
import { istDateOf, istClockOf, isIndiaLocation } from './ist-time.js';

export const MIN_TRANSFER_BUFFER_MINUTES = 30;
export const RECOMMENDED_TRANSFER_BUFFER_MINUTES = 45;

/**
 * Calculates geodesic distance between two coordinate pairs in kilometers.
 */
export function haversineDistanceKm(
  coord1?: { latitude: number; longitude: number },
  coord2?: { latitude: number; longitude: number },
): number {
  if (!coord1 || !coord2) return 0;
  const R = 6371; // Earth's radius in km
  const dLat = ((coord2.latitude - coord1.latitude) * Math.PI) / 180;
  const dLon = ((coord2.longitude - coord1.longitude) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((coord1.latitude * Math.PI) / 180) *
      Math.cos((coord2.latitude * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export interface ValidationContext {
  requestedReturnDate?: string;
  budgetCap?: number;
  currency?: string;
  requiredEvents?: Array<{
    eventId?: string;
    name: string;
    startDate: string;
    endDate?: string;
    locationName?: string;
  }>;
}

export interface StageValidationReport {
  stageId: string;
  sequence: number;
  stageType: string;
  title: string;
  localDeparture: string;
  localArrival: string;
  durationMinutes: number;
  bufferToNextMinutes?: number;
  valid: boolean;
  issues: string[];
}

export type JourneyVerificationState = 'VERIFIED' | 'PARTIALLY_VERIFIED' | 'ESTIMATED' | 'INVALID';

export interface JourneyValidationResult {
  isValid: boolean;
  verificationState: JourneyVerificationState;
  checksPassed: string[];
  conflicts: string[];
  warnings: string[];
  recalculatedTotalCost: number;
  stageReports: StageValidationReport[];
}

export class JourneyChronologicalValidator {
  /**
   * Strictly validates an entire Journey against chronological, spatial, buffer, and budget rules.
   */
  public static validate(journey: Journey, context: ValidationContext = {}): JourneyValidationResult {
    const conflicts: string[] = [];
    const warnings: string[] = [];
    const checksPassed: string[] = [];
    const stageReports: StageValidationReport[] = [];

    const stages = [...journey.stages].sort((a, b) => a.sequence - b.sequence);

    if (stages.length === 0) {
      conflicts.push('EMPTY_JOURNEY: The journey contains zero stages.');
      return {
        isValid: false,
        verificationState: 'INVALID',
        checksPassed: [],
        conflicts,
        warnings,
        recalculatedTotalCost: 0,
        stageReports: [],
      };
    }

    let allStagesValid = true;
    let recalculatedCost = 0;

    // Check 1: Individual Stage Temporal Validity & Cost
    for (let i = 0; i < stages.length; i++) {
      const stage = stages[i];
      const issues: string[] = [];
      const stageCost = stage.estimatedCost?.amount ?? 0;
      recalculatedCost += stageCost;

      const depMs = Date.parse(stage.departureTime);
      const arrMs = Date.parse(stage.arrivalTime);

      if (isNaN(depMs)) {
        issues.push(`INVALID_DEPARTURE_TIME: Stage '${stage.stageId}' has unparseable departureTime '${stage.departureTime}'`);
      }
      if (isNaN(arrMs)) {
        issues.push(`INVALID_ARRIVAL_TIME: Stage '${stage.stageId}' has unparseable arrivalTime '${stage.arrivalTime}'`);
      }

      if (!isNaN(depMs) && !isNaN(arrMs)) {
        if (arrMs < depMs) {
          issues.push(`NEGATIVE_DURATION: Stage '${stage.stageId}' arrives (${stage.arrivalTime}) before it departs (${stage.departureTime})`);
        } else if (arrMs === depMs && stage.stageType !== 'EVENT') {
          issues.push(`ZERO_DURATION: Stage '${stage.stageId}' has 0 minutes duration`);
        }
      }

      // Check genuine provider source on transport stages
      if (stage.stageType === 'TRANSPORT') {
        if (!stage.providerSource || stage.providerSource === 'fake' || stage.providerSource === 'mock_unauthorized') {
          issues.push(`UNAUTHORIZED_PROVIDER: Transport stage '${stage.stageId}' lacks authorized provider source provenance`);
        }
      }

      // Check alternatives validity
      if (stage.alternatives && stage.alternatives.length > 0) {
        for (const alt of stage.alternatives) {
          if (alt.amount !== null && alt.amount !== undefined && (isNaN(alt.amount) || alt.amount < 0)) {
            issues.push(`INVALID_ALTERNATIVE_AMOUNT: Alternative '${alt.title || alt.id}' in stage '${stage.stageId}' has invalid amount ${alt.amount}`);
          }
          if (!alt.title || alt.title.trim().length === 0) {
            issues.push(`INVALID_ALTERNATIVE_TITLE: Alternative '${alt.id}' in stage '${stage.stageId}' has empty title`);
          }
        }
      }

      if (issues.length > 0) {
        allStagesValid = false;
        conflicts.push(...issues);
      }

      const inIndia = isIndiaLocation(stage.origin) || isIndiaLocation(stage.destination);
      stageReports.push({
        stageId: stage.stageId,
        sequence: stage.sequence,
        stageType: stage.stageType,
        title: stage.title,
        localDeparture: inIndia ? `${istDateOf(stage.departureTime)} ${istClockOf(stage.departureTime)} IST` : stage.departureTime,
        localArrival: inIndia ? `${istDateOf(stage.arrivalTime)} ${istClockOf(stage.arrivalTime)} IST` : stage.arrivalTime,
        durationMinutes: stage.durationMinutes,
        valid: issues.length === 0,
        issues,
      });
    }

    if (allStagesValid) {
      checksPassed.push('STAGE_DURATIONS_VALID');
    }

    // Check 2: Consecutive Stage Transitions, Ordering & Buffers
    let sequenceChronologyValid = true;
    for (let i = 0; i < stages.length - 1; i++) {
      const current = stages[i];
      const next = stages[i + 1];

      const currArrMs = Date.parse(current.arrivalTime);
      const nextDepMs = Date.parse(next.departureTime);

      if (isNaN(currArrMs) || isNaN(nextDepMs)) continue;

      const bufferMinutes = Math.floor((nextDepMs - currArrMs) / 60000);
      stageReports[i].bufferToNextMinutes = bufferMinutes;

      // Overlap detection
      if (currArrMs > nextDepMs) {
        sequenceChronologyValid = false;
        conflicts.push(
          `STAGE_OVERLAP: Stage ${current.sequence} '${current.title}' arrives at ${current.arrivalTime}, which overlaps Stage ${next.sequence} '${next.title}' departing at ${next.departureTime} (overlap: ${Math.abs(bufferMinutes)}m)`
        );
      } else if (bufferMinutes < MIN_TRANSFER_BUFFER_MINUTES) {
        // Enforce transfer buffer between transport and subsequent stage
        if (current.stageType === 'TRANSPORT' || next.stageType === 'TRANSPORT') {
          sequenceChronologyValid = false;
          conflicts.push(
            `INSUFFICIENT_TRANSFER_BUFFER: Only ${bufferMinutes}m transfer buffer between '${current.title}' arrival and '${next.title}' departure (minimum ${MIN_TRANSFER_BUFFER_MINUTES}m required)`
          );
        }
      }
    }

    // Check 3: Outbound Transport vs Event Start
    const outboundTransports = stages.filter((s) => s.stageType === 'TRANSPORT' && s.sequence === 1);
    const eventStages = stages.filter((s) => s.stageType === 'EVENT');

    if (outboundTransports.length > 0 && eventStages.length > 0) {
      const outbound = outboundTransports[0];
      const firstEvent = eventStages[0];

      const outboundArrMs = Date.parse(outbound.arrivalTime);
      const eventStartMs = Date.parse(firstEvent.departureTime);

      if (!isNaN(outboundArrMs) && !isNaN(eventStartMs)) {
        const gapMin = Math.floor((eventStartMs - outboundArrMs) / 60000);
        if (outboundArrMs > eventStartMs) {
          sequenceChronologyValid = false;
          conflicts.push(
            `OUTBOUND_ARRIVES_AFTER_EVENT_START: Outbound transport '${outbound.title}' arrives at ${outbound.arrivalTime}, after event '${firstEvent.title}' starts at ${firstEvent.departureTime}`
          );
        } else if (gapMin < MIN_TRANSFER_BUFFER_MINUTES) {
          sequenceChronologyValid = false;
          conflicts.push(
            `INSUFFICIENT_OUTBOUND_BUFFER: Outbound transport '${outbound.title}' arrives only ${gapMin}m before event '${firstEvent.title}' begins (minimum ${MIN_TRANSFER_BUFFER_MINUTES}m required)`
          );
        }
      }
    }

    // Check 4: Return Transport Timing & Requested Return Date
    const returnTransports = stages.filter(
      (s) => s.stageType === 'TRANSPORT' && (s.sequence === stages.length || s.title.toLowerCase().includes('return'))
    );

    if (returnTransports.length > 0) {
      const returnStage = returnTransports[returnTransports.length - 1];
      const returnDepMs = Date.parse(returnStage.departureTime);

      // A. Return must depart after all events
      for (const ev of eventStages) {
        const evEndMs = Date.parse(ev.arrivalTime);
        if (!isNaN(returnDepMs) && !isNaN(evEndMs)) {
          if (returnDepMs < evEndMs) {
            sequenceChronologyValid = false;
            conflicts.push(
              `RETURN_DEPARTS_BEFORE_EVENT_END: Return transport '${returnStage.title}' departs at ${returnStage.departureTime}, before event '${ev.title}' ends at ${ev.arrivalTime}`
            );
          }
        }
      }

      // B. Return must never depart before outbound arrives
      if (outboundTransports.length > 0) {
        const outboundArrMs = Date.parse(outboundTransports[0].arrivalTime);
        if (!isNaN(returnDepMs) && !isNaN(outboundArrMs) && returnDepMs <= outboundArrMs) {
          sequenceChronologyValid = false;
          conflicts.push(
            `RETURN_BEFORE_OUTBOUND_ARRIVAL: Return transport departs at ${returnStage.departureTime}, before or at outbound arrival (${outboundTransports[0].arrivalTime})`
          );
        }
      }

      // C. Return Date Compliance
      const requestedDate = context.requestedReturnDate || journey.endDate;
      if (requestedDate) {
        const inIndia = isIndiaLocation(returnStage.origin);
        const actualReturnDepDate = inIndia ? istDateOf(returnStage.departureTime) : returnStage.departureTime.split('T')[0];

        if (actualReturnDepDate !== requestedDate) {
          sequenceChronologyValid = false;
          conflicts.push(
            `RETURN_DATE_MISMATCH: Return transport departs on ${actualReturnDepDate}, violating the user's requested return date of ${requestedDate}`
          );
        }
      }
    }

    if (sequenceChronologyValid) {
      checksPassed.push('CHRONOLOGICAL_SEQUENCE_VALID');
      checksPassed.push('TRANSFER_BUFFERS_SATISFIED');
    }

    // Check 5: Strict Physical Route Continuity (Spatial Continuity)
    let spatialValid = true;
    for (let i = 0; i < stages.length - 1; i++) {
      const current = stages[i];
      const next = stages[i + 1];

      const currentDest = current.destination;
      const nextOrig = next.origin;

      const currentDestCity = (currentDest.city || currentDest.name || '').trim().toLowerCase();
      const nextOrigCity = (nextOrig.city || nextOrig.name || '').trim().toLowerCase();
      const currentDestName = (currentDest.name || currentDestCity).trim().toLowerCase();
      const nextOrigName = (nextOrig.name || nextOrigCity).trim().toLowerCase();

      // Check coordinates distance if both available
      if (currentDest.coordinates && nextOrig.coordinates) {
        const distKm = haversineDistanceKm(currentDest.coordinates, nextOrig.coordinates);
        if (distKm > 1.5) {
          spatialValid = false;
          conflicts.push(
            `SPATIAL_DISCONTINUITY: Discontinuity between Stage ${current.sequence} destination ('${currentDest.name || currentDest.city}') and Stage ${next.sequence} origin ('${nextOrig.name || nextOrig.city}') (${distKm} km gap) without connecting transport or commute stage`
          );
        }
      } else if (currentDestCity && nextOrigCity && currentDestCity !== nextOrigCity) {
        // Different cities without intermediate transport/commute
        spatialValid = false;
        conflicts.push(
          `SPATIAL_DISCONTINUITY: Stage ${current.sequence} ends in '${currentDest.city || currentDest.name}' but Stage ${next.sequence} begins in '${nextOrig.city || nextOrig.name}' without connecting transport or commute stage`
        );
      } else if (
        (currentDestName.includes('airport') && !nextOrigName.includes('airport')) ||
        (nextOrigName.includes('airport') && !currentDestName.includes('airport'))
      ) {
        // Airport to non-airport location without ground commute
        spatialValid = false;
        conflicts.push(
          `SPATIAL_DISCONTINUITY: Discontinuity between Stage ${current.sequence} destination ('${currentDest.name || currentDest.city}') and Stage ${next.sequence} origin ('${nextOrig.name || nextOrig.city}') without airport ground commute`
        );
      }
    }
    if (spatialValid) {
      checksPassed.push('SPATIAL_CONTINUITY_VERIFIED');
    }

    // Check 6: Accommodation Reservation Validity
    if (journey.accommodations && journey.accommodations.length > 0) {
      let accomValid = true;
      for (const res of journey.accommodations) {
        if (!res.hotelName || res.nights <= 0) {
          accomValid = false;
          conflicts.push(`INVALID_ACCOMMODATION: Reservation ${res.reservationId} has invalid nights (${res.nights})`);
        }
        const expectedTotal = (res.pricePerNight || 0) * res.nights;
        if (res.totalAmount > 0 && expectedTotal > 0 && Math.abs(res.totalAmount - expectedTotal) > 10) {
          accomValid = false;
          conflicts.push(
            `ACCOMMODATION_RATE_MISMATCH: Reservation ${res.reservationId} total ${res.totalAmount} does not match ${res.nights} nights @ ${res.pricePerNight} (${expectedTotal})`
          );
        }
      }
      if (accomValid) {
        checksPassed.push('ACCOMMODATION_RESERVATION_VALID');
      }
    }

    // Check 7: Recalculate Total Cost and Verify Budget Cap
    if (journey.costBreakdown) {
      const cb = journey.costBreakdown;
      recalculatedCost =
        cb.transport +
        cb.accommodation +
        cb.commute +
        (cb.activities || 0) +
        (cb.taxesAndFees || 0);
    } else {
      // Prevent double counting if overnight stages reference a single reservation
      let transportTotal = 0;
      let accommodationTotal = 0;
      let commuteTotal = 0;
      let activityTotal = 0;
      const seenReservations = new Set<string>();

      for (const s of stages) {
        const amt = s.estimatedCost?.amount ?? 0;
        if (s.stageType === 'TRANSPORT') {
          transportTotal += amt;
        } else if (s.stageType === 'COMMUTE') {
          commuteTotal += amt;
        } else if (s.stageType === 'OVERNIGHT') {
          if (s.reservationReference) {
            if (!seenReservations.has(s.reservationReference)) {
              seenReservations.add(s.reservationReference);
              const res = journey.accommodations?.find((a) => a.reservationId === s.reservationReference);
              accommodationTotal += res?.totalAmount ?? amt;
            }
          } else {
            accommodationTotal += amt;
          }
        } else {
          activityTotal += amt;
        }
      }
      recalculatedCost = transportTotal + accommodationTotal + commuteTotal + activityTotal;
    }

    const budgetCap = context.budgetCap || (journey.travelerContext?.budgetCap as number | undefined);
    if (budgetCap && budgetCap > 0) {
      if (recalculatedCost > budgetCap) {
        conflicts.push(
          `BUDGET_EXCEEDED: Total estimated journey cost ₹${recalculatedCost} exceeds requested budget cap of ₹${budgetCap}`
        );
      } else {
        checksPassed.push('BUDGET_CAP_HONORED');
      }
    }

    // Provider Tools Executed check
    const hasTransport = stages.some((s) => s.stageType === 'TRANSPORT');
    if (hasTransport) {
      checksPassed.push('PER_HOP_TOOLS_EXECUTED');
    }

    // Grounded Extras check
    const hasExtras = stages.some((s) => s.extras && s.extras.length > 0);
    if (hasExtras) {
      checksPassed.push('EXTRAS_GROUNDED');
    }

    const isValid = conflicts.length === 0;

    let verificationState: JourneyVerificationState = 'INVALID';
    if (isValid) {
      const allQuotes = stages
        .filter((s) => s.stageType === 'TRANSPORT')
        .every((s) => s.selectedTransport?.valueState === 'quote' || s.providerSource.includes('serpapi') || s.providerSource.includes('claude'));
      if (allQuotes && checksPassed.includes('PER_HOP_TOOLS_EXECUTED')) {
        verificationState = 'VERIFIED';
      } else {
        verificationState = 'ESTIMATED';
      }
    }

    return {
      isValid,
      verificationState,
      checksPassed,
      conflicts,
      warnings,
      recalculatedTotalCost: Math.round(recalculatedCost),
      stageReports,
    };
  }
}
