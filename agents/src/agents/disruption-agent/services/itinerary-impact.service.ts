/**
 * Itinerary Impact Analysis Service: Evaluates cascading disruption consequences across complete journeys.
 */

import { getLogger } from '../../../core/logger.js';
import {
  itineraryImpactRepository,
  ItineraryImpactRepository,
} from '../repositories/itinerary-impact.repository.js';
import {
  ConnectionRisk,
  HotelImpact,
  Itinerary,
  ItineraryImpactResult,
  TransferImpact,
} from '../types.js';
import { DisruptionClassifier } from '../utils/disruption-classifier.js';
import { connectionRiskService, ConnectionRiskService } from './connection-risk.service.js';

const logger = getLogger('ItineraryImpactService');

export class ItineraryImpactService {
  constructor(
    private readonly riskService: ConnectionRiskService = connectionRiskService,
    private readonly repo: ItineraryImpactRepository = itineraryImpactRepository,
  ) {}

  async analyzeItinerary(
    itinerary: Itinerary,
    knownDelays?: Record<string, { delayMinutes: number; isCancelled?: boolean; reason?: string }>,
  ): Promise<ItineraryImpactResult> {
    const assessedAt = new Date().toISOString();
    const disruptedSegments: string[] = [];
    const missedConnections: ConnectionRisk[] = [];
    const cascadeConsequences: string[] = [];

    let hotelImpact: HotelImpact | undefined;
    let transferImpact: TransferImpact | undefined;
    let maxDelayMinutes = 0;
    let hasCancellations = false;

    // Cumulative delay tracking
    let cumulativeDelayMinutes = 0;

    // Sort segments chronologically
    const segments = [...itinerary.segments].sort(
      (a, b) => new Date(a.scheduledStart).getTime() - new Date(b.scheduledStart).getTime(),
    );

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const delayInfo = knownDelays?.[seg.segmentId] || knownDelays?.[seg.identifier ?? ''];

      if (delayInfo) {
        if (delayInfo.isCancelled) {
          hasCancellations = true;
          disruptedSegments.push(seg.segmentId);
          cascadeConsequences.push(
            `Primary segment '${seg.title}' (${seg.identifier ?? seg.segmentId}) is CANCELLED.`,
          );
        } else if (delayInfo.delayMinutes > 0) {
          cumulativeDelayMinutes += delayInfo.delayMinutes;
          disruptedSegments.push(seg.segmentId);
          maxDelayMinutes = Math.max(maxDelayMinutes, cumulativeDelayMinutes);
          cascadeConsequences.push(
            `Segment '${seg.title}' is delayed by ${delayInfo.delayMinutes} minutes (Reason: ${delayInfo.reason ?? 'Transit operations'}).`,
          );
        }
      }

      // Check connection with next transit segment
      if (i < segments.length - 1) {
        const nextSeg = segments[i + 1];

        // If next is a connecting flight or train
        if (['flight', 'train', 'metro', 'bus'].includes(nextSeg.type)) {
          const risk = this.riskService.evaluateConnection({
            inboundSegment: seg,
            outboundSegment: nextSeg,
            inboundDelayMinutes: cumulativeDelayMinutes,
          });

          if (risk.riskLevel !== 'LOW') {
            missedConnections.push(risk);
            if (risk.isMissed || risk.riskLevel === 'CRITICAL') {
              cascadeConsequences.push(
                `CRITICAL: Missed connection between '${seg.title}' and '${nextSeg.title}'. Available window: ${risk.availableConnectionMinutes}m (Required: ${risk.minimumConnectionTimeMinutes}m).`,
              );
            } else {
              cascadeConsequences.push(
                `HIGH RISK: Connection between '${seg.title}' and '${nextSeg.title}' is severely compressed to ${risk.availableConnectionMinutes} minutes.`,
              );
            }
          }
        }

        // If next is an airport transfer
        if (nextSeg.type === 'transfer' && cumulativeDelayMinutes > 0) {
          const inboundEndWithDelay =
            new Date(seg.scheduledEnd).getTime() + cumulativeDelayMinutes * 60000;
          const transferStart = new Date(nextSeg.scheduledStart).getTime();
          const toleranceMinutes = nextSeg.minimumConnectionTimeMinutes ?? 20;

          const missedTransfer = inboundEndWithDelay > transferStart + toleranceMinutes * 60000;
          if (missedTransfer || cumulativeDelayMinutes >= 30) {
            transferImpact = {
              segmentId: nextSeg.segmentId,
              transferType: nextSeg.title,
              scheduledDeparture: nextSeg.scheduledStart,
              missedTransfer,
              delayToleranceMinutes: toleranceMinutes,
              notes: missedTransfer
                ? `Transfer departure time missed due to ${cumulativeDelayMinutes}m inbound delay. Driver re-dispatch required.`
                : `Transfer window compressed. Informing dispatch of ${cumulativeDelayMinutes}m delay.`,
            };
            cascadeConsequences.push(transferImpact.notes);
          }
        }

        // If next or downstream is a hotel check-in
        if (nextSeg.type === 'hotel' && cumulativeDelayMinutes > 0) {
          const arrivalAtHotel =
            new Date(seg.scheduledEnd).getTime() + cumulativeDelayMinutes * 60000;
          const checkInDeadlineMs = nextSeg.checkInDeadline
            ? new Date(nextSeg.checkInDeadline).getTime()
            : undefined;

          const deadlinePassed = checkInDeadlineMs ? arrivalAtHotel > checkInDeadlineMs : false;

          if (deadlinePassed || cumulativeDelayMinutes >= 60) {
            hotelImpact = {
              segmentId: nextSeg.segmentId,
              hotelName: nextSeg.title,
              scheduledCheckInStart: nextSeg.scheduledStart,
              checkInDeadline: nextSeg.checkInDeadline,
              lateCheckInRequired: true,
              checkInDeadlinePassed: deadlinePassed,
              notes: deadlinePassed
                ? `Hotel check-in deadline (${nextSeg.checkInDeadline}) will be breached. Immediate hotel notification required to prevent room cancellation / no-show.`
                : `Estimated arrival delayed by ${cumulativeDelayMinutes}m. Hotel should be notified of late check-in.`,
            };
            cascadeConsequences.push(hotelImpact.notes);
          }
        }
      }
    }

