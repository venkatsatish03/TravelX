import { z } from 'zod';

// External Safety Agent Integration Interface (Safety Agent owned by teammate)
export const SafetyAdvisoryStatusSchema = z.enum([
  'AVAILABLE',
  'STALE',
  'UNAVAILABLE',
  'SERVICE_FAILURE'
]);
export type SafetyAdvisoryStatus = z.infer<typeof SafetyAdvisoryStatusSchema>;

export const SafetyAdvisoryLevelSchema = z.enum([
  'LEVEL_1_NORMAL',
  'LEVEL_2_INCREASED_CAUTION',
  'LEVEL_3_RECONSIDER',
  'LEVEL_4_DO_NOT_TRAVEL'
]);
export type SafetyAdvisoryLevel = z.infer<typeof SafetyAdvisoryLevelSchema>;

/**
 * Deterministic ranking heuristic map for safety advisory levels.
 * IMPORTANT: This is a ranking heuristic ONLY, not an official safety measurement
 * or authoritative risk index. A missing or failed advisory returns null (unknown).
 * Level 4 advisories must always trigger hard exclusion regardless of score.
 */
export const SAFETY_SCORE_HEURISTIC_MAP: Record<SafetyAdvisoryLevel, number> = {
  LEVEL_1_NORMAL: 1.0,
  LEVEL_2_INCREASED_CAUTION: 0.7,
  LEVEL_3_RECONSIDER: 0.3,
  LEVEL_4_DO_NOT_TRAVEL: 0.0
};

export const DEFAULT_SAFETY_ADVISORY_FRESHNESS_HOURS = 24;

export function isAdvisoryStale(
  retrievedAt: string,
  freshnessHours: number = DEFAULT_SAFETY_ADVISORY_FRESHNESS_HOURS
): boolean {
  const ageMs = Date.now() - new Date(retrievedAt).getTime();
  return ageMs > freshnessHours * 3600 * 1000;
}

export function mapAdvisoryToSafetyScore(advisory?: SafetyAgentAdvisoryContext | null): number | null {
  if (!advisory || advisory.status === 'UNAVAILABLE' || advisory.status === 'SERVICE_FAILURE' || !advisory.advisoryLevel) {
    return null;
  }
  return SAFETY_SCORE_HEURISTIC_MAP[advisory.advisoryLevel] ?? null;
}

export const SafetyAgentAdvisoryContextSchema = z.object({
  sourceAgent: z.literal('safety_agent').default('safety_agent'),
  countryCode: z.string().min(2),
  status: SafetyAdvisoryStatusSchema.default('AVAILABLE'),
  advisoryLevel: SafetyAdvisoryLevelSchema.optional(),
  isStale: z.boolean().default(false),
  officialSource: z.string().default('Safety Agent Feed'),
  advisorySummary: z.string().min(1),
  retrievedAt: z.string().datetime()
}).superRefine((data, ctx) => {
  // Validate combinations between status, advisoryLevel, isStale, and officialSource
  if (data.status === 'AVAILABLE' || data.status === 'STALE') {
    if (!data.advisoryLevel) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['advisoryLevel'],
        message: `advisoryLevel is required when advisory status is '${data.status}'`
      });
    }
    if (!data.officialSource || data.officialSource.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['officialSource'],
        message: `officialSource cannot be empty when advisory status is '${data.status}'`
      });
    }
    if (data.status === 'STALE' && !data.isStale) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['isStale'],
        message: "isStale must be true when status is 'STALE'"
      });
    }
    if (data.status === 'AVAILABLE' && data.isStale) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['isStale'],
        message: "isStale must be false when status is 'AVAILABLE'"
      });
    }
  }

  // Security check: Never leak internal stack traces or sensitive error strings in advisorySummary
  const sensitivePatterns = [
    /at\s+.*:\d+:\d+/,
    /node_modules/i,
    /TypeError:/,
    /ReferenceError:/,
    /MongoError:/,
    /ECONNREFUSED/
  ];
  for (const pattern of sensitivePatterns) {
    if (pattern.test(data.advisorySummary)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['advisorySummary'],
        message: 'advisorySummary contains internal stack traces or infrastructure error patterns, which is prohibited'
      });
      break;
    }
  }
});
export type SafetyAgentAdvisoryContext = z.infer<typeof SafetyAgentAdvisoryContextSchema>;

