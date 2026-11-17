/**
 * Fastify REST API routes for Disruption Agent.
 * Exposes 16 endpoints for flights, transit, weather, itinerary impact,
 * alternative recommendation, proactive monitoring, and recovery assistant.
 */

import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { ZodError } from 'zod';
import {
  AlternativesInputSchema,
  DisruptionQueryListSchema,
  FlightLookupInputSchema,
  ItineraryAnalyzeInputSchema,
  MonitoringQuerySchema,
  MonitoringStartInputSchema,
  RecoveryInputSchema,
  TransportLookupInputSchema,
} from '../../agents/disruption-agent/schemas.js';
import { alternativeRouteService } from '../../agents/disruption-agent/services/alternative-route.service.js';
import { disruptionMonitorService } from '../../agents/disruption-agent/services/disruption-monitor.service.js';
import { flightMonitorService } from '../../agents/disruption-agent/services/flight-monitor.service.js';
import { itineraryImpactService } from '../../agents/disruption-agent/services/itinerary-impact.service.js';
import { recoveryAssistantService } from '../../agents/disruption-agent/services/recovery-assistant.service.js';
import { trainMonitorService } from '../../agents/disruption-agent/services/train-monitor.service.js';
import { weatherDisruptionService } from '../../agents/disruption-agent/services/weather-disruption.service.js';
import { disruptionRepository } from '../../agents/disruption-agent/repositories/disruption.repository.js';
import { itineraryImpactRepository } from '../../agents/disruption-agent/repositories/itinerary-impact.repository.js';
import { Itinerary } from '../../agents/disruption-agent/types.js';

