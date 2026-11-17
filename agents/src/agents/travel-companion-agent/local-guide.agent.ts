import crypto from 'crypto';
import { Runnable, RunnableLambda } from '@langchain/core/runnables';
import { AgentRequest, AgentRequestSchema } from '../../shared/contracts/agent-request.schema.js';
import { AgentResponse, AgentResponseSchema } from '../../shared/contracts/agent-response.schema.js';
import {
  LocalGuideAgentResult,
  LocalGuideAgentResultSchema
} from '../../shared/contracts/domain-payloads.schema.js';
import { validateSchema } from '../../shared/utils/validation.js';
import { ValidationError } from '../../shared/errors/agent.error.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import { LocalGuideAgentState } from './local-guide.state.js';
import {
  buildLocalGuideAgentGraph,
  LocalGuideGraphDependencies
} from './local-guide.graph.js';

export interface SpecialistAgent {
  readonly agentIdentifier: string;
  readonly runnable: Runnable<AgentRequest, AgentResponse<LocalGuideAgentResult>>;
  execute(rawInput: unknown): Promise<AgentResponse<LocalGuideAgentResult>>;
}

/**
 * Specialist agent implementation for `local_guide_agent` (SRS-07).
 * Wraps the LangGraph workflow in a concurrency-isolated runnable with strict
 * request/response Zod schema validation.
 */
export class LocalGuideAgent implements SpecialistAgent {
  public readonly agentIdentifier = 'local_guide_agent' as const;
  private readonly deps?: LocalGuideGraphDependencies;

  public readonly runnable: Runnable<AgentRequest, AgentResponse<LocalGuideAgentResult>>;

  constructor(deps?: LocalGuideGraphDependencies) {
    this.deps = deps;

    this.runnable = RunnableLambda.from(async (rawInput: AgentRequest): Promise<AgentResponse<LocalGuideAgentResult>> => {
      const validatedRequest = validateSchema(AgentRequestSchema, rawInput, 'AgentRequest') as AgentRequest;

      if (validatedRequest.agent !== 'local_guide_agent') {
        throw new ValidationError(
          `LocalGuideAgent cannot process requests addressed to '${validatedRequest.agent}'.`
        );
      }

      // Per-invocation compiled graph checkpointer + unique thread key prevents concurrent state/warning bleed
      const compiledGraph = buildLocalGuideAgentGraph(this.deps);
      const baseThreadId = SharedGraphBuilder.createThreadId(validatedRequest);
      const isolatedThreadId = `${baseThreadId}:${crypto.randomUUID()}`;

      const initialState: Partial<LocalGuideAgentState> = {
        request: validatedRequest,
        threadId: isolatedThreadId,
        iterationCount: 0,
        maxIterations: this.deps?.maxIterations ?? 3,
        qualityScore: 0,
        priorScore: 0,
        deficiencies: [],
        refinementDirectives: [],
        degradationDetected: false,
        isTerminated: false,
        rsiDecision: 'INITIAL',
        candidateResult: {},
        bestCandidateResult: {},
        naturalLanguageResponse: '',
        warnings: [],
        sources: [],
        finalResponse: null,
        error: null,
        safetyAdvisory: null,
        safetyHandoffStatus: 'NOT_NEEDED',
        hasFutureTimestamp: false,
        hasInvalidTimestamp: false,
        isSimulatedOnly: false,
        accessibilityStance: 'UNKNOWN',
        userId: validatedRequest.userId,
        tripId: validatedRequest.tripId ?? validatedRequest.relevantTripContext?.tripId,
        startedAtMs: Date.now()
      };

      const resultState = await compiledGraph.invoke(initialState, {
        configurable: {
          thread_id: isolatedThreadId
        }
      });

      if (!resultState.finalResponse) {
        throw new Error(
          `Local Guide Agent graph failed to produce a final response for request ${validatedRequest.requestId}.`
        );
      }

      const validatedEnvelope = validateSchema(
        AgentResponseSchema,
        resultState.finalResponse,
        'AgentResponse'
      ) as AgentResponse<LocalGuideAgentResult>;
      validateSchema(LocalGuideAgentResultSchema, validatedEnvelope.structuredResult, 'LocalGuideAgentResult');

      return validatedEnvelope;
    });
  }

  public async execute(rawInput: unknown): Promise<AgentResponse<LocalGuideAgentResult>> {
    const validatedRequest = validateSchema(AgentRequestSchema, rawInput, 'AgentRequest') as AgentRequest;
    return this.runnable.invoke(validatedRequest);
  }
}

export const localGuideAgent = new LocalGuideAgent();
