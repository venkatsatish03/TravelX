import { Annotation } from '@langchain/langgraph';
import { BaseAgentStateAnnotation, BaseAgentState } from '../../runtime/langgraph/state.js';
import { AgentWarning, SourceReference } from '../../shared/contracts/agent-response.schema.js';
import {
  LocalGuideAgentResult,
  SafetyAgentAdvisoryContext
} from '../../shared/contracts/domain-payloads.schema.js';
import { IDestination } from '../../data/models/destination.types.js';
import { ILocalGuide } from '../../data/models/local-guide.types.js';
import { ITrip } from '../../data/models/trip.types.js';
import { ITraveler } from '../../data/models/traveler.types.js';
import { IPreference } from '../../data/models/preference.types.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { IMemoryRecord } from '../../data/models/memory.types.js';
import { IFeedback } from '../../data/models/feedback.types.js';
import { LocalGuideProviderResult } from './providers/local-guide-provider.interface.js';

export type LocalGuideIntent =
  | 'COMPREHENSIVE_GUIDE'
  | 'ETIQUETTE_AND_RULES'
  | 'TIPPING_NORMS'
  | 'TRANSIT_GUIDANCE'
  | 'CULTURAL_PHRASES'
  | 'TRANSLATION_HANDOFF';

export type AccessibilityStance = 'CONFIRMED_ACCESSIBLE' | 'INCOMPATIBLE_WITH_STAIRS' | 'UNKNOWN';

export type SafetyHandoffStatus = 'NOT_NEEDED' | 'COMPLETED' | 'PENDING_UNAVAILABLE' | 'FAILED';

export interface ParsedLocalGuideIntent {
  primaryIntent: LocalGuideIntent;
  requestedSections: Set<'ETIQUETTE' | 'TIPPING' | 'TRANSIT' | 'PHRASES'>;
  excludedSections: Set<'ETIQUETTE' | 'TIPPING' | 'TRANSIT' | 'PHRASES'>;
  statutoryOnlyRequested: boolean;
  customaryOnlyRequested: boolean;
  officialSourcesOnlyRequested: boolean;
  safetyQueryRequested: boolean;
  avoidTransitModes: string[];
  preferredTransitModes: string[];
  conflictingTransitModes: string[];
  mobilityFocused: boolean;
  stairsRestricted: boolean;
  dietaryFocused: boolean;
  requestedDestinationText?: string;
  ambiguousDestinationNames: string[];
  originCityText?: string;
  preferredOutputLanguage?: string;
  requestedPhraseLanguage?: string;
  injectionDetected: boolean;
  sanitizedUserMessage: string;
  translationHandoff: {
    handoffRequired: boolean;
    targetLanguage?: string;
    untranslatedText?: string;
    reason?: string;
  };
}

export interface NormalizedLocalGuideKnowledge {
  destinationId: string;
  guide: ILocalGuide;
  quarantinedCount: number;
  quarantinedReasons: string[];
  isStale: boolean;
  hasFutureTimestamp: boolean;
  hasInvalidTimestamp: boolean;
  hasMissingTimestamps?: boolean;
  repoTopLevelInvalidOrFuture?: boolean;
  repoTopLevelStale?: boolean;
  govFeedInvalidOrFuture?: boolean;
  govSectionEligibleAsOfficial?: boolean;
  hasVerifiedLiveGovernmentFeed?: boolean;
  oldestVerificationIso?: string;
  newestVerificationIso?: string;
  conflictingTopics: string[];
  hadCacheHit: boolean;
  hadProviderHit: boolean;
  hasOfficialSource: boolean;
  cacheEligibleAsOfficial: boolean;
  isSimulatedOnly: boolean;
  hasSimulatedSupplement: boolean;
  hasVendorOrRepoError: boolean;
  ruleSourcesByTopic: Record<string, SourceReference['sourceType']>;
  passSourcesByName: Record<string, SourceReference['sourceType']>;
  tippingSourceType: SourceReference['sourceType'];
  tippingSourceTypes: Partial<Record<'restaurants' | 'taxisAndRides' | 'hotelStaff', SourceReference['sourceType']>>;
  phrasesSourceType: SourceReference['sourceType'];
}

export const LocalGuideAgentStateAnnotation = Annotation.Root({
  ...BaseAgentStateAnnotation.spec,

  userId: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'usr_default_traveler'
  }),
  tripId: Annotation<string | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined
  }),
  destinationId: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'unresolved'
  }),
  destinationName: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => ''
  }),
  countryCode: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => ''
  }),
  destinationResolved: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  destination: Annotation<IDestination | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  trip: Annotation<ITrip | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  traveler: Annotation<ITraveler | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  userPreferences: Annotation<IPreference[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  learnedPatterns: Annotation<ILearningRecord[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  recentMemories: Annotation<IMemoryRecord[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  recentFeedback: Annotation<IFeedback[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  parsedIntent: Annotation<ParsedLocalGuideIntent | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  repoGuide: Annotation<ILocalGuide | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  providerResult: Annotation<LocalGuideProviderResult | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  mergedKnowledge: Annotation<NormalizedLocalGuideKnowledge | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  localGuideResult: Annotation<LocalGuideAgentResult | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  safetyAdvisory: Annotation<SafetyAgentAdvisoryContext | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  safetyHandoffStatus: Annotation<SafetyHandoffStatus>({
    reducer: (_prev, next) => next,
    default: () => 'NOT_NEEDED'
  }),
  isDataUnavailable: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  unavailableReason: Annotation<string | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  isStaleData: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  hasFutureTimestamp: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  hasInvalidTimestamp: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  isSimulatedOnly: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  accessibilityStance: Annotation<AccessibilityStance>({
    reducer: (_prev, next) => next,
    default: () => 'UNKNOWN'
  }),
  accessDenied: Annotation<boolean>({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  activeRslVersion: Annotation<string | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined
  }),
  effectivePreferredLanguage: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'English'
  }),
  effectiveAvoidTransitModes: Annotation<string[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  effectivePreferredTransitModes: Annotation<string[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  effectiveMobilityNeeds: Annotation<string[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  effectiveDietaryRestrictions: Annotation<string[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  personalizedSummary: Annotation<string | undefined>({
    reducer: (_prev, next) => next,
    default: () => undefined
  }),
  startedAtMs: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => Date.now()
  }),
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

export type LocalGuideAgentState = typeof LocalGuideAgentStateAnnotation.State & BaseAgentState;
