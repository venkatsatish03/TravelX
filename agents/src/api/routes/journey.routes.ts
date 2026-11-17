/**
 * Journey API Routes
 *
 * REST Endpoints for:
 * - POST /journeys/plan: Multi-event natural-language journey planning
 * - POST /journeys/replan: Stage-level replanning with strict historical immutability
 * - GET /journeys/:journeyId: Retrieve current or versioned journey
 * - GET /journeys/:journeyId/versions: Retrieve full version history
 */

import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import {
  JourneyPlanRequestSchema,
  JourneyReplanRequestSchema,
  JourneyResponseSchema,
} from '../../shared/contracts/journey.schema.js';
import { journeyOrchestratorService } from '../../runtime/journey/journey-orchestrator.service.js';
import { journeyReplanService } from '../../runtime/journey/journey-replan.service.js';
import { journeyRepository } from '../../database/repositories/journey.repository.js';
import { getLogger } from '../../core/logger.js';

const logger = getLogger('JourneyRoutes');

export const journeyRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  /**
   * POST /journeys/plan
   * Plan a multi-event journey covering multiple destinations, per-hop tools, and stage extras.
   */
  app.post(
    '/journeys/plan',
    async (request: FastifyRequest<{ Body: unknown }>, reply: FastifyReply) => {
      const parseResult = JourneyPlanRequestSchema.safeParse(request.body);

      if (!parseResult.success) {
        logger.warn({ issues: parseResult.error.issues }, 'Invalid journey plan payload');
        return reply.status(400).send({
          success: false,
          error: 'Validation failed for journey plan request.',
          details: parseResult.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        });
      }

      try {
        const journey = await journeyOrchestratorService.planJourney(parseResult.data);
        return reply.status(200).send({
          success: true,
          journey,
          warnings: journey.warnings,
          timestamp: new Date().toISOString(),
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error({ err: msg }, 'Failed to plan multi-event journey');
        return reply.status(500).send({
          success: false,
          error: msg,
          timestamp: new Date().toISOString(),
        });
      }
    }
  );

  /**
   * POST /journeys/replan
   * Replan a selected stage and downstream stages with strict historical immutability.
   */
  app.post(
    '/journeys/replan',
    async (request: FastifyRequest<{ Body: unknown }>, reply: FastifyReply) => {
      const parseResult = JourneyReplanRequestSchema.safeParse(request.body);

      if (!parseResult.success) {
        logger.warn({ issues: parseResult.error.issues }, 'Invalid journey replan payload');
        return reply.status(400).send({
          success: false,
          error: 'Validation failed for journey replan request.',
          details: parseResult.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        });
      }

      try {
        const result = await journeyReplanService.replanStage(parseResult.data);
        return reply.status(200).send(result);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const statusCode = msg.includes('not found') ? 404 : msg.includes('IMMUTABILITY') ? 409 : 500;
        logger.error({ err: msg, statusCode }, 'Failed to replan journey stage');
        return reply.status(statusCode).send({
          success: false,
          error: msg,
          timestamp: new Date().toISOString(),
        });
      }
    }
  );

  /**
   * GET /journeys/:journeyId
   * Retrieve a journey by ID, optionally specifying version via query param ?version=1.
   */
  app.get(
    '/journeys/:journeyId',
    async (
      request: FastifyRequest<{ Params: { journeyId: string }; Querystring: { version?: string } }>,
      reply: FastifyReply
    ) => {
      const { journeyId } = request.params;
      const versionNum = request.query.version ? parseInt(request.query.version, 10) : undefined;

      try {
        const journey = await journeyRepository.getById(journeyId, versionNum);

        if (!journey) {
          return reply.status(404).send({
            success: false,
            error: `Journey not found with id: ${journeyId}${versionNum ? ` (version ${versionNum})` : ''}`,
            timestamp: new Date().toISOString(),
          });
        }

        return reply.status(200).send({
          success: true,
          journey,
          timestamp: new Date().toISOString(),
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return reply.status(500).send({
          success: false,
          error: msg,
          timestamp: new Date().toISOString(),
        });
      }
    }
  );

  /**
   * GET /journeys/:journeyId/versions
   * Retrieve all historical versions of a journey for audit and comparison.
   */
  app.get(
    '/journeys/:journeyId/versions',
    async (request: FastifyRequest<{ Params: { journeyId: string } }>, reply: FastifyReply) => {
      const { journeyId } = request.params;

      try {
        const versions = await journeyRepository.getAllVersions(journeyId);

        if (!versions || versions.length === 0) {
          return reply.status(404).send({
            success: false,
            error: `No versions found for journey id: ${journeyId}`,
            timestamp: new Date().toISOString(),
          });
        }

        return reply.status(200).send({
          success: true,
          journeyId,
          totalVersions: versions.length,
          versions,
          timestamp: new Date().toISOString(),
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return reply.status(500).send({
          success: false,
          error: msg,
          timestamp: new Date().toISOString(),
        });
      }
    }
  );
};

