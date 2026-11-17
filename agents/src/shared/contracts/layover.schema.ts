import { z } from 'zod';

// ==========================================
// 1. Multimodal Transport & Segment Schemas
// ==========================================

export const TransportModeSchema = z.enum([
  'FLIGHT',
  'TRAIN',
  'BUS',
  'FERRY',
  'METRO',
  'CAB',
  'OTHER',
]);
export type TransportMode = z.infer<typeof TransportModeSchema>;

export const CoordinatesSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
export type Coordinates = z.infer<typeof CoordinatesSchema>;

export const JourneySegmentLocationSchema = z.object({
  name: z.string().min(1),
  code: z.string().optional(),
  terminal: z.string().optional(),
  platform: z.string().optional(),
  city: z.string().optional(),
  country: z.string().optional(),
  coordinates: CoordinatesSchema.optional(),
});
export type JourneySegmentLocation = z.infer<typeof JourneySegmentLocationSchema>;

export const JourneySegmentSchema = z.object({
  segmentId: z.string().min(1),
  transportMode: TransportModeSchema,
  operator: z.string().min(1),
  serviceNumber: z.string().min(1),
  origin: JourneySegmentLocationSchema,
  destination: JourneySegmentLocationSchema,
  departureTime: z.string().datetime({ offset: true, message: 'Must be ISO datetime' }),
  arrivalTime: z.string().datetime({ offset: true, message: 'Must be ISO datetime' }),
  timezone: z.string().optional(),
  durationMinutes: z.number().int().nonnegative(),
  actualArrivalTime: z.string().datetime({ offset: true }).optional(),
  actualDepartureTime: z.string().datetime({ offset: true }).optional(),
  providerSource: z.string().default('SEARCH_PROVIDER'),
  providerOfferId: z.string().optional(),
  bookingReference: z.string().optional(),
  isSelfTransfer: z.boolean().default(false),
});
export type JourneySegment = z.infer<typeof JourneySegmentSchema>;

// ==========================================
// 2. Connection Buffers & Detection
// ==========================================

export const ConnectionBufferBreakdownSchema = z.object({
  transferBufferMinutes: z.number().int().nonnegative(),
  securityBufferMinutes: z.number().int().nonnegative(),
  immigrationBufferMinutes: z.number().int().nonnegative(),
  baggageBufferMinutes: z.number().int().nonnegative(),
  boardingBufferMinutes: z.number().int().nonnegative(),
  totalBufferMinutes: z.number().int().nonnegative(),
  isEstimated: z.boolean().default(true),
  bufferExplanation: z.string(),
});
export type ConnectionBufferBreakdown = z.infer<typeof ConnectionBufferBreakdownSchema>;

export const ConnectionRiskLevelSchema = z.enum([
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL',
]);
export type ConnectionRiskLevel = z.infer<typeof ConnectionRiskLevelSchema>;

export const ConnectionRiskFactorSchema = z.enum([
  'AIRPORT_CHANGE',
  'STATION_CHANGE',
  'TERMINAL_CHANGE',
  'SELF_TRANSFER',
  'SEPARATE_TICKETS',
  'INTERNATIONAL_IMMIGRATION',
  'TIGHT_CONNECTION',
  'OVERNIGHT_LAYOVER',
  'SHORT_LAYOVER',
  'INSUFFICIENT_BUFFER',
]);
export type ConnectionRiskFactor = z.infer<typeof ConnectionRiskFactorSchema>;

export const ConnectionHubTypeSchema = z.enum([
  'AIRPORT',
  'RAILWAY_STATION',
  'BUS_TERMINAL',
  'FERRY_PORT',
  'MULTIMODAL_HUB',
]);
export type ConnectionHubType = z.infer<typeof ConnectionHubTypeSchema>;

export const ConnectionHubSchema = z.object({
  name: z.string().min(1),
  hubType: ConnectionHubTypeSchema,
  code: z.string().optional(),
  city: z.string().min(1),
  country: z.string().optional(),
  coordinates: CoordinatesSchema,
  arrivalTerminalOrPlatform: z.string().optional(),
  departureTerminalOrPlatform: z.string().optional(),
});
export type ConnectionHub = z.infer<typeof ConnectionHubSchema>;

export const JourneyConnectionSchema = z.object({
  connectionId: z.string().min(1),
  previousSegment: JourneySegmentSchema,
  nextSegment: JourneySegmentSchema,
  connectionHub: ConnectionHubSchema,
  scheduledLayoverMinutes: z.number().int().nonnegative(),
  buffers: ConnectionBufferBreakdownSchema,
  usableFreeTimeMinutes: z.number().int(),
  riskLevel: ConnectionRiskLevelSchema,
  riskFactors: z.array(ConnectionRiskFactorSchema).default([]),
  isTerminalChange: z.boolean().default(false),
  isHubChange: z.boolean().default(false),
  isOvernight: z.boolean().default(false),
  isInternational: z.boolean().default(false),
});
export type JourneyConnection = z.infer<typeof JourneyConnectionSchema>;

// ==========================================
// 3. Safety & Feasibility
// ==========================================

export const LayoverFeasibilityStatusSchema = z.enum([
  'SAFE_TO_EXPLORE',
  'CAUTION',
  'STAY_NEAR_HUB',
  'DO_NOT_LEAVE_HUB',
  'UNKNOWN',
]);
export type LayoverFeasibilityStatus = z.infer<typeof LayoverFeasibilityStatusSchema>;

