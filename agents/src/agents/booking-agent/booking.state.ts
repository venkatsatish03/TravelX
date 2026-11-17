import { Annotation } from '@langchain/langgraph';
import { BaseAgentStateAnnotation, BaseAgentState } from '../../runtime/langgraph/state.js';
import {
  ProviderOffer,
  BookingConfirmation
} from '../../shared/contracts/domain-payloads.schema.js';
import {
  ActionApproval
} from '../../shared/contracts/agent-request.schema.js';
import {
  ApprovalRequirement,
  AgentWarning,
  SourceReference
} from '../../shared/contracts/agent-response.schema.js';
import {
  BookingSearchQuery,
  BookingExecutionResult,
  CancellationResult
} from './providers/booking-provider.interface.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';

export type BookingIntent =
  | 'SEARCH'
  | 'QUOTE'
  | 'HOLD'
  | 'PURCHASE'
  | 'CANCEL'
  | 'STATUS_CHECK';

export const BookingAgentStateAnnotation = Annotation.Root({
  ...BaseAgentStateAnnotation.spec,

  tripId: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'trp_default_booking'
  }),
  userId: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'usr_default_traveler'
  }),
  intent: Annotation<BookingIntent>({
    reducer: (_prev, next) => next,
    default: () => 'SEARCH'
  }),
  searchQuery: Annotation<BookingSearchQuery | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  targetOfferId: Annotation<string | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  targetBookingId: Annotation<string | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  availableOffers: Annotation<ProviderOffer[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  currentOffer: Annotation<ProviderOffer | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  holdDetails: Annotation<{ holdReference?: string; expiresAt?: string } | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  actionApproval: Annotation<ActionApproval | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  approvalRequired: Annotation<ApprovalRequirement | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  executionResult: Annotation<BookingExecutionResult | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  cancellationResult: Annotation<CancellationResult | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  handoffGuidance: Annotation<{ provider: string; deepLink: string; disclaimer: string } | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  bookingConfirmation: Annotation<BookingConfirmation | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  bookingStatus: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'INITIATED'
  }),
  learnedPatterns: Annotation<ILearningRecord[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  conflictsDetected: Annotation<string[]>({
    reducer: (_prev, next) => next,
    default: () => []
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
        const key = `${s.provider}:${s.sourceType}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    },
    default: () => []
  })
});

export type BookingAgentState = typeof BookingAgentStateAnnotation.State & BaseAgentState;

