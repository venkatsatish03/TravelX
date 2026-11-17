import { Runnable, RunnableLambda } from '@langchain/core/runnables';
import crypto from 'crypto';
import { AgentRequest, AgentRequestSchema } from '../../shared/contracts/agent-request.schema.js';
import { AgentResponse, AgentResponseSchema } from '../../shared/contracts/agent-response.schema.js';
import { DiscoveryAgentResult, DiscoveryAgentResultSchema } from '../../shared/contracts/domain-payloads.schema.js';
import { validateSchema } from '../../shared/utils/validation.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import { buildDiscoveryAgentGraph, DiscoveryGraphDependencies } from './discovery.graph.js';
import { IPlaceDiscoveryProvider } from './providers/place-discovery-provider.interface.js';
import { MockPlaceDiscoveryProvider } from './providers/mock-place-discovery.provider.js';
import { LivePlaceDiscoveryProvider, livePlaceDiscoveryProvider } from './providers/live-place-discovery.provider.js';
import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { DiscoveryAgentState } from './discovery.state.js';

export interface SpecialistAgent {
  readonly agentIdentifier: string;
  readonly runnable: Runnable<AgentRequest, AgentResponse<DiscoveryAgentResult>>;
  execute(request: AgentRequest): Promise<AgentResponse<DiscoveryAgentResult>>;
}

export class DiscoveryAgent implements SpecialistAgent {
  public readonly agentIdentifier = 'discovery_agent';
  public readonly placeDiscoveryProvider: IPlaceDiscoveryProvider;
  public readonly aiProvider: GeminiProvider;
  public readonly runnable: Runnable<AgentRequest, AgentResponse<DiscoveryAgentResult>>;
  private readonly maxIterationsBound: number;

  constructor(dependencies?: Partial<DiscoveryGraphDependencies>) {
    this.placeDiscoveryProvider =
      dependencies?.placeDiscoveryProvider ??
      (process.env.NODE_ENV === 'test' && process.env.LIVE_API_TEST !== 'true'
        ? new MockPlaceDiscoveryProvider()
        : livePlaceDiscoveryProvider);
    this.aiProvider = dependencies?.aiProvider ?? geminiProvider;
    this.maxIterationsBound =
      typeof dependencies?.maxIterations === 'number' && Number.isFinite(dependencies.maxIterations) && dependencies.maxIterations >= 1
        ? Math.min(3, Math.floor(dependencies.maxIterations))
        : 3;

    const compiledGraph = buildDiscoveryAgentGraph({
      placeDiscoveryProvider: this.placeDiscoveryProvider,
      aiProvider: this.aiProvider,
      personalizationService: dependencies?.personalizationService,
      domainValidators: dependencies?.domainValidators,
      maxIterations: this.maxIterationsBound,
      candidatePostProcessor: dependencies?.candidatePostProcessor
    });

    this.runnable = RunnableLambda.from(async (rawRequest: AgentRequest): Promise<AgentResponse<DiscoveryAgentResult>> => {
      // 1. Strict Input Boundary Contract Validation
      const validatedRequest = validateSchema(AgentRequestSchema, rawRequest, 'AgentRequest') as AgentRequest;
      const threadId = SharedGraphBuilder.createThreadId(validatedRequest);

      // 2. Initial State Setup
      const initialState: Partial<DiscoveryAgentState> = {
        request: validatedRequest,
        threadId,
        iterationCount: 0,
        maxIterations: this.maxIterationsBound,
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
        userId: validatedRequest.userId,
        tripId: validatedRequest.tripId,
        trip: null,
        traveler: null,
        destinationsCatalog: [],
        userPreferences: [],
        userFeedbacks: [],
        learnedPatterns: [],
        userMemories: [],
        rslUnavailable: false,
        intent: null,
        resolvedPreferences: null,
        rawCandidates: [],
        quarantinedCount: 0,
        crossDestinationExcludedCount: 0,
        enrichedCandidates: [],
        filteredCandidates: [],
        hardExclusionsApplied: [],
        preliminaryScored: [],
        scoredCandidates: [],
        selectedPlaces: [],
        discoveryResult: null,
        providerFailed: false,
        usedStaleData: false,
        startedAtMs: Date.now()
      };

      // 3. Execute Compiled StateGraph with an isolated per-invocation checkpoint key
      // so warnings/errors from prior turns never bleed across distinct executions.
      const executionThreadId = `${threadId}:${crypto.randomUUID()}`;
      const resultState = await compiledGraph.invoke(initialState, {
        configurable: { thread_id: executionThreadId }
      });

      if (!resultState.finalResponse) {
        throw new Error(`Discovery Agent graph failed to produce a final response for request ${validatedRequest.requestId}`);
      }

      // 4. Strict Output Envelope & Domain Payload Validation
      const validatedEnvelope = validateSchema(
        AgentResponseSchema,
        resultState.finalResponse,
        'AgentResponse'
      ) as AgentResponse<DiscoveryAgentResult>;
      validateSchema(DiscoveryAgentResultSchema, validatedEnvelope.structuredResult, 'DiscoveryAgentResult');
      return validatedEnvelope;
    });
  }

  public async execute(request: AgentRequest): Promise<AgentResponse<DiscoveryAgentResult>> {
    return this.runnable.invoke(request);
  }
}

export const discoveryAgent = new DiscoveryAgent();
