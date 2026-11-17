/**
 * Zod validation schemas for Agent 12 — Personalization Agent.
 */

import { z } from 'zod';
import {
  FeedbackAction,
  PreferenceOrigin,
} from './types.js';

export const PreferenceOriginSchema = z.nativeEnum(PreferenceOrigin);
export const PreferenceCategorySchema = z.string().min(1);

export const FeedbackActionSchema = z.nativeEnum(FeedbackAction);
export const FeedbackEntityTypeSchema = z.string().min(1);

// ==========================================
// 1. Traveler Profile Schemas
// ==========================================

export const TravelerProfileCreateSchema = z.object({
  displayName: z.string().trim().max(100).optional(),
  preferredLanguage: z.string().trim().min(2).max(10).default('en'),
  homeCountry: z.string().trim().max(100).optional(),
  defaultCurrency: z.string().trim().length(3).default('USD'),
  preferredUnits: z.enum(['metric', 'imperial']).default('metric'),
  travelExperienceLevel: z.enum(['novice', 'intermediate', 'experienced', 'expert']).optional(),
  personalizationEnabled: z.boolean().default(true),
  allowBehavioralTracking: z.boolean().default(true),
  allowSensitiveDataStorage: z.boolean().default(false),
});

export type TravelerProfileCreateInput = z.input<typeof TravelerProfileCreateSchema>;

export const TravelerProfileUpdateSchema = z.object({
  displayName: z.string().trim().max(100).optional(),
  preferredLanguage: z.string().trim().min(2).max(10).optional(),
  homeCountry: z.string().trim().max(100).optional(),
  defaultCurrency: z.string().trim().length(3).optional(),
  preferredUnits: z.enum(['metric', 'imperial']).optional(),
  travelExperienceLevel: z.enum(['novice', 'intermediate', 'experienced', 'expert']).optional(),
  personalizationEnabled: z.boolean().optional(),
  allowBehavioralTracking: z.boolean().optional(),
  allowSensitiveDataStorage: z.boolean().optional(),
});

export type TravelerProfileUpdateInput = z.infer<typeof TravelerProfileUpdateSchema>;

// ==========================================
// 2. Preference Schemas
// ==========================================

export const PreferenceCreateSchema = z.object({
  category: PreferenceCategorySchema,
  preferenceKey: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9_\-.:]+$/, 'Preference key must contain only alphanumeric, underscores, dots, colons, or hyphens'),
  preferenceValue: z.unknown(),
  origin: PreferenceOriginSchema.default(PreferenceOrigin.USER_DECLARED),
  confidenceScore: z.number().min(0.0).max(1.0).default(1.0),
  isSensitive: z.boolean().default(false),
  decayPolicy: z
    .object({
      halfLifeDays: z.number().positive().default(90),
      minimumConfidence: z.number().min(0.0).max(1.0).default(0.2),
    })
    .optional(),
  metadata: z.record(z.unknown()).optional(),
});

export type PreferenceCreateInput = z.infer<typeof PreferenceCreateSchema>;

export const PreferenceUpdateSchema = z.object({
  preferenceValue: z.unknown(),
  confidenceScore: z.number().min(0.0).max(1.0).optional(),
  userConfirmed: z.boolean().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export type PreferenceUpdateInput = z.infer<typeof PreferenceUpdateSchema>;

export const PreferenceQuerySchema = z.object({
  category: z.string().optional(),
  origin: PreferenceOriginSchema.optional(),
  minConfidence: z.coerce.number().min(0.0).max(1.0).optional(),
  includeInferred: z.coerce.boolean().default(true),
});

export type PreferenceQueryInput = z.input<typeof PreferenceQuerySchema>;

// ==========================================
// 3. Feedback Schemas
// ==========================================

export const FeedbackSubmitSchema = z.object({
  entityType: FeedbackEntityTypeSchema,
  entityId: z.string().trim().min(1).max(200),
  action: FeedbackActionSchema,
  rating: z.number().int().min(1).max(5).optional(),
  comment: z.string().trim().max(1000).optional(),
  context: z.record(z.unknown()).optional(),
  sourceAgent: z.string().trim().optional(),
  tripId: z.string().trim().optional(),
});

export type FeedbackSubmitInput = z.infer<typeof FeedbackSubmitSchema>;

export const FeedbackQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  entityType: z.string().optional(),
  action: FeedbackActionSchema.optional(),
});