// 1. Destination Agent Result
export const DestinationCandidateSchema = z.object({
  destinationId: z.string(),
  name: z.string(),
  country: z.string(),
  coordinates: z.tuple([z.number(), z.number()]),
  overallFitScore: z.number().min(0).max(1),
  scoringFactors: z.object({
    seasonalityScore: z.number().min(0).max(1),
    weatherScore: z.number().min(0).max(1),
    safetyScore: z.number().min(0).max(1).nullable().default(null), // Derived deterministically or null if unavailable/failed
    budgetFitScore: z.number().min(0).max(1),
    interestFitScore: z.number().min(0).max(1),
    accessibilityScore: z.number().min(0).max(1)
  }),
  weatherSummary: z.object({
    dataType: z.enum(['FORECAST_7DAY', 'FORECAST_14DAY', 'CLIMATE_NORMAL']),
    expectedTempCelsius: z.object({ min: z.number(), max: z.number() }),
    precipitationRisk: z.enum(['LOW', 'MODERATE', 'HIGH']),
    description: z.string()
  }),
  // Consumed strictly via Safety Agent contract (no independent scoring or scam detection)
  safetyAdvisory: SafetyAgentAdvisoryContextSchema.optional().nullable(),
  estimatedDailyCost: z.object({
    amount: z.number().nonnegative(),
    currency: z.string().length(3),
    costTier: z.enum(['BUDGET', 'MID_RANGE', 'LUXURY'])
  }),
  tradeoffs: z.array(z.string())
});
export type DestinationCandidate = z.infer<typeof DestinationCandidateSchema>;

export const DestinationAgentResultSchema = z.object({
  querySummary: z.string(),
  rankedDestinations: z.array(DestinationCandidateSchema),
  hardExclusionsApplied: z.array(z.string())
});
export type DestinationAgentResult = z.infer<typeof DestinationAgentResultSchema>;

// 2. Itinerary Agent Result
export const RouteLegSchema = z.object({
  legId: z.string().uuid(),
  order: z.number().int(),
  originName: z.string(),
  destinationName: z.string(),
  mode: z.enum(['FLIGHT', 'TRAIN', 'RTC_BUS', 'METRO', 'CAB', 'AUTO', 'WALK']),
  estimatedDurationMinutes: z.number().int().positive(),
  estimatedFare: z.object({
    min: z.number().nonnegative(),
    max: z.number().nonnegative(),
    currency: z.string().length(3),
    isEstimate: z.boolean()
  }),
  bufferMinutesIncluded: z.number().int().nonnegative(),
  transferCount: z.number().int().nonnegative().default(0),
  geojsonGeometry: z.unknown().optional()
});
export type RouteLeg = z.infer<typeof RouteLegSchema>;

export const ItineraryActivitySchema = z.object({
  activityId: z.string().uuid(),
  placeId: z.string(),
  name: z.string(),
  timeSlot: z.object({
    startTime: z.string(),
    endTime: z.string()
  }),
  durationMinutes: z.number().int().positive(),
  isFixedEvent: z.boolean().default(false),
  isLockedBooking: z.boolean().default(false),
  admissionRequired: z.boolean().default(false),
  coordinates: z.tuple([z.number(), z.number()])
});
export type ItineraryActivity = z.infer<typeof ItineraryActivitySchema>;

export const ItineraryDayPlanSchema = z.object({
  dayNumber: z.number().int().positive(),
  date: z.string(),
  theme: z.string().optional(),
  activities: z.array(ItineraryActivitySchema),
  routeLegs: z.array(RouteLegSchema),
  totalTravelMinutes: z.number().int().nonnegative(),
  totalRestMinutes: z.number().int().nonnegative(),
  conflictsDetected: z.array(z.string()).default([])
});
export type ItineraryDayPlan = z.infer<typeof ItineraryDayPlanSchema>;

