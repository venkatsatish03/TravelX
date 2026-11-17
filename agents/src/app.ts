/**
 * Fastify application factory and plugin configuration in TypeScript.
 */

import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import websocket from '@fastify/websocket';
import Fastify, { FastifyInstance, FastifyServerOptions } from 'fastify';
import fs from 'fs';
import path from 'path';
import './agents/index.js';
import { claudeToolsRoutes } from './api/routes/claude-tools.routes.js';
import { agentRoutes } from './api/routes/agents.routes.js';
import { disruptionRoutes } from './api/routes/disruption.routes.js';
import { flightsRoutes } from './api/routes/flights.routes.js';
import { layoverRoutes } from './api/routes/layover.routes.js';
import { journeyRoutes } from './api/routes/journey.routes.js';
import { healthRoutes } from './api/routes/health.routes.js';
import { personalizationRoutes } from './api/routes/personalization.routes.js';
import { problemRoutes } from './api/routes/problem.routes.js';
import { safetyRoutes } from './api/routes/safety.routes.js';
import { translatorRoutes } from './api/routes/translator.routes.js';
import { voiceRoutes } from './api/routes/voice.routes.js';
import { getEnv } from './config/env.js';
import { JourneyError } from './core/errors.js';
import { setupLifecycle } from './core/lifecycle.js';
import { logger } from './core/logger.js';

