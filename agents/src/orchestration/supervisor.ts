/**
 * Supervisor node coordinating agent validation, execution, and timeout control in TypeScript.
 */

import {
  DEFAULT_AGENT_TIMEOUT_MS,
  AgentExecutionStatus,
  ExecutionMode,
} from '../config/constants.js';
import { AgentNotFoundError } from '../core/errors.js';
import { logger } from '../core/logger.js';
import { intentRouter } from './intent-router.js';
import { AgentRegistry, BaseAgent, agentRegistry } from './registry.js';
import { AgentResponse, AgentResponseSchema } from './schemas.js';
import { TravelState } from './state.js';

export class TravelSupervisor {
  private registry: AgentRegistry;

  constructor(registry?: AgentRegistry) {
    this.registry = registry ?? agentRegistry;
  }

  public validateTargetAgent(agentName: string): void {
    if (!agentName || !this.registry.has(agentName)) {
      throw new AgentNotFoundError(agentName || 'empty_agent_name');
    }
  }

  public validateInput(agent: BaseAgent, state: TravelState): Record<string, unknown> {
    const query = state.query || '';
    const userContext = (state.userContext as Record<string, unknown>) || {};
    const tripContext = (state.tripContext as Record<string, unknown>) || {};

    const candidate: Record<string, unknown> = {
      query,
      destination: tripContext.destination ?? userContext.city ?? 'Unknown',
      userLocation: userContext.currentCity ?? userContext.location,
      checkAdvisories: true,
      text: query,
      targetLanguage: userContext.preferredLanguage ?? 'en',
      context: JSON.stringify(tripContext),
      transportType: tripContext.transportType ?? 'flight',
      identifier: tripContext.flightNumber ?? tripContext.bookingId ?? 'TRV-001',
      origin: tripContext.origin,
      problemType: tripContext.problemType ?? 'general',
      description: query,
      userId: state.userId ?? 'anonymous',
      sessionId: state.sessionId ?? 'default_sess',
      transcript: query,
    };

    // Filter fields relevant to the agent's input schema
    const filtered: Record<string, unknown> = {};
    if (agent.inputSchema && typeof agent.inputSchema.safeParse === 'function') {
      const parsed = agent.inputSchema.safeParse(candidate);
      if (parsed.success) {
        return parsed.data as Record<string, unknown>;
      }
      logger.debug(
        { agent: agent.agentName, errors: parsed.error },
        'Input schema validation fallback (non-fatal for scaffold)',
      );
    }

    return filtered;
  }