export const ItineraryAgentResultSchema = z.object({
  itineraryId: z.string().uuid(),
  tripId: z.string(),
  version: z.number().int().positive(),
  days: z.array(ItineraryDayPlanSchema),
  offlineSnapshotUrl: z.string().optional(),
  geoJsonBundleUrl: z.string().optional()
});
export type ItineraryAgentResult = z.infer<typeof ItineraryAgentResultSchema>;

// 3. Booking Agent Result
export const ProviderOfferSchema = z.object({
  offerId: z.string(),
  segmentType: z.enum(['FLIGHT', 'TRAIN', 'RTC_BUS', 'METRO', 'CAB', 'AUTO', 'STAY']),
  providerId: z.string(),
  providerName: z.string(),
  bookingCapability: z.enum(['DIRECT_API_BOOKING', 'VERIFIED_EXTERNAL_HANDOFF']),
  deepLinkUrl: z.string().url().optional(),
  departureTime: z.string().datetime(),
  arrivalTime: z.string().datetime(),
  totalPrice: z.number().nonnegative(),
  currency: z.string().length(3),
  taxesAndFees: z.number().nonnegative(),
  fareClass: z.string().optional(),
  baggageAllowance: z.string().optional(),
  cancellationPolicy: z.object({
    refundable: z.boolean(),
    freeCancellationUntil: z.string().datetime().optional(),
    penaltyAmount: z.number().nonnegative().optional()
  }),
  isLiveQuote: z.boolean(),
  quoteExpiresAt: z.string().datetime()
});
export type ProviderOffer = z.infer<typeof ProviderOfferSchema>;

export const BookingConfirmationSchema = z.object({
  bookingId: z.string().uuid(),
  providerId: z.string(),
  pnrOrReference: z.string(),
  status: z.enum(['CONFIRMED', 'PENDING_CONFIRMATION', 'RECONCILING', 'FAILED']),
  totalPaid: z.number().nonnegative(),
  currency: z.string().length(3),
  ticketPdfUrl: z.string().optional(),
  qrCodeData: z.string().optional(),
  essentialOfflineDetails: z.record(z.string(), z.unknown())
});
export type BookingConfirmation = z.infer<typeof BookingConfirmationSchema>;

export const BookingAgentResultSchema = z.object({
  actionExecuted: z.enum(['SEARCH', 'REVALIDATE', 'EXECUTE_BOOKING', 'CANCEL', 'STATUS_CHECK']),
  availableOffers: z.array(ProviderOfferSchema).optional(),
  confirmation: BookingConfirmationSchema.optional(),
  handoffGuidance: z.object({
    provider: z.string(),
    deepLink: z.string().url(),
    disclaimer: z.string()
  }).optional()
});
export type BookingAgentResult = z.infer<typeof BookingAgentResultSchema>;

// 4. Budget Agent Result
export const ExpenseStateSchema = z.enum([
  'ESTIMATE',
  'LIVE_QUOTE',
  'COMMITTED_BOOKING',
  'SETTLED_EXPENSE',
  'REFUNDED',
  'CANCELLED'
]);
export type ExpenseState = z.infer<typeof ExpenseStateSchema>;

export const ExpenseItemSchema = z.object({
  expenseId: z.string().uuid(),
  category: z.enum([
    'TRANSIT_INTERCITY',
    'TRANSIT_LOCAL_CAB_AUTO',
    'TRANSIT_LOCAL_METRO_BUS',
    'ACCOMMODATION',
    'FOOD_DINING',
    'ACTIVITIES_ADMISSION',
    'TOLLS_PARKING',
    'BAGGAGE_FEES',
    'MISCELLANEOUS'
  ]),
  state: ExpenseStateSchema,
  originalAmount: z.number().nonnegative(),
  originalCurrency: z.string().length(3),
  exchangeRateUsed: z.number().positive(),
  baseAmount: z.number().nonnegative(),
  baseCurrency: z.string().length(3),
  paidByUserId: z.string().optional(),
  splitBreakdown: z.record(z.string(), z.number()).optional(),
  // Optional traceability and FX provenance metadata (backward-compatible)
  description: z.string().optional(),
  date: z.string().optional(),
  sourceRefId: z.string().optional(),
  relatedExpenseId: z.string().uuid().optional(),
  fxRateTimestamp: z.string().datetime().optional(),
  fxSourceType: z.enum([
    'SAME_CURRENCY',
    'LIVE_API',
    'DATABASE_CACHE',
    'HISTORICAL_ESTIMATE',
    'SIMULATED_MOCK',
    'UNAVAILABLE'
  ]).optional(),
  isStaleRate: z.boolean().optional(),
  fxRateUnavailable: z.boolean().optional()
});
export type ExpenseItem = z.infer<typeof ExpenseItemSchema>;