export type FeedbackQueryInput = z.input<typeof FeedbackQuerySchema>;

// ==========================================
// 4. LangGraph Agent Schemas
// ==========================================

export const PersonalizationInputSchema = z
  .object({
    userId: z.string().describe('User identifier to fetch profile preferences'),
    destination: z.string().optional().describe('Target destination or current city'),
    category: z.string().default('general').describe('dining, activity, hotel, route, general'),
    budgetLevel: z.string().optional(),
    dietaryRestrictions: z.array(z.string()).default([]),
  })
  .describe('PersonalizationInputSchema');

export type PersonalizationInput = z.infer<typeof PersonalizationInputSchema>;

export const PersonalizationOutputSchema = z
  .object({
    context: z.record(z.unknown()).describe('PersonalizationContext structure'),
    tailoredInsights: z.array(z.string()).default([]),
    userPreferencesApplied: z.array(z.string()).default([]),
    warnings: z.array(z.string()).default([]),
    rankedRecommendations: z.array(z.record(z.unknown())).optional(),
  })
  .describe('PersonalizationOutputSchema');

export type PersonalizationOutput = z.infer<typeof PersonalizationOutputSchema>;

// ==========================================
// 5. Phase 2: Recommendation Ranking Schemas
// ==========================================

export const CandidatePriceSchema = z.object({
  amount: z.number().nonnegative().optional(),
  currency: z.string().optional(),
  period: z.enum(['per_night', 'total', 'per_person']).optional(),
  tier: z.enum(['budget', 'moderate', 'luxury', 'ultra_luxury']).optional(),
});

export const CandidateLocationSchema = z.object({
  city: z.string().optional(),
  country: z.string().optional(),
  region: z.string().optional(),
  coordinates: z.object({ lat: z.number(), lng: z.number() }).optional(),
});

export const CandidateAvailabilitySchema = z.object({
  status: z.enum(['AVAILABLE', 'UNAVAILABLE', 'LIMITED', 'UNKNOWN']).default('UNKNOWN'),
  verified: z.boolean().default(false),
  provider: z.string().optional(),
  checkedAt: z.string().optional(),
});

export const CandidateAccessibilitySchema = z.object({
  wheelchairAccessible: z.boolean().optional(),
  stepFree: z.boolean().optional(),
  quietSpace: z.boolean().optional(),
  elevator: z.boolean().optional(),
  verified: z.boolean().default(false),
  details: z.array(z.string()).optional(),
});

export const BaseCandidateSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  type: z.string().default('alternative'),
  description: z.string().optional(),
  price: CandidatePriceSchema.optional(),
  location: CandidateLocationSchema.optional(),
  availability: CandidateAvailabilitySchema.optional(),
  accessibility: CandidateAccessibilitySchema.optional(),
  tags: z.array(z.string()).optional(),
  rating: z.number().min(0).max(5).optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const DestinationCandidateSchema = BaseCandidateSchema.extend({
  climate: z.string().optional(),
  regions: z.array(z.string()).optional(),
  interests: z.array(z.string()).optional(),
  idealDurationDays: z.number().positive().optional(),
  pace: z.enum(['relaxed', 'balanced', 'packed']).optional(),
  budgetTier: z.enum(['budget', 'moderate', 'luxury', 'ultra_luxury']).optional(),
  cultureAndHistoryRating: z.number().min(0).max(5).optional(),
  natureAndAdventureRating: z.number().min(0).max(5).optional(),
});

export const AccommodationCandidateSchema = BaseCandidateSchema.extend({
  hotelCategory: z.string().optional(),
  starRating: z.number().min(0).max(5).optional(),
  amenities: z.array(z.string()).optional(),
  chain: z.string().optional(),
  roomType: z.string().optional(),
  locationType: z.string().optional(),
  cancellationPolicy: z.string().optional(),
});

