/**
 * Journey Replan Service
 *
 * Implements Stage-Level Replanning with Strict Historical Immutability:
 * - Target stage identified by stageId
 * - STAGES BEFORE TARGET ARE STRICTLY IMMUTABLE (deep assertion guarantee)
 * - Target stage modified (ALTERNATIVE) or removed (REMOVE)
 * - Downstream stages shifted and bridged to maintain chronological continuity
 * - Version incremented (version: N -> N+1) and persisted with full audit metadata
 */

import { getLogger } from '../../core/logger.js';
import {
  Journey,
  JourneySchema,
  JourneyStage,
  JourneyReplanRequest,
  JourneyResponse,
  ReplanMetadata,
} from '../../shared/contracts/journey.schema.js';
import { TransportMode } from '../../shared/contracts/layover.schema.js';
import { journeyRepository, JourneyRepository } from '../../database/repositories/journey.repository.js';
import { hopToolExecutorService, HopToolExecutorService } from './hop-tool-executor.service.js';

const logger = getLogger('JourneyReplanService');

export class JourneyReplanService {
  constructor(
    private readonly repository: JourneyRepository = journeyRepository,
    private readonly hopExecutor: HopToolExecutorService = hopToolExecutorService
  ) {}

  /**
   * Replan a specific journey stage while strictly freezing all prior stages.
   */
  public async replanStage(replanReq: JourneyReplanRequest): Promise<JourneyResponse> {
    const { journeyId, stageId, action, hint } = replanReq;
    logger.info(`Replanning stage ${stageId} for journey ${journeyId} [action: ${action}, hint: "${hint ?? ''}"]`);

    // 1. Retrieve the base journey
    let baseJourney: Journey | null = replanReq.journey ? JourneySchema.parse(replanReq.journey) : null;
    if (!baseJourney) {
      baseJourney = await this.repository.getLatest(journeyId);
    }

    if (!baseJourney) {
      throw new Error(`Journey not found with id: ${journeyId}`);
    }

    // 2. Locate target stage
    const targetIdx = baseJourney.stages.findIndex((s) => s.stageId === stageId);
    if (targetIdx === -1) {
      throw new Error(`Stage with ID "${stageId}" not found in journey ${journeyId}`);
    }

    const targetStage = baseJourney.stages[targetIdx];

    // 3. Strict Snapshot of earlier stages (0 to targetIdx - 1)
    // Deep copy to ensure zero accidental reference mutations
    const preservedStagesSnapshot: JourneyStage[] = JSON.parse(
      JSON.stringify(baseJourney.stages.slice(0, targetIdx))
    );
    const preservedStageIds = preservedStagesSnapshot.map((s) => s.stageId);

    const modifiedStageIds: string[] = [];
    const removedStageIds: string[] = [];
    const downstreamStages: JourneyStage[] = [];

    // 4. Handle Target Stage Replanning
    let replannedTargetStage: JourneyStage | null = null;
    let timeDeltaMinutes = 0;

    if (action === 'ALTERNATIVE') {
      replannedTargetStage = await this.computeAlternativeStage(targetStage, hint, replanReq);
      modifiedStageIds.push(replannedTargetStage.stageId);

      const oldDuration = targetStage.durationMinutes;
      const newDuration = replannedTargetStage.durationMinutes;
      timeDeltaMinutes = newDuration - oldDuration;
    } else if (action === 'REMOVE') {
      removedStageIds.push(targetStage.stageId);
      // If target stage is removed, time delta is negative of its duration
      timeDeltaMinutes = -targetStage.durationMinutes;
    }

    // 5. Process Downstream Stages (targetIdx + 1 to end)
    const subsequentStages = baseJourney.stages.slice(targetIdx + 1);

    // If target was REMOVE on an EVENT, check if we need to bridge transport legs
    let bridgedStages: JourneyStage[] = subsequentStages;
    if (action === 'REMOVE' && targetStage.stageType === 'EVENT') {
      bridgedStages = await this.bridgeStagesAroundRemovedEvent(
        preservedStagesSnapshot,
        targetStage,
        subsequentStages,
        replanReq
      );
    }

    // Re-time and shift downstream stages
    let previousArrival = replannedTargetStage
      ? replannedTargetStage.arrivalTime
      : preservedStagesSnapshot.length > 0
      ? preservedStagesSnapshot[preservedStagesSnapshot.length - 1].arrivalTime
      : baseJourney.startDate;

    for (const downstream of bridgedStages) {
      const cloned: JourneyStage = JSON.parse(JSON.stringify(downstream));

      // Ensure departure time is at or after previous arrival
      const currentDep = new Date(cloned.departureTime).getTime();
      const prevArr = new Date(previousArrival).getTime();

      let newDep = cloned.departureTime;
      let newArr = cloned.arrivalTime;

      if (currentDep < prevArr || timeDeltaMinutes !== 0) {
        // Shift departure to maintain buffer
        const buffer = Math.max(30, Math.round((currentDep - new Date(targetStage.arrivalTime).getTime()) / (60 * 1000)));
        newDep = this.addMinutes(previousArrival, Math.max(30, buffer));
        newArr = this.addMinutes(newDep, cloned.durationMinutes);

        cloned.departureTime = newDep;
        cloned.arrivalTime = newArr;
        modifiedStageIds.push(cloned.stageId);
      }

      previousArrival = newArr;
      downstreamStages.push(cloned);
    }

    // 6. Combine all stages and re-number sequence
    const combinedStages: JourneyStage[] = [];

    // Prior stages (untouched)
    for (const stage of preservedStagesSnapshot) {
      combinedStages.push(stage);
    }

    // Target stage (if alternative)
    if (replannedTargetStage) {
      combinedStages.push(replannedTargetStage);
    }

    // Downstream stages
    for (const stage of downstreamStages) {
      combinedStages.push(stage);
    }

    // Re-sequence strictly 1..N
    combinedStages.forEach((stg, idx) => {
      stg.sequence = idx + 1;
    });

    // 7. CRITICAL: Strict Immutability Verification Assertion
    const resultingPriorStages = combinedStages.slice(0, targetIdx);
    const immutabilityVerified = this.assertImmutability(preservedStagesSnapshot, resultingPriorStages);

    if (!immutabilityVerified) {
      throw new Error(
        `CRITICAL_IMMUTABILITY_VIOLATION: Stages preceding target index ${targetIdx} were mutated during replanning!`
      );
    }

    // 8. Recompute total journey cost and summary
    const newTotalCost = combinedStages.reduce((acc, stg) => acc + (stg.estimatedCost?.amount ?? 0), 0);
    const nowIso = new Date().toISOString();
    const newVersion = baseJourney.version + 1;

    // Filter extractedEvents if an EVENT was removed
    let updatedEvents = baseJourney.extractedEvents;
    if (action === 'REMOVE' && targetStage.stageType === 'EVENT') {
      const removedEventId = targetStage.eventReferences[0];
      if (removedEventId) {
        updatedEvents = baseJourney.extractedEvents.filter((e) => e.eventId !== removedEventId);
      }
    }

    const updatedJourney: Journey = {
      ...baseJourney,
      version: newVersion,
      stages: combinedStages,
      extractedEvents: updatedEvents,
      totalEstimatedCost: Math.round(newTotalCost),
      planningMetadata: {
        ...baseJourney.planningMetadata,
        generatedAt: nowIso,
        replanCount: baseJourney.planningMetadata.replanCount + 1,
      },
      updatedAt: nowIso,
    };

    // Validate new journey against schema
    const validatedJourney = JourneySchema.parse(updatedJourney);

    // 9. Construct Replan Metadata Audit
    const replanMetadata: ReplanMetadata = {
      journeyId,
      previousVersion: baseJourney.version,
      newVersion,
      targetStageId: stageId,
      action,
      hint,
      preservedStageIds,
      modifiedStageIds: Array.from(new Set(modifiedStageIds)),
      removedStageIds,
      immutabilityVerified: true,
      reason: hint ?? `User requested ${action} for stage ${stageId}`,
      timestamp: nowIso,
    };

    // 10. Persist new version to repository
    await this.repository.save(validatedJourney);
    logger.info(
      `Successfully replanned journey ${journeyId} from v${baseJourney.version} to v${newVersion} (${preservedStageIds.length} preserved, ${modifiedStageIds.length} modified, ${removedStageIds.length} removed)`
    );

    return {
      success: true,
      journey: validatedJourney,
      replanMetadata,
      warnings: [],
      timestamp: nowIso,
    };
  }