export const BudgetAgentResultSchema = z.object({
  tripId: z.string(),
  baseCurrency: z.string().length(3),
  budgetLimit: z.number().nonnegative(),
  totalEstimatedSpend: z.number().nonnegative(),
  totalQuotedSpend: z.number().nonnegative().default(0),
  totalCommittedSpend: z.number().nonnegative(),
  totalSettledSpend: z.number().nonnegative(),
  totalRefundedAmount: z.number().nonnegative().default(0),
  totalCancelledAmount: z.number().nonnegative().default(0),
  remainingUncommittedBudget: z.number(),
  dailyAverageBurn: z.number().nonnegative(),
  projectedTotalSpend: z.number().nonnegative().default(0),
  projectedOverspend: z.number().default(0),
  categoryBreakdown: z.record(z.string(), z.object({
    allocated: z.number().nonnegative(),
    spent: z.number().nonnegative(),
    percentUsed: z.number().nonnegative()
  })),
  ledger: z.array(ExpenseItemSchema),
  unconvertedItems: z.array(z.object({
    expenseId: z.string().uuid(),
    originalAmount: z.number().nonnegative(),
    originalCurrency: z.string().length(3),
    reason: z.string()
  })).optional(),
  groupBalances: z.array(z.object({
    fromUserId: z.string(),
    toUserId: z.string(),
    amount: z.number().nonnegative(),
    currency: z.string().length(3)
  })).optional(),
  thresholdAlerts: z.array(z.object({
    level: z.enum(['WARNING_80_PERCENT', 'EXCEEDED_100_PERCENT']),
    message: z.string()
  }))
});
export type BudgetAgentResult = z.infer<typeof BudgetAgentResultSchema>;

// 5. Discovery Agent Result
export const DiscoveryPlaceHoursStatusSchema = z.enum([
  'CONFIRMED_OPEN',
  'CONFIRMED_CLOSED',
  'ESTIMATED_SCHEDULE',
  'STALE',
  'UNKNOWN',
  'UNAVAILABLE'
]);
export type DiscoveryPlaceHoursStatus = z.infer<typeof DiscoveryPlaceHoursStatusSchema>;

export const DiscoveryScoreBreakdownSchema = z.object({
  interestFit: z.number().min(0).max(1),
  preferenceFit: z.number().min(0).max(1),
  contextualFit: z.number().min(0).max(1),
  proximityFit: z.number().min(0).max(1),
  ratingSignal: z.number().min(0).max(1),
  diversityBonus: z.number().min(0).max(1),
  totalScore: z.number().min(0).max(1)
});
export type DiscoveryScoreBreakdown = z.infer<typeof DiscoveryScoreBreakdownSchema>;

