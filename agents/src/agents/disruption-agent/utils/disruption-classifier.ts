/**
 * Classification utilities for disruption severity, connection risks, and operational impacts.
 */

import { ConnectionRiskLevel } from '../types.js';

export class DisruptionClassifier {
  /**
   * Evaluates connection risk based on available minutes, minimum connection time (MCT),
   * terminal changes, and ticket type.
   */
  static evaluateConnectionRisk(params: {
    availableMinutes: number;
    mctMinutes: number;
    terminalChange: boolean;
    isSameTicket: boolean;
  }): {
    riskLevel: ConnectionRiskLevel;
    reasons: string[];
    isMissed: boolean;
  } {
    const reasons: string[] = [];
    const { availableMinutes, mctMinutes, terminalChange, isSameTicket } = params;

    // Buffer needed for terminal change
    const terminalBuffer = terminalChange ? 20 : 0;
    const requiredMinutes = mctMinutes + terminalBuffer;

    if (availableMinutes <= 0) {
      reasons.push(
        `Inbound flight delay results in negative connection window (${availableMinutes} mins). Flight has already departed or closed for boarding.`,
      );
      if (!isSameTicket) {
        reasons.push(
          'Separate tickets booked: airline will not automatically rebook outbound leg.',
        );
      }
      return {
        riskLevel: 'CRITICAL',
        reasons,
        isMissed: true,
      };
    }

    if (availableMinutes < requiredMinutes) {
      reasons.push(
        `Available connection window (${availableMinutes}m) is below Minimum Connection Time (${requiredMinutes}m including transfer buffer).`,
      );
      if (terminalChange) {
        reasons.push('Inter-terminal transfer required, adding critical walking/shuttle time.');
      }
      if (!isSameTicket) {
        reasons.push(
          'Separate tickets booked: passenger must retrieve baggage and re-clear security.',
        );
      }
      return {
        riskLevel: 'HIGH',
        reasons,
        isMissed: false,
      };
    }

    if (availableMinutes < requiredMinutes + 15) {
      reasons.push(
        `Tight connection (${availableMinutes}m available vs ${requiredMinutes}m required). Minor tarmac delays may jeopardize connection.`,
      );
      return {
        riskLevel: 'MODERATE',
        reasons,
        isMissed: false,
      };
    }

    reasons.push(
      `Comfortable connection window (${availableMinutes}m available exceeding ${requiredMinutes}m requirement).`,
    );
    return {
      riskLevel: 'LOW',
      reasons,
      isMissed: false,
    };
  }

  static determineOverallUrgency(params: {
    hasCancellations: boolean;
    criticalConnectionsCount: number;
    highRiskConnectionsCount: number;
    maxDelayMinutes: number;
  }): 'low' | 'medium' | 'high' | 'critical' {
    if (params.hasCancellations || params.criticalConnectionsCount > 0) {
      return 'critical';
    }
    if (params.highRiskConnectionsCount > 0 || params.maxDelayMinutes >= 120) {
      return 'high';
    }
    if (params.maxDelayMinutes >= 30) {
      return 'medium';
    }
    return 'low';
  }
}
