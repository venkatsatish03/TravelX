/**
 * Connection & Missed-Connection Risk Calculation Service.
 */

import { ConnectionRisk, ItinerarySegment } from '../types.js';
import { DelayCalculator } from '../utils/delay-calculator.js';
import { DisruptionClassifier } from '../utils/disruption-classifier.js';

export class ConnectionRiskService {
  /**
   * Evaluates connection risk between an inbound transit segment and an outbound transit segment.
   */
  evaluateConnection(params: {
    inboundSegment: ItinerarySegment;
    outboundSegment: ItinerarySegment;
    inboundDelayMinutes?: number;
  }): ConnectionRisk {
    const { inboundSegment, outboundSegment } = params;
    const inboundDelay = params.inboundDelayMinutes ?? 0;

    const { scheduledMinutes, availableMinutes } =
      DelayCalculator.calculateAvailableConnectionMinutes(
        inboundSegment.scheduledEnd,
        inboundDelay,
        outboundSegment.scheduledStart,
      );

    // Default MCT: 60m domestic, 90m if international or unstated
    const isDomestic =
      inboundSegment.origin &&
      outboundSegment.destination &&
      inboundSegment.origin.slice(0, 2) === outboundSegment.destination.slice(0, 2);

    const defaultMct = isDomestic ? 60 : 90;
    const mct = outboundSegment.minimumConnectionTimeMinutes ?? defaultMct;

    const terminalChange = Boolean(
      inboundSegment.terminal &&
      outboundSegment.terminal &&
      inboundSegment.terminal.trim().toUpperCase() !==
        outboundSegment.terminal.trim().toUpperCase(),
    );

    const isSameTicket = outboundSegment.ticketType !== 'separate_ticket';

    const classification = DisruptionClassifier.evaluateConnectionRisk({
      availableMinutes,
      mctMinutes: mct,
      terminalChange,
      isSameTicket,
    });

    return {
      connectionPair: {
        fromSegmentId: inboundSegment.segmentId,
        toSegmentId: outboundSegment.segmentId,
      },
      scheduledConnectionMinutes: scheduledMinutes,
      inboundDelayMinutes: inboundDelay,
      availableConnectionMinutes: availableMinutes,
      minimumConnectionTimeMinutes: mct,
      terminalChange,
      isSameTicket,
      riskLevel: classification.riskLevel,
      reasons: classification.reasons,
      isMissed: classification.isMissed,
    };
  }
}

export const connectionRiskService = new ConnectionRiskService();
