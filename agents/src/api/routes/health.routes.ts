/**
 * Health and readiness diagnostic routes in Fastify.
 */

import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { getEnv } from '../../config/env.js';
import { mongoManager } from '../../database/mongodb.js';
import { redisManager } from '../../database/redis.js';
import { externalAPIService } from '../../services/external-api-service.js';

export const healthRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  fastify.get('/health', async (_request, reply) => {
    const env = getEnv();
    return reply.status(200).send({
      status: 'ok',
      appName: env.APP_NAME,
      environment: env.APP_ENV,
      timestamp: new Date().toISOString(),
    });
  });

  fastify.get('/health/providers', async (_request, reply) => {
    const providerStatuses = await externalAPIService.checkAllProvidersHealth();
    return reply.status(200).send({
      status: 'ok',
      timestamp: new Date().toISOString(),
      providers: providerStatuses,
    });
  });

  fastify.get('/ready', async (_request, reply) => {
    const env = getEnv();
    const mongoHealthy = await mongoManager.ping();
    const redisHealthy = await redisManager.ping();
    const providerStatuses = await externalAPIService.checkAllProvidersHealth();

    const isReady = mongoHealthy && redisHealthy;
    const isDevOrTest = env.APP_ENV === 'development' || env.APP_ENV === 'test';
    const overallStatus = isReady ? 'ready' : isDevOrTest ? 'degraded' : 'not_ready';

    const statusCode = overallStatus === 'not_ready' ? 503 : 200;

    return reply.status(statusCode).send({
      status: overallStatus,
      appName: env.APP_NAME,
      environment: env.APP_ENV,
      timestamp: new Date().toISOString(),
      dependencies: {
        mongodb: {
          status: mongoHealthy ? 'connected' : 'disconnected',
          database: env.MONGODB_DATABASE,
        },
        redis: {
          status: redisHealthy ? 'connected' : 'disconnected',
        },
      },
      providers: providerStatuses,
    });
  });
};