export async function buildApp(opts: FastifyServerOptions = {}): Promise<FastifyInstance> {
  const env = getEnv();

  const app = Fastify({
    logger: false, // We use our own structured Pino logger instance
    ...opts,
  });

  // 1. Security Headers (Helmet)
  await app.register(helmet, {
    contentSecurityPolicy: false, // Allows flexible API & WebSocket usage
    crossOriginEmbedderPolicy: false,
  });

  // 2. Rate Limiting plugin (100 reqs/min by default)
  await app.register(rateLimit, {
    max: 150,
    timeWindow: '1 minute',
    allowList: ['127.0.0.1', 'localhost'],
  });

  // 3. CORS plugin
  await app.register(cors, {
    origin: env.CORS_ORIGINS.includes('*') ? true : env.CORS_ORIGINS,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    credentials: true,
  });

  // 2. WebSocket plugin
  await app.register(websocket);

  // 3. Fastify Multipart plugin for file uploads (10MB limit, 1 file per request)
  await app.register(multipart, {
    limits: {
      fileSize: 10 * 1024 * 1024, // 10MB
      files: 1, // Maximum 1 file
      fields: 20, // Max non-file fields
    },
    throwFileSizeLimit: true,
  });

  // 4. Setup Lifecycle Hooks for MongoDB and Redis
  await setupLifecycle(app);

  // 5. Interactive Swagger / OpenAPI Documentation at /docs
  const openApiPath = path.resolve('docs/api/openapi.json');
  let openApiSpec: Record<string, unknown> = {};
  try {
    if (fs.existsSync(openApiPath)) {
      openApiSpec = JSON.parse(fs.readFileSync(openApiPath, 'utf-8'));
    }
  } catch (err) {
    logger.warn({ err }, 'Failed to parse openapi.json for Swagger docs');
  }

  await app.register(swagger, {
    openapi: openApiSpec as any,
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true,
    },
    staticCSP: false,
  });

  // 5. Centralized Error Handler
  app.setErrorHandler(
    (
      error: Error & {
        validation?: unknown;
        statusCode?: number;
        code?: string;
        details?: unknown;
      },
      _request,
      reply,
    ) => {
      // A. JourneyError domain error hierarchy
      if (error instanceof JourneyError) {
        logger.warn(
          { code: error.code, statusCode: error.statusCode, err: error.message },
          'Application domain error handled',
        );
        return reply.status(error.statusCode).send({
          error: error.message,
          code: error.code,
          details: error.details,
          timestamp: new Date().toISOString(),
        });
      }

      // B. Fastify schema validation error
      if (error && error.validation) {
        logger.warn({ validation: error.validation }, 'Validation error handled');
        return reply.status(400).send({
          error: 'Validation failed',
          code: 'VALIDATION_ERROR',
          details: error.validation,
          timestamp: new Date().toISOString(),
        });
      }

      // C. Fastify Content-Type Parser error (HTTP 415)
      if (
        error.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' ||
        error.code === 'FST_ERR_CTP_UNSUPPORTED_MEDIA_TYPE' ||
        error.statusCode === 415
      ) {
        logger.warn({ code: error.code, err: error.message }, 'Unsupported media type error');
        return reply.status(415).send({
          error: error.message || 'Unsupported Media Type',
          code: 'UNSUPPORTED_MEDIA_TYPE',
          details: {},
          timestamp: new Date().toISOString(),
        });
      }

      // D. Fastify / Busboy Payload/File size limit error (HTTP 413)
      if (
        error.code === 'FST_REQ_FILE_TOO_LARGE' ||
        error.code === 'FST_FILES_LIMIT' ||
        error.code === 'FST_PARTS_LIMIT' ||
        error.statusCode === 413 ||
        error.message?.includes('File size exceeds') ||
        error.message?.includes('request file too large')
      ) {
        logger.warn({ code: error.code, err: error.message }, 'File too large error');
        return reply.status(413).send({
          error: 'Image file size exceeds maximum allowed limit of 10MB.',
          code: 'FILE_TOO_LARGE',
          details: {},
          timestamp: new Date().toISOString(),
        });
      }

      // E. Upstream Provider Authentication Failure (hide credentials)
      if (
        error.message?.includes('authentication failed') ||
        error.message?.includes('invalid or unauthorized API key') ||
        error.message?.includes('DEEPL_API_KEY')
      ) {
        logger.error({ err: error.message }, 'Provider authentication failure');
        return reply.status(502).send({
          error:
            'Translation provider configuration or authentication failed. Please verify provider credentials.',
          code: 'PROVIDER_CONFIGURATION_ERROR',
          details: {},
          timestamp: new Date().toISOString(),
        });
      }

      // F. Generic 4xx client errors with explicit statusCode
      if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
        logger.warn(
          { code: error.code, statusCode: error.statusCode, err: error.message },
          'Client error handled',
        );
        return reply.status(error.statusCode).send({
          error: error.message || 'Client error',
          code: error.code || (error.statusCode === 400 ? 'BAD_REQUEST' : 'CLIENT_ERROR'),
          details: (error.details as Record<string, unknown>) || {},
          timestamp: new Date().toISOString(),
        });
      }

      // G. Unhandled internal server errors (500)
      logger.error({ err: error }, 'Unhandled internal server error');
      return reply.status(error.statusCode || 500).send({
        error: error.statusCode ? error.message : 'Internal Server Error',
        code:
          error.code && error.code !== 'FST_ERR_CTP_INVALID_MEDIA_TYPE'
            ? error.code
            : 'INTERNAL_SERVER_ERROR',
        details: {},
        timestamp: new Date().toISOString(),
      });
    },
  );

  // 5. Register Routes (support root /run, standard /v1, and legacy /api/v1)
  await app.register(healthRoutes);
  await app.register(claudeToolsRoutes); // Direct root /internal/tools/...
  await app.register(agentRoutes); // Mounts root /run, /agents, etc.
  await app.register(flightsRoutes);
  await app.register(layoverRoutes);
  await app.register(journeyRoutes);
  for (const prefix of ['/v1', '/api/v1']) {
    // The Tavira backend probes {AI_SERVICE_URL}/health with AI_SERVICE_URL ending in /v1.
    await app.register(healthRoutes, { prefix });
    await app.register(claudeToolsRoutes, { prefix });
    await app.register(agentRoutes, { prefix });
    await app.register(flightsRoutes, { prefix });
    await app.register(layoverRoutes, { prefix });
    await app.register(journeyRoutes, { prefix });
    await app.register(safetyRoutes, { prefix });
    await app.register(translatorRoutes, { prefix });
    await app.register(disruptionRoutes, { prefix });
    await app.register(problemRoutes, { prefix });
    await app.register(personalizationRoutes, { prefix });
    await app.register(voiceRoutes, { prefix });
  }

  return app;
}
