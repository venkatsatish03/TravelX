import { Annotation } from '@langchain/langgraph';
import { BaseAgentStateAnnotation, BaseAgentState } from '../../runtime/langgraph/state.js';
import {
  AgentWarning,
  SourceReference
} from '../../shared/contracts/agent-response.schema.js';
import {
  DiscoveryAgentResult,
  DiscoveryPlaceHoursStatus,
  LocalPlace
} from '../../shared/contracts/domain-payloads.schema.js';
import { ITrip } from '../../data/models/trip.types.js';
import { ITraveler } from '../../data/models/traveler.types.js';
import { IDestination } from '../../data/models/destination.types.js';
import { IPreference } from '../../data/models/preference.types.js';
import { IFeedback } from '../../data/models/feedback.types.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { IMemoryRecord } from '../../data/models/memory.types.js';
import {
  DiscoveredPlaceCandidate,
  DiscoveryCategory,
  DiscoveryTimeOfDay,
  PlacePriceBand
} from './providers/place-discovery-provider.interface.js';

export interface DiscoveryIntent {
  rawUserMessage: string;
  destinationId: string;
  destinationName: string;
  destinationCoordinates: [number, number];
  requestedDestinationRaw?: string;
  originMentionedRaw?: string;
  clarificationRequired: boolean;
  clarificationQuestion?: string;
  searchRadiusMeters: number;
  requestedCategories: DiscoveryCategory[];
  requestedSubCategories: string[];
  excludedCategories: DiscoveryCategory[];
  excludedSubCategories: string[];
  excludedTags: string[];
  unsupportedCategories: string[];
  excludedPlaceIds: string[];
  keywords: string[];
  localityFocus?: string;
  strictLocalityOnly: boolean;
  dietaryFilters: string[];
  negatedDietaryTokens: string[];
  explicitNonVegRequested: boolean;
  dietaryConflictDetected: boolean;
  ambiguousNegationDetected: boolean;
  ambiguousNegationQuestion?: string;
  accessibilityFilters: string[];
  maxBudgetBand?: PlacePriceBand;
  strictBudgetFilter: boolean;
  budgetAmbiguousDuration: boolean;
  budgetCurrency: string;
  originalBudgetCap?: number;
  budgetClassificationEvidence?: string;
  budgetCurrencyUnsupported: boolean;
  invalidBudgetDetected: boolean;
  tripDurationDays: number | null;
  invalidDateRangeDetected: boolean;
  openNowRequested: boolean;
  targetDateTimeIso?: string;
  resolvedVisitDate?: string;
  requestedWeekday?: number; // 0 (Sunday) .. 6 (Saturday)
  weekdayOutsideRange: boolean;
  weekdayMultipleOccurrences: string[];
  destinationTimezone: string;
  destinationTimezoneProvenance:
    | 'EXPLICIT_DESTINATION_METADATA'
    | 'DESTINATION_REPOSITORY'
    | 'ESTABLISHED_DESTINATION_MAPPING'
    | 'UTC_FALLBACK';
  travelerTimezone?: string;
  invalidTimezoneProvided?: string;
  timezoneAssumedFallback: boolean;
  timezoneImplicitClock: boolean;
  timeOfDay: DiscoveryTimeOfDay;
  weatherPreference?: 'INDOOR' | 'OUTDOOR' | 'ANY';
  partyContext: 'SOLO' | 'COUPLE' | 'FAMILY_WITH_KIDS' | 'ELDERLY_INCLUSIVE' | 'GROUP';
  strictFamilySuitability: boolean;
  maxResults: number;
  singleCategoryFocus: boolean;
  overrideStoredDietary: boolean;
  parsedNegations: string[];
}

export interface DiscoveryPreferencesResolved {
  explicitDietary: string[];
  explicitAccessibility: string[];
  explicitPreferredCategories: DiscoveryCategory[];
  explicitRejectedPlaceIds: string[];
  explicitRejectedTags: string[];
  inferredDietary: string[];
  inferredPreferredCategories: DiscoveryCategory[];
  inferredPreferredSubCategories: string[];
  inferredRejectedTags: string[];
  rslAppliedRecordIds: string[];
  rslUnavailable: boolean;
  overriddenInferredKeys: string[];
}

export interface PreliminaryScoredCandidate {
  cand: DiscoveredPlaceCandidate;
  distanceMeters: number;
  resolvedOpenStatus: {
    isOpen: boolean | null;
    openTime?: string;
    closeTime?: string;
    hoursStatus: DiscoveryPlaceHoursStatus;
  };
  interestFit: number;
  preferenceFit: number;
  contextualFit: number;
  proximityFit: number;
  ratingSignal: number;
  baseScore: number;
  matchedReasons: string[];
  caveats: string[];
}

export interface ScoredDiscoveryCandidate {
  candidate: DiscoveredPlaceCandidate;
  distanceMeters: number;
  resolvedOpenStatus: {
    isOpen: boolean | null;
    openTime?: string;
    closeTime?: string;
    hoursStatus: DiscoveryPlaceHoursStatus;
  };
  scores: {
    interestFit: number;
    preferenceFit: number;
    contextualFit: number;
    proximityFit: number;
    ratingSignal: number;
    diversityBonus: number;
    totalScore: number;
  };
  matchedReasons: string[];
  caveats: string[];
}

export const DiscoveryAgentStateAnnotation = Annotation.Root({
  ...BaseAgentStateAnnotation.spec,

  userId: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'usr_default_traveler'
  }),
  tripId: Annotation<string | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined
  }),
  trip: Annotation<ITrip | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  traveler: Annotation<ITraveler | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  destinationsCatalog: Annotation<IDestination[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  userPreferences: Annotation<IPreference[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  userFeedbacks: Annotation<IFeedback[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  learnedPatterns: Annotation<ILearningRecord[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  userMemories: Annotation<IMemoryRecord[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  rslUnavailable: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  intent: Annotation<DiscoveryIntent | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  resolvedPreferences: Annotation<DiscoveryPreferencesResolved | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  rawCandidates: Annotation<DiscoveredPlaceCandidate[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  quarantinedCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0
  }),
  crossDestinationExcludedCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0
  }),
  enrichedCandidates: Annotation<DiscoveredPlaceCandidate[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  filteredCandidates: Annotation<DiscoveredPlaceCandidate[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  hardExclusionsApplied: Annotation<string[]>({
    reducer: (prev, next) => Array.from(new Set([...prev, ...next])),
    default: () => []
  }),
  preliminaryScored: Annotation<PreliminaryScoredCandidate[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  scoredCandidates: Annotation<ScoredDiscoveryCandidate[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  selectedPlaces: Annotation<LocalPlace[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  discoveryResult: Annotation<DiscoveryAgentResult | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  providerFailed: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  usedStaleData: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  startedAtMs: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => Date.now()
  }),
  // Deduplicating reducers to prevent accumulation across refinement iterations
  warnings: Annotation<AgentWarning[]>({
    reducer: (prev, next) => {
      const combined = [...prev, ...next];
      const seen = new Set<string>();
      return combined.filter((w) => {
        const key = `${w.code}:${w.message}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
    default: () => []
  }),
  sources: Annotation<SourceReference[]>({
    reducer: (prev, next) => {
      const combined = [...prev, ...next];
      const seen = new Set<string>();
      return combined.filter((s) => {
        const key = `${s.provider}:${s.sourceType}:${s.retrievedAt}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
    default: () => []
  })
});

export type DiscoveryAgentState = typeof DiscoveryAgentStateAnnotation.State & BaseAgentState;
