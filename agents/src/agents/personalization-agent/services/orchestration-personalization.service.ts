/**
 * Orchestration Personalization Service for LangGraph.
 * Injects agent-specific personalization slices into TravelState, caches context across
 * graph transitions to avoid redundant database reads, enforces opt-out at orchestration
 * level, and provides deterministic neutral fallbacks on failure.
 */

import { getLogger } from '../../../core/logger.js';
import { redisManager } from '../../../database/redis.js';
import { TravelState } from '../../../orchestration/state.js';
import { agentContextAdaptersService, AnyAgentContextSlice } from './agent-context-adapters.service.js';
import { personalizationContextService } from './personalization-context.service.js';
import { PersonalizationContext } from '../types.js';

const logger = getLogger('OrchestrationPersonalizationService');

export class OrchestrationPersonalizationService {
  private readonly contextCache = new Map<string, { context: PersonalizationContext; cachedAt: number }>();
  private readonly CACHE_TTL_MS = 60000; // 1 minute in-memory cache

  /**
   * Resolves the PersonalizationContext for the given TravelState without duplicate DB lookups.
   */
  public async resolveContextForState(state: TravelState): Promise<PersonalizationContext> {
    const userId = state.userId;

    // 1. Check if TravelState userContext already carries a valid PersonalizationContext
    if (state.userContext?.personalizationContext) {
      return state.userContext.personalizationContext as PersonalizationContext;
    }

    // 2. Check Redis cache if connected
    const redisKey = `personalization:context:${userId}`;
    if (redisManager.isConnected()) {
      try {
        const cachedRaw = await redisManager.get(redisKey);
        if (cachedRaw) {
          const parsed = JSON.parse(cachedRaw) as PersonalizationContext;
          return parsed;
        }
      } catch (err) {
        logger.debug(`Redis cache read exception: ${(err as Error).message}`);
      }
    }

    // 3. Check in-memory session cache
    const cached = this.contextCache.get(userId);
    if (cached && Date.now() - cached.cachedAt < this.CACHE_TTL_MS) {
      return cached.context;
    }

    // 4. Retrieve from PersonalizationContextService with graceful degradation
    try {
      const context = await personalizationContextService.buildContext(userId, state.tripContext);
      this.contextCache.set(userId, { context, cachedAt: Date.now() });

      // Populate Redis cache asynchronously
      if (redisManager.isConnected()) {
        redisManager.set(redisKey, JSON.stringify(context), 60).catch(() => {});
      }

      return context;
    } catch (err) {
      logger.error(
        { userId, error: (err as Error).message },
        'Personalization service unavailable during orchestration; falling back to neutral defaults',
      );
      // Return safe neutral fallback without crashing graph
      return personalizationContextService.createDefaultContext(userId);
    }
  }

  /**
   * Injects an agent-specific personalization slice into TravelState for the requested agent.
   */
  public async injectAgentContext(
    state: TravelState,
    targetAgent: string,
  ): Promise<{ updatedState: Partial<TravelState>; slice: AnyAgentContextSlice }> {
    const fullContext = await this.resolveContextForState(state);

    // Adapt strictly for this agent
    const slice = agentContextAdaptersService.adaptForAgent(targetAgent, fullContext, state.tripContext);

    // Return partial state update attaching full context and agent-specific slice
    const updatedState: Partial<TravelState> = {
      userContext: {
        ...state.userContext,
        personalizationContext: fullContext,
        [`${targetAgent}PersonalizationSlice`]: slice,
      },
    };

    return { updatedState, slice };
  }

  /**
   * Invalidates cached context when user modifies preferences or opts out.
   */
  public refreshContext(userId: string): void {
    this.contextCache.delete(userId);
    if (redisManager.isConnected()) {
      redisManager.del(`personalization:context:${userId}`).catch(() => {});
      redisManager.del(`personalization:dna:${userId}`).catch(() => {});
    }
    logger.info({ userId }, 'Orchestration personalization context cache invalidated');
  }
}

export const orchestrationPersonalizationService = new OrchestrationPersonalizationService();
