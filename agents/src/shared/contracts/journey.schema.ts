/**
 * Canonical Multi-Event Journey, Stage, Extra, and Replan Schemas
 *
 * Implements the universal Journey data contracts for JOURNEY AI ENGINE:
 * - Natural-language extracted multi-events
 * - Multi-stage journey connecting Origin -> Events -> Final/Return
 * - Contextual extras embedded inside stages
 * - Stage-level replanning with immutable earlier-stage boundaries
 */

import { z } from 'zod';
import {
  CoordinatesSchema,
  JourneySegmentLocationSchema,
  JourneySegmentSchema,
  TransportModeSchema,
} from './layover.schema.js';

// ==========================================
// 1. Extracted Event Types & Schema
// ==========================================

export const JourneyEventTypeSchema = z.enum([
  'BUSINESS_MEETING',
  'CONFERENCE',
  'TOURIST_ATTRACTION',
  'PERSONAL_VISIT',
  'HOTEL_STAY',
  'WORK_COMMITMENT',
  'CULTURAL_EVENT',
  'ACTIVITY',
  'APPOINTMENT',
  'USER_DEFINED',
]);
export type JourneyEventType = z.infer<typeof JourneyEventTypeSchema>;

export const EventPrioritySchema = z.enum(['HIGH', 'MEDIUM', 'LOW']);
export type EventPriority = z.infer<typeof EventPrioritySchema>;

export const ExtractedEventSchema = z.object({
  eventId: z.string().min(1),
  name: z.string().min(1),
  eventType: JourneyEventTypeSchema,
  location: JourneySegmentLocationSchema,
  startDate: z.string().min(1), // ISO date or datetime (YYYY-MM-DD or YYYY-MM-DDTHH:mm:ssZ)
  endDate: z.string().optional(),
  startTime: z.string().optional(), // e.g. "09:00"
  endTime: z.string().optional(),   // e.g. "17:00"
  durationHours: z.number().positive().optional(),
  priority: EventPrioritySchema.default('HIGH'),
  isHardConstraint: z.boolean().default(true), // Fixed date/time vs flexible
  deadlineTime: z.string().optional(), // Required arrival deadline
  sourceText: z.string().min(1), // Exact phrase from user utterance
  confidence: z.number().min(0).max(1).default(1.0),
  missingInfo: z.array(z.string()).default([]),
  isResolved: z.boolean().default(true),
  notes: z.string().optional(),
});
export type ExtractedEvent = z.infer<typeof ExtractedEventSchema>;

export const ExtractionResultSchema = z.object({
  origin: JourneySegmentLocationSchema,
  departureDate: z.string().min(1),
  finalDestination: JourneySegmentLocationSchema.optional(),
  returnDate: z.string().optional(),
  isReturnTrip: z.boolean().default(false),
  events: z.array(ExtractedEventSchema),
  budgetConstraint: z
    .object({
      amount: z.number().positive().optional(),
      currency: z.string().default('INR'),
    })
    .optional(),
  transportPreferences: z.array(TransportModeSchema).default(['FLIGHT', 'TRAIN']),
  travelerPreferences: z.record(z.string(), z.unknown()).default({}),
  rawRequest: z.string(),
  completenessScore: z.number().min(0).max(1).default(1.0),
  unresolvedEntities: z.array(z.string()).default([]),
  clarificationNeeded: z.boolean().default(false),
  clarificationQuestion: z.string().optional(),
});
export type ExtractionResult = z.infer<typeof ExtractionResultSchema>;

// ==========================================
// 2. Stage Contextual Extras Schema
// ==========================================

export const ExtraCategorySchema = z.enum([
  'DINING',
  'ATTRACTION',
  'LOUNGE',
  'AIRPORT_FACILITY',
  'MEDICAL',
  'PHARMACY',
  'LOCAL_EXPERIENCE',
  'TRANSIT_STOP',
]);
export type ExtraCategory = z.infer<typeof ExtraCategorySchema>;