export const TransportationCandidateSchema = BaseCandidateSchema.extend({
  airline: z.string().optional(),
  operator: z.string().optional(),
  flightNumber: z.string().optional(),
  departureTime: z.string().optional(),
  arrivalTime: z.string().optional(),
  durationMinutes: z.number().positive().optional(),
  stops: z.number().nonnegative().optional(),
  direct: z.boolean().optional(),
  cabinClass: z.string().optional(),
  class: z.string().optional(),
  mode: z.string().optional(),
});

export const ActivityCandidateSchema = BaseCandidateSchema.extend({
  category: z.string().optional(),
  durationMinutes: z.number().positive().optional(),
  pace: z.enum(['relaxed', 'balanced', 'packed']).optional(),
  interests: z.array(z.string()).optional(),
  outdoorIndoor: z.enum(['outdoor', 'indoor', 'mixed']).optional(),
  dietaryAccommodated: z.array(z.string()).optional(),
});

export const RestaurantCandidateSchema = BaseCandidateSchema.extend({
  cuisine: z.array(z.string()).optional(),
  dietaryOptions: z.array(z.string()).optional(),
  allergenFree: z.array(z.string()).optional(),
  priceTier: z.string().optional(),
  ambiance: z.array(z.string()).optional(),
});

export const ItineraryActivityItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().optional(),
  durationMinutes: z.number().positive().optional(),
  openingHoursVerified: z.boolean().optional(),
});

export const ItineraryCandidateSchema = BaseCandidateSchema.extend({
  totalDays: z.number().positive().optional(),
  pace: z.enum(['relaxed', 'balanced', 'packed']).optional(),
  activities: z.array(ItineraryActivityItemSchema).optional(),
  estimatedBudget: z.number().nonnegative().optional(),
  restTimeRatio: z.number().min(0).max(1).optional(),
  geographicCoherence: z.enum(['high', 'medium', 'low', 'unverified']).optional(),
});

export const ScoringWeightsSchema = z.object({
  budgetMatch: z.number().min(0).max(1).optional(),
  travelStyle: z.number().min(0).max(1).optional(),
  activityInterests: z.number().min(0).max(1).optional(),
  accommodation: z.number().min(0).max(1).optional(),
  transportation: z.number().min(0).max(1).optional(),
  tripPace: z.number().min(0).max(1).optional(),
  destinationEnvironment: z.number().min(0).max(1).optional(),
  convenience: z.number().min(0).max(1).optional(),
  feedback: z.number().min(0).max(1).optional(),
});

export const TripContextInputSchema = z.object({
  destination: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  travelersCount: z.number().int().positive().optional(),
  tripDurationDays: z.number().int().positive().optional(),
  currentTripBudget: z
    .object({
      max: z.number().positive().optional(),
      min: z.number().nonnegative().optional(),
      currency: z.string().optional(),
      flexibility: z.enum(['strict', 'moderate', 'flexible']).optional(),
    })
    .optional(),
  currentTripTravelStyle: z.string().optional(),
  currentTripPace: z.enum(['relaxed', 'balanced', 'packed']).optional(),
  weatherContext: z
    .object({
      condition: z.string().optional(),
      verified: z.boolean().optional(),
    })
    .optional(),
  currentItinerary: z.record(z.unknown()).optional(),
  disruptionContext: z.record(z.unknown()).optional(),
  bookingStatus: z.record(z.unknown()).optional(),
  explicitConstraints: z
    .object({
      maxBudget: z.number().positive().optional(),
      requiredAmenities: z.array(z.string()).optional(),
      directOnly: z.boolean().optional(),
      requiredDietary: z.array(z.string()).optional(),
      requiredAccessibility: z.array(z.string()).optional(),
      excludedChains: z.array(z.string()).optional(),
      excludedAirlines: z.array(z.string()).optional(),
    })
    .optional(),
});

export const RankCandidatesRequestSchema = z.object({
  candidates: z.array(BaseCandidateSchema).default([]),
  tripContext: TripContextInputSchema.optional(),
  weights: ScoringWeightsSchema.optional(),
  diversityFactor: z.number().min(0).max(1).default(0.2),
  limit: z.number().int().positive().optional(),
});