export const LayoverSafetyAssessmentSchema = z.object({
  status: LayoverFeasibilityStatusSchema,
  summary: z.string(),
  canLeaveHub: z.boolean(),
  visaRequirements: z.object({
    required: z.union([z.boolean(), z.literal('UNKNOWN')]),
    transitVisaExemption: z.union([z.boolean(), z.literal('UNKNOWN')]),
    notes: z.string(),
  }),
  securityAndImmigrationNotes: z.string(),
  reEntryBufferMinutes: z.number().int().nonnegative(),
  disclaimers: z.array(z.string()).default([]),
});
export type LayoverSafetyAssessment = z.infer<typeof LayoverSafetyAssessmentSchema>;

// ==========================================
// 4. Recommendations & Places
// ==========================================

export const NearbyPlaceCategorySchema = z.enum([
  'FOOD_AND_DINING',
  'MEDICAL_FACILITY',
  'ATTRACTION',
  'HUB_FACILITY',
]);
export type NearbyPlaceCategory = z.infer<typeof NearbyPlaceCategorySchema>;

export const NearbyPlaceSchema = z.object({
  placeId: z.string(),
  name: z.string(),
  category: NearbyPlaceCategorySchema,
  subcategory: z.string(),
  location: z.object({
    address: z.string(),
    coordinates: CoordinatesSchema,
    isInsideHub: z.boolean(),
    distanceMeters: z.number().int().nonnegative(),
    travelTimeMinutes: z.number().int().nonnegative(),
    transitMode: z.enum(['WALK', 'TRANSIT', 'DRIVE']).default('WALK'),
  }),
  dietarySuitability: z.array(z.string()).optional(),
  cuisine: z.string().optional(),
  medicalAttributes: z
    .object({
      isEmergencyDepartment: z.boolean(),
      is24Hours: z.boolean().optional(),
      phone: z.string().optional(),
      facilityType: z.enum(['HOSPITAL', 'EMERGENCY_DEPT', 'CLINIC', 'PHARMACY']),
    })
    .optional(),
  visitDurationMinutes: z.number().int().positive(),
  returnTravelMinutes: z.number().int().nonnegative(),
  totalTimeRequiredMinutes: z.number().int().positive(),
  priceRange: z.string().optional(),
  openingHours: z.string().optional(),
  rating: z.number().optional(),
  reviewCount: z.number().optional(),
  dataFreshness: z.string(),
  source: z.string(),
  verifiedDietaryClaims: z.boolean().default(false),
  verifiedMedicalClaims: z.boolean().default(false),
});
export type NearbyPlace = z.infer<typeof NearbyPlaceSchema>;

// ==========================================
// 5. Layover Itinerary
// ==========================================

export const LayoverItineraryItemTypeSchema = z.enum([
  'ARRIVAL_PROCEDURES',
  'FOOD',
  'ACTIVITY',
  'RETURN_TRANSIT',
  'HUB_RELAXATION',
  'DEPARTURE_PROCEDURES',
]);
export type LayoverItineraryItemType = z.infer<typeof LayoverItineraryItemTypeSchema>;

export const LayoverItineraryItemSchema = z.object({
  startTime: z.string(), // "09:00"
  endTime: z.string(),   // "10:15"
  title: z.string(),
  description: z.string(),
  location: z.string().optional(),
  itemType: LayoverItineraryItemTypeSchema,
  placeId: z.string().optional(),
  isOptional: z.boolean().default(false),
});
export type LayoverItineraryItem = z.infer<typeof LayoverItineraryItemSchema>;

export const LayoverItinerarySchema = z.object({
  connectionId: z.string(),
  hubName: z.string(),
  totalLayoverMinutes: z.number().int().nonnegative(),
  usableFreeTimeMinutes: z.number().int(),
  safetyStatus: LayoverFeasibilityStatusSchema,
  items: z.array(LayoverItineraryItemSchema),
  returnToHubBy: z.string(),
  disclaimer: z.string(),
});
export type LayoverItinerary = z.infer<typeof LayoverItinerarySchema>;

// ==========================================
// 6. Complete Layover Experience API Schemas
// ==========================================

export const LayoverExperienceRequestSchema = z.object({
  journeySegments: z.array(JourneySegmentSchema).min(1),
  userPreferencesOverride: z
    .object({
      dietary: z.array(z.string()).optional(),
      cuisines: z.array(z.string()).optional(),
      allergies: z.array(z.string()).optional(),
      budget: z.enum(['BUDGET', 'MODERATE', 'LUXURY']).optional(),
      walkingToleranceMeters: z.number().optional(),
      insideTerminalOnly: z.boolean().optional(),
      pace: z.enum(['RELAXED', 'MODERATE', 'FAST']).optional(),
    })
    .optional(),
  customHubCoordinates: CoordinatesSchema.optional(),
});
export type LayoverExperienceRequest = z.infer<typeof LayoverExperienceRequestSchema>;

export const LayoverExperienceResponseSchema = z.object({
  success: z.boolean(),
  connection: JourneyConnectionSchema,
  safety: LayoverSafetyAssessmentSchema,
  recommendations: z.object({
    food: z.array(NearbyPlaceSchema),
    medical: z.array(NearbyPlaceSchema),
    attractions: z.array(NearbyPlaceSchema),
    facilities: z.array(NearbyPlaceSchema),
  }),
  itinerary: LayoverItinerarySchema,
  appliedPreferences: z.object({
    dietary: z.array(z.string()),
    cuisines: z.array(z.string()),
    budget: z.string(),
    walkingTolerance: z.string(),
  }),
  freshness: z.string(),
  warnings: z.array(z.string()).default([]),
});
export type LayoverExperienceResponse = z.infer<typeof LayoverExperienceResponseSchema>;

