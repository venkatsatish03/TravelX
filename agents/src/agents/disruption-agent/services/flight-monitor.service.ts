/**
 * Flight Monitoring Service.
 */

import { getLogger } from '../../../core/logger.js';
import { flightDataProvider, FlightDataProvider } from '../providers/flight-data.provider.js';
import {
  disruptionRepository,
  DisruptionRepository,
} from '../repositories/disruption.repository.js';
import { FlightStatus } from '../types.js';
import { DelayCalculator } from '../utils/delay-calculator.js';

const logger = getLogger('FlightMonitorService');

export class FlightMonitorService {
  constructor(
    private readonly flightProvider: FlightDataProvider = flightDataProvider,
    private readonly repo: DisruptionRepository = disruptionRepository,
  ) {}

  async lookupFlight(flightNumber: string, date?: string): Promise<FlightStatus> {
    const flight = await this.flightProvider.lookupFlight(flightNumber, date);

    // Calculate delay if departure times exist
    if (flight.scheduledDeparture && (flight.actualDeparture || flight.estimatedDeparture)) {
      const delay = DelayCalculator.calculateDelayMinutes(
        flight.scheduledDeparture,
        flight.actualDeparture || flight.estimatedDeparture || undefined,
      );
      flight.delayMinutes = delay;
      if (delay >= 15 && flight.status === 'SCHEDULED') {
        flight.status = 'DELAYED';
      }
    }

    // Persist to repository asynchronously
    if (flight.status !== 'UNKNOWN') {
      this.repo
        .save({
          _id: `FLIGHT-${flight.flightNumber}-${date || 'today'}`,
          type: 'flight',
          identifier: flight.flightNumber,
          location: `${flight.originAirport}->${flight.destinationAirport}`,
          status: flight.status,
          details: flight as unknown as Record<string, unknown>,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .catch(err => logger.debug(`Failed to save flight record: ${(err as Error).message}`));
    }

    return flight;
  }

  async checkAirportAdverseWeather(airportCode: string): Promise<Record<string, unknown> | null> {
    return this.flightProvider.checkAirportConditions(airportCode);
  }
}

export const flightMonitorService = new FlightMonitorService();