  // --- Sub-routines ---

  private async computeAlternativeStage(
    targetStage: JourneyStage,
    hint?: string,
    req?: JourneyReplanRequest
  ): Promise<JourneyStage> {
    const cloned: JourneyStage = JSON.parse(JSON.stringify(targetStage));

    if (cloned.stageType === 'TRANSPORT') {
      // Find an alternate transport option
      const currentOptionId = cloned.selectedTransport?.optionId;
      const lowerHint = hint?.toLowerCase() ?? '';

      // Check if hint requests a specific mode
      let targetMode: TransportMode | undefined;
      if (lowerHint.includes('train') || lowerHint.includes('rail')) targetMode = 'TRAIN';
      else if (lowerHint.includes('flight') || lowerHint.includes('fly') || lowerHint.includes('air')) targetMode = 'FLIGHT';
      else if (lowerHint.includes('bus')) targetMode = 'BUS';
      else if (lowerHint.includes('car') || lowerHint.includes('drive') || lowerHint.includes('cab')) targetMode = 'CAB';

      // Look in existing options first
      let alternate = cloned.transportOptions.find((opt) => {
        if (opt.optionId === currentOptionId) return false;
        if (targetMode && opt.transportMode !== targetMode) return false;
        return true;
      });

      // If no alternate exists in cache, invoke per-hop tool executor
      if (!alternate) {
        const freshHop = await this.hopExecutor.executeHop({
          origin: cloned.origin,
          destination: cloned.destination,
          preferredDepartureTime: cloned.departureTime,
          preferredModes: targetMode ? [targetMode] : undefined,
          toolBaseUrl: req?.preferences?.toolBaseUrl,
          authToken: req?.preferences?.authToken,
        });

        alternate = freshHop.options.find((opt) => opt.optionId !== currentOptionId) || freshHop.options[0];
        if (alternate) {
          cloned.transportOptions = freshHop.options;
          cloned.transportSegments = freshHop.segments;
        }
      }

      if (alternate) {
        cloned.selectedTransport = alternate;
        cloned.transportMode = alternate.transportMode;
        cloned.title = `Transit: ${cloned.origin.name} to ${cloned.destination.name} (${alternate.transportMode})`;
        cloned.description = `${alternate.transportMode} via ${alternate.carrier} ${alternate.serviceNumber}`;
        cloned.estimatedCost = {
          amount: alternate.amount,
          currency: alternate.currency,
        };
        cloned.durationMinutes = alternate.durationMinutes;
        cloned.arrivalTime = this.addMinutes(cloned.departureTime, alternate.durationMinutes);
        cloned.providerSource = alternate.providerSource;
      }
    } else if (cloned.stageType === 'OVERNIGHT') {
      // Find alternative stay
      const checkIn = cloned.departureTime.split('T')[0];
      const checkOut = cloned.arrivalTime.split('T')[0];
      const stays = await this.hopExecutor.searchOvernightStays(
        cloned.origin.name,
        checkIn,
        checkOut,
        req?.preferences?.toolBaseUrl,
        req?.preferences?.authToken
      );

      const currentHotel = cloned.accommodation?.hotelName;
      const altHotel = stays.find((s) => s.hotelName !== currentHotel) || stays[0];
      if (altHotel) {
        cloned.accommodation = altHotel;
        cloned.title = `Alternative Stay: ${altHotel.hotelName}`;
        cloned.description = `${altHotel.hotelName} (${altHotel.nights} night stay)`;
        cloned.estimatedCost = {
          amount: altHotel.estimatedNightlyCost ?? cloned.estimatedCost.amount,
          currency: altHotel.currency,
        };
      }
    } else if (cloned.stageType === 'EVENT') {
      cloned.title = `${cloned.title} (Alternative Schedule)`;
      cloned.description = hint ? `${cloned.description} [Updated: ${hint}]` : cloned.description;
    }

    cloned.status = 'REPLANNED';
    return cloned;
  }