    const criticalConnectionsCount = missedConnections.filter(
      c => c.riskLevel === 'CRITICAL' || c.isMissed,
    ).length;
    const highRiskConnectionsCount = missedConnections.filter(c => c.riskLevel === 'HIGH').length;

    const urgency = DisruptionClassifier.determineOverallUrgency({
      hasCancellations,
      criticalConnectionsCount,
      highRiskConnectionsCount,
      maxDelayMinutes,
    });

    const hasDisruptions =
      hasCancellations ||
      disruptedSegments.length > 0 ||
      missedConnections.length > 0 ||
      Boolean(hotelImpact) ||
      Boolean(transferImpact);

    let recommendedActionSummary = 'All segments are currently operating normally on schedule.';
    if (hasCancellations || criticalConnectionsCount > 0) {
      recommendedActionSummary =
        'URGENT: Rebooking required immediately for missed/cancelled segments. Coordinate with operating carrier and notify downstream hotel/transfers.';
    } else if (highRiskConnectionsCount > 0 || urgency === 'high') {
      recommendedActionSummary =
        'Prepare backup connections and notify transfer drivers of incoming delay. Fast-track through transit security if available.';
    } else if (urgency === 'medium') {
      recommendedActionSummary =
        'Monitor transit progress. Maintain check on boarding gate announcements.';
    }

    const impactResult: ItineraryImpactResult = {
      itineraryId: itinerary.itineraryId,
      userId: itinerary.userId,
      assessedAt,
      hasDisruptions,
      disruptedSegments,
      missedConnections,
      hotelImpact,
      transferImpact,
      cascadeConsequences,
      overallUrgency: urgency,
      recommendedActionSummary,
    };

    // Asynchronously save to repository
    this.repo.save(impactResult).catch(err => {
      logger.warn(`Failed to persist itinerary impact: ${(err as Error).message}`);
    });

    return impactResult;
  }
}

export const itineraryImpactService = new ItineraryImpactService();