export const LocalPlaceSchema = z.object({
  placeId: z.string(),
  name: z.string(),
  category: z.enum(['FOOD', 'SCENIC', 'ARTISAN', 'CULTURE', 'ACTIVITY']),
  subCategory: z.string().optional(),
  coordinates: z.tuple([z.number(), z.number()]),
  address: z.string(),
  distanceMeters: z.number().nonnegative(),
  openingHoursToday: z.object({
    isOpen: z.boolean().nullable(),
    openTime: z.string().optional(),
    closeTime: z.string().optional(),
    hoursStatus: DiscoveryPlaceHoursStatusSchema.optional()
  }),
  dietaryCompatibility: z.array(z.string()),
  accessibilityFeatures: z.array(z.string()),
  priceBand: z.enum(['FREE', 'LOW', 'MEDIUM', 'HIGH']).nullable(),
  priceStatus: z.enum(['CONFIRMED', 'ESTIMATED', 'UNKNOWN', 'UNAVAILABLE']).optional(),
  familyFriendly: z.boolean().nullable().optional(),
  verifiedBy: z.enum(['GOVERNMENT_TOURISM', 'CURATED_PARTNER', 'OSM_GROUNDED', 'COMMUNITY_VERIFIED']),
  evidenceRationale: z.string(),
  relevanceScore: z.number().min(0).max(1).optional(),
  scoreBreakdown: DiscoveryScoreBreakdownSchema.optional(),
  sourceType: z.enum(['LIVE_API', 'DATABASE_CACHE', 'GOVERNMENT_FEED', 'HISTORICAL_ESTIMATE', 'SIMULATED_MOCK']).optional(),
  retrievedAt: z.string().datetime().optional(),
  isStale: z.boolean().optional(),
  matchedReasons: z.array(z.string()).optional(),
  caveats: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  attributeConflicts: z.array(z.string()).optional(),
  attributeProvenance: z.record(
    z.string(),
    z.object({
      sourceType: z.string(),
      verifiedBy: z.enum(['GOVERNMENT_TOURISM', 'CURATED_PARTNER', 'OSM_GROUNDED', 'COMMUNITY_VERIFIED']),
      sourcePlaceId: z.string()
    })
  ).optional()
});
export type LocalPlace = z.infer<typeof LocalPlaceSchema>;

export const DiscoveryAgentResultSchema = z.object({
  destinationId: z.string(),
  searchRadiusMeters: z.number().positive(),
  curatedPlaces: z.array(LocalPlaceSchema),
  appliedDietaryFilters: z.array(z.string()),
  appliedAccessibilityFilters: z.array(z.string()),
  clarificationRequired: z.boolean().optional(),
  clarificationQuestion: z.string().optional(),
  querySummary: z.string().optional(),
  hardExclusionsApplied: z.array(z.string()).optional(),
  diversitySummary: z.object({
    totalEvaluated: z.number().int().nonnegative(),
    returnedCount: z.number().int().nonnegative(),
    categoryDistribution: z.record(z.string(), z.number().int().nonnegative()),
    diversityMode: z.enum(['MULTI_CATEGORY', 'SINGLE_CATEGORY_FOCUSED', 'EMPTY'])
  }).optional(),
  appliedFilters: z.object({
    requestedCategories: z.array(z.string()),
    excludedCategories: z.array(z.string()).optional(),
    maxBudgetBand: z.string().optional(),
    strictBudgetFilter: z.boolean().optional(),
    strictFamilySuitability: z.boolean().optional(),
    requestedWeekday: z.number().int().min(0).max(6).optional(),
    localityFocus: z.string().optional(),
    openNowRequested: z.boolean().optional(),
    timeOfDay: z.string().optional(),
    destinationTimezone: z.string().optional(),
    destinationTimezoneProvenance: z.string().optional(),
    travelerTimezone: z.string().optional()
  }).optional(),
  rankingWeightsUsed: z.record(z.string(), z.number()).optional()
});
export type DiscoveryAgentResult = z.infer<typeof DiscoveryAgentResultSchema>;

// 6. Local Guide Agent Result
export const EtiquetteItemSchema = z.object({
  topic: z.string(),
  ruleType: z.enum(['STATUTORY_LAW', 'MANDATORY_REGULATION', 'CUSTOMARY_NORM', 'COURTESY_ADVICE']),
  guidanceText: z.string(),
  officialPenaltyIfApplicable: z.string().optional(),
  sourceCitation: z.string(),
  lastVerifiedAt: z.string().datetime()
});
export type EtiquetteItem = z.infer<typeof EtiquetteItemSchema>;

export const TransitPassOptionSchema = z.object({
  passName: z.string(),
  transportModesCovered: z.array(z.string()),
  validityDuration: z.string(),
  fareAmount: z.number().nonnegative(),
  currency: z.string().length(3),
  whereToBuy: z.string(),
  validationRequirement: z.string()
});
export type TransitPassOption = z.infer<typeof TransitPassOptionSchema>;


