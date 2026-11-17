import { Annotation } from '@langchain/langgraph';
import { BaseAgentStateAnnotation } from '../../runtime/langgraph/state.js';
import { IDestination } from '../../data/models/destination.types.js';
import {
  DestinationCandidate,
  SafetyAgentAdvisoryContext
} from '../../shared/contracts/domain-payloads.schema.js';
import { WeatherForecast } from './providers/weather-provider.interface.js';

export interface UserDestinationConstraints {
  travelMonth?: number;
  budgetPerDayInr?: number;
  requireAccessibility?: boolean;
  minAccessibilityRating?: number;
  dietaryRestrictions?: string[];
  preferredActivities?: string[];
  excludedDestinations?: string[];
}

export const DestinationAgentStateAnnotation = Annotation.Root({
  ...BaseAgentStateAnnotation.spec,

  // Domain channels
  destinationsCatalog: Annotation<IDestination[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  safetyAdvisories: Annotation<Record<string, SafetyAgentAdvisoryContext | null>>({
    reducer: (prev, next) => ({ ...prev, ...next }),
    default: () => ({})
  }),
  weatherForecasts: Annotation<Record<string, WeatherForecast | null>>({
    reducer: (prev, next) => ({ ...prev, ...next }),
    default: () => ({})
  }),
  hardExclusionsApplied: Annotation<string[]>({
    reducer: (prev, next) => Array.from(new Set([...prev, ...next])),
    default: () => []
  }),
  rankedCandidates: Annotation<DestinationCandidate[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  querySummary: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => ''
  }),
  userConstraints: Annotation<UserDestinationConstraints>({
    reducer: (_prev, next) => next,
    default: () => ({})
  })
});

export type DestinationAgentState = typeof DestinationAgentStateAnnotation.State;