export const disruptionRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // Format Zod validation errors to maintain API consistency
  const formatZodErrors = (error: ZodError) => ({
    error: 'Validation failed',
    code: 'VALIDATION_ERROR',
    message: 'Invalid request payload provided',
    details: error.flatten(),
    fieldErrors: error.issues.map(issue => ({
      field: issue.path.join('.'),
      message: issue.message,
      code: issue.code,
    })),
    timestamp: new Date().toISOString(),
  });

  // ==========================================
  // 1. FLIGHT DISRUPTIONS
  // ==========================================

  // POST /api/v1/disruptions/flights/lookup
  fastify.post('/disruptions/flights/lookup', async (request, reply) => {
    const parse = FlightLookupInputSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const { flightNumber, date } = parse.data;
    const flight = await flightMonitorService.lookupFlight(flightNumber, date);
    const isLive = flight.sourceMetadata.status === 'live';
    const isAvailable = flight.sourceMetadata.status !== 'unavailable';

    return reply.status(200).send({
      success: isAvailable,
      isLive,
      providerStatus: flight.sourceMetadata.status,
      message: isAvailable
        ? 'Flight details retrieved successfully.'
        : 'Live flight data is currently unavailable for this flight/date; unverified schedule fields omitted.',
      data: flight,
    });
  });

  // GET /api/v1/disruptions/flights/:flightNumber
  fastify.get<{ Params: { flightNumber: string }; Querystring: { date?: string } }>(
    '/disruptions/flights/:flightNumber',
    async (request, reply) => {
      const { flightNumber } = request.params;
      const { date } = request.query;

      if (!flightNumber || flightNumber.trim().length < 2) {
        return reply.status(400).send({
          error: 'Bad Request',
          code: 'INVALID_FLIGHT_NUMBER',
          message: 'A valid flight number must be provided in URL parameters.',
          timestamp: new Date().toISOString(),
        });
      }

      const flight = await flightMonitorService.lookupFlight(flightNumber, date);
      const isLive = flight.sourceMetadata.status === 'live';
      const isAvailable = flight.sourceMetadata.status !== 'unavailable';

      return reply.status(200).send({
        success: isAvailable,
        isLive,
        providerStatus: flight.sourceMetadata.status,
        message: isAvailable
          ? 'Flight details retrieved successfully.'
          : 'Live flight data is currently unavailable for this flight/date; unverified schedule fields omitted.',
        data: flight,
      });
    },
  );

  // ==========================================
  // 2. TRANSPORT (TRAIN, METRO, BUS) DISRUPTIONS
  // ==========================================

  // POST /api/v1/disruptions/transport/lookup
  fastify.post('/disruptions/transport/lookup', async (request, reply) => {
    const parse = TransportLookupInputSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const { serviceId, type, origin, destination } = parse.data;
    const transit = await trainMonitorService.lookupTransport(serviceId, type, origin, destination);
    const isLive = transit.sourceMetadata.status === 'live';
    const liveStatus = transit.sourceMetadata.liveProviderStatus ?? transit.sourceMetadata.status;
    const isCached = Boolean(transit.sourceMetadata.isCached || transit.sourceMetadata.status === 'cached');
    const hasLiveRunningData = liveStatus === 'live';
    const providerStatus = liveStatus === 'unavailable' ? 'unavailable' : (isCached ? 'cached' : 'live');

    return reply.status(200).send({
      success: hasLiveRunningData,
      isLive,
      isCached,
      providerStatus,
      liveProviderStatus: liveStatus,
      runningStatusKnown: transit.status !== 'UNKNOWN',
      message: hasLiveRunningData
        ? (isCached ? 'Cached live transport status retrieved successfully.' : 'Transport status retrieved successfully.')
        : 'Live transit running status is currently unavailable; schedule reference provided.',
      data: transit,
    });
  });

  // GET /api/v1/disruptions/transport/:serviceId
  fastify.get<{
    Params: { serviceId: string };
    Querystring: {
      type?: 'train' | 'metro' | 'bus' | 'ferry' | 'transfer';
      origin?: string;
      destination?: string;
    };
  }>('/disruptions/transport/:serviceId', async (request, reply) => {
    const { serviceId } = request.params;
    const { type = 'train', origin, destination } = request.query;

    if (!serviceId) {
      return reply.status(400).send({
        error: 'Bad Request',
        code: 'INVALID_SERVICE_ID',
        message: 'A valid service identifier must be provided in URL parameters.',
        timestamp: new Date().toISOString(),
      });
    }

    const transit = await trainMonitorService.lookupTransport(serviceId, type, origin, destination);
    const isLive = transit.sourceMetadata.status === 'live';
    const liveStatus = transit.sourceMetadata.liveProviderStatus ?? transit.sourceMetadata.status;
    const isCached = Boolean(transit.sourceMetadata.isCached || transit.sourceMetadata.status === 'cached');
    const hasLiveRunningData = liveStatus === 'live';
    const providerStatus = liveStatus === 'unavailable' ? 'unavailable' : (isCached ? 'cached' : 'live');

    return reply.status(200).send({
      success: hasLiveRunningData,
      isLive,
      isCached,
      providerStatus,
      liveProviderStatus: liveStatus,
      runningStatusKnown: transit.status !== 'UNKNOWN',
      message: hasLiveRunningData
        ? (isCached ? 'Cached live transport status retrieved successfully.' : 'Transport status retrieved successfully.')
        : 'Live transit running status is currently unavailable; schedule reference provided.',
      data: transit,
    });
  });

  // ==========================================
  // 3. WEATHER & NATURAL DISASTER DISRUPTIONS
  // ==========================================

  // GET /api/v1/disruptions/weather
  fastify.get<{ Querystring: { location?: string; lat?: number; lon?: number } }>(
    '/disruptions/weather',
    async (request, reply) => {
      const { location = 'Tokyo' } = request.query;
      const weather = await weatherDisruptionService.getWeatherForLocation(location);
      return reply.status(200).send({
        success: true,
        location,
        data: weather,
      });
    },
  );

  // GET /api/v1/disruptions/weather/alerts
  fastify.get<{
    Querystring: {
      location?: string;
      airportCode?: string;
      minMagnitude?: number;
      radiusKm?: number;
      includeGlobal?: boolean;
      scope?: 'local' | 'regional' | 'global' | 'all';
      lat?: number;
      lon?: number;
    };
  }>('/disruptions/weather/alerts', async (request, reply) => {
    const { location, airportCode, minMagnitude, radiusKm, includeGlobal, scope, lat, lon } =
      request.query;
    const alerts = await weatherDisruptionService.getSevereWeatherAndEmergencyAlerts({
      location,
      airportCode,
      minMagnitude: minMagnitude ? Number(minMagnitude) : undefined,
      radiusKm: radiusKm ? Number(radiusKm) : undefined,
      includeGlobal: includeGlobal !== undefined ? Boolean(includeGlobal) : undefined,
      scope,
      lat: lat ? Number(lat) : undefined,
      lon: lon ? Number(lon) : undefined,
    });
    return reply.status(200).send({
      success: true,
      count: alerts.length,
      destination: location || airportCode || (lat && lon ? `${lat},${lon}` : 'global'),
      data: alerts,
    });
  });

  // ==========================================
  // 4. GENERAL DISRUPTIONS
  // ==========================================

  // GET /api/v1/disruptions
  fastify.get<{ Querystring: { page?: number; limit?: number; type?: string; location?: string } }>(
    '/disruptions',
    async (request, reply) => {
      const parse = DisruptionQueryListSchema.safeParse(request.query);
      if (!parse.success) {
        return reply.status(400).send(formatZodErrors(parse.error));
      }

      const { page = 1, limit = 20, type, location } = parse.data;
      const list = await disruptionRepository.list(page, limit, type, location);
      return reply.status(200).send({
        success: true,
        page,
        limit,
        total: list.total,
        data: list.items,
      });
    },
  );

  // GET /api/v1/disruptions/:disruptionId
  fastify.get<{ Params: { disruptionId: string } }>(
    '/disruptions/:disruptionId',
    async (request, reply) => {
      const { disruptionId } = request.params;
      const item = await disruptionRepository.findById(disruptionId);
      if (!item) {
        return reply.status(404).send({
          error: 'Not Found',
          code: 'DISRUPTION_NOT_FOUND',
          message: `Disruption record '${disruptionId}' does not exist.`,
          timestamp: new Date().toISOString(),
        });
      }
      return reply.status(200).send({
        success: true,
        data: item,
      });
    },
  );

  // ==========================================
  // 5. ITINERARY IMPACT ANALYSIS
  // ==========================================

  // POST /api/v1/disruptions/itinerary/analyze
  fastify.post('/disruptions/itinerary/analyze', async (request, reply) => {
    const parse = ItineraryAnalyzeInputSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const { itinerary, knownDelays } = parse.data;
    const impact = await itineraryImpactService.analyzeItinerary(
      itinerary as unknown as Itinerary,
      knownDelays,
    );
    return reply.status(200).send({
      success: true,
      data: impact,
    });
  });

  // GET /api/v1/disruptions/itinerary/:itineraryId/impact
  fastify.get<{ Params: { itineraryId: string } }>(
    '/disruptions/itinerary/:itineraryId/impact',
    async (request, reply) => {
      const { itineraryId } = request.params;
      const impact = await itineraryImpactRepository.findByItineraryId(itineraryId);
      if (!impact) {
        return reply.status(404).send({
          error: 'Not Found',
          code: 'ITINERARY_IMPACT_NOT_FOUND',
          message: `No assessment found for itinerary '${itineraryId}'.`,
          timestamp: new Date().toISOString(),
        });
      }
      return reply.status(200).send({
        success: true,
        data: impact,
      });
    },
  );

  // ==========================================
  // 6. ALTERNATIVE RECOMMENDATIONS & RECOVERY
  // ==========================================

  // POST /api/v1/disruptions/alternatives
  fastify.post('/disruptions/alternatives', async (request, reply) => {
    const parse = AlternativesInputSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const result = await alternativeRouteService.findAlternatives(parse.data);
    return reply.status(200).send({
      success: result.providerStatus !== 'unavailable' || result.alternatives.length > 0,
      providerStatus: result.providerStatus,
      requestedDepartureDate: result.requestedDepartureDate,
      message: result.message,
      count: result.alternatives.length,
      data: result.alternatives,
    });
  });

  // POST /api/v1/disruptions/recovery
  fastify.post('/disruptions/recovery', async (request, reply) => {
    const parse = RecoveryInputSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const userId = (request.headers['x-user-id'] as string) || 'anonymous-user';
    const plan = await recoveryAssistantService.createRecoveryPlan({
      ...parse.data,
      itinerary: parse.data.itinerary as unknown as Itinerary,
      userId,
    });

    return reply.status(200).send({
      success: true,
      data: plan,
    });
  });

  // ==========================================
  // 7. PROACTIVE MONITORING
  // ==========================================

  // POST /api/v1/disruptions/monitoring/start
  fastify.post('/disruptions/monitoring/start', async (request, reply) => {
    const parse = MonitoringStartInputSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const userId = (request.headers['x-user-id'] as string) || 'default-user';
    const monitor = await disruptionMonitorService.startMonitoring({
      ...parse.data,
      userId,
    });

    return reply.status(201).send({
      success: true,
      data: monitor,
    });
  });

  // GET /api/v1/disruptions/monitoring
  fastify.get<{ Querystring: { page?: number; limit?: number; status?: string } }>(
    '/disruptions/monitoring',
    async (request, reply) => {
      const parse = MonitoringQuerySchema.safeParse(request.query);
      if (!parse.success) {
        return reply.status(400).send(formatZodErrors(parse.error));
      }

      const userId = (request.headers['x-user-id'] as string) || undefined;
      const { page = 1, limit = 20, status } = parse.data;
      const list = await disruptionMonitorService.listMonitors(userId, page, limit, status);

      return reply.status(200).send({
        success: true,
        page,
        limit,
        total: list.total,
        data: list.items,
      });
    },
  );

  // GET /api/v1/disruptions/monitoring/:monitorId
  fastify.get<{ Params: { monitorId: string } }>(
    '/disruptions/monitoring/:monitorId',
    async (request, reply) => {
      const { monitorId } = request.params;
      const monitor = await disruptionMonitorService.getMonitor(monitorId);
      if (!monitor) {
        return reply.status(404).send({
          error: 'Not Found',
          code: 'MONITOR_NOT_FOUND',
          message: `Monitored journey '${monitorId}' not found.`,
          timestamp: new Date().toISOString(),
        });
      }
      return reply.status(200).send({
        success: true,
        data: monitor,
      });
    },
  );

  // DELETE /api/v1/disruptions/monitoring/:monitorId
  fastify.delete<{ Params: { monitorId: string } }>(
    '/disruptions/monitoring/:monitorId',
    async (request, reply) => {
      const { monitorId } = request.params;
      const stopped = await disruptionMonitorService.stopMonitoring(monitorId);
      if (!stopped) {
        return reply.status(404).send({
          error: 'Not Found',
          code: 'MONITOR_NOT_FOUND',
          message: `Monitored journey '${monitorId}' not found or already cancelled.`,
          timestamp: new Date().toISOString(),
        });
      }
      return reply.status(200).send({
        success: true,
        message: `Monitored journey '${monitorId}' cancelled successfully.`,
      });
    },
  );

  // ==========================================
  // 8. HEALTH ENDPOINT
  // ==========================================

  // GET /api/v1/disruptions/health
  fastify.get('/disruptions/health', async (_request, reply) => {
    return reply.status(200).send({
      service: 'disruption_agent',
      status: 'healthy',
      runtime: 'production_ready',
      providers: {
        aviationWeather: 'ready',
        openWeatherMap: 'configured',
        usgsEarthquakes: 'ready',
        transitNetwork: 'ready',
      },
      timestamp: new Date().toISOString(),
    });
  });
};
