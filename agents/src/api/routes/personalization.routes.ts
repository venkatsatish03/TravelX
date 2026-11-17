/**
 * Fastify REST API routes for Agent 12 — Personalization Agent.
 * Exposes endpoints for traveler profile, preferences, feedback, privacy consent, and context synthesis.
 */

import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import {
  InvalidPreferenceError,
  PreferenceConflictError,
  PreferenceNotFoundError,
  ProfileNotFoundError,
  SensitiveInferenceBlockedError,
} from '../../agents/personalization-agent/errors.js';
import {
  ExplainCandidateRequestSchema,
  FeedbackQuerySchema,
  FeedbackSubmitSchema,
  PreferenceCreateSchema,
  PreferenceQuerySchema,
  PreferenceUpdateSchema,
  RankAccommodationsRequestSchema,
  RankActivitiesRequestSchema,
  RankCandidatesRequestSchema,
  RankDestinationsRequestSchema,
  RankItinerariesRequestSchema,
  RankRestaurantsRequestSchema,
  RankTransportationRequestSchema,
  TravelerProfileCreateSchema,
  TravelerProfileUpdateSchema,
  InteractionIngestSchema,
  PreferenceCorrectionSchema,
  PreferenceRollbackSchema,
  TemporaryPreferenceCreateSchema,
} from '../../agents/personalization-agent/schemas.js';
import { feedbackService } from '../../agents/personalization-agent/services/feedback.service.js';
import { personalizationContextService } from '../../agents/personalization-agent/services/personalization-context.service.js';
import { preferenceManagementService } from '../../agents/personalization-agent/services/preference-management.service.js';
import { privacyConsentService } from '../../agents/personalization-agent/services/privacy-consent.service.js';
import { recommendationRankingService } from '../../agents/personalization-agent/services/recommendation-ranking.service.js';
import { travelerProfileService } from '../../agents/personalization-agent/services/traveler-profile.service.js';
import { interactionIntelligenceService } from '../../agents/personalization-agent/services/interaction-intelligence.service.js';
import { preferenceLearningService } from '../../agents/personalization-agent/services/preference-learning.service.js';
import { travelDNAService } from '../../agents/personalization-agent/services/travel-dna.service.js';
import { mongoManager } from '../../database/mongodb.js';