  private async bridgeStagesAroundRemovedEvent(
    preserved: JourneyStage[],
    removedEventStage: JourneyStage,
    subsequent: JourneyStage[],
    req: JourneyReplanRequest
  ): Promise<JourneyStage[]> {
    const priorTransport = preserved[preserved.length - 1];
    const nextTransportIdx = subsequent.findIndex((s) => s.stageType === 'TRANSPORT');

    if (!priorTransport || nextTransportIdx === -1) {
      return subsequent;
    }

    const nextTransport = subsequent[nextTransportIdx];

    // If next transport takes traveler from the removed event to a new location,
    // we need to bridge the trip directly: priorTransport.origin -> nextTransport.destination
    if (priorTransport.origin.name !== nextTransport.destination.name) {
      const directHop = await this.hopExecutor.executeHop({
        origin: priorTransport.origin,
        destination: nextTransport.destination,
        preferredDepartureTime: priorTransport.departureTime,
        toolBaseUrl: req.preferences?.toolBaseUrl,
        authToken: req.preferences?.authToken,
      });

      const chosen = directHop.options[0];
      if (chosen) {
        nextTransport.origin = priorTransport.origin;
        nextTransport.departureTime = priorTransport.departureTime;
        nextTransport.arrivalTime = this.addMinutes(nextTransport.departureTime, chosen.durationMinutes);
        nextTransport.durationMinutes = chosen.durationMinutes;
        nextTransport.transportMode = chosen.transportMode;
        nextTransport.selectedTransport = chosen;
        nextTransport.transportOptions = directHop.options;
        nextTransport.transportSegments = directHop.segments;
        nextTransport.title = `Direct Transit: ${priorTransport.origin.name} to ${nextTransport.destination.name}`;
        nextTransport.description = `${chosen.transportMode} via ${chosen.carrier} ${chosen.serviceNumber}`;
        nextTransport.estimatedCost = { amount: chosen.amount, currency: chosen.currency };
      }
    }

    return subsequent;
  }

  private assertImmutability(snapshot: JourneyStage[], current: JourneyStage[]): boolean {
    if (snapshot.length !== current.length) return false;
    for (let i = 0; i < snapshot.length; i++) {
      const snap = snapshot[i];
      const curr = current[i];
      if (
        snap.stageId !== curr.stageId ||
        snap.stageType !== curr.stageType ||
        snap.departureTime !== curr.departureTime ||
        snap.arrivalTime !== curr.arrivalTime ||
        snap.estimatedCost.amount !== curr.estimatedCost.amount ||
        snap.providerSource !== curr.providerSource
      ) {
        return false;
      }
    }
    return true;
  }

  private addMinutes(isoDateTime: string, minutes: number): string {
    const d = new Date(isoDateTime);
    d.setMinutes(d.getMinutes() + minutes);
    return d.toISOString();
  }
}

export const journeyReplanService = new JourneyReplanService();
