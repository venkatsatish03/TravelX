import { Annotation } from '@langchain/langgraph';
import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';
import { AgentResponse, AgentWarning, SourceReference } from '../../shared/contracts/agent-response.schema.js';

/**
 * Base LangGraph state annotation shared by all six specialist agents.
 * Every agent subgraph extends this state with domain-specific channels.
 */
export const BaseAgentStateAnnotation = Annotation.Root({
  // Ingestion context
  request: Annotation<AgentRequest>(),
  threadId: Annotation<string>(),

  // Iteration & execution tracking
  iterationCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0
  }),
  maxIterations: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 3
  }),

  // Self-improvement (RSI) channels
  qualityScore: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0
  }),
  priorScore: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0
  }),
  deficiencies: Annotation<Array<{
    category: 'FACTUAL' | 'LOGICAL' | 'CONSTRAINT';
    description: string;
    fieldPath: string;
    severity: 'WARNING' | 'BLOCKING';
  }>>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  refinementDirectives: Annotation<string[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  degradationDetected: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  isTerminated: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  rsiDecision: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'TERMINATE_SUCCESS'
  }),

  // Intermediate & candidate domain outputs
  candidateResult: Annotation<Record<string, unknown>>({
    reducer: (_prev, next) => next,
    default: () => ({})
  }),
  bestCandidateResult: Annotation<Record<string, unknown>>({
    reducer: (_prev, next) => next,
    default: () => ({})
  }),

  // Personalization & Natural Language Response
  naturalLanguageResponse: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => ''
  }),

  // Warnings and provenance sources
  warnings: Annotation<AgentWarning[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => []
  }),
  sources: Annotation<SourceReference[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => []
  }),

  // Final structured response envelope
  finalResponse: Annotation<AgentResponse | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),

  // Error tracking
  error: Annotation<{
    code: string;
    message: string;
    details?: unknown;
  } | null>({
    reducer: (_prev, next) => next,
    default: () => null
  })
});

export type BaseAgentState = typeof BaseAgentStateAnnotation.State;

