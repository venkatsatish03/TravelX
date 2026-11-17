/**
 * Dedicated Flights Search API Routes for JOURNEY AI ENGINE.
 *
 * Implements real-time flight search via SerpApi Google Flights API.
 * Provides normalized flight results with strict price & booking safety tags.
 */

import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import {
  FlightSearchRequestSchema,
  FlightSearchResponseSchema,
  FlightSearchRequest,
} from '../../shared/contracts/flight-search.schema.js';
import { serpApiFlightSearchProvider } from '../../integrations/transport/serpapi-flight-search.provider.js';
import { getLogger } from '../../core/logger.js';

const logger = getLogger('FlightsRoutes');

export const flightsRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  /**
   * POST /flights/search
   * Real-time flight search via SerpApi Google Flights
   */
  app.post(
    '/flights/search',
    async (request: FastifyRequest<{ Body: unknown }>, reply: FastifyReply) => {
      // 1. Schema Validation
      const parseResult = FlightSearchRequestSchema.safeParse(request.body);

      if (!parseResult.success) {
        logger.warn({ issues: parseResult.error.issues }, 'Invalid flight search request payload');
        return reply.status(400).send({
          success: false,
          provider: 'SERPAPI',
          searchStatus: 'ERROR',
          bookingStatus: 'NOT_SUPPORTED',
          searchTimestamp: new Date().toISOString(),
          currency: 'INR',
          totalResults: 0,
          flights: [],
          warnings: parseResult.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
          error: 'Validation failed for flight search parameters.',
        });
      }

      const params: FlightSearchRequest = parseResult.data;

      // 2. Execute Flight Search via SerpApi Provider
      try {
        const response = await serpApiFlightSearchProvider.searchFlights(params);
        return reply.status(200).send(response);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error({ err: msg }, 'Unhandled error in flight search endpoint');
        return reply.status(500).send({
          success: false,
          provider: 'SERPAPI',
          searchStatus: 'ERROR',
          bookingStatus: 'NOT_SUPPORTED',
          searchTimestamp: new Date().toISOString(),
          currency: params.currency || 'INR',
          totalResults: 0,
          flights: [],
          warnings: ['An unexpected error occurred while querying the flight search provider.'],
          error: msg,
        });
      }
    },
  );
};

