/**
 * Agent management and workflow execution endpoints in Fastify.
 */

import { FastifyInstance, FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import { orchestratorGraph } from '../../orchestration/graph.js';
import { agentRegistry } from '../../orchestration/registry.js';
import { createInitialState } from '../../orchestration/state.js';
import { AgentExecuteRequestSchema } from '../schemas/requests.js';
import {
  AgentIdentifierSchema,
  AgentRequest,
  AgentRequestSchema,
} from '../../shared/contracts/agent-request.schema.js';
import {
  AgentRequest as SharedAgentRequest,
  AgentResponse as SharedAgentResponse,
} from '../../shared/contracts/agent.js';
import { Journey as SharedJourney } from '../../shared/contracts/journey.js';
import { emitAgentEvent } from '../../shared/utils/agent-events.js';
import {
  ClaudeToolsError,
  ClaudeToolsNotConfiguredError,
  ClaudeToolsUnavailableError,
  ClaudeToolsTimeoutError,
} from '../../integrations/claude/claude-tools.client.js';
import { validateSchema } from '../../shared/utils/validation.js';
import { tripPlannerAgent } from '../../agents/trip-planner/trip-planner.agent.js';
import { destinationAgent } from '../../agents/destination-agent/destination.agent.js';
import { bookingAgent } from '../../agents/booking-agent/booking.agent.js';
import { itineraryAgent } from '../../agents/itinerary-agent/itinerary.agent.js';
import { budgetAgent } from '../../agents/budget-agent/budget.agent.js';
import { discoveryAgent } from '../../agents/local-discovery-agent/discovery.agent.js';
import { localGuideAgent } from '../../agents/travel-companion-agent/local-guide.agent.js';
import {
  gatewayJourneyPlannerService,
  PlannerError,
} from '../../runtime/journey/gateway-journey-planner.service.js';
import { journeyHealService } from '../../agents/disruption-agent/heal/journey-heal.service.js';
import { isHealChange } from '../../agents/disruption-agent/heal/heal.schema.js';

/** Parse the journey against the shared Tavira contract before it leaves /run. */
function contractJourney(journey: unknown): unknown {
  const parsed = SharedJourney.safeParse(journey);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new PlannerError('failed', `The journey does not match the Journey contract: ${issues.join('; ')}`);
  }
  return parsed.data;
}

