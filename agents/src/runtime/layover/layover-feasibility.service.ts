/**
 * Layover Feasibility Service
 *
 * Safety & Regulatory evaluation for connection layovers.
 * Evaluates whether a traveler can safely leave the connection hub based on:
 *  - Usable free time after all mandatory buffers (transfer, security, immigration, baggage, boarding)
 *  - Transit visa exemptions and international border controls
 *  - Baggage re-check / self-transfer liabilities
 *  - Station or airport transfer friction
 *  - Re-entry lead times to avoid missed onward departures
 *
 * Integrates directly with Safety Agent guidelines and consular rules.
 */

import { getLogger } from '../../core/logger.js';
import {
  JourneyConnection,
  LayoverFeasibilityStatus,
  LayoverSafetyAssessment,
} from '../../shared/contracts/layover.schema.js';

const logger = getLogger('LayoverFeasibilityService');

export class LayoverFeasibilityService {
  /**
   * Assess safety and operational feasibility of leaving the connection hub.
   */
  public assessLayover(
    connection: JourneyConnection,
    traveler?: {
      passportCountry?: string;
      hasTransitVisa?: boolean;
    }
  ): LayoverSafetyAssessment {
    const { usableFreeTimeMinutes, buffers, isInternational, isHubChange, riskFactors } = connection;
    const isSelfTransfer = connection.previousSegment.isSelfTransfer || connection.nextSegment.isSelfTransfer;

    // Minimum buffer needed to re-enter hub and reach departure gate/platform
    // For flights: security (40-60m) + boarding (30m) = 70-90m
    // For trains/buses: 20-30m
    const isFlightDeparture = connection.nextSegment.transportMode === 'FLIGHT';
    const reEntryBufferMinutes = isFlightDeparture
      ? buffers.securityBufferMinutes + buffers.boardingBufferMinutes + (isInternational ? 30 : 10)
      : buffers.securityBufferMinutes + buffers.boardingBufferMinutes;

    let status: LayoverFeasibilityStatus = 'SAFE_TO_EXPLORE';
    let canLeaveHub = true;
    let summary = '';
    const disclaimers: string[] = [
      'Boarding gates strictly close 15-30 minutes prior to scheduled flight departures.',
      'Allow ample buffer for unexpected ground transit congestion or elevated security queues.',
    ];

    const visaRequirements = {
      required: isInternational ? ('UNKNOWN' as const) : false,
      transitVisaExemption: isInternational ? ('UNKNOWN' as const) : true,
      notes: isInternational
        ? 'Leaving international airside requires clearing border control and possessing valid entry clearance or transit visa waiver for the layover country.'
        : 'Domestic connection: No customs or passport control required.',
    };

    // Decision Logic
    if (usableFreeTimeMinutes <= 45) {
      status = 'DO_NOT_LEAVE_HUB';
      canLeaveHub = false;
      summary = `Layover of ${connection.scheduledLayoverMinutes}m provides only ${usableFreeTimeMinutes}m of usable free time after mandatory buffers (${buffers.totalBufferMinutes}m). Leaving the terminal poses an extreme risk of missing your onward flight.`;
      disclaimers.push('Remain airside / inside the transit zone. Explore terminal dining and quiet lounges only.');
    } else if (usableFreeTimeMinutes < 120) {
      status = 'STAY_NEAR_HUB';
      canLeaveHub = false;
      summary = `With ${usableFreeTimeMinutes}m of free time, you should remain inside or immediately adjacent to the hub concourse. Ground transit delays could compromise your departure.`;
      disclaimers.push('Recommended activities: airport/station lounges, seated dining within concourse, or nap pods.');
    } else if (usableFreeTimeMinutes < 210) {
      status = 'CAUTION';
      canLeaveHub = true;
      summary = `You have ${usableFreeTimeMinutes}m of usable free time. A brief excursion to nearby attractions (within 3-5 km or on a direct express train link) is feasible if planned with strict discipline.`;
      disclaimers.push(`Ensure you return to the terminal entrance by at least ${reEntryBufferMinutes} minutes before your onward departure time.`);
    } else {
      status = 'SAFE_TO_EXPLORE';
      canLeaveHub = true;
      summary = `Substantial layover with ${usableFreeTimeMinutes}m (${Math.floor(usableFreeTimeMinutes / 60)}h ${usableFreeTimeMinutes % 60}m) of usable time. Safe to explore city attractions, authentic local dining, and cultural landmarks.`;
    }

    // Risk Factor Adjustments
    if (isHubChange) {
      disclaimers.push('Important: Connection involves changing hubs (e.g., airport to airport or train station). Direct transfer must be prioritized before any leisure activity.');
      if (status === 'SAFE_TO_EXPLORE') status = 'CAUTION';
    }

    if (isSelfTransfer) {
      disclaimers.push('Self-transfer journey: You must retrieve checked baggage and re-check with the onward carrier. The airline will not protect missed connections on separate tickets.');
      if (status === 'SAFE_TO_EXPLORE') status = 'CAUTION';
    }

    if (isInternational && traveler?.hasTransitVisa === false) {
      status = 'DO_NOT_LEAVE_HUB';
      canLeaveHub = false;
      visaRequirements.required = true;
      visaRequirements.transitVisaExemption = false;
      visaRequirements.notes = 'Entry into the country is prohibited without a valid entry or transit visa. You must remain in the international transit area.';
      summary = 'International connection without entry authorization: Do not attempt to exit immigration. Enjoy airside facilities.';
    }

    const securityAndImmigrationNotes = isInternational
      ? `Re-entering requires: 1) Passing security screening, 2) Exit passport control / immigration clearance, 3) Walking to departure gate. Estimated time needed: ${reEntryBufferMinutes} minutes.`
      : `Re-entering requires: Security screening checkpoint and transit to departure gate/platform. Estimated time needed: ${reEntryBufferMinutes} minutes.`;

    logger.info(
      {
        connectionId: connection.connectionId,
        hub: connection.connectionHub.name,
        usableFreeTimeMinutes,
        status,
        canLeaveHub,
      },
      'Completed layover feasibility assessment'
    );

    return {
      status,
      summary,
      canLeaveHub,
      visaRequirements,
      securityAndImmigrationNotes,
      reEntryBufferMinutes,
      disclaimers,
    };
  }
}

export const layoverFeasibilityService = new LayoverFeasibilityService();

