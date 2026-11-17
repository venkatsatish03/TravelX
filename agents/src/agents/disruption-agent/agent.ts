/**
 * Complete AI Travel Disruption Agent for JOURNEY multi-agent engine.
 * Detects, monitors, analyzes, and responds to flights, trains, weather, strikes,
 * connection risks, and multi-segment cascading itinerary impacts.
 */

import { AgentExecutionStatus, AgentName } from '../../config/constants.js';
import { getLogger } from '../../core/logger.js';
import { AbstractBaseAgent } from '../../orchestration/registry.js';
import { AgentResponse } from '../../orchestration/schemas.js';
import { TravelState } from '../../orchestration/state.js';
import { alternativeRouteService } from './services/alternative-route.service.js';
import { flightMonitorService } from './services/flight-monitor.service.js';
import { itineraryImpactService } from './services/itinerary-impact.service.js';
import { strikeMonitorService } from './services/strike-monitor.service.js';
import { trainMonitorService } from './services/train-monitor.service.js';
import { weatherDisruptionService } from './services/weather-disruption.service.js';
import { DisruptionInputSchema, DisruptionOutput, DisruptionOutputSchema } from './schemas.js';
import { Itinerary, TransitType } from './types.js';

const logger = getLogger('DisruptionAgent');

export class DisruptionAgent extends AbstractBaseAgent {
  readonly agentName = AgentName.DISRUPTION;
  readonly description =
    'Monitors flight, rail, and transit disruptions, calculates cascading itinerary impacts, and formulates recovery alternatives.';
  readonly supportedIntents = [
    'flight_status',
    'flight_disruption',
    'train_disruption',
    'transport_disruption',
    'weather_disruption',
    'strike_alert',
    'connection_risk',
    'itinerary_impact',
    'alternative_transport',
    'disruption_recovery',
  ];
  readonly inputSchema = DisruptionInputSchema;
  readonly outputSchema = DisruptionOutputSchema;