  public async executeAgent(
    agentName: string,
    state: TravelState,
    timeoutMs: number = DEFAULT_AGENT_TIMEOUT_MS,
  ): Promise<AgentResponse> {
    logger.info({ agentName, timeoutMs }, 'Supervisor invoking agent');

    // 1. Target agent validation
    let agent: BaseAgent;
    try {
      this.validateTargetAgent(agentName);
      agent = this.registry.get(agentName);
    } catch (exc) {
      logger.error({ agentName, exc }, 'Supervisor failed to locate agent');
      return {
        agentName,
        status: AgentExecutionStatus.FAILURE,
        result: null,
        confidence: 0.0,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: ['Agent resolution failed'],
        requiresUserAction: false,
        error: `Agent '${agentName}' is not registered in the system.`,
      };
    }

    // 2. Input validation
    this.validateInput(agent, state);

    // 3. Asynchronous execution with timeout
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timeout after ${timeoutMs}ms`));
        }, timeoutMs);
        if (typeof timer.unref === 'function') {
          timer.unref();
        }
      });

      const response = await Promise.race([agent.execute(state), timeoutPromise]);

      // 4. Output validation
      const parseResult = AgentResponseSchema.safeParse(response);
      if (!parseResult.success) {
        logger.error(
          { agentName, error: parseResult.error },
          'Agent returned invalid response object',
        );
        return {
          agentName,
          status: AgentExecutionStatus.FAILURE,
          result: null,
          confidence: 0.0,
          sources: [],
          retrievedAt: new Date().toISOString(),
          warnings: ['Invalid agent output contract'],
          requiresUserAction: false,
          error: `Agent '${agentName}' returned invalid response format: ${parseResult.error.message}`,
        };
      }

      const validated = parseResult.data;
      // Ensure failure is never converted into success
      if (validated.status === AgentExecutionStatus.FAILURE && !validated.error) {
        validated.error = `Agent '${agentName}' reported failure status without specific error`;
      }

      return validated;
    } catch (err: unknown) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      const isTimeout = errorMessage.includes('Timeout after');

      if (isTimeout) {
        logger.error({ agentName, timeoutMs }, 'Agent execution timed out');
        return {
          agentName,
          status: AgentExecutionStatus.FAILURE,
          result: null,
          confidence: 0.0,
          sources: [],
          retrievedAt: new Date().toISOString(),
          warnings: [`Execution exceeded timeout limit (${timeoutMs}ms)`],
          requiresUserAction: false,
          error: `Agent '${agentName}' timed out after ${timeoutMs}ms`,
        };
      }

      logger.error({ agentName, err }, 'Agent threw an unexpected exception during execution');
      return {
        agentName,
        status: AgentExecutionStatus.FAILURE,
        result: null,
        confidence: 0.0,
        sources: [],
        retrievedAt: new Date().toISOString(),
        warnings: ['Agent threw an unhandled exception'],
        requiresUserAction: false,
        error: `Execution error in ${agentName}: ${errorMessage}`,
      };
    }
  }
}

export const travelSupervisor = new TravelSupervisor(agentRegistry);

export async function supervisorNode(state: TravelState): Promise<Partial<TravelState>> {
  const query = state.query || '';
  const explicitTarget = state.targetAgent;

  if (explicitTarget) {
    logger.info({ explicitTarget }, 'Supervisor honoring explicit target_agent override');
    return {
      intent: state.intent ?? 'explicit_override',
      targetAgent: explicitTarget,
      targetAgents: [explicitTarget],
      executionMode: ExecutionMode.SINGLE,
      isAmbiguous: false,
      executionStatus: 'routed',
    };
  }

  const decision = await intentRouter.routeAsync(query, state.userContext);

  logger.info(
    {
      query,
      intent: decision.intent,
      mode: decision.executionMode,
      selected: decision.selectedAgents,
      confidence: decision.confidence,
    },
    'Supervisor classified query',
  );

  return {
    intent: decision.intent,
    targetAgent: decision.primaryAgent,
    targetAgents: decision.selectedAgents,
    executionMode: decision.executionMode,
    isAmbiguous: decision.isAmbiguous,
    executionStatus: ['single', 'multi'].includes(decision.executionMode)
      ? 'routed'
      : decision.executionMode,
  };
}

export async function executeSingleAgentNode(state: TravelState): Promise<Partial<TravelState>> {
  const targetAgentName = state.targetAgent;
  if (!targetAgentName) {
    return {
      executionStatus: 'failed',
      errors: ['No target agent specified for single-agent execution.'],
    };
  }

  const response = await travelSupervisor.executeAgent(targetAgentName, state);

  const sources = response.sources.map(src => ({
    agent: targetAgentName,
    source: src,
    timestamp: new Date().toISOString(),
  }));

  const errors =
    response.status === AgentExecutionStatus.FAILURE && response.error ? [response.error] : [];

  return {
    agentOutputs: { [targetAgentName]: response },
    executedAgents: [targetAgentName],
    sourceMetadata: sources,
    executionStatus: response.status,
    errors,
  };
}

export async function executeMultiAgentsNode(state: TravelState): Promise<Partial<TravelState>> {
  const targetAgents = state.targetAgents || [];
  if (targetAgents.length === 0) {
    return {
      executionStatus: 'failed',
      errors: ['Multi-agent execution requested but no agents were selected.'],
    };
  }

  logger.info({ targetAgents }, 'Starting multi-agent execution pipeline');

  const accumulatedOutputs: Record<string, unknown> = {};
  const accumulatedSources: Array<Record<string, unknown>> = [];
  const accumulatedErrors: string[] = [];
  const executedNames: string[] = [];

  const currentState: TravelState = {
    ...state,
    agentOutputs: { ...(state.agentOutputs || {}) },
  };

  for (const agentName of targetAgents) {
    executedNames.push(agentName);
    const response = await travelSupervisor.executeAgent(agentName, currentState);
    accumulatedOutputs[agentName] = response;

    currentState.agentOutputs = {
      ...(currentState.agentOutputs || {}),
      [agentName]: response,
    };

    for (const src of response.sources) {
      accumulatedSources.push({
        agent: agentName,
        source: src,
        timestamp: new Date().toISOString(),
      });
    }

    if (response.status === AgentExecutionStatus.FAILURE && response.error) {
      accumulatedErrors.push(response.error);
    }
  }

  let finalStatus: string;
  if (accumulatedErrors.length > 0) {
    finalStatus = 'completed_with_errors';
  } else if (
    Object.values(accumulatedOutputs).every(
      out => (out as AgentResponse).status === AgentExecutionStatus.NOT_IMPLEMENTED,
    )
  ) {
    finalStatus = AgentExecutionStatus.NOT_IMPLEMENTED;
  } else {
    finalStatus = AgentExecutionStatus.SUCCESS;
  }

  return {
    agentOutputs: accumulatedOutputs,
    executedAgents: executedNames,
    sourceMetadata: accumulatedSources,
    executionStatus: finalStatus,
    errors: accumulatedErrors,
  };
}

export const executeAgentNode = executeSingleAgentNode;