export const StageExtraSchema = z.object({
  extraId: z.string().min(1),
  category: ExtraCategorySchema,
  name: z.string().min(1),
  description: z.string(),
  location: JourneySegmentLocationSchema,
  estimatedDurationMinutes: z.number().int().positive().optional(),
  estimatedCost: z
    .object({
      amount: z.number().nonnegative(),
      currency: z.string().default('INR'),
    })
    .optional(),
  source: z.string(), // e.g. "osm_overpass", "osm_nominatim", "claude_tools", "curated"
  dataFreshness: z.string(), // ISO datetime
  relevanceExplanation: z.string(),
  isOptional: z.boolean().default(true),
  tags: z.array(z.string()).default([]),
});
export type StageExtra = z.infer<typeof StageExtraSchema>;

// ==========================================
// 3. Transport Hop & Stage Schemas
// ==========================================

export const HopTransportOptionSchema = z.object({
  optionId: z.string().min(1),
  transportMode: TransportModeSchema,
  carrier: z.string(),
  serviceNumber: z.string(),
  departureTime: z.string(),
  arrivalTime: z.string(),
  durationMinutes: z.number().int().nonnegative(),
  originCode: z.string().optional(),
  destinationCode: z.string().optional(),
  amount: z.number().nonnegative(),
  currency: z.string().default('INR'),
  stops: z.number().int().nonnegative().default(0),
  bookingLink: z.string().optional(),
  providerSource: z.string(), // "serpapi", "claude_tools", "osrm", etc.
  valueState: z.enum(['quote', 'estimate', 'confirmed']).default('quote'),
  isRecommended: z.boolean().default(false),
  toolExecutionId: z.string().optional(),
});
export type HopTransportOption = z.infer<typeof HopTransportOptionSchema>;

export const StageTypeSchema = z.enum([
  'TRANSPORT',   // Intercity hop (Flight, train, bus)
  'COMMUTE',     // Local ground transfer (Cab, auto, walk, metro)
  'EVENT',       // Activity/event at destination (Conference, meeting, sightseeing)
  'LAYOVER',     // Connection/layover hub experience
  'OVERNIGHT',   // Overnight hotel stay
]);
export type StageType = z.infer<typeof StageTypeSchema>;

export const StageStatusSchema = z.enum([
  'PLANNED',
  'CONFIRMED',
  'UNRESOLVED',
  'REPLANNED',
]);
export type StageStatus = z.infer<typeof StageStatusSchema>;

export const AccommodationReservationSchema = z.object({
  reservationId: z.string().min(1),
  hotelName: z.string().min(1),
  location: JourneySegmentLocationSchema.optional(),
  coordinates: CoordinatesSchema.optional(),
  checkIn: z.string(), // YYYY-MM-DD
  checkOut: z.string(), // YYYY-MM-DD
  nights: z.number().int().positive(),
  roomInfo: z.string().optional(),
  pricePerNight: z.number().nonnegative().optional(),
  totalAmount: z.number().nonnegative(),
  currency: z.string().default('INR'),
  provider: z.string().default('claude_stays'),
  providerSource: z.string().optional().default('claude_stays'),
  toolExecutionId: z.string().optional(),
  bookingUrl: z.string().url().nullable().optional(),
  bookingStatus: z.enum(['PLANNED', 'QUOTE', 'CONFIRMED']).default('QUOTE'),
});
export type AccommodationReservation = z.infer<typeof AccommodationReservationSchema>;

export const CostBreakdownSchema = z.object({
  transport: z.number().nonnegative(),
  accommodation: z.number().nonnegative(),
  commute: z.number().nonnegative(),
  activities: z.number().nonnegative().default(0),
  taxesAndFees: z.number().nonnegative().default(0),
  total: z.number().nonnegative(),
  currency: z.string().default('INR'),
  isPartial: z.boolean().default(false),
  missingCategories: z.array(z.string()).optional().default([]),
});
export type CostBreakdown = z.infer<typeof CostBreakdownSchema>;

export const ToolExecutionRecordSchema = z.object({
  tool: z.string(),
  executionId: z.string(),
  timestamp: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
  providerSource: z.string().optional(),
});
export type ToolExecutionRecord = z.infer<typeof ToolExecutionRecordSchema>;