export const LocalGuideAgentResultSchema = z.object({
  destinationId: z.string(),
  etiquetteAndRules: z.array(EtiquetteItemSchema),
  tippingNorms: z.object({
    restaurants: z.string(),
    taxisAndRides: z.string(),
    hotelStaff: z.string()
  }),
  transitGuidance: z.object({
    passOptions: z.array(TransitPassOptionSchema),
    generalAdvice: z.string()
  }),
  scenarioPhrases: z.array(z.object({
    scenario: z.string(),
    phraseOriginal: z.string(),
    phoneticTransliteration: z.string(),
    englishMeaning: z.string()
  })),
  // Explicit boundary: Dynamic translation is delegated to Translation Agent (SRS-09)
  translationAgentHandoff: z.object({
    handoffRequired: z.boolean().default(false),
    targetLanguage: z.string().optional(),
    untranslatedText: z.string().optional()
  }).optional()
});
export type LocalGuideAgentResult = z.infer<typeof LocalGuideAgentResultSchema>;

// ==========================================
// Agent 1: Trip Planner (SRS-01) Schemas
// ==========================================

export const PlanTypeSchema = z.enum(['RECOMMENDED', 'BUDGET', 'COMFORT']);
export type PlanType = z.infer<typeof PlanTypeSchema>;

export const TravelProposalSchema = z.object({
  planId: z.string(),
  planType: PlanTypeSchema,
  destination: z.string(),
  travelDates: z.object({
    startDate: z.string(),
    endDate: z.string(),
  }),
  travelers: z.object({
    adults: z.number().int().nonnegative().default(1),
    children: z.number().int().nonnegative().default(0),
    elderly: z.number().int().nonnegative().default(0),
  }),
  transportation: z.array(
    z.object({
      mode: z.string(),
      provider: z.string(),
      estimate: z.number().nonnegative(),
      durationMinutes: z.number().nonnegative(),
      departureTime: z.string().optional(),
      arrivalTime: z.string().optional(),
    }),
  ),
  accommodation: z.object({
    name: z.string(),
    type: z.string(),
    estimatePerNight: z.number().nonnegative(),
    nights: z.number().int().nonnegative(),
    totalEstimate: z.number().nonnegative(),
  }),
  dayWiseItinerary: z.array(
    z.object({
      dayNumber: z.number().int().positive(),
      date: z.string(),
      activities: z.array(z.string()),
      schedule: z.array(
        z.object({
          time: z.string(),
          description: z.string(),
          bufferMinutes: z.number().int().nonnegative().optional(),
        }),
      ),
    }),
  ),
  activities: z.array(z.string()),
  foodRecommendations: z.array(z.string()),
  estimatedTotalBudget: z.number().nonnegative(),
  currency: z.string().length(3).default('INR'),
  budgetBreakdown: z.record(z.string(), z.number()),
  travelTime: z.object({
    outboundHours: z.number().nonnegative(),
    returnHours: z.number().nonnegative(),
  }),
  importantRisks: z.array(z.string()),
  dataSource: z.array(z.string()),
  dataFreshness: z.string(),
  unverifiedInformation: z.array(z.string()),
  feasibilityAssessment: z.object({
    score: z.number().min(0).max(1),
    summary: z.string(),
  }),
  fitExplanation: z.string(),
});
export type TravelProposal = z.infer<typeof TravelProposalSchema>;

export const TripPlannerAgentResultSchema = z.object({
  planningRequestId: z.string(),
  origin: z.string(),
  destination: z.string(),
  dates: z.object({
    startDate: z.string(),
    endDate: z.string(),
    durationDays: z.number().int().positive(),
  }),
  proposals: z.array(TravelProposalSchema),
  plans: z.any().optional(), // TripPlans shape for Tavira app rendering
  clarificationRequired: z.boolean().default(false),
  clarificationQuestions: z.array(z.string()).default([]),
  constraintsEvaluated: z.record(z.string(), z.unknown()).default({}),
  delegatedAgents: z.array(z.string()).default([]),
  approvalRequiredForBooking: z.boolean().default(true),
});
export type TripPlannerAgentResult = z.infer<typeof TripPlannerAgentResultSchema>;