export const RankDestinationsRequestSchema = z.object({
  candidates: z.array(DestinationCandidateSchema).default([]),
  tripContext: TripContextInputSchema.optional(),
  weights: ScoringWeightsSchema.optional(),
  diversityFactor: z.number().min(0).max(1).default(0.2),
  limit: z.number().int().positive().optional(),
});

export const RankAccommodationsRequestSchema = z.object({
  candidates: z.array(AccommodationCandidateSchema).default([]),
  tripContext: TripContextInputSchema.optional(),
  weights: ScoringWeightsSchema.optional(),
  diversityFactor: z.number().min(0).max(1).default(0.2),
  limit: z.number().int().positive().optional(),
});

export const RankTransportationRequestSchema = z.object({
  candidates: z.array(TransportationCandidateSchema).default([]),
  tripContext: TripContextInputSchema.optional(),
  weights: ScoringWeightsSchema.optional(),
  diversityFactor: z.number().min(0).max(1).default(0.2),
  limit: z.number().int().positive().optional(),
});

export const RankActivitiesRequestSchema = z.object({
  candidates: z.array(ActivityCandidateSchema).default([]),
  tripContext: TripContextInputSchema.optional(),
  weights: ScoringWeightsSchema.optional(),
  diversityFactor: z.number().min(0).max(1).default(0.2),
  limit: z.number().int().positive().optional(),
});

export const RankRestaurantsRequestSchema = z.object({
  candidates: z.array(RestaurantCandidateSchema).default([]),
  tripContext: TripContextInputSchema.optional(),
  weights: ScoringWeightsSchema.optional(),
  diversityFactor: z.number().min(0).max(1).default(0.2),
  limit: z.number().int().positive().optional(),
});

export const RankItinerariesRequestSchema = z.object({
  candidates: z.array(ItineraryCandidateSchema).default([]),
  tripContext: TripContextInputSchema.optional(),
  weights: ScoringWeightsSchema.optional(),
  diversityFactor: z.number().min(0).max(1).default(0.2),
  limit: z.number().int().positive().optional(),
});

export const ExplainCandidateRequestSchema = z.object({
  candidate: BaseCandidateSchema,
  tripContext: TripContextInputSchema.optional(),
  weights: ScoringWeightsSchema.optional(),
});

// ==========================================
// 8. Phase 3 Adaptive Learning Schemas
// ==========================================

export const InteractionIngestSchema = z.object({
  eventId: z.string().trim().max(100).optional(),
  eventType: FeedbackActionSchema,
  candidateId: z.string().trim().min(1).max(200),
  candidateCategory: z.string().trim().min(1).max(100),
  associatedDimension: z.string().trim().max(100).optional(),
  sourceAgent: z.string().trim().max(100).optional(),
  tripId: z.string().trim().max(100).optional(),
  sessionId: z.string().trim().max(100).optional(),
  cancellationReason: z.string().trim().max(300).optional(),
  correctionDetails: z
    .object({
      preferenceKey: z.string().trim().min(1).max(100),
      correctedValue: z.unknown(),
      reason: z.string().trim().max(300).optional(),
    })
    .optional(),
  metadata: z.record(z.unknown()).optional(),
});

export type InteractionIngestInput = z.infer<typeof InteractionIngestSchema>;

export const PreferenceCorrectionSchema = z.object({
  preferenceKey: z.string().trim().min(1).max(100),
  correctedValue: z.unknown(),
  category: z.string().trim().max(100).optional(),
  reason: z.string().trim().max(300).optional(),
});

export type PreferenceCorrectionInput = z.infer<typeof PreferenceCorrectionSchema>;

export const PreferenceRollbackSchema = z.object({
  preferenceKey: z.string().trim().min(1).max(100),
});

export type PreferenceRollbackInput = z.infer<typeof PreferenceRollbackSchema>;

export const TemporaryPreferenceCreateSchema = z.object({
  category: PreferenceCategorySchema,
  preferenceKey: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-zA-Z0-9_\-.:]+$/, 'Preference key must contain only alphanumeric, underscores, dots, colons, or hyphens'),
  preferenceValue: z.unknown(),
  ttlHours: z.number().positive().max(8760).optional(),
  expiresAt: z.string().datetime().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export type TemporaryPreferenceCreateInput = z.infer<typeof TemporaryPreferenceCreateSchema>;


