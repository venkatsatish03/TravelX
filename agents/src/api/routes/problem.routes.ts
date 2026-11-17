/**
 * Fastify REST API routes for Problem Solver Agent.
 * Exposes endpoints for problem classification, analysis, resolution,
 * continuation, audit timeline, action confirmation, escalation, and health check.
 */

import { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { ZodError } from 'zod';
import {
  InvalidOptionIdError,
  InvalidStateTransitionError,
} from '../../agents/problem-solver-agent/errors.js';
import {
  ProblemAnalyzeInputSchema,
  ProblemClassifyInputSchema,
  ProblemConfirmActionInputSchema,
  ProblemContinueInputSchema,
  ProblemEscalateInputSchema,
  ProblemListQuerySchema,
  ProblemReopenInputSchema,
  ProblemResolveInputSchema,
} from '../../agents/problem-solver-agent/schemas.js';
import { problemCaseService } from '../../agents/problem-solver-agent/services/problem-case.service.js';
import { problemClassifierService } from '../../agents/problem-solver-agent/services/problem-classifier.service.js';
import { problemEscalationService } from '../../agents/problem-solver-agent/services/problem-escalation.service.js';
import { problemUnderstandingService } from '../../agents/problem-solver-agent/services/problem-understanding.service.js';
import { mongoManager } from '../../database/mongodb.js';
import { redisManager } from '../../database/redis.js';
import { groqClient } from '../../integrations/groq/index.js';
import { agentRegistry } from '../../orchestration/registry.js';

export const problemRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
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

  const getUserId = (request: { headers: Record<string, unknown> }): string => {
    const raw = request.headers['x-user-id'];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
    return 'default-traveler-user';
  };

  // ==========================================
  // 1. CLASSIFY ENDPOINT
  // ==========================================
  // POST /api/v1/problems/classify
  fastify.post('/problems/classify', async (request, reply) => {
    const parse = ProblemClassifyInputSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const result = await problemClassifierService.classifyWithAiEnrichment(parse.data.description);
    return reply.status(200).send({
      success: true,
      category: result.category,
      subtype: result.subtype,
      confidence: result.confidence,
      isMixed: result.isMixed,
      detectedCategories: result.detectedCategories,
      reasons: result.reasons,
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // 2. ANALYZE ENDPOINT
  // ==========================================
  // POST /api/v1/problems/analyze
  fastify.post('/problems/analyze', async (request, reply) => {
    const parse = ProblemAnalyzeInputSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const userId = getUserId(request);
    const understanding = await problemUnderstandingService.understand({
      userId,
      description: parse.data.description,
      userLocation: parse.data.userLocation,
      travelDateTime: parse.data.travelDateTime,
      bookingReferences: parse.data.bookingReferences,
      itinerary: parse.data.itinerary,
      conversationHistory: parse.data.conversationHistory,
    });

    return reply.status(200).send({
      success: true,
      data: understanding,
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // 3. RESOLVE ENDPOINT (Creates problem case and generates options)
  // ==========================================
  // POST /api/v1/problems/resolve
  fastify.post('/problems/resolve', async (request, reply) => {
    const parse = ProblemResolveInputSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const userId = getUserId(request);
    const { problemCase, understanding, resolutionOptions } = await problemCaseService.createCase({
      userId,
      description: parse.data.description,
      userLocation: parse.data.userLocation,
      travelDateTime: parse.data.travelDateTime,
      bookingReferences: parse.data.bookingReferences,
      itinerary: parse.data.itinerary,
      preferences: parse.data.preferences,
    });

    return reply.status(201).send({
      success: true,
      problemId: problemCase.problemId,
      category: problemCase.category,
      subtype: problemCase.subtype,
      urgency: problemCase.urgency,
      severity: problemCase.severity,
      status: problemCase.status,
      summary: understanding.userImpact,
      clarificationPending: problemCase.clarificationPending,
      clarificationQuestions: problemCase.clarificationQuestions,
      immediateActions: understanding.immediateActions,
      resolutionOptions,
      specialistCoordination: problemCase.specialistOutputs,
      requiresUserConfirmation: resolutionOptions.some(o => o.requiresConfirmation),
      legalDisclaimer: understanding.legalDisclaimer,
      emergencyNotice: understanding.emergencyNotice,
      createdAt: problemCase.createdAt,
    });
  });

  // ==========================================
  // 4. CONTINUE ENDPOINT (Follow-up clarification / option selection)
  // ==========================================
  // POST /api/v1/problems/:problemId/continue
  fastify.post<{ Params: { problemId: string } }>(
    '/problems/:problemId/continue',
    async (request, reply) => {
      const { problemId } = request.params;
      const parse = ProblemContinueInputSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send(formatZodErrors(parse.error));
      }

      const userId = getUserId(request);
      try {
        const updated = await problemCaseService.continueCase({
          problemId,
          userId,
          additionalInformation: parse.data.additionalInformation,
          selectedOptionId: parse.data.selectedOptionId,
          confirmAction: parse.data.confirmAction,
        });

        return reply.status(200).send({
          success: true,
          data: updated,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        if (err instanceof InvalidOptionIdError || (err as any).code === 'INVALID_OPTION_ID') {
          return reply.status(400).send({
            error: 'Bad Request',
            code: 'INVALID_OPTION_ID',
            message: (err as Error).message,
            timestamp: new Date().toISOString(),
          });
        }
        if (
          err instanceof InvalidStateTransitionError ||
          (err as any).code === 'INVALID_STATE_TRANSITION'
        ) {
          return reply.status(409).send({
            error: 'Conflict',
            code: 'INVALID_STATE_TRANSITION',
            message: (err as Error).message,
            timestamp: new Date().toISOString(),
          });
        }
        return reply.status(404).send({
          error: 'Not Found',
          code: 'PROBLEM_NOT_FOUND',
          message: (err as Error).message,
          timestamp: new Date().toISOString(),
        });
      }
    },
  );

  // ==========================================
  // 5. LIST USER PROBLEMS
  // ==========================================
  // GET /api/v1/problems
  fastify.get('/problems', async (request, reply) => {
    const parse = ProblemListQuerySchema.safeParse(request.query);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const userId = getUserId(request);
    const { page, limit, status, category } = parse.data;
    const result = await problemCaseService.listCases(userId, page, limit, status, category);

    return reply.status(200).send({
      success: true,
      page,
      limit,
      total: result.total,
      data: result.items,
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // 6. GET SINGLE PROBLEM CASE
  // ==========================================
  // GET /api/v1/problems/:problemId
  fastify.get<{ Params: { problemId: string } }>('/problems/:problemId', async (request, reply) => {
    const { problemId } = request.params;
    const userId = getUserId(request);

    const problemCase = await problemCaseService.getCase(problemId, userId);
    if (!problemCase) {
      return reply.status(404).send({
        error: 'Not Found',
        code: 'PROBLEM_NOT_FOUND',
        message: `Problem case '${problemId}' was not found for user or access is forbidden.`,
        timestamp: new Date().toISOString(),
      });
    }

    return reply.status(200).send({
      success: true,
      data: problemCase,
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // 7. GET PROBLEM TIMELINE / AUDIT EVENTS
  // ==========================================
  // GET /api/v1/problems/:problemId/timeline
  fastify.get<{ Params: { problemId: string } }>(
    '/problems/:problemId/timeline',
    async (request, reply) => {
      const { problemId } = request.params;
      const userId = getUserId(request);

      try {
        const events = await problemCaseService.getTimeline(problemId, userId);
        return reply.status(200).send({
          success: true,
          problemId,
          count: events.length,
          data: events,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        if (err instanceof InvalidOptionIdError || (err as any).code === 'INVALID_OPTION_ID') {
          return reply.status(400).send({
            error: 'Bad Request',
            code: 'INVALID_OPTION_ID',
            message: (err as Error).message,
            timestamp: new Date().toISOString(),
          });
        }
        if (
          err instanceof InvalidStateTransitionError ||
          (err as any).code === 'INVALID_STATE_TRANSITION'
        ) {
          return reply.status(409).send({
            error: 'Conflict',
            code: 'INVALID_STATE_TRANSITION',
            message: (err as Error).message,
            timestamp: new Date().toISOString(),
          });
        }
        return reply.status(404).send({
          error: 'Not Found',
          code: 'PROBLEM_NOT_FOUND',
          message: (err as Error).message,
          timestamp: new Date().toISOString(),
        });
      }
    },
  );

  // ==========================================
  // 8. CONFIRM ACTION (With Idempotency)
  // ==========================================
  // POST /api/v1/problems/:problemId/confirm-action
  fastify.post<{ Params: { problemId: string } }>(
    '/problems/:problemId/confirm-action',
    async (request, reply) => {
      const { problemId } = request.params;
      const parse = ProblemConfirmActionInputSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send(formatZodErrors(parse.error));
      }

      const userId = getUserId(request);
      try {
        const result = await problemCaseService.confirmAction({
          problemId,
          userId,
          optionId: parse.data.optionId,
          actionName: parse.data.actionName,
          idempotencyKey: parse.data.idempotencyKey,
          parameters: parse.data.parameters,
        });

        return reply.status(200).send({
          success: result.success,
          actionStatus: result.actionStatus,
          executionStatus: result.executionStatus,
          providerExecutionIntegrated: result.providerExecutionIntegrated,
          actionResult: result.actionResult,
          isDuplicate: result.isDuplicate,
          data: result.problemCase,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        if (err instanceof InvalidOptionIdError || (err as any).code === 'INVALID_OPTION_ID') {
          return reply.status(400).send({
            error: 'Bad Request',
            code: 'INVALID_OPTION_ID',
            message: (err as Error).message,
            timestamp: new Date().toISOString(),
          });
        }
        if (
          err instanceof InvalidStateTransitionError ||
          (err as any).code === 'INVALID_STATE_TRANSITION'
        ) {
          return reply.status(409).send({
            error: 'Conflict',
            code: 'INVALID_STATE_TRANSITION',
            message: (err as Error).message,
            timestamp: new Date().toISOString(),
          });
        }
        return reply.status(404).send({
          error: 'Not Found',
          code: 'PROBLEM_NOT_FOUND',
          message: (err as Error).message,
          timestamp: new Date().toISOString(),
        });
      }
    },
  );

  // ==========================================
  // 9. ESCALATE CASE
  // ==========================================
  // POST /api/v1/problems/:problemId/escalate
  fastify.post<{ Params: { problemId: string } }>(
    '/problems/:problemId/escalate',
    async (request, reply) => {
      const { problemId } = request.params;
      const parse = ProblemEscalateInputSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send(formatZodErrors(parse.error));
      }

      const userId = getUserId(request);
      try {
        const escalation = await problemEscalationService.escalateCase({
          problemId,
          userId,
          reason: parse.data.reason,
          contactPreference: parse.data.contactPreference,
          additionalNotes: parse.data.additionalNotes,
        });

        return reply.status(200).send({
          success: true,
          data: escalation,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        if (err instanceof InvalidOptionIdError || (err as any).code === 'INVALID_OPTION_ID') {
          return reply.status(400).send({
            error: 'Bad Request',
            code: 'INVALID_OPTION_ID',
            message: (err as Error).message,
            timestamp: new Date().toISOString(),
          });
        }
        if (
          err instanceof InvalidStateTransitionError ||
          (err as any).code === 'INVALID_STATE_TRANSITION'
        ) {
          return reply.status(409).send({
            error: 'Conflict',
            code: 'INVALID_STATE_TRANSITION',
            message: (err as Error).message,
            timestamp: new Date().toISOString(),
          });
        }
        return reply.status(404).send({
          error: 'Not Found',
          code: 'PROBLEM_NOT_FOUND',
          message: (err as Error).message,
          timestamp: new Date().toISOString(),
        });
      }
    },
  );

  // ==========================================
  // 10. CLOSE CASE
  // ==========================================
  // POST /api/v1/problems/:problemId/close
  fastify.post<{ Params: { problemId: string } }>(
    '/problems/:problemId/close',
    async (request, reply) => {
      const { problemId } = request.params;
      const userId = getUserId(request);

      const closed = await problemCaseService.closeCase(problemId, userId);
      if (!closed) {
        return reply.status(404).send({
          error: 'Not Found',
          code: 'PROBLEM_NOT_FOUND',
          message: `Problem case '${problemId}' not found or access denied.`,
          timestamp: new Date().toISOString(),
        });
      }

      return reply.status(200).send({
        success: true,
        message: `Problem case '${problemId}' closed successfully.`,
        timestamp: new Date().toISOString(),
      });
    },
  );

  // ==========================================
  // 11. REOPEN CASE
  // ==========================================
  // POST /api/v1/problems/:problemId/reopen
  fastify.post<{ Params: { problemId: string } }>(
    '/problems/:problemId/reopen',
    async (request, reply) => {
      const { problemId } = request.params;
      const parse = ProblemReopenInputSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send(formatZodErrors(parse.error));
      }

      const userId = getUserId(request);
      try {
        const reopened = await problemCaseService.reopenCase({
          problemId,
          userId,
          reason: parse.data.reason,
        });

        return reply.status(200).send({
          success: true,
          message: `Problem case '${problemId}' reopened successfully.`,
          data: reopened,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        if (
          err instanceof InvalidStateTransitionError ||
          (err as any).code === 'INVALID_STATE_TRANSITION'
        ) {
          return reply.status(409).send({
            error: 'Conflict',
            code: 'INVALID_STATE_TRANSITION',
            message: (err as Error).message,
            timestamp: new Date().toISOString(),
          });
        }
        return reply.status(404).send({
          error: 'Not Found',
          code: 'PROBLEM_NOT_FOUND',
          message: (err as Error).message,
          timestamp: new Date().toISOString(),
        });
      }
    },
  );

  // ==========================================
  // 12. HEALTH CHECK (Shallow Liveness / Status)
  // ==========================================
  // GET /api/v1/problems/health
  fastify.get('/problems/health', async (_request, reply) => {
    const mongoConnected = await mongoManager.ping();
    const redisConnected = await redisManager.ping();
    const groqConfigured = groqClient.isConfigured();
    const groqRateLimited = groqClient.isRateLimited();

    let healthStatus: 'healthy' | 'degraded' | 'unhealthy';
    let runtimeStatus: 'production_ready' | 'degraded_in_memory_cache' | 'not_ready';

    if (!mongoConnected) {
      healthStatus = 'unhealthy';
      runtimeStatus = 'not_ready';
    } else if (!groqConfigured || groqRateLimited) {
      healthStatus = 'degraded';
      runtimeStatus = 'not_ready';
    } else if (!redisConnected) {
      healthStatus = 'degraded';
      runtimeStatus = 'degraded_in_memory_cache';
    } else {
      healthStatus = 'healthy';
      runtimeStatus = 'production_ready';
    }

    return reply.status(200).send({
      service: 'problem_solver_agent',
      status: healthStatus,
      runtime: runtimeStatus,
      agentsRegistered: {
        disruption_agent: agentRegistry.has('disruption_agent'),
        safety_agent: agentRegistry.has('safety_agent'),
        translator_agent: agentRegistry.has('translator_agent'),
      },
      specialists: {
        disruption_agent: agentRegistry.has('disruption_agent') ? 'ready' : 'unavailable',
        safety_agent: agentRegistry.has('safety_agent') ? 'ready' : 'unavailable',
        translator_agent: agentRegistry.has('translator_agent') ? 'ready' : 'unavailable',
      },
      dependencies: {
        required: {
          mongodb: mongoConnected ? 'connected' : 'disconnected',
          groq: {
            configured: groqConfigured,
            rateLimited: groqRateLimited,
            status: !groqConfigured ? 'unconfigured' : groqRateLimited ? 'rate_limited' : 'ready',
          },
        },
        optional: {
          redis: {
            status: redisConnected ? 'connected' : 'disconnected',
            mode: redisConnected ? 'distributed' : 'in_memory_fallback',
          },
        },
        mongodb: mongoConnected ? 'connected' : 'disconnected',
        redis: redisConnected ? 'connected' : 'disconnected',
        groq: {
          configured: groqConfigured,
          rateLimited: groqRateLimited,
          status: !groqConfigured ? 'unconfigured' : groqRateLimited ? 'rate_limited' : 'ready',
        },
      },
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // 13. DEEP READINESS CHECK
  // ==========================================
  // GET /api/v1/problems/readiness
  fastify.get('/problems/readiness', async (_request, reply) => {
    const mongoConnected = await mongoManager.ping();
    const redisConnected = await redisManager.ping();
    const groqHealth = await groqClient.healthCheck();

    const disruptionReady = agentRegistry.has('disruption_agent');
    const safetyReady = agentRegistry.has('safety_agent');
    const translatorReady = agentRegistry.has('translator_agent');

    const mongoReady = mongoConnected;
    const groqReady = groqHealth.configured && !groqHealth.rateLimited && groqHealth.status === 'ready';
    const redisReady = redisConnected;

    const isReady = mongoReady && groqHealth.configured;

    let overallStatus: 'ready' | 'degraded' | 'unavailable';
    if (!mongoReady) {
      overallStatus = 'unavailable';
    } else if (!groqReady || !redisReady) {
      overallStatus = 'degraded';
    } else {
      overallStatus = 'ready';
    }

    return reply.status(200).send({
      service: 'problem_solver_agent',
      status: overallStatus,
      ready: isReady,
      database: {
        mongodb: {
          required: true,
          connected: mongoConnected,
          status: mongoConnected ? 'ready' : 'unavailable',
        },
        redis: {
          required: false,
          connected: redisConnected,
          status: redisConnected ? 'ready' : 'unavailable',
          mode: redisConnected ? 'distributed' : 'in_memory_fallback',
        },
      },
      inference: {
        required: true,
        provider: 'groq',
        status: groqHealth.status,
        configured: groqHealth.configured,
        rateLimited: groqHealth.rateLimited,
      },
      specialists: {
        disruption_agent: disruptionReady ? 'ready' : 'unavailable',
        safety_agent: safetyReady ? 'ready' : 'unavailable',
        translator_agent: translatorReady ? 'ready' : 'unavailable',
      },
      dependencies: {
        required: {
          mongodb: mongoConnected ? 'ready' : 'unavailable',
          groq: groqHealth.configured ? 'ready' : 'unconfigured',
        },
        optional: {
          redis: {
            status: redisConnected ? 'ready' : 'unavailable',
            mode: redisConnected ? 'distributed' : 'in_memory_fallback',
          },
        },
      },
      timestamp: new Date().toISOString(),
    });
  });
};
