import crypto from 'node:crypto';
import { z } from 'zod';
import { AgentExecutionStatus } from '../config/constants.js';
import { AbstractBaseAgent } from '../orchestration/registry.js';
import { AgentResponse as OrchestrationAgentResponse } from '../orchestration/schemas.js';
import { TravelState } from '../orchestration/state.js';
import { AgentRequest } from '../shared/contracts/agent-request.schema.js';
import { AgentResponse as SpecialistResponse } from '../shared/contracts/agent-response.schema.js';

export interface SpecialistAgentLike {
  readonly agentIdentifier: string;
  execute(request: AgentRequest): Promise<SpecialistResponse<any>>;
}

export class SpecialistAgentAdapter extends AbstractBaseAgent {
  constructor(
    public readonly specialist: SpecialistAgentLike,
    agentName: string,
    description: string,
    supportedIntents: string[],
    inputSchema: z.ZodTypeAny = z.object({ query: z.string().optional() }),
    outputSchema: z.ZodTypeAny = z.object({}),
  ) {
    super(agentName, description, supportedIntents, inputSchema, outputSchema);
  }

  async execute(state: TravelState): Promise<OrchestrationAgentResponse> {
    const tripContext = (state.tripContext || {}) as Record<string, unknown>;
    const userContext = (state.userContext || {}) as Record<string, unknown>;
    const userId = state.userId || 'usr_anonymous';

    // Normalize destination into object
    let destinationObj: { name: string; destinationId?: string } | undefined = undefined;
    if (typeof tripContext.destination === 'string') {
      destinationObj = { name: tripContext.destination };
    } else if (
      tripContext.destination &&
      typeof tripContext.destination === 'object' &&
      'name' in (tripContext.destination as any)
    ) {
      destinationObj = tripContext.destination as { name: string; destinationId?: string };
    } else if (typeof userContext.city === 'string') {
      destinationObj = { name: userContext.city };
    } else if (state.query) {
      const destMatch = state.query.match(/\b(?:in|at|near|around|to|visiting|exploring|for)\s+([A-Za-z\s,.-]+?)(?:\s+(?:for|with|in|at)|\.|$)/i);
      if (destMatch && destMatch[1]) {
        const raw = destMatch[1].trim();
        if (!['me', 'here', 'there'].includes(raw.toLowerCase())) {
          destinationObj = { name: raw };
        }
      }
    }

    const rawBudget = tripContext.budgetLimit ?? tripContext.budgetCap;
    const budgetCap = typeof rawBudget === 'number' ? rawBudget : undefined;
    const currencyStr =
      typeof tripContext.currency === 'string' && tripContext.currency.length === 3
        ? tripContext.currency
        : 'USD';

    const dietary = Array.isArray(userContext.dietaryRestrictions)
      ? (userContext.dietaryRestrictions as string[])
      : Array.isArray(userContext.dietary)
        ? (userContext.dietary as string[])
        : [];

    const adults = typeof tripContext.adults === 'number' && tripContext.adults > 0 ? tripContext.adults : 1;
    const children = typeof tripContext.children === 'number' ? tripContext.children : 0;
    const elderly = typeof tripContext.elderly === 'number' ? tripContext.elderly : 0;

    const request: AgentRequest = {
      requestId: crypto.randomUUID(),
      userId,
      sessionId: state.sessionId || 'sess_default',
      authenticatedUserContext: {
        userId,
        email: `${userId.replace(/[^a-zA-Z0-9]/g, '_')}@journey.test`,
        role: 'TRAVELER',
        consentedScopes: ['read:profile', 'write:itinerary', 'action:booking'],
        timezone: 'UTC',
        preferredCurrency: currencyStr,
      },
      agent: this.specialist.agentIdentifier as any,
      userMessage: state.query || 'execute',
      relevantTripContext: {
        destination: destinationObj,
        party: { adults, children, elderly },
        constraints: {
          budgetCap,
          currency: currencyStr,
          dietaryRestrictions: dietary,
          mobilityNeeds: [],
          preferredTransitModes: [],
          avoidTransitModes: [],
        },
      },
      explicitActionApprovals: [],
      metadata: {},
    };

    try {
      const response = await this.specialist.execute(request);
      const isSuccess = response.status === 'success';
      const requiresAction = response.status === 'requires_approval';
      const isPartial = response.status === 'partial';

      const sources: string[] = Array.isArray(response.sources)
        ? response.sources.map(s => (typeof s === 'string' ? s : `${s.provider} (${s.sourceType})`))
        : [];
      const warnings: string[] = Array.isArray(response.warnings)
        ? response.warnings.map(w => (typeof w === 'string' ? w : w.message))
        : [];

      return {
        agentName: this.agentName,
        status: isSuccess || isPartial
          ? AgentExecutionStatus.SUCCESS
          : requiresAction
            ? AgentExecutionStatus.REQUIRES_ACTION
            : AgentExecutionStatus.FAILURE,
        result: response.structuredResult ?? response,
        confidence: response.evaluationMetadata?.qualityScore ?? 1.0,
        sources,
        retrievedAt: response.timestamps?.processedAt || new Date().toISOString(),
        warnings,
        requiresUserAction: requiresAction,
        error: isSuccess || isPartial || requiresAction ? null : 'Specialist agent execution failed',
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        agentName: this.agentName,
        status: AgentExecutionStatus.FAILURE,
        result: null,
        confidence: 0,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: [],
        requiresUserAction: false,
        error: msg,
      };
    }
  }
}
