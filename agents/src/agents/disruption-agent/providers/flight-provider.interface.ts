/**
 * Provider interface for Flight Data integrations.
 */

import { FlightStatus } from '../types.js';

export interface IFlightProvider {
  readonly providerName: string;
  isConfigured(): boolean;
  lookupFlight(flightNumber: string, date?: string): Promise<FlightStatus>;
  checkAirportConditions(airportCode: string): Promise<Record<string, unknown> | null>;
}
