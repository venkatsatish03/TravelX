import { Annotation } from '@langchain/langgraph';
import { BaseAgentStateAnnotation, BaseAgentState } from '../../runtime/langgraph/state.js';
import {
  ExpenseItem,
  BudgetAgentResult
} from '../../shared/contracts/domain-payloads.schema.js';
import {
  AgentWarning,
  SourceReference
} from '../../shared/contracts/agent-response.schema.js';
import { ITrip } from '../../data/models/trip.types.js';
import { IBudget } from '../../data/models/budget.types.js';
import { IExpense } from '../../data/models/expense.types.js';
import { IBooking } from '../../data/models/booking.types.js';
import { IItinerary } from '../../data/models/itinerary.types.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { IPreference } from '../../data/models/preference.types.js';
import { FxRateResult } from './providers/fx-provider.interface.js';

export type BudgetIntent =
  | 'CREATE_BUDGET'
  | 'RECORD_EXPENSE'
  | 'RECORD_PLANNED'
  | 'RECORD_REFUND'
  | 'RECORD_CANCELLATION'
  | 'SPLIT_EXPENSE'
  | 'ANALYZE_BUDGET';

export const BudgetAgentStateAnnotation = Annotation.Root({
  ...BaseAgentStateAnnotation.spec,

  tripId: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'trp_default_budget'
  }),
  userId: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'usr_default_traveler'
  }),
  intent: Annotation<BudgetIntent>({
    reducer: (_prev, next) => next,
    default: () => 'ANALYZE_BUDGET'
  }),
  baseCurrency: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => 'INR'
  }),
  tripDurationDays: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 1
  }),
  elapsedDays: Annotation<number | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  trip: Annotation<ITrip | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  budgetConfig: Annotation<IBudget | null>({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  itineraries: Annotation<IItinerary[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  bookings: Annotation<IBooking[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  persistedExpenses: Annotation<IExpense[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  itineraryEstimatedItems: Annotation<ExpenseItem[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  bookingLedgerItems: Annotation<ExpenseItem[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  fxRatesMap: Annotation<Record<string, FxRateResult>>({
    reducer: (_prev, next) => next,
    default: () => ({})
  }),
  normalizedLedger: Annotation<ExpenseItem[]>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  unconvertedItems: Annotation<Array<{
    expenseId: string;
    originalAmount: number;
    originalCurrency: string;
    reason: string;
  }>>({
    reducer: (_prev, next) => next,
    default: () => []
  }),
  budgetResult: Annotation<BudgetAgentResult | null>({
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
  startedAtMs: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => Date.now()
  }),
  // Deduplicating reducers to prevent exponential accumulation across checkpoints/nodes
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

export type BudgetAgentState = typeof BudgetAgentStateAnnotation.State & BaseAgentState;

