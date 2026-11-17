import { Runnable, RunnableLambda } from '@langchain/core/runnables';
import { AgentRequest, AgentRequestSchema } from '../../shared/contracts/agent-request.schema.js';
import { AgentResponse, AgentResponseSchema } from '../../shared/contracts/agent-response.schema.js';
import { TripPlannerAgentResult } from '../../shared/contracts/domain-payloads.schema.js';
import { validateSchema } from '../../shared/utils/validation.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import {
  buildTripPlannerAgentGraph,
  TripPlannerDependencies,
} from './trip-planner.graph.js';
import { GroqAiProvider, groqAiProvider } from '../../config/ai-provider.js';
import { TripPlannerAgentState } from './trip-planner.state.js';

export interface SpecialistTripPlannerAgent {
  readonly agentIdentifier: string;
  readonly runnable: Runnable<AgentRequest, AgentResponse<TripPlannerAgentResult>>;
  execute(request: AgentRequest): Promise<AgentResponse<TripPlannerAgentResult>>;
}

export class TripPlannerAgent implements SpecialistTripPlannerAgent {
  public readonly agentIdentifier = 'trip_planner_agent';
  public readonly aiProvider: GroqAiProvider;
  public readonly runnable: Runnable<AgentRequest, AgentResponse<TripPlannerAgentResult>>;

  constructor(dependencies?: Partial<TripPlannerDependencies>) {
    this.aiProvider = dependencies?.aiProvider ?? groqAiProvider;

    const compiledGraph = buildTripPlannerAgentGraph({
      aiProvider: this.aiProvider,
    });

    this.runnable = RunnableLambda.from(
      async (rawRequest: AgentRequest): Promise<AgentResponse<TripPlannerAgentResult>> => {
        const validatedRequest = validateSchema(
          AgentRequestSchema,
          rawRequest,
          'AgentRequest',
        ) as AgentRequest;

        const threadId = SharedGraphBuilder.createThreadId(validatedRequest);

        const initialState: Partial<TripPlannerAgentState> = {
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
          proposals: [],
          structuredResult: null,
          clarificationNeeded: false,
          clarificationQuestions: [],
          delegatedSpecialistResults: {},
        };

        const resultState = await compiledGraph.invoke(initialState, {
          configurable: { thread_id: threadId },
        });

        if (!resultState.finalResponse) {
          if (resultState.error) {
            const originalErr = (resultState.error as any).details || new Error(resultState.error.message);
            throw originalErr;
          }
          throw new Error(
            `Trip Planner Agent graph failed to produce a final response for request ${validatedRequest.requestId}`,
          );
        }

        return validateSchema(
          AgentResponseSchema,
          resultState.finalResponse,
          'AgentResponse',
        ) as AgentResponse<TripPlannerAgentResult>;
      },
    );
  }

  public async execute(request: AgentRequest): Promise<AgentResponse<TripPlannerAgentResult>> {
    return this.runnable.invoke(request);
  }
}

export const tripPlannerAgent = new TripPlannerAgent();

