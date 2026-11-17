import { Runnable, RunnableLambda } from '@langchain/core/runnables';
import { AgentRequest, AgentRequestSchema } from '../../shared/contracts/agent-request.schema.js';
import { AgentResponse, AgentResponseSchema } from '../../shared/contracts/agent-response.schema.js';
import { ItineraryAgentResult } from '../../shared/contracts/domain-payloads.schema.js';
import { validateSchema } from '../../shared/utils/validation.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import { buildItineraryAgentGraph, ItineraryGraphDependencies } from './itinerary.graph.js';
import { IRoutingProvider } from './providers/routing-provider.interface.js';
import { MockRoutingProvider } from './providers/mock-routing-provider.js';
import { LiveRoutingProvider, liveRoutingProvider } from './providers/live-routing-provider.js';
import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { ItineraryAgentState } from './itinerary.state.js';

export interface SpecialistAgent {
  readonly agentIdentifier: string;
  readonly runnable: Runnable<AgentRequest, AgentResponse<ItineraryAgentResult>>;
  execute(request: AgentRequest): Promise<AgentResponse<ItineraryAgentResult>>;
}

export class ItineraryAgent implements SpecialistAgent {
  public readonly agentIdentifier = 'itinerary_agent';
  public readonly routingProvider: IRoutingProvider;
  public readonly aiProvider: GeminiProvider;
  public readonly runnable: Runnable<AgentRequest, AgentResponse<ItineraryAgentResult>>;

  constructor(dependencies?: Partial<ItineraryGraphDependencies>) {
    this.routingProvider =
      dependencies?.routingProvider ??
      (process.env.NODE_ENV === 'test' && process.env.LIVE_API_TEST !== 'true'
        ? new MockRoutingProvider()
        : liveRoutingProvider);
    this.aiProvider = dependencies?.aiProvider ?? geminiProvider;

    const compiledGraph = buildItineraryAgentGraph({
      routingProvider: this.routingProvider,
      aiProvider: this.aiProvider
    });

    // Wrap the StateGraph into a Runnable<AgentRequest, AgentResponse>
    this.runnable = RunnableLambda.from(async (rawRequest: AgentRequest): Promise<AgentResponse<ItineraryAgentResult>> => {
      // 1. Boundary Contract Validation (Strict Zod check)
      const validatedRequest = validateSchema(AgentRequestSchema, rawRequest, 'AgentRequest') as AgentRequest;

      const threadId = SharedGraphBuilder.createThreadId(validatedRequest);

      // 2. Initial State Setup
      const initialState: Partial<ItineraryAgentState> = {
        request: validatedRequest,
        threadId,
        iterationCount: 0,
        maxIterations: 3,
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
        tripId: validatedRequest.tripId ?? 'trp_default',
        destinationId: 'dst_chennai_in',
        placesCatalog: [],
        confirmedBookings: [],
        fixedEvents: [],
        eventCriticality: validatedRequest.relevantTripContext?.eventCriticality ?? null,
        userConstraints: {},
        learnedPatterns: [],
        routeEstimates: {},
        constructedItinerary: null,
        conflictsDetected: []
      };

      // 3. Execute Compiled Graph
      const resultState = await compiledGraph.invoke(initialState, {
        configurable: { thread_id: threadId }
      });

      if (!resultState.finalResponse) {
        throw new Error(`Itinerary Agent graph failed to produce a final response for request ${validatedRequest.requestId}`);
      }

      // 4. Validate output envelope against schema
      return validateSchema(AgentResponseSchema, resultState.finalResponse, 'AgentResponse') as AgentResponse<ItineraryAgentResult>;
    });
  }

  public async execute(request: AgentRequest): Promise<AgentResponse<ItineraryAgentResult>> {
    return this.runnable.invoke(request);
  }
}

export const itineraryAgent = new ItineraryAgent();

