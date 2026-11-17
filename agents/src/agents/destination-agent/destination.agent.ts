import { Runnable, RunnableLambda } from '@langchain/core/runnables';
import { AgentRequest, AgentRequestSchema } from '../../shared/contracts/agent-request.schema.js';
import { AgentResponse, AgentResponseSchema } from '../../shared/contracts/agent-response.schema.js';
import { DestinationAgentResult } from '../../shared/contracts/domain-payloads.schema.js';
import { validateSchema } from '../../shared/utils/validation.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import { buildDestinationAgentGraph, DestinationGraphDependencies } from './destination.graph.js';
import { IWeatherProvider } from './providers/weather-provider.interface.js';
import { MockWeatherProvider } from './providers/mock-weather-provider.js';
import { LiveWeatherProvider, liveWeatherProvider } from './providers/live-weather-provider.js';
import { ISafetyAgentClient } from './providers/safety-client.interface.js';
import { MockSafetyAgentClient } from './providers/mock-safety-client.js';
import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { DestinationAgentState } from './destination.state.js';

export interface SpecialistAgent {
  readonly agentIdentifier: string;
  readonly runnable: Runnable<AgentRequest, AgentResponse<DestinationAgentResult>>;
  execute(request: AgentRequest): Promise<AgentResponse<DestinationAgentResult>>;
}

export class DestinationAgent implements SpecialistAgent {
  public readonly agentIdentifier = 'destination_agent';
  public readonly weatherProvider: IWeatherProvider;
  public readonly safetyClient: ISafetyAgentClient;
  public readonly aiProvider: GeminiProvider;
  public readonly runnable: Runnable<AgentRequest, AgentResponse<DestinationAgentResult>>;

  constructor(dependencies?: Partial<DestinationGraphDependencies>) {
    this.weatherProvider =
      dependencies?.weatherProvider ??
      (process.env.NODE_ENV === 'test' && process.env.LIVE_API_TEST !== 'true'
        ? new MockWeatherProvider()
        : liveWeatherProvider);
    this.safetyClient = dependencies?.safetyClient ?? new MockSafetyAgentClient();
    this.aiProvider = dependencies?.aiProvider ?? geminiProvider;

    const compiledGraph = buildDestinationAgentGraph({
      weatherProvider: this.weatherProvider,
      safetyClient: this.safetyClient,
      aiProvider: this.aiProvider
    });

    // Wrap the StateGraph into a Runnable<AgentRequest, AgentResponse>
    this.runnable = RunnableLambda.from(async (rawRequest: AgentRequest): Promise<AgentResponse<DestinationAgentResult>> => {
      // 1. Boundary Contract Validation (Strict Zod check)
      const validatedRequest = validateSchema(AgentRequestSchema, rawRequest, 'AgentRequest') as AgentRequest;

      const threadId = SharedGraphBuilder.createThreadId(validatedRequest);

      // 2. Initial State Setup
      const initialState: Partial<DestinationAgentState> = {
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
        destinationsCatalog: [],
        safetyAdvisories: {},
        weatherForecasts: {},
        hardExclusionsApplied: [],
        rankedCandidates: [],
        querySummary: '',
        userConstraints: {}
      };

      // 3. Execute Compiled Graph
      const resultState = await compiledGraph.invoke(initialState, {
        configurable: { thread_id: threadId }
      });

      if (!resultState.finalResponse) {
        throw new Error(`Destination Agent graph failed to produce a final response for request ${validatedRequest.requestId}`);
      }

      // 4. Validate output envelope against schema
      return validateSchema(AgentResponseSchema, resultState.finalResponse, 'AgentResponse') as AgentResponse<DestinationAgentResult>;
    });
  }

  public async execute(request: AgentRequest): Promise<AgentResponse<DestinationAgentResult>> {
    return this.runnable.invoke(request);
  }
}

export const destinationAgent = new DestinationAgent();
