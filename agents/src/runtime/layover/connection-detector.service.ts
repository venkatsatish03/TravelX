/**
 * Connection Detector & Dynamic Buffer Calculation Engine.
 *
 * Implements intelligent multimodal layover and connection detection across:
 * - Flight ➔ Flight
 * - Train ➔ Train
 * - Bus ➔ Bus
 * - Flight ➔ Train / Train ➔ Flight
 * - Flight ➔ Bus / Bus ➔ Flight
 * - Ferry ➔ Train / Intermodal connections
 *
 * Formula:
 * usableFreeTime = scheduledLayoverDuration - transferBuffer - securityBuffer - immigrationBuffer - baggageBuffer - boardingBuffer
 */

import {
  JourneySegment,
  JourneyConnection,
  ConnectionBufferBreakdown,
  ConnectionRiskLevel,
  ConnectionRiskFactor,
  ConnectionHub,
} from '../../shared/contracts/layover.schema.js';
import { getLogger } from '../../core/logger.js';

const logger = getLogger('ConnectionDetectorService');

export class ConnectionDetectorService {
  /**
   * Detects all connections between consecutive journey segments.
   */
  public detectConnections(segments: JourneySegment[]): JourneyConnection[] {
    if (!segments || segments.length < 2) {
      return [];
    }

    // Sort chronologically by departure time
    const sorted = [...segments].sort(
      (a, b) => new Date(a.departureTime).getTime() - new Date(b.departureTime).getTime()
    );

    const connections: JourneyConnection[] = [];

    for (let i = 0; i < sorted.length - 1; i++) {
      const prev = sorted[i];
      const next = sorted[i + 1];

      const connection = this.evaluateConnectionPair(prev, next, i);
      connections.push(connection);
    }

    return connections;
  }

  /**
   * Evaluates a single consecutive pair of segments.
   */
  public evaluateConnectionPair(
    prev: JourneySegment,
    next: JourneySegment,
    index: number = 0
  ): JourneyConnection {
    const arrivalTime = new Date(prev.actualArrivalTime || prev.arrivalTime);
    const departureTime = new Date(next.actualDepartureTime || next.departureTime);

    // Calculate scheduled duration in minutes
    const scheduledLayoverMinutes = Math.max(
      0,
      Math.round((departureTime.getTime() - arrivalTime.getTime()) / (1000 * 60))
    );

    // Hub and location inspection
    const arrivalLoc = prev.destination;
    const departureLoc = next.origin;

    const isSameCode = Boolean(arrivalLoc.code && departureLoc.code && arrivalLoc.code === departureLoc.code);
    const isSameName = arrivalLoc.name.trim().toLowerCase() === departureLoc.name.trim().toLowerCase();
    const isSameCity = Boolean(
      arrivalLoc.city && departureLoc.city && arrivalLoc.city.toLowerCase() === departureLoc.city.toLowerCase()
    );

    const isTerminalChange = Boolean(
      arrivalLoc.terminal &&
      departureLoc.terminal &&
      arrivalLoc.terminal.toLowerCase() !== departureLoc.terminal.toLowerCase()
    );

    const isHubChange = (!isSameCode && !isSameName) && isSameCity;

    // Check international status (e.g. different countries, or cross-border flights)
    const isInternational = Boolean(
      prev.origin.country &&
      next.destination.country &&
      prev.origin.country !== next.destination.country
    );

    // Check overnight connection (arrival date !== departure date or span 00:00 - 05:00)
    const arrivalDateStr = arrivalTime.toISOString().split('T')[0];
    const departureDateStr = departureTime.toISOString().split('T')[0];
    const isOvernight = arrivalDateStr !== departureDateStr || scheduledLayoverMinutes >= 360;

    // Calculate dynamic buffers
    const buffers = this.calculateDynamicBuffers({
      prevMode: prev.transportMode,
      nextMode: next.transportMode,
      isTerminalChange,
      isHubChange,
      isInternational,
      isSelfTransfer: prev.isSelfTransfer || next.isSelfTransfer,
      isOvernight,
    });

    const usableFreeTimeMinutes = scheduledLayoverMinutes - buffers.totalBufferMinutes;

    // Risk factors and level
    const riskFactors: ConnectionRiskFactor[] = [];

    if (isHubChange) {
      if (prev.transportMode === 'FLIGHT' && next.transportMode === 'FLIGHT') {
        riskFactors.push('AIRPORT_CHANGE');
      } else if (prev.transportMode === 'TRAIN' && next.transportMode === 'TRAIN') {
        riskFactors.push('STATION_CHANGE');
      }
    }

    if (isTerminalChange) {
      riskFactors.push('TERMINAL_CHANGE');
    }

    if (prev.isSelfTransfer || next.isSelfTransfer) {
      riskFactors.push('SELF_TRANSFER');
      riskFactors.push('SEPARATE_TICKETS');
    }

    if (isInternational) {
      riskFactors.push('INTERNATIONAL_IMMIGRATION');
    }

    if (isOvernight) {
      riskFactors.push('OVERNIGHT_LAYOVER');
    }

    if (scheduledLayoverMinutes < 45) {
      riskFactors.push('SHORT_LAYOVER');
    }

    if (usableFreeTimeMinutes <= 0) {
      riskFactors.push('INSUFFICIENT_BUFFER');
      riskFactors.push('TIGHT_CONNECTION');
    } else if (usableFreeTimeMinutes < 30) {
      riskFactors.push('TIGHT_CONNECTION');
    }

    const riskLevel = this.determineRiskLevel(
      scheduledLayoverMinutes,
      usableFreeTimeMinutes,
      riskFactors
    );

    // Determine connection hub attributes
    const connectionHub: ConnectionHub = {
      name: departureLoc.name || arrivalLoc.name,
      hubType: this.resolveHubType(prev.transportMode, next.transportMode),
      code: departureLoc.code || arrivalLoc.code,
      city: departureLoc.city || arrivalLoc.city || 'Transit City',
      country: departureLoc.country || arrivalLoc.country,
      coordinates: departureLoc.coordinates || arrivalLoc.coordinates || {
        latitude: 28.5562, // Default fallback (e.g. DEL)
        longitude: 77.1000,
      },
      arrivalTerminalOrPlatform: arrivalLoc.terminal || arrivalLoc.platform,
      departureTerminalOrPlatform: departureLoc.terminal || departureLoc.platform,
    };

    return {
      connectionId: `conn_${prev.segmentId}_to_${next.segmentId}_${index}`,
      previousSegment: prev,
      nextSegment: next,
      connectionHub,
      scheduledLayoverMinutes,
      buffers,
      usableFreeTimeMinutes,
      riskLevel,
      riskFactors,
      isTerminalChange,
      isHubChange,
      isOvernight,
      isInternational,
    };
  }