  async execute(state: TravelState): Promise<AgentResponse> {
    logger.info({ intent: state.intent, query: state.query }, `Executing ${this.agentName}`);
    const query = state.query || '';
    const tripContext = (state.tripContext as Record<string, unknown>) || {};
    const userContext = (state.userContext as Record<string, unknown>) || {};
    const intent = state.intent || 'flight_disruption';

    const sources: string[] = [];
    const output: DisruptionOutput = {
      isDisrupted: false,
      delayMinutes: 0,
      alternativeOptions: [],
      requiresUserAction: false,
    };

    try {
      // 1. Weather disruption intent
      if (intent === 'weather_disruption') {
        const location =
          (tripContext.destination as string) || (userContext.currentCity as string) || 'Tokyo';
        const alerts = await weatherDisruptionService.getSevereWeatherAndEmergencyAlerts({
          location,
          airportCode: (tripContext.originAirport as string) || (tripContext.airportCode as string),
        });
        output.weatherDisruptions = alerts;
        output.isDisrupted = alerts.some(
          a => a.transportImpactConfirmed || a.severity === 'severe',
        );
        output.explanation = `Retrieved ${alerts.length} meteorological and seismic observations for ${location}.`;
        sources.push('OpenWeatherMap API', 'AviationWeather.gov METAR', 'USGS Earthquake Feed');
        return this.createSuccessResponse(output, sources);
      }

      // 2. Train or transit disruption intent
      if (intent === 'train_disruption' || intent === 'transport_disruption') {
        const trainId =
          (tripContext.trainNumber as string) ||
          (tripContext.serviceId as string) ||
          this.extractServiceId(query) ||
          '12951';

        const transit = await trainMonitorService.lookupTransport(
          trainId,
          (tripContext.transitType as TransitType) || 'train',
          tripContext.origin as string,
          tripContext.destination as string,
        );

        output.transportStatus = transit;
        output.isDisrupted = transit.status !== 'ON_TIME' && transit.status !== 'UNKNOWN';
        output.delayMinutes = transit.delayMinutes ?? 0;
        output.disruptionType = transit.transportType;
        output.explanation = `Transit service ${transit.operator} (${transit.serviceId}) status: ${transit.status}${transit.delayMinutes !== null ? ` (${transit.delayMinutes} min delay)` : ' (delay unverified)'}.`;
        sources.push(transit.sourceMetadata.provider);
        return this.createSuccessResponse(output, sources);
      }

      // 3. Strike alert intent
      if (intent === 'strike_alert') {
        const location = (tripContext.destination as string) || (userContext.currentCity as string);
        const notices = await strikeMonitorService.getOperationalDisruptions(location);
        output.isDisrupted = notices.length > 0;
        output.explanation = `Active operational notices: ${notices.length} advisories identified.`;
        sources.push('OperationalDisruptionIntelligence');
        return this.createSuccessResponse(output, sources);
      }

      // 4. Itinerary impact intent
      if (intent === 'itinerary_impact') {
        const itinerary = tripContext.itinerary as Itinerary | undefined;
        if (itinerary && Array.isArray(itinerary.segments)) {
          const impact = await itineraryImpactService.analyzeItinerary(itinerary);
          output.itineraryImpact = impact;
          output.isDisrupted = impact.hasDisruptions;
          output.explanation = impact.recommendedActionSummary;
          sources.push('ItineraryImpactAnalysisEngine');
          return this.createSuccessResponse(output, sources);
        }
      }

      // 5. Alternative transport intent
      if (intent === 'alternative_transport') {
        const origin = (tripContext.origin as string) || 'Tokyo';
        const destination = (tripContext.destination as string) || 'Osaka';
        const altResult = await alternativeRouteService.findAlternatives({
          origin,
          destination,
          urgency: 'high',
        });
        output.alternativeOptions = altResult.alternatives;
        output.explanation = `Generated ${altResult.alternatives.length} alternative routes between ${origin} and ${destination}.`;
        sources.push('AlternativeRoutingEngine');
        return this.createSuccessResponse(output, sources);
      }

      // 6. Flight status / disruption / recovery default
      const flightNum =
        (tripContext.flightNumber as string) ||
        (tripContext.identifier as string) ||
        this.extractFlightNumber(query) ||
        'NH880';

      const flight = await flightMonitorService.lookupFlight(flightNum, tripContext.date as string);
      output.flightStatus = flight;
      output.isDisrupted = flight.status === 'DELAYED' || flight.status === 'CANCELLED';
      output.delayMinutes = flight.delayMinutes ?? 0;
      output.disruptionType = 'flight';
      sources.push(flight.sourceMetadata.provider);

      if (output.isDisrupted && flight.originAirport && flight.destinationAirport) {
        output.requiresUserAction = true;
        const altsResult = await alternativeRouteService.findAlternatives({
          origin: flight.originAirport,
          destination: flight.destinationAirport,
          urgency: 'high',
        });
        output.alternativeOptions = altsResult.alternatives;
      }

      output.explanation = `Flight ${flight.flightNumber} status: ${flight.status}. Delay: ${flight.delayMinutes} minutes.`;
      return this.createSuccessResponse(output, sources);
    } catch (err) {
      logger.error({ err }, 'DisruptionAgent execution failed');
      return {
        agentName: this.agentName,
        status: AgentExecutionStatus.FAILURE,
        result: null,
        confidence: 0.0,
        sources,
        retrievedAt: new Date().toISOString(),
        warnings: [(err as Error).message],
        requiresUserAction: false,
        error: (err as Error).message,
      };
    }
  }

  private extractFlightNumber(text: string): string | null {
    const match = text.match(/\b([A-Z0-9]{2,3})\s*(\d{1,4})\b/i);
    return match ? `${match[1].toUpperCase()}${match[2]}` : null;
  }

  private extractServiceId(text: string): string | null {
    const match = text.match(/\b(\d{5})\b/);
    return match ? match[1] : null;
  }
}