export const personalizationRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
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

  const requireUserId = (request: { headers: Record<string, unknown> }): string | null => {
    const raw = request.headers['x-user-id'];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
    return null;
  };

  // Pre-handler hook to authenticate requests requiring user context
  const authGuard = (request: FastifyRequest, reply: FastifyReply): string | null => {
    const userId = requireUserId(request);
    if (!userId) {
      reply.status(401).send({
        error: 'Unauthorized',
        code: 'UNAUTHORIZED',
        message: 'Authentication required: missing or empty x-user-id header.',
        timestamp: new Date().toISOString(),
      });
      return null;
    }
    return userId;
  };

  // ==========================================
  // 1. HEALTH & DIAGNOSTICS
  // ==========================================
  fastify.get('/personalization/health', async (_request, reply) => {
    const mongoConnected = await mongoManager.ping();
    return reply.status(200).send({
      service: 'personalization_agent',
      status: mongoConnected ? 'healthy' : 'degraded',
      storage: mongoConnected ? 'mongodb' : 'in_memory_fallback',
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // 2. TRAVELER PROFILE ENDPOINTS
  // ==========================================

  // POST /api/v1/personalization/profile
  fastify.post('/personalization/profile', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = TravelerProfileCreateSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const profile = await travelerProfileService.createProfile(userId, parse.data);
    return reply.status(201).send({
      success: true,
      data: profile,
      timestamp: new Date().toISOString(),
    });
  });

  // GET /api/v1/personalization/profile
  fastify.get('/personalization/profile', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    try {
      const profile = await travelerProfileService.getProfileOrThrow(userId);
      return reply.status(200).send({
        success: true,
        data: profile,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof ProfileNotFoundError) {
        return reply.status(404).send({
          error: 'Not Found',
          code: 'PROFILE_NOT_FOUND',
          message: err.message,
          timestamp: new Date().toISOString(),
        });
      }
      throw err;
    }
  });

  // PUT /api/v1/personalization/profile
  fastify.put('/personalization/profile', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = TravelerProfileUpdateSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    try {
      const updated = await travelerProfileService.updateProfile(userId, parse.data);
      return reply.status(200).send({
        success: true,
        data: updated,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof ProfileNotFoundError) {
        return reply.status(404).send({
          error: 'Not Found',
          code: 'PROFILE_NOT_FOUND',
          message: err.message,
          timestamp: new Date().toISOString(),
        });
      }
      throw err;
    }
  });

  // DELETE /api/v1/personalization/profile
  fastify.delete('/personalization/profile', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const deleted = await travelerProfileService.deleteProfile(userId);
    if (!deleted) {
      return reply.status(404).send({
        error: 'Not Found',
        code: 'PROFILE_NOT_FOUND',
        message: `Profile for user '${userId}' not found or already deleted.`,
        timestamp: new Date().toISOString(),
      });
    }

    return reply.status(200).send({
      success: true,
      message: `Traveler profile and associated data for user '${userId}' deleted successfully.`,
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // 3. PREFERENCE ENDPOINTS
  // ==========================================

  // GET /api/v1/personalization/preferences
  fastify.get('/personalization/preferences', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = PreferenceQuerySchema.safeParse(request.query);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const preferences = await preferenceManagementService.listPreferences(userId, parse.data);
    return reply.status(200).send({
      success: true,
      count: preferences.length,
      data: preferences,
      timestamp: new Date().toISOString(),
    });
  });

  // GET /api/v1/personalization/preferences/:key
  fastify.get<{ Params: { key: string } }>(
    '/personalization/preferences/:key',
    async (request, reply) => {
      const userId = authGuard(request, reply);
      if (!userId) return;

      const { key } = request.params;
      try {
        const preference = await preferenceManagementService.getPreference(userId, key);
        return reply.status(200).send({
          success: true,
          data: preference,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        if (err instanceof PreferenceNotFoundError) {
          return reply.status(404).send({
            error: 'Not Found',
            code: 'PREFERENCE_NOT_FOUND',
            message: err.message,
            timestamp: new Date().toISOString(),
          });
        }
        throw err;
      }
    },
  );

  // POST /api/v1/personalization/preferences
  fastify.post('/personalization/preferences', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = PreferenceCreateSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    try {
      const saved = await preferenceManagementService.setPreference(userId, parse.data);
      return reply.status(201).send({
        success: true,
        data: saved,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof SensitiveInferenceBlockedError) {
        return reply.status(400).send({
          error: 'Bad Request',
          code: 'SENSITIVE_INFERENCE_PROHIBITED',
          message: err.message,
          timestamp: new Date().toISOString(),
        });
      }
      if (err instanceof InvalidPreferenceError) {
        return reply.status(400).send({
          error: 'Bad Request',
          code: 'INVALID_PREFERENCE',
          message: err.message,
          timestamp: new Date().toISOString(),
        });
      }
      if (err instanceof PreferenceConflictError) {
        return reply.status(409).send({
          error: 'Conflict',
          code: 'PREFERENCE_CONFLICT',
          message: err.message,
          timestamp: new Date().toISOString(),
        });
      }
      throw err;
    }
  });

  // PUT /api/v1/personalization/preferences/:key
  fastify.put<{ Params: { key: string } }>(
    '/personalization/preferences/:key',
    async (request, reply) => {
      const userId = authGuard(request, reply);
      if (!userId) return;

      const { key } = request.params;
      const parse = PreferenceUpdateSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send(formatZodErrors(parse.error));
      }

      try {
        const updated = await preferenceManagementService.updatePreference(userId, key, parse.data);
        return reply.status(200).send({
          success: true,
          data: updated,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        if (err instanceof PreferenceNotFoundError) {
          return reply.status(404).send({
            error: 'Not Found',
            code: 'PREFERENCE_NOT_FOUND',
            message: err.message,
            timestamp: new Date().toISOString(),
          });
        }
        throw err;
      }
    },
  );

  // DELETE /api/v1/personalization/preferences/:key
  fastify.delete<{ Params: { key: string } }>(
    '/personalization/preferences/:key',
    async (request, reply) => {
      const userId = authGuard(request, reply);
      if (!userId) return;

      const { key } = request.params;
      try {
        await preferenceManagementService.deletePreference(userId, key);
        return reply.status(200).send({
          success: true,
          message: `Preference '${key}' deleted successfully.`,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        if (err instanceof PreferenceNotFoundError) {
          return reply.status(404).send({
            error: 'Not Found',
            code: 'PREFERENCE_NOT_FOUND',
            message: err.message,
            timestamp: new Date().toISOString(),
          });
        }
        throw err;
      }
    },
  );

  // POST /api/v1/personalization/preferences/reset
  fastify.post('/personalization/preferences/reset', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const count = await preferenceManagementService.resetPreferences(userId);
    return reply.status(200).send({
      success: true,
      message: `All ${count} preferences reset successfully for user '${userId}'.`,
      deletedCount: count,
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // 4. FEEDBACK & BEHAVIOR ENDPOINTS
  // ==========================================

  // POST /api/v1/personalization/feedback
  fastify.post('/personalization/feedback', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = FeedbackSubmitSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const event = await feedbackService.submitFeedback(userId, parse.data);
    return reply.status(201).send({
      success: true,
      data: event,
      timestamp: new Date().toISOString(),
    });
  });

  // GET /api/v1/personalization/feedback
  fastify.get('/personalization/feedback', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = FeedbackQuerySchema.safeParse(request.query);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const result = await feedbackService.getFeedbackHistory(userId, parse.data);
    return reply.status(200).send({
      success: true,
      page: result.page,
      limit: result.limit,
      total: result.total,
      data: result.items,
      timestamp: new Date().toISOString(),
    });
  });

  // DELETE /api/v1/personalization/feedback
  fastify.delete('/personalization/feedback', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const count = await feedbackService.clearFeedbackHistory(userId);
    return reply.status(200).send({
      success: true,
      message: `Cleared ${count} behavioral feedback events for user '${userId}'.`,
      deletedCount: count,
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // 5. PRIVACY & CONSENT ENDPOINTS
  // ==========================================

  // POST /api/v1/personalization/privacy/opt-in
  fastify.post('/personalization/privacy/opt-in', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const res = await privacyConsentService.optIn(userId);
    return reply.status(200).send({
      success: res.success,
      personalizationEnabled: res.personalizationEnabled,
      message: 'Personalization enabled with consent.',
      timestamp: new Date().toISOString(),
    });
  });

  // POST /api/v1/personalization/privacy/opt-out
  fastify.post('/personalization/privacy/opt-out', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const res = await privacyConsentService.optOut(userId);
    return reply.status(200).send({
      success: res.success,
      personalizationEnabled: res.personalizationEnabled,
      message: 'Personalization disabled. Behavioral inferences will not be applied.',
      timestamp: new Date().toISOString(),
    });
  });

  // GET /api/v1/personalization/privacy/settings
  fastify.get('/personalization/privacy/settings', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const settings = await privacyConsentService.getSettings(userId);
    return reply.status(200).send({
      success: true,
      data: settings,
      timestamp: new Date().toISOString(),
    });
  });

  // DELETE /api/v1/personalization/privacy/purge
  fastify.delete('/personalization/privacy/purge', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const result = await privacyConsentService.purgeAllUserData(userId);
    return reply.status(200).send({
      success: true,
      message: `All personal data purged for user '${userId}'.`,
      recordsPurged: result,
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // 6. CONTEXT SYNTHESIS ENDPOINT
  // ==========================================

  // GET /api/v1/personalization/context
  fastify.get('/personalization/context', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const context = await personalizationContextService.buildContext(userId);
    return reply.status(200).send({
      success: true,
      data: context,
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // 7. RECOMMENDATION RANKING ENDPOINTS (PHASE 2)
  // ==========================================

  // POST /api/v1/personalization/recommendations/destinations
  fastify.post('/personalization/recommendations/destinations', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = RankDestinationsRequestSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const { candidates, tripContext, weights, diversityFactor, limit } = parse.data;
    const ranked = await recommendationRankingService.rankDestinations(
      userId,
      candidates,
      tripContext,
      { weights, diversityFactor, limit },
    );

    return reply.status(200).send({
      success: true,
      data: {
        totalCandidates: candidates.length,
        rankedCount: ranked.length,
        recommendations: ranked,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // POST /api/v1/personalization/recommendations/accommodations
  fastify.post('/personalization/recommendations/accommodations', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = RankAccommodationsRequestSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const { candidates, tripContext, weights, diversityFactor, limit } = parse.data;
    const ranked = await recommendationRankingService.rankAccommodations(
      userId,
      candidates,
      tripContext,
      { weights, diversityFactor, limit },
    );

    return reply.status(200).send({
      success: true,
      data: {
        totalCandidates: candidates.length,
        rankedCount: ranked.length,
        recommendations: ranked,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // POST /api/v1/personalization/recommendations/transportation
  fastify.post('/personalization/recommendations/transportation', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = RankTransportationRequestSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const { candidates, tripContext, weights, diversityFactor, limit } = parse.data;
    const ranked = await recommendationRankingService.rankTransportation(
      userId,
      candidates,
      tripContext,
      { weights, diversityFactor, limit },
    );

    return reply.status(200).send({
      success: true,
      data: {
        totalCandidates: candidates.length,
        rankedCount: ranked.length,
        recommendations: ranked,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // POST /api/v1/personalization/recommendations/activities
  fastify.post('/personalization/recommendations/activities', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = RankActivitiesRequestSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const { candidates, tripContext, weights, diversityFactor, limit } = parse.data;
    const ranked = await recommendationRankingService.rankActivities(
      userId,
      candidates,
      tripContext,
      { weights, diversityFactor, limit },
    );

    return reply.status(200).send({
      success: true,
      data: {
        totalCandidates: candidates.length,
        rankedCount: ranked.length,
        recommendations: ranked,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // POST /api/v1/personalization/recommendations/restaurants
  fastify.post('/personalization/recommendations/restaurants', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = RankRestaurantsRequestSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const { candidates, tripContext, weights, diversityFactor, limit } = parse.data;
    const ranked = await recommendationRankingService.rankRestaurants(
      userId,
      candidates,
      tripContext,
      { weights, diversityFactor, limit },
    );

    return reply.status(200).send({
      success: true,
      data: {
        totalCandidates: candidates.length,
        rankedCount: ranked.length,
        recommendations: ranked,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // POST /api/v1/personalization/recommendations/itineraries
  fastify.post('/personalization/recommendations/itineraries', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = RankItinerariesRequestSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const { candidates, tripContext, weights, diversityFactor, limit } = parse.data;
    const ranked = await recommendationRankingService.rankItineraries(
      userId,
      candidates,
      tripContext,
      { weights, diversityFactor, limit },
    );

    return reply.status(200).send({
      success: true,
      data: {
        totalCandidates: candidates.length,
        rankedCount: ranked.length,
        recommendations: ranked,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // POST /api/v1/personalization/recommendations/rank (generic collection)
  fastify.post('/personalization/recommendations/rank', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = RankCandidatesRequestSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const { candidates, tripContext, weights, diversityFactor, limit } = parse.data;
    const ranked = await recommendationRankingService.rankCandidates(
      userId,
      candidates,
      tripContext,
      { weights, diversityFactor, limit },
    );

    return reply.status(200).send({
      success: true,
      data: {
        totalCandidates: candidates.length,
        rankedCount: ranked.length,
        recommendations: ranked,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // POST /api/v1/personalization/recommendations/explain
  fastify.post('/personalization/recommendations/explain', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = ExplainCandidateRequestSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const { candidate, tripContext, weights } = parse.data;
    const explanation = await recommendationRankingService.explainCandidate(
      userId,
      candidate,
      tripContext,
      { weights },
    );

    return reply.status(200).send({
      success: true,
      data: explanation,
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // Phase 3 — Adaptive Learning & Preference Evolution Endpoints
  // ==========================================

  // POST /api/v1/personalization/learning/interactions
  fastify.post('/personalization/learning/interactions', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = InteractionIngestSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    try {
      const result = await interactionIntelligenceService.ingestInteraction(userId, parse.data);
      return reply.status(200).send({
        success: true,
        data: result,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof SensitiveInferenceBlockedError) {
        return reply.status(400).send({
          error: 'Bad Request',
          code: 'SENSITIVE_INFERENCE_PROHIBITED',
          message: err.message,
          timestamp: new Date().toISOString(),
        });
      }
      throw err;
    }
  });

  // GET /api/v1/personalization/learning/status
  fastify.get('/personalization/learning/status', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const status = await preferenceLearningService.getLearningStatus(userId);
    return reply.status(200).send({
      success: true,
      data: status,
      timestamp: new Date().toISOString(),
    });
  });

  // GET /api/v1/personalization/learning/inferences
  fastify.get('/personalization/learning/inferences', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const inferences = await preferenceLearningService.getInferredPreferences(userId);
    return reply.status(200).send({
      success: true,
      count: inferences.length,
      data: inferences,
      timestamp: new Date().toISOString(),
    });
  });

  // POST /api/v1/personalization/learning/correct
  fastify.post('/personalization/learning/correct', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = PreferenceCorrectionSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const corrected = await preferenceLearningService.correctPreference(userId, parse.data);
    return reply.status(200).send({
      success: true,
      data: corrected,
      timestamp: new Date().toISOString(),
    });
  });

  // POST /api/v1/personalization/learning/rollback
  fastify.post('/personalization/learning/rollback', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = PreferenceRollbackSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const result = await preferenceLearningService.rollbackPreference(userId, parse.data.preferenceKey);
    return reply.status(200).send({
      success: true,
      data: result,
      timestamp: new Date().toISOString(),
    });
  });

  // GET /api/v1/personalization/learning/history
  fastify.get('/personalization/learning/history', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const history = await preferenceLearningService.getAuditHistory(userId);
    return reply.status(200).send({
      success: true,
      count: history.length,
      data: history,
      timestamp: new Date().toISOString(),
    });
  });

  // POST /api/v1/personalization/preferences/temporary
  fastify.post('/personalization/preferences/temporary', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const parse = TemporaryPreferenceCreateSchema.safeParse(request.body);
    if (!parse.success) {
      return reply.status(400).send(formatZodErrors(parse.error));
    }

    const saved = await preferenceLearningService.addTemporaryPreference(userId, parse.data);
    return reply.status(201).send({
      success: true,
      data: saved,
      timestamp: new Date().toISOString(),
    });
  });

  // GET /api/v1/personalization/preferences/temporary
  fastify.get('/api/v1/personalization/preferences/temporary', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const temps = await preferenceLearningService.getTemporaryPreferences(userId);
    return reply.status(200).send({
      success: true,
      count: temps.length,
      data: temps,
      timestamp: new Date().toISOString(),
    });
  });

  fastify.get('/personalization/preferences/temporary', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const temps = await preferenceLearningService.getTemporaryPreferences(userId);
    return reply.status(200).send({
      success: true,
      count: temps.length,
      data: temps,
      timestamp: new Date().toISOString(),
    });
  });

  // ==========================================
  // Phase 5 — Traveler Intelligence & Experience Endpoints
  // ==========================================

  // GET /api/v1/personalization/dna
  fastify.get('/personalization/dna', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const dna = await travelDNAService.getTravelDNA(userId);
    return reply.status(200).send({
      success: true,
      data: dna,
      timestamp: new Date().toISOString(),
    });
  });

  // GET /api/v1/personalization/privacy/export
  fastify.get('/personalization/privacy/export', async (request, reply) => {
    const userId = authGuard(request, reply);
    if (!userId) return;

    const exported = await privacyConsentService.exportUserData(userId);
    return reply.status(200).send({
      success: true,
      data: exported,
      timestamp: new Date().toISOString(),
    });
  });

  // DELETE /api/v1/personalization/feedback/:id
  fastify.delete<{ Params: { id: string } }>(
    '/personalization/feedback/:id',
    async (request, reply) => {
      const userId = authGuard(request, reply);
      if (!userId) return;

      const { id } = request.params;
      const undone = await feedbackService.undoFeedback(userId, id);
      return reply.status(200).send({
        success: true,
        data: { undone, feedbackId: id },
        timestamp: new Date().toISOString(),
      });
    },
  );

  // DELETE /api/v1/personalization/preferences/category/:category
  fastify.delete<{ Params: { category: string } }>(
    '/personalization/preferences/category/:category',
    async (request, reply) => {
      const userId = authGuard(request, reply);
      if (!userId) return;

      const { category } = request.params;
      const count = await preferenceManagementService.deletePreferencesByCategory(userId, category);
      return reply.status(200).send({
        success: true,
        data: { category, deletedCount: count },
        timestamp: new Date().toISOString(),
      });
    },
  );
};
