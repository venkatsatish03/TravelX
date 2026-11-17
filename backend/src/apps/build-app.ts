import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import cors from '@fastify/cors';
import Fastify, { type FastifyBaseLogger, type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { AppError, type ErrorCode } from '../shared/contracts/errors.js';
import { requireUser } from '../shared/http.js';
import { logger } from '../shared/logger.js';
import { checkMongoHealth } from '../shared/mongoose.js';
import { deepHealth } from './health.js';
import { approvalsRoutes } from '../modules/approvals/approvals.routes.js';
import { authRoutes } from '../modules/auth/auth.routes.js';
import { bookingRoutes } from '../modules/booking/booking.routes.js';
import { circleRoutes } from '../modules/circle/circle.routes.js';
import { communityRoutes } from '../modules/community/community.routes.js';
import { locationRoutes } from '../modules/location/location.routes.js';
import { sharingRoutes } from '../modules/location/sharing.routes.js';
import { checkinsRoutes } from '../modules/checkins/checkins.routes.js';
import { devicesRoutes } from '../modules/devices/devices.routes.js';
import { messagingRoutes } from '../modules/messaging/messaging.routes.js';
import { moderationRoutes } from '../modules/moderation/moderation.routes.js';
import { syncRoutes } from '../modules/sync/sync.routes.js';
import { consentRoutes } from '../modules/consent/consent.routes.js';
import { planningRoutes } from '../modules/planning/planning.routes.js';
import { profileRoutes } from '../modules/profile/profile.routes.js';
import { tripCreateRoutes } from '../modules/trips/trips.create.routes.js';
import { tripsRoutes } from '../modules/trips/trips.routes.js';
import { journeyRoutes } from '../modules/journey/journey.routes.js';
import { autohealRoutes } from '../modules/autoheal/autoheal.routes.js';
import { voiceRoutes } from '../modules/voice/voice.routes.js';
import { eventsRoutes } from '../integrations/ai/events.routes.js';
import { toolsRoutes } from '../integrations/ai/tools.routes.js';
import '../shared/request-user.js';

const CORRELATION_HEADER = 'x-correlation-id';
const SAFE_CORRELATION_ID = /^[A-Za-z0-9._-]{1,128}$/;

function correlationIdFor(req: IncomingMessage): string {
  const header = req.headers[CORRELATION_HEADER];
  const value = Array.isArray(header) ? header[0] : header;
  return value && SAFE_CORRELATION_ID.test(value) ? value : randomUUID();
}

function isEnveloped(payload: unknown): boolean {
  return typeof payload === 'object' && payload !== null && 'requestId' in payload && 'status' in payload;
}

function envelope(req: FastifyRequest, payload: unknown): unknown {
  if (isEnveloped(payload)) return payload;
  return {
    requestId: req.correlationId,
    status: 'success',
    data: payload,
    warnings: [],
    createdAt: new Date().toISOString(),
    schemaVersion: '1.0',
  };
}

function sendFailure(req: FastifyRequest, reply: FastifyReply, statusCode: number, code: ErrorCode, message: string, details: unknown = null) {
  return reply.code(statusCode).send({ requestId: req.correlationId, status: 'failed', code, message, details: details ?? null });
}

function isFastifyClientError(error: unknown): error is FastifyError {
  if (typeof error !== 'object' || error === null) return false;
  const { statusCode, code } = error as Partial<FastifyError>;
  return typeof code === 'string' && code.startsWith('FST_') && typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500;
}

function handleError(error: unknown, req: FastifyRequest, reply: FastifyReply) {
  if (error instanceof AppError) {
    return sendFailure(req, reply, error.statusCode, error.code, error.message, error.details);
  }
  if (error instanceof ZodError) {
    return sendFailure(req, reply, 400, 'VALIDATION_FAILED', 'Request validation failed', error.issues);
  }
  if (isFastifyClientError(error)) {
    return sendFailure(req, reply, error.statusCode ?? 400, 'VALIDATION_FAILED', error.message);
  }
  req.log.error({ err: error, correlationId: req.correlationId }, 'Unhandled error');
  return sendFailure(req, reply, 500, 'INTERNAL', 'Something went wrong');
}

async function publicRoutes(app: FastifyInstance): Promise<void> {
  app.get('/', async () => ({
    name: 'JOURNEY Backend API',
    version: '1.0.0',
    health: '/health',
  }));

  app.get('/health', async () => {
    const isDbHealthy = await checkMongoHealth();
    return {
      status: isDbHealthy ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      database: { type: 'mongodb', connected: isDbHealthy },
    };
  });

  app.get('/health/deep', async () => deepHealth());
}

async function protectedRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireUser);
  await app.register(planningRoutes);
  await app.register(tripsRoutes);
  await app.register(journeyRoutes);
  await app.register(autohealRoutes);
  await app.register(tripCreateRoutes);
  await app.register(approvalsRoutes);
  await app.register(bookingRoutes);
  await app.register(consentRoutes);
  await app.register(circleRoutes);
  await app.register(locationRoutes);
  await app.register(sharingRoutes);
  await app.register(checkinsRoutes);
  await app.register(devicesRoutes);
  await app.register(messagingRoutes);
  await app.register(syncRoutes);
  await app.register(communityRoutes);
  await app.register(moderationRoutes);
  await app.register(profileRoutes);
  await app.register(voiceRoutes);
}

async function internalRoutes(app: FastifyInstance): Promise<void> {
  await app.register(toolsRoutes);
  await app.register(eventsRoutes);
}

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ loggerInstance: logger as FastifyBaseLogger, genReqId: correlationIdFor });

  app.decorateRequest('correlationId', '');
  await app.register(cors, { origin: '*' });

  app.addHook('onRequest', async (req, reply) => {
    req.correlationId = req.id;
    reply.header(CORRELATION_HEADER, req.correlationId);
  });
  app.addHook('preSerialization', async (req, _reply, payload) => envelope(req, payload));

  app.setErrorHandler(handleError);
  app.setNotFoundHandler((req, reply) => sendFailure(req, reply, 404, 'NOT_FOUND', `Route ${req.method} ${req.url} not found`));

  await app.register(publicRoutes);
  await app.register(authRoutes, { prefix: '/v1' });
  await app.register(protectedRoutes, { prefix: '/v1' });
  await app.register(internalRoutes, { prefix: '/internal' });

  return app;
}