export const agentRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  fastify.get('/agents', async (_request, reply) => {
    const agents = agentRegistry.listAgents();
    return reply.status(200).send({
      totalAgents: agents.length,
      agents,
    });
  });

  fastify.get('/agents/health', async (_request, reply) => {
    const health = await agentRegistry.checkAgentsHealth();
    return reply.status(200).send({
      status: 'scaffold_active',
      totalAgents: Object.keys(health).length,
      agents: health,
    });
  });

  // Direct single specialist agent execution (SRS-01 to SRS-07 contract)
  fastify.post<{ Params: { agentId: string } }>(
    '/agents/:agentId/execute',
    async (request, reply) => {
      try {
        const agentId = validateSchema(AgentIdentifierSchema, request.params.agentId, 'agentId');
        const payload = validateSchema(AgentRequestSchema, request.body, 'AgentRequest') as AgentRequest;

        if (payload.agent !== agentId) {
          return reply.status(400).send({
            error: 'URL agentId does not match request body agent identifier',
          });
        }

        // Security check: authenticatedUserContext.userId must match request.userId
        if (payload.authenticatedUserContext.userId !== payload.userId) {
          return reply.status(403).send({
            error: `Forbidden: authenticatedUserContext.userId '${payload.authenticatedUserContext.userId}' does not match request.userId '${payload.userId}'`,
          });
        }

        if (agentId === 'trip_planner_agent') {
          const result = await tripPlannerAgent.execute(payload);
          return reply.status(200).send(result);
        }
        if (agentId === 'destination_agent') {
          const result = await destinationAgent.execute(payload);
          return reply.status(200).send(result);
        }
        if (agentId === 'booking_agent') {
          const result = await bookingAgent.execute(payload);
          return reply.status(200).send(result);
        }
        if (agentId === 'itinerary_agent') {
          const result = await itineraryAgent.execute(payload);
          return reply.status(200).send(result);
        }
        if (agentId === 'budget_agent') {
          const result = await budgetAgent.execute(payload);
          return reply.status(200).send(result);
        }
        if (agentId === 'discovery_agent') {
          const result = await discoveryAgent.execute(payload);
          return reply.status(200).send(result);
        }
        if (agentId === 'local_guide_agent') {
          const result = await localGuideAgent.execute(payload);
          return reply.status(200).send(result);
        }

        // Support direct execution of Agents 8-13 through agentRegistry
        if (agentRegistry.hasAgent(agentId as any)) {
          const startTime = Date.now();
          const registered = agentRegistry.getAgent(agentId as any);
          const travelState = createInitialState(
            payload.userId,
            payload.sessionId || crypto.randomUUID(),
            payload.relevantTripContext?.destination?.name || `Execute ${agentId}`,
            { ...payload.authenticatedUserContext },
            { ...payload.relevantTripContext },
            agentId,
          );
          const execRes = await registered.execute(travelState);
          return reply.status(200).send({
            agent: agentId,
            status: execRes.status === 'success' ? 'SUCCESS' : 'PARTIAL_SUCCESS',
            data: execRes.result,
            sources: (execRes.sources ?? []).map((s: string) => ({
              provider: s,
              sourceType: 'LIVE_API',
              retrievedAt: execRes.retrievedAt,
              confidence: execRes.confidence ?? 1.0,
            })),
            metadata: {
              requestId: payload.requestId,
              executionDurationMs: Date.now() - startTime,
            },
          });
        }

        return reply.status(404).send({
          error: `Agent '${agentId}' does not have direct execution support`,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('Validation failed')) {
          return reply.status(400).send({ error: message, code: 'VALIDATION_ERROR' });
        }
        return reply.status(500).send({ error: message, code: 'AGENT_EXECUTION_ERROR' });
      }
    },
  );

  fastify.post('/agents/execute', async (request, reply) => {
    const parseResult = AgentExecuteRequestSchema.safeParse(request.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: parseResult.error.flatten(),
        timestamp: new Date().toISOString(),
      });
    }

    const { userId, sessionId, query, targetAgent, userContext, tripContext } = parseResult.data;

    const initialState = createInitialState(
      userId,
      sessionId,
      query,
      userContext,
      tripContext,
      targetAgent ?? null,
    );

    const resultState = await orchestratorGraph.ainvoke(initialState);

    return reply.status(200).send({
      userId: resultState.userId,
      sessionId: resultState.sessionId,
      intent: resultState.intent,
      targetAgent: resultState.targetAgent,
      targetAgents: resultState.targetAgents,
      executedAgents: resultState.executedAgents,
      executionMode: resultState.executionMode,
      executionStatus: resultState.executionStatus,
      agentOutputs: resultState.agentOutputs,
      finalResponse: resultState.finalResponse,
      errors: resultState.errors,
    });
  });

  // Universal agent execution entrypoint adhering to AgentRequest -> AgentResponse contract
  const handleRunRequest = async (request: FastifyRequest, reply: FastifyReply) => {
    const startTime = Date.now();
    let requestId = 'req_' + crypto.randomUUID();
    let toolBaseUrl: string | undefined;
    let authToken: string | undefined;
    let agentId = 'trip_planner_agent';
    let rawResult: any;

    try {
      // 1. Try parsing using shared contract first (Section 9 Tavira integration standard)
      const sharedParsed = SharedAgentRequest.safeParse(request.body);
      let payload: AgentRequest;

      if (sharedParsed.success) {
        const shared = sharedParsed.data;
        requestId = shared.requestId;
        agentId = shared.agent;

        const ctx = (shared.context || {}) as Record<string, unknown>;
        toolBaseUrl = (ctx.toolBaseUrl as string) || undefined;
        authToken =
          (ctx.authToken as string) ||
          (request.headers.authorization?.replace(/^Bearer\s+/i, '') || undefined);

        payload = {
          requestId: shared.requestId,
          userId: shared.userId,
          tripId: shared.tripId,
          sessionId: (ctx.sessionId as string) || `sess_${shared.tripId}`,
          agent: shared.agent as any,
          userMessage: shared.message,
          metadata: (ctx.metadata as any) || {},
          explicitActionApprovals: shared.approval
            ? ([
                {
                  approvalId: shared.approval.approvalId,
                  actionType: 'BOOKING_PURCHASE' as const,
                  offerId: 'offer_general',
                  requestedAmount: 0,
                  currency: 'INR',
                  merchantName: 'Partner Booking Engine',
                  userExplicitConfirmed: true,
                  approvedAt: new Date().toISOString(),
                },
              ] as any)
            : [],
          authenticatedUserContext: {
            userId: shared.userId,
            email: (ctx.email as string) || 'traveler@journey.test',
            role: 'TRAVELER',
            consentedScopes: ['read:profile', 'write:itinerary'],
            timezone: (ctx.timezone as string) || 'Asia/Kolkata',
            preferredCurrency: (ctx.currency as string) || 'INR',
          },
          relevantTripContext: {
            origin: (ctx.origin as any) || (ctx.from ? { address: String(ctx.from) } : undefined),
            destination: (ctx.destination as any) || (ctx.to ? { name: String(ctx.to) } : undefined),
            dateRange: (ctx.dateRange as any) || (ctx.startDate ? {
              startDate: String(ctx.startDate),
              endDate: String(ctx.endDate || ctx.startDate),
            } : undefined),
            party: (ctx.party as any) || (ctx.travellers ? { adults: Number(ctx.travellers), children: 0, elderly: 0 } : undefined),
            eventCriticality: (ctx.eventCriticality as any) || undefined,
            constraints: (ctx.constraints as any) || {
              budgetCap: (ctx.budgetCap as number) || 15000,
              currency: (ctx.currency as string) || 'INR',
            },
            toolBaseUrl,
            authToken,
          } as any,
        };

        // Upfront check for toolBaseUrl requirement
        if (!toolBaseUrl) {
          return reply.status(503).send({
            error: 'Claude tools baseUrl is not configured. Set context.toolBaseUrl or CLAUDE_TOOL_BASE_URL.',
            code: 'NOT_CONFIGURED',
          });
        }

        const onProgress = async (step: string, message?: string) => {
          await emitAgentEvent(toolBaseUrl, authToken, {
            requestId,
            step,
            status: 'started',
            message: message || `${agentId}: ${step}`,
            agent: agentId,
          });
        };

        // Emit initial progress event
        await onProgress('Understanding your trip', `${agentId} started execution`);

        // Replan with action 'heal': the disruption agent keeps the following events reachable after a
        // delay, cancellation, late traveller or weather, using the trip planner's leg planner for new stages.
        // Also accepted on trip_planner_agent, whose own replan only knows 'alternative' and 'remove'.
        if (
          shared.mode === 'replan' &&
          isHealChange(ctx.change) &&
          (agentId === 'disruption_agent' || agentId === 'trip_planner_agent')
        ) {
          if (!ctx.currentJourney) {
            return reply.status(400).send({
              error: 'Replan mode requires currentJourney and change in context',
              code: 'VALIDATION_FAILED',
            });
          }

          const healRes = await journeyHealService.heal({
            toolBaseUrl,
            authToken,
            tripId: shared.tripId,
            currentJourney: ctx.currentJourney,
            change: ctx.change,
            preferences: ctx.preferences,
            onProgress,
          });

          await emitAgentEvent(toolBaseUrl, authToken, {
            requestId,
            step: 'Building your journey',
            status: 'finished',
            message: healRes.summary,
            agent: agentId,
            durationMs: Date.now() - startTime,
            sources: healRes.sources,
          });

          const validatedResponse = SharedAgentResponse.parse({
            requestId,
            status: 'success',
            data: { journey: healRes.journey },
            warnings: healRes.warnings,
            sources: healRes.sources,
            schemaVersion: '2.0',
          });
          return reply.status(200).send(validatedResponse);
        }

        // SECTION 9: Per-Hop Tool Gateway Journey Planner
        if (agentId === 'trip_planner_agent') {
          const mode = shared.mode || 'plan';

          if (mode === 'replan') {
            const currentJourney = ctx.currentJourney as any;
            const change = ctx.change as any;

            if (!currentJourney || !change) {
              return reply.status(400).send({
                error: 'Replan mode requires currentJourney and change in context',
                code: 'VALIDATION_FAILED',
              });
            }

            const replanRes = await gatewayJourneyPlannerService.replanJourney(
              toolBaseUrl,
              authToken,
              shared.tripId,
              currentJourney,
              change,
              onProgress,
            );

            const durationMs = Date.now() - startTime;
            await emitAgentEvent(toolBaseUrl, authToken, {
              requestId,
              step: 'Building your journey',
              status: 'finished',
              message: `${agentId} completed replan`,
              agent: agentId,
              durationMs,
              sources: replanRes.sources,
            });

            const agentResponsePayload = {
              requestId,
              status: 'success' as const,
              data: {
                journey: contractJourney(replanRes.journey),
              },
              warnings: replanRes.warnings,
              sources: replanRes.sources,
              schemaVersion: '2.0',
            };

            const validatedResponse = SharedAgentResponse.parse(agentResponsePayload);
            return reply.status(200).send(validatedResponse);
          }

          // If this is a legacy appointment plan request with eventCriticality, delegate to tripPlannerAgent graph
          if (ctx.eventCriticality) {
            rawResult = await tripPlannerAgent.execute(payload);
          } else {
            // mode === 'plan': Section 9 Per-Hop Tool Gateway Planner
            const planRes = await gatewayJourneyPlannerService.planJourney(
              toolBaseUrl,
              authToken,
              shared.tripId,
              shared.message,
              ctx,
              onProgress,
            );

            const durationMs = Date.now() - startTime;
            await emitAgentEvent(toolBaseUrl, authToken, {
              requestId,
              step: 'Building your journey',
              status: 'finished',
              message: `${agentId} completed execution`,
              agent: agentId,
              durationMs,
              sources: planRes.sources,
            });

            const agentResponsePayload = {
              requestId,
              status: 'success' as const,
              data: {
                trip: planRes.trip,
                journey: contractJourney(planRes.journey),
              },
              warnings: planRes.warnings,
              sources: planRes.sources,
              schemaVersion: '2.0',
            };

            const validatedResponse = SharedAgentResponse.parse(agentResponsePayload);
            return reply.status(200).send(validatedResponse);
          }
        }
      } else {
        // Fallback to internal AgentRequestSchema
        payload = validateSchema(AgentRequestSchema, request.body, 'AgentRequest') as AgentRequest;
        requestId = payload.requestId;
        agentId = payload.agent;
        const ctx = (payload.relevantTripContext || {}) as Record<string, unknown>;
        toolBaseUrl = (ctx.toolBaseUrl as string) || undefined;
        authToken =
          (ctx.authToken as string) ||
          (request.headers.authorization?.replace(/^Bearer\s+/i, '') || undefined);
      }

      // Upfront check for toolBaseUrl requirement
      if (agentId === 'trip_planner_agent' && !toolBaseUrl) {
        return reply.status(503).send({
          error: 'Claude tools baseUrl is not configured. Set context.toolBaseUrl or CLAUDE_TOOL_BASE_URL.',
          code: 'NOT_CONFIGURED',
        });
      }

      // Emit progress event: started
      await emitAgentEvent(toolBaseUrl, authToken, {
        requestId,
        step: 'plan_generation',
        status: 'started',
        message: `${agentId} started execution`,
        agent: agentId,
      });

      if (rawResult) {
        // already computed for eventCriticality
      } else if (agentId === 'trip_planner_agent') {
        rawResult = await tripPlannerAgent.execute(payload);
      } else if (agentId === 'destination_agent') {
        rawResult = await destinationAgent.execute(payload);
      } else if (agentId === 'booking_agent') {
        rawResult = await bookingAgent.execute(payload);
      } else if (agentId === 'itinerary_agent') {
        rawResult = await itineraryAgent.execute(payload);
      } else if (agentId === 'budget_agent') {
        rawResult = await budgetAgent.execute(payload);
      } else if (agentId === 'discovery_agent') {
        rawResult = await discoveryAgent.execute(payload);
      } else if (agentId === 'local_guide_agent') {
        rawResult = await localGuideAgent.execute(payload);
      } else if (agentRegistry.hasAgent(agentId as any)) {
        const registered = agentRegistry.getAgent(agentId as any);
        const travelState = createInitialState(
          payload.userId,
          payload.sessionId || crypto.randomUUID(),
          payload.relevantTripContext?.destination?.name || `Execute ${agentId}`,
          { ...payload.authenticatedUserContext },
          { ...payload.relevantTripContext },
          agentId,
        );
        const execRes = await registered.execute(travelState);
        rawResult = {
          requestId: payload.requestId,
          status: execRes.status === 'success' ? 'success' : 'partial',
          data: execRes.result || {},
          sources: (execRes.sources ?? []).map((s: string) => ({
            name: s,
            retrievedAt: execRes.retrievedAt || new Date().toISOString(),
          })),
        };
      } else {
        return reply.status(404).send({
          error: `Agent '${agentId}' does not have direct execution support on /run`,
        });
      }

      const durationMs = Date.now() - startTime;
      const plans = rawResult.data?.plans || rawResult.structuredResult?.plans;

      const normalizedWarnings: string[] = Array.from(
        new Set(
          Array.isArray(rawResult.warnings)
            ? rawResult.warnings.map((w: any) => (typeof w === 'string' ? w : w.message || String(w)))
            : [],
        ),
      );

      const normalizedSources: Array<{ name: string; retrievedAt: string }> = Array.isArray(rawResult.sources)
        ? rawResult.sources.map((s: any) => ({
            name: typeof s === 'string' ? s : s.name || s.provider || 'unknown',
            retrievedAt: typeof s === 'object' && s.retrievedAt ? s.retrievedAt : new Date().toISOString(),
          }))
        : [];

      const agentResponsePayload = {
        requestId,
        status: (rawResult.status === 'success'
          ? 'success'
          : rawResult.status === 'requires_approval'
            ? 'requires_approval'
            : 'partial') as any,
        data: {
          ...(rawResult.data || {}),
          ...(plans ? { plans } : {}),
        },
        warnings: normalizedWarnings,
        sources: normalizedSources,
        schemaVersion: '2.0',
      };

      // Emit progress event: finished
      await emitAgentEvent(toolBaseUrl, authToken, {
        requestId,
        step: 'plan_generation',
        status: 'finished',
        message: `${agentId} completed execution`,
        agent: agentId,
        durationMs,
        sources: normalizedSources,
      });

      // Strict validation against shared AgentResponse contract
      const validatedResponse = SharedAgentResponse.parse(agentResponsePayload);
      return reply.status(200).send(validatedResponse);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);

      // Planner and tool failures are answered as an AgentResponse, so the backend records the reason
      // (status 'failed', reason in warnings) or asks the user (status 'needs_input').
      if (
        err instanceof PlannerError ||
        (err instanceof ClaudeToolsError && !(err instanceof ClaudeToolsNotConfiguredError))
      ) {
        const needsInput = err instanceof PlannerError && err.kind === 'needs_input';
        // A traveller-facing alert (e.g. "You'll be about 15 min late ...") goes first, then the reason.
        const alert = err instanceof PlannerError && !needsInput ? err.alert : undefined;
        await emitAgentEvent(toolBaseUrl, authToken, {
          requestId,
          step: 'plan_generation',
          status: needsInput ? 'needs_input' : 'failed',
          message,
          agent: agentId,
          durationMs: Date.now() - startTime,
        });
        const answer = SharedAgentResponse.parse({
          requestId,
          status: needsInput ? 'needs_input' : 'failed',
          data: needsInput
            ? { question: message, ...(err instanceof PlannerError && err.suggestions?.length ? { suggestions: err.suggestions } : {}) }
            : alert
              ? { alert }
              : {},
          warnings: needsInput ? [] : alert ? [alert, message] : [message],
          sources: [],
          schemaVersion: '2.0',
        });
        return reply.status(200).send(answer);
      }

      // Emit progress event: failed
      await emitAgentEvent(toolBaseUrl, authToken, {
        requestId,
        step: 'plan_generation',
        status: 'failed',
        message,
        agent: agentId,
        durationMs: Date.now() - startTime,
      });

      if (
        err instanceof ClaudeToolsNotConfiguredError ||
        (err as any)?.code === 'NOT_CONFIGURED' ||
        message.includes('NOT_CONFIGURED') ||
        message.includes('baseUrl is not configured')
      ) {
        return reply.status(503).send({ error: message, code: 'NOT_CONFIGURED' });
      }
      if (
        err instanceof ClaudeToolsUnavailableError ||
        (err as any)?.code === 'UNAVAILABLE' ||
        message.includes('UNAVAILABLE') ||
        message.includes('endpoint is unavailable') ||
        message.includes('Failed to connect to Claude tools endpoint')
      ) {
        return reply.status(502).send({ error: message, code: 'UNAVAILABLE' });
      }
      if (
        err instanceof ClaudeToolsTimeoutError ||
        (err as any)?.code === 'TIMEOUT' ||
        message.includes('timed out') ||
        message.includes('TIMEOUT')
      ) {
        return reply.status(504).send({ error: message, code: 'TIMEOUT' });
      }

      if (message.includes('Validation failed') || message.includes('VALIDATION_FAILED')) {
        return reply.status(400).send({ error: message, code: 'VALIDATION_ERROR' });
      }
      return reply.status(500).send({ error: message, code: 'AGENT_EXECUTION_ERROR' });
    }
  };

  fastify.post('/run', handleRunRequest);
};