export const StageAlternativeSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  subtitle: z.string().optional(),
  mode: TransportModeSchema.optional(),
  amount: z.number().nonnegative().nullable(),
  currency: z.string().default('INR'),
  valueState: z.enum(['quote', 'estimate', 'unknown']).default('quote'),
  departureTime: z.string().optional(),
  arrivalTime: z.string().optional(),
  durationMinutes: z.number().int().nonnegative().optional(),
  bookingUrl: z.string().url().optional(),
  providerSource: z.string().optional(),
  category: z.enum(['best', 'cheapest', 'fastest', 'recommended', 'comfort', 'budget', 'mid', 'direct']).optional(),
  isRecommended: z.boolean().optional(),
  rating: z.number().optional(),
  reviews: z.number().optional(),
});
export type StageAlternative = z.infer<typeof StageAlternativeSchema>;

export const JourneyStageSchema = z.object({
  stageId: z.string().min(1),
  sequence: z.number().int().positive(),
  stageType: StageTypeSchema,
  title: z.string().min(1),
  description: z.string().optional(),
  origin: JourneySegmentLocationSchema,
  destination: JourneySegmentLocationSchema,
  location: JourneySegmentLocationSchema.optional(),
  coordinates: CoordinatesSchema.optional(),
  departureTime: z.string(), // ISO datetime
  arrivalTime: z.string(),   // ISO datetime
  durationMinutes: z.number().int().nonnegative(),
  duration: z.number().int().nonnegative().optional(),
  transportMode: TransportModeSchema.optional(),
  transportOptions: z.array(HopTransportOptionSchema).default([]),
  selectedTransport: HopTransportOptionSchema.optional(),
  alternatives: z.array(StageAlternativeSchema).optional(),
  transportSegments: z.array(JourneySegmentSchema).default([]),
  eventReferences: z.array(z.string()).default([]), // Links to extractedEvent.eventId
  reservationReference: z.string().optional(), // Links to AccommodationReservation.reservationId
  accommodation: z
    .object({
      hotelName: z.string(),
      checkIn: z.string(),
      checkOut: z.string(),
      nights: z.number().int().positive(),
      estimatedNightlyCost: z.number().nonnegative().optional(),
      currency: z.string().default('INR'),
      distanceToVenueKm: z.number().optional(),
      providerSource: z.string().default('claude_stays'),
      valueState: z.enum(['quote', 'estimate']).default('quote'),
    })
    .optional(),
  layover: z
    .object({
      hubName: z.string(),
      bufferMinutes: z.number().int().nonnegative(),
      usableFreeTimeMinutes: z.number().int().nonnegative(),
      riskStatus: z.enum(['SAFE', 'CAUTION', 'CRITICAL']),
    })
    .optional(),
  extras: z.array(StageExtraSchema).default([]),
  estimatedCost: z.object({
    amount: z.number().nonnegative(),
    currency: z.string().default('INR'),
  }),
  bookingReference: z.string().optional(),
  providerSource: z.string(),
  source: z.string().optional(),
  toolExecutionReferences: z.array(z.string()).optional(),
  confidence: z.number().min(0).max(1).default(1.0),
  warnings: z.array(z.string()).default([]),
  status: StageStatusSchema.default('PLANNED'),
});
export type JourneyStage = z.infer<typeof JourneyStageSchema>;

// ==========================================
// 4. Canonical Journey Object Schema
// ==========================================

export const JourneyValidationStatusSchema = z.object({
  isValid: z.boolean(),
  checksPassed: z.array(z.string()).default([]),
  conflicts: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
});
export type JourneyValidationStatus = z.infer<typeof JourneyValidationStatusSchema>;