  /**
   * Computes dynamic buffer breakdown based on transport mode and connection conditions.
   */
  private calculateDynamicBuffers(params: {
    prevMode: JourneySegment['transportMode'];
    nextMode: JourneySegment['transportMode'];
    isTerminalChange: boolean;
    isHubChange: boolean;
    isInternational: boolean;
    isSelfTransfer: boolean;
    isOvernight: boolean;
  }): ConnectionBufferBreakdown {
    const isFlightConnection = params.prevMode === 'FLIGHT' || params.nextMode === 'FLIGHT';
    const isIntermodal = params.prevMode !== params.nextMode;

    // 1. Transfer Buffer (between terminals or stations)
    let transferBufferMinutes = 15;
    if (params.isHubChange) {
      // Transfer across city (e.g. Airport change or Station change)
      transferBufferMinutes = 90;
    } else if (params.isTerminalChange) {
      // Terminal change at large airport
      transferBufferMinutes = isFlightConnection ? 35 : 20;
    } else if (isIntermodal) {
      // e.g. Airport to Metro/Train station
      transferBufferMinutes = 40;
    }

    // 2. Security Buffer
    let securityBufferMinutes = 15;
    if (params.nextMode === 'FLIGHT') {
      securityBufferMinutes = params.isInternational ? 60 : 40;
    } else if (params.nextMode === 'TRAIN') {
      securityBufferMinutes = 15;
    }

    // 3. Immigration & Customs Buffer
    let immigrationBufferMinutes = 0;
    if (params.isInternational) {
      immigrationBufferMinutes = isFlightConnection ? 45 : 30;
    }

    // 4. Baggage Buffer (reclaim and recheck)
    let baggageBufferMinutes = 0;
    if (params.isSelfTransfer) {
      baggageBufferMinutes = isFlightConnection ? 45 : 20;
    }

    // 5. Boarding Buffer (gate closes before scheduled departure)
    let boardingBufferMinutes = 15;
    if (params.nextMode === 'FLIGHT') {
      boardingBufferMinutes = 30; // Flight gates close 20-30m before pushback
    } else if (params.nextMode === 'TRAIN' || params.nextMode === 'BUS') {
      boardingBufferMinutes = 15;
    }

    const totalBufferMinutes =
      transferBufferMinutes +
      securityBufferMinutes +
      immigrationBufferMinutes +
      baggageBufferMinutes +
      boardingBufferMinutes;

    const explanationParts: string[] = [
      `Transfer: ${transferBufferMinutes}m`,
      `Security: ${securityBufferMinutes}m`,
      `Boarding: ${boardingBufferMinutes}m`,
    ];
    if (immigrationBufferMinutes > 0) explanationParts.push(`Immigration: ${immigrationBufferMinutes}m`);
    if (baggageBufferMinutes > 0) explanationParts.push(`Baggage Re-check: ${baggageBufferMinutes}m`);

    return {
      transferBufferMinutes,
      securityBufferMinutes,
      immigrationBufferMinutes,
      baggageBufferMinutes,
      boardingBufferMinutes,
      totalBufferMinutes,
      isEstimated: true,
      bufferExplanation: `Estimated mandatory connection buffers (${explanationParts.join(', ')})`,
    };
  }

  /**
   * Evaluates overall connection risk.
   */
  private determineRiskLevel(
    scheduledMinutes: number,
    usableMinutes: number,
    factors: ConnectionRiskFactor[]
  ): ConnectionRiskLevel {
    if (usableMinutes < 0) {
      return 'CRITICAL';
    }

    if (factors.includes('AIRPORT_CHANGE') && scheduledMinutes < 180) {
      return 'CRITICAL';
    }

    if (factors.includes('SELF_TRANSFER') && scheduledMinutes < 120) {
      return 'HIGH';
    }

    if (usableMinutes < 30 || factors.includes('AIRPORT_CHANGE')) {
      return 'HIGH';
    }

    if (factors.includes('TERMINAL_CHANGE') || factors.includes('INTERNATIONAL_IMMIGRATION') || usableMinutes < 75) {
      return 'MEDIUM';
    }

    return 'LOW';
  }

  private resolveHubType(prev: JourneySegment['transportMode'], next: JourneySegment['transportMode']) {
    if (prev === 'FLIGHT' && next === 'FLIGHT') return 'AIRPORT';
    if (prev === 'TRAIN' && next === 'TRAIN') return 'RAILWAY_STATION';
    if (prev === 'BUS' && next === 'BUS') return 'BUS_TERMINAL';
    if (prev === 'FERRY' && next === 'FERRY') return 'FERRY_PORT';
    return 'MULTIMODAL_HUB';
  }
}

export const connectionDetectorService = new ConnectionDetectorService();

