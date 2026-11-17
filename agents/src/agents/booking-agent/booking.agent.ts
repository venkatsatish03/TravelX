import { Runnable, RunnableLambda } from '@langchain/core/runnables';
import { AgentRequest, AgentRequestSchema } from '../../shared/contracts/agent-request.schema.js';
import { AgentResponse, AgentResponseSchema } from '../../shared/contracts/agent-response.schema.js';
import { BookingAgentResult } from '../../shared/contracts/domain-payloads.schema.js';
import { validateSchema } from '../../shared/utils/validation.js';
import { SharedGraphBuilder } from '../../runtime/langgraph/graph-builder.js';
import { buildBookingAgentGraph, BookingGraphDependencies } from './booking.graph.js';
import { IBookingProvider } from './providers/booking-provider.interface.js';
import { MockBookingProvider } from './providers/mock-booking-provider.js';
import { LiveBookingProvider, liveBookingProvider } from './providers/live-booking-provider.js';
import { GeminiProvider, geminiProvider } from '../../config/gemini.js';
import { BookingAgentState } from './booking.state.js';
import { env } from '../../config/env.js';

export interface SpecialistAgent {
  readonly agentIdentifier: string;
  readonly runnable: Runnable<AgentRequest, AgentResponse<BookingAgentResult>>;
  execute(request: AgentRequest): Promise<AgentResponse<BookingAgentResult>>;
}

export class BookingAgent implements SpecialistAgent {
  public readonly agentIdentifier = 'booking_agent';
  public readonly bookingProvider: IBookingProvider;
  public readonly aiProvider: GeminiProvider;
  public readonly verificationKey: string;
  public readonly runnable: Runnable<AgentRequest, AgentResponse<BookingAgentResult>>;

  constructor(dependencies?: Partial<BookingGraphDependencies>) {
    this.bookingProvider =
      dependencies?.bookingProvider ??
      (process.env.NODE_ENV === 'test' && process.env.LIVE_API_TEST !== 'true'
        ? new MockBookingProvider()
        : liveBookingProvider);
    this.aiProvider = dependencies?.aiProvider ?? geminiProvider;
    this.verificationKey = dependencies?.verificationKey ?? env.JWT_SECRET;

    const compiledGraph = buildBookingAgentGraph({
      bookingProvider: this.bookingProvider,
      aiProvider: this.aiProvider,
      verificationKey: this.verificationKey
    });

    // Wrap the StateGraph into a Runnable<AgentRequest, AgentResponse>
    this.runnable = RunnableLambda.from(async (rawRequest: AgentRequest): Promise<AgentResponse<BookingAgentResult>> => {
      // 1. Boundary Contract Validation (Strict Zod check)
      const validatedRequest = validateSchema(AgentRequestSchema, rawRequest, 'AgentRequest') as AgentRequest;

      const threadId = SharedGraphBuilder.createThreadId(validatedRequest);

      // 2. Initial State Setup
      const initialState: Partial<BookingAgentState> = {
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
        tripId: validatedRequest.tripId ?? 'trp_default_booking',
        userId: validatedRequest.userId,
        intent: 'SEARCH',
        searchQuery: null,
        targetOfferId: null,
        targetBookingId: null,
        availableOffers: [],
        currentOffer: null,
        holdDetails: null,
        actionApproval: null,
        approvalRequired: null,
        executionResult: null,
        cancellationResult: null,
        handoffGuidance: null,
        bookingConfirmation: null,
        bookingStatus: 'INITIATED',
        learnedPatterns: [],
        conflictsDetected: []
      };

      // 3. Execute Compiled Graph
      const resultState = await compiledGraph.invoke(initialState, {
        configurable: { thread_id: threadId }
      });

      if (!resultState.finalResponse) {
        throw new Error(`Booking Agent graph failed to produce a final response for request ${validatedRequest.requestId}`);
      }

      // 4. Validate output envelope against schema
      return validateSchema(AgentResponseSchema, resultState.finalResponse, 'AgentResponse') as AgentResponse<BookingAgentResult>;
    });
  }

  public async execute(request: AgentRequest): Promise<AgentResponse<BookingAgentResult>> {
    return this.runnable.invoke(request);
  }
}

export const bookingAgent = new BookingAgent();