export const JourneySchema = z.object({
  journeyId: z.string().min(1),
  version: z.number().int().positive().default(1),
  userId: z.string().min(1),
  title: z.string().min(1),
  origin: JourneySegmentLocationSchema,
  finalDestination: JourneySegmentLocationSchema,
  startDate: z.string(),
  endDate: z.string(),
  currency: z.string().default('INR'),
  travelerContext: z.record(z.string(), z.unknown()).default({}),
  extractedEvents: z.array(ExtractedEventSchema),
  stages: z.array(JourneyStageSchema),
  accommodations: z.array(AccommodationReservationSchema).optional().default([]),
  costBreakdown: CostBreakdownSchema.optional(),
  transportSelections: z.array(HopTransportOptionSchema).optional().default([]),
  toolExecutionSummary: z
    .object({
      totalToolsCalled: z.number().int().nonnegative(),
      executions: z.array(ToolExecutionRecordSchema),
    })
    .optional(),
  summary: z.string(),
  totalEstimatedCost: z.number().nonnegative(),
  constraints: z.record(z.string(), z.unknown()).default({}),
  warnings: z.array(z.string()).default([]),
  planningMetadata: z.object({
    generatorAgent: z.string().default('trip_planner_agent'),
    generatedAt: z.string(),
    sources: z.array(z.object({ name: z.string(), retrievedAt: z.string() })).default([]),
    totalHopsProcessed: z.number().int().nonnegative(),
    totalExtrasGenerated: z.number().int().nonnegative(),
    replanCount: z.number().int().nonnegative().default(0),
  }),
  validationStatus: JourneyValidationStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Journey = z.infer<typeof JourneySchema>;

// ==========================================
// 5. Replan Action, Request & Metadata Schemas
// ==========================================

export const ReplanActionSchema = z.enum(['ALTERNATIVE', 'REMOVE']);
export type ReplanAction = z.infer<typeof ReplanActionSchema>;

export const ReplanMetadataSchema = z.object({
  journeyId: z.string().min(1),
  previousVersion: z.number().int().positive(),
  newVersion: z.number().int().positive(),
  targetStageId: z.string().min(1),
  action: ReplanActionSchema,
  hint: z.string().optional(),
  preservedStageIds: z.array(z.string()),
  modifiedStageIds: z.array(z.string()),
  removedStageIds: z.array(z.string()).default([]),
  immutabilityVerified: z.boolean(),
  reason: z.string(),
  timestamp: z.string(),
});
export type ReplanMetadata = z.infer<typeof ReplanMetadataSchema>;

// ==========================================
// 6. Request & Response API DTO Schemas
// ==========================================

export const JourneyPlanRequestSchema = z.object({
  request: z.string().min(5, 'Travel request must be at least 5 characters'),
  userId: z.string().optional().default('usr_traveler_default'),
  tripId: z.string().optional(),
  preferences: z
    .object({
      transportPreference: z.array(TransportModeSchema).optional(),
      budget: z.number().positive().optional(),
      currency: z.string().optional().default('INR'),
      dietaryRestrictions: z.array(z.string()).optional(),
      travelPace: z.enum(['RELAXED', 'BALANCED', 'INTENSIVE']).optional(),
      toolBaseUrl: z.string().optional(),
      authToken: z.string().optional(),
    })
    .optional()
    .default({}),
});
export type JourneyPlanRequest = z.infer<typeof JourneyPlanRequestSchema>;

export const JourneyReplanRequestSchema = z.object({
  journeyId: z.string().min(1),
  journey: JourneySchema.optional(), // Client may supply in-memory Journey
  stageId: z.string().min(1),
  action: ReplanActionSchema,
  hint: z.string().optional(),
  userId: z.string().optional(),
  preferences: z
    .object({
      toolBaseUrl: z.string().optional(),
      authToken: z.string().optional(),
    })
    .optional(),
});
export type JourneyReplanRequest = z.infer<typeof JourneyReplanRequestSchema>;

export const JourneyResponseSchema = z.object({
  success: z.boolean(),
  journey: JourneySchema,
  replanMetadata: ReplanMetadataSchema.optional(),
  warnings: z.array(z.string()).default([]),
  timestamp: z.string(),
});
export type JourneyResponse = z.infer<typeof JourneyResponseSchema>;

