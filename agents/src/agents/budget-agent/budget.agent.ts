import { Runnable, RunnableLambda } from '@langchain/core/runnables';
import { AgentRequest, AgentRequestSchema } from '../../shared/contracts/agent-request.schema.js';
import { AgentResponse, AgentResponseSchema } from '../../shared/contracts/agent-response.schema.js';
import { BudgetAgentResult, BudgetAgentResultSchema } from '../../shared/contracts/domain-payloads.schema.js';
import { validateSchema } from '../../shared/utils/validation.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import { buildBudgetAgentGraph, BudgetGraphDependencies } from './budget.graph.js';
import { IFxRateProvider } from './providers/fx-provider.interface.js';
import { MockFxRateProvider } from './providers/mock-fx-provider.js';
import { LiveFxRateProvider, liveFxRateProvider } from './providers/live-fx-provider.js';
import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { BudgetAgentState } from './budget.state.js';

export interface SpecialistAgent {
  readonly agentIdentifier: string;
  readonly runnable: Runnable<AgentRequest, AgentResponse<BudgetAgentResult>>;
  execute(request: AgentRequest): Promise<AgentResponse<BudgetAgentResult>>;
}

export class BudgetAgent implements SpecialistAgent {
  public readonly agentIdentifier = 'budget_agent';
  public readonly fxProvider: IFxRateProvider;
  public readonly aiProvider: GeminiProvider;
  public readonly runnable: Runnable<AgentRequest, AgentResponse<BudgetAgentResult>>;

  constructor(dependencies?: Partial<BudgetGraphDependencies>) {
    this.fxProvider =
      dependencies?.fxProvider ??
      (process.env.NODE_ENV === 'test' && process.env.LIVE_API_TEST !== 'true'
        ? new MockFxRateProvider()
        : liveFxRateProvider);
    this.aiProvider = dependencies?.aiProvider ?? geminiProvider;

    const compiledGraph = buildBudgetAgentGraph({
      fxProvider: this.fxProvider,
      aiProvider: this.aiProvider
    });

    this.runnable = RunnableLambda.from(async (rawRequest: AgentRequest): Promise<AgentResponse<BudgetAgentResult>> => {
      // 1. Strict Input Boundary Contract Validation
      const validatedRequest = validateSchema(AgentRequestSchema, rawRequest, 'AgentRequest') as AgentRequest;
      const threadId = SharedGraphBuilder.createThreadId(validatedRequest);

      // 2. Initial State Setup
      const initialState: Partial<BudgetAgentState> = {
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
        tripId: validatedRequest.tripId ?? 'trp_default_budget',
        userId: validatedRequest.userId,
        intent: 'ANALYZE_BUDGET',
        baseCurrency: 'INR',
        tripDurationDays: 1,
        elapsedDays: null,
        trip: null,
        budgetConfig: null,
        itineraries: [],
        bookings: [],
        persistedExpenses: [],
        itineraryEstimatedItems: [],
        bookingLedgerItems: [],
        fxRatesMap: {},
        normalizedLedger: [],
        unconvertedItems: [],
        budgetResult: null,
        userPreferences: [],
        learnedPatterns: [],
        startedAtMs: Date.now()
      };

      // 3. Execute Compiled StateGraph
      const resultState = await compiledGraph.invoke(initialState, {
        configurable: { thread_id: threadId }
      });

      if (!resultState.finalResponse) {
        throw new Error(`Budget Agent graph failed to produce a final response for request ${validatedRequest.requestId}`);
      }

      // 4. Strict Output Envelope and Domain Result Validation
      const validatedEnvelope = validateSchema(
        AgentResponseSchema,
        resultState.finalResponse,
        'AgentResponse'
      ) as AgentResponse<BudgetAgentResult>;
      validateSchema(BudgetAgentResultSchema, validatedEnvelope.structuredResult, 'BudgetAgentResult');
      return validatedEnvelope;
    });
  }

  public async execute(request: AgentRequest): Promise<AgentResponse<BudgetAgentResult>> {
    return this.runnable.invoke(request);
  }
}

export const budgetAgent = new BudgetAgent();

