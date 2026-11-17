import { Annotation } from '@langchain/langgraph';
import { BaseAgentStateAnnotation } from '../../runtime/langgraph/state.js';
import { IPlace } from '../../data/models/place.types.js';
import { IBooking } from '../../data/models/booking.types.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { ItineraryAgentResult } from '../../shared/contracts/domain-payloads.schema.js';
import { RouteEstimate } from './providers/routing-provider.interface.js';

export interface UserItineraryConstraints {
  startDate?: string;
  endDate?: string;
  destinationId?: string;
  budgetCapInr?: number;
  dietaryRestrictions?: string[];
  mobilityNeeds?: string[];
  preferredTransitModes?: string[];
  avoidTransitModes?: string[];
}

export const ItineraryAgentStateAnnotation = Annotation.Root({
  ...BaseAgentStateAnnotation.spec,

  // Domain channels
  tripId: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => ''
  }),
  destinationId: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => ''
  }),
  placesCatalog: Annotation<IPlace[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  confirmedBookings: Annotation<IBooking[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  fixedEvents: Annotation<any[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  eventCriticality: Annotation<any>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  userConstraints: Annotation<UserItineraryConstraints>({
    reducer: (_prev, next) => next,
    default: () => ({})
  }),
  learnedPatterns: Annotation<ILearningRecord[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  routeEstimates: Annotation<Record<string, RouteEstimate>>({
    reducer: (prev, next) => ({ ...prev, ...next }),
    default: () => ({})
  }),
  constructedItinerary: Annotation<ItineraryAgentResult | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  conflictsDetected: Annotation<string[]>({
    reducer: (prev, next) => Array.from(new Set([...prev, ...next])),
    default: () => []
  })
});

export type ItineraryAgentState = typeof ItineraryAgentStateAnnotation.State;

