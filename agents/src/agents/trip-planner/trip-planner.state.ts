import { Annotation } from '@langchain/langgraph';
import { BaseAgentStateAnnotation } from '../../runtime/langgraph/state.js';
import {
  TravelProposal,
  TripPlannerAgentResult,
} from '../../shared/contracts/domain-payloads.schema.js';

export const TripPlannerAgentStateAnnotation = Annotation.Root({
  ...BaseAgentStateAnnotation.spec,

  // Planning domain state channels
  extractedIntent: Annotation<Record<string, unknown>>({
    reducer: (prev, next) => ({ ...prev, ...next }),
    default: () => ({}),
  }),
  origin: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  destination: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  dates: Annotation<{ startDate: string; endDate: string; durationDays: number }>({
    reducer: (_prev, next) => next,
    default: () => ({ startDate: '', endDate: '', durationDays: 1 }),
  }),
  party: Annotation<{ adults: number; children: number; elderly: number }>({
    reducer: (_prev, next) => next,
    default: () => ({ adults: 1, children: 0, elderly: 0 }),
  }),
  budgetCap: Annotation<number | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  currency: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'INR',
  }),
  eventCriticality: Annotation<Record<string, unknown> | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  clarificationNeeded: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false,
  }),
  clarificationQuestions: Annotation<string[]>({
    reducer: (prev, next) => [...prev, ...next],
    default: () => [],
  }),
  delegatedSpecialistResults: Annotation<Record<string, unknown>>({
    reducer: (prev, next) => ({ ...prev, ...next }),
    default: () => ({}),
  }),
  proposals: Annotation<TravelProposal[]>({
    reducer: (_prev, next) => next,
    default: () => [],
  }),
  structuredResult: Annotation<TripPlannerAgentResult | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
});

export type TripPlannerAgentState = typeof TripPlannerAgentStateAnnotation.State;

