/**
 * Layover API Routes
 *
 * Dedicated endpoints for Intelligent Multimodal Layover Experience:
 *  - POST /layover/detect: Detects connection hubs, buffers, risks, and usable free time.
 *  - POST /layover/plan: Full multimodal layover planning with grounded dining, attractions,
 *    medical facilities, and chronological return-safe itineraries.
 */

import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  JourneySegmentSchema,
  LayoverExperienceRequestSchema,
} from '../../shared/contracts/layover.schema.js';
import { layoverOrchestratorService } from '../../runtime/layover/layover-orchestrator.service.js';
import { getLogger } from '../../core/logger.js';

const logger = getLogger('LayoverRoutes');

const DetectConnectionRequestSchema = z.object({
  journeySegments: z.array(JourneySegmentSchema).min(1),
});

export const layoverRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  /**
   * POST /layover/detect
   * Detects connections, layover buffers, and usable free time across journey segments.
   */
  app.post(
    '/layover/detect',
    async (request: FastifyRequest<{ Body: unknown }>, reply: FastifyReply) => {
      const parseResult = DetectConnectionRequestSchema.safeParse(request.body);

      if (!parseResult.success) {
        logger.warn({ issues: parseResult.error.issues }, 'Invalid layover detect payload');
        return reply.status(400).send({
          success: false,
          error: 'Validation failed for journey segments.',
          details: parseResult.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        });
      }

      try {
        const connections = layoverOrchestratorService.detectConnections(
          parseResult.data.journeySegments
        );
        return reply.status(200).send({
          success: true,
          totalConnections: connections.length,
          connections,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error({ err: msg }, 'Failed to detect journey connections');
        return reply.status(500).send({
          success: false,
          error: msg,
        });
      }
    }
  );

  /**
   * POST /layover/plan
   * Full end-to-end intelligent layover experience planning.
   */
  app.post(
    '/layover/plan',
    async (request: FastifyRequest<{ Body: unknown }>, reply: FastifyReply) => {
      const parseResult = LayoverExperienceRequestSchema.safeParse(request.body);

      if (!parseResult.success) {
        logger.warn({ issues: parseResult.error.issues }, 'Invalid layover plan request payload');
        return reply.status(400).send({
          success: false,
          error: 'Validation failed for layover plan request.',
          details: parseResult.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        });
      }

      try {
        const userId = (request.headers['x-user-id'] as string) || undefined;
        const response = await layoverOrchestratorService.planLayoverExperience(
          parseResult.data,
          userId
        );
        return reply.status(200).send(response);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.error({ err: msg }, 'Failed to plan layover experience');
        return reply.status(500).send({
          success: false,
          error: msg,
        });
      }
    }
  );
};
