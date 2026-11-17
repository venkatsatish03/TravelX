/**
 * Zod validation schemas for Disruption Agent endpoints, LangGraph, and services.
 */

import { z } from 'zod';

export const DisruptionSourceMetadataSchema = z.object({
  provider: z.string(),
  sourceUrl: z.string().optional(),
  retrievedAt: z.string(),
  eventTimestamp: z.string().optional(),
  lastUpdatedAt: z.string().optional(),
  status: z.enum(['live', 'cached', 'stale', 'unavailable']),
  liveProviderStatus: z.enum(['live', 'cached', 'stale', 'unavailable']).optional(),
  isCached: z.boolean().optional(),
  confidence: z.number().min(0).max(1),
});

export const FlightStatusSchema = z.object({
  flightNumber: z.string(),
  airline: z.string().nullable().optional(),
  originAirport: z.string().nullable().optional(),
  destinationAirport: z.string().nullable().optional(),
  scheduledDeparture: z.string().nullable().optional(),
  estimatedDeparture: z.string().nullable().optional(),
  actualDeparture: z.string().nullable().optional(),
  scheduledArrival: z.string().nullable().optional(),
  estimatedArrival: z.string().nullable().optional(),
  actualArrival: z.string().nullable().optional(),
  status: z.enum(['SCHEDULED', 'ACTIVE', 'LANDED', 'DELAYED', 'CANCELLED', 'DIVERTED', 'UNKNOWN']),
  delayMinutes: z.number().nullable().optional(),
  departureGate: z.string().nullable().optional(),
  departureTerminal: z.string().nullable().optional(),
  arrivalGate: z.string().nullable().optional(),
  arrivalTerminal: z.string().nullable().optional(),
  aircraftType: z.string().nullable().optional(),
  sourceMetadata: DisruptionSourceMetadataSchema,
});

export const FlightLookupInputSchema = z.object({
  flightNumber: z.string().min(2, 'Flight number must be at least 2 characters'),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format')
    .optional(),
  origin: z.string().optional(),
  destination: z.string().optional(),
});

export const TransportLookupInputSchema = z.object({
  serviceId: z.string().min(1, 'Service identifier is required'),
  type: z.enum(['train', 'metro', 'bus', 'ferry', 'transfer']).default('train'),
  origin: z.string().optional(),
  destination: z.string().optional(),
  date: z.string().optional(),
});

export const TransportStatusSchema = z.object({
  serviceId: z.string(),
  transportType: z.enum(['train', 'metro', 'bus', 'ferry', 'transfer']),
  operator: z.string(),
  routeName: z.string().nullable().optional(),
  originStation: z.string().nullable().optional(),
  destinationStation: z.string().nullable().optional(),
  scheduledDeparture: z.string().nullable().optional(),
  estimatedDeparture: z.string().nullable().optional(),
  actualDeparture: z.string().nullable().optional(),
  status: z.enum(['ON_TIME', 'DELAYED', 'CANCELLED', 'SUSPENDED', 'DIVERTED', 'UNKNOWN']),
  delayMinutes: z.number().nullable().optional(),
  platformOrTrack: z.string().nullable().optional(),
  affectedStations: z.array(z.string()).nullable().optional(),
  serviceInterruptionReason: z.string().nullable().optional(),
  sourceMetadata: DisruptionSourceMetadataSchema,
});

export const WeatherQuerySchema = z.object({
  location: z.string().optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
  airportCode: z.string().max(4).optional(),
  minMagnitude: z.coerce.number().min(0).max(10).default(4.5).optional(),
  radiusKm: z.coerce.number().min(1).max(20000).optional(),
  includeGlobal: z.coerce.boolean().optional(),
  scope: z.enum(['local', 'regional', 'global', 'all']).optional(),
});

export const WeatherDisruptionSchema = z.object({
  id: z.string(),
  location: z.string(),
  coordinates: z
    .object({
      lat: z.number(),
      lon: z.number(),
    })
    .optional(),
  distanceKm: z.number().nullable().optional(),
  scope: z.enum(['local', 'regional', 'global']).optional(),
  weatherType: z.enum([
    'rain',
    'flood',
    'cyclone',
    'typhoon',
    'snow',
    'heatwave',
    'wildfire',
    'earthquake',
    'tsunami',
    'severe_wind',
    'metar_restriction',
    'other',
  ]),
  category: z.enum(['observation', 'forecast', 'official_warning', 'confirmed_transport_impact']),
  severity: z.enum(['low', 'moderate', 'high', 'severe', 'extreme']),
  title: z.string(),
  description: z.string(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  eventTimestamp: z.string().optional(),
  source: z.string().optional(),
  transportImpactConfirmed: z.boolean().default(false),
  transportImpactConfidence: z.number().min(0).max(1).optional(),
  sourceMetadata: DisruptionSourceMetadataSchema,
});

export const ItinerarySegmentSchema = z.object({
  segmentId: z.string().min(1),
  type: z.enum(['flight', 'train', 'bus', 'metro', 'transfer', 'hotel', 'activity']),
  title: z.string(),
  identifier: z.string().optional(),
  origin: z.string().optional(),
  destination: z.string().optional(),
  scheduledStart: z.string(),
  scheduledEnd: z.string(),
  terminal: z.string().optional(),
  gate: z.string().optional(),
  ticketType: z.enum(['same_ticket', 'separate_ticket']).default('same_ticket'),
  checkInDeadline: z.string().optional(),
  minimumConnectionTimeMinutes: z.number().optional(),
  notes: z.string().optional(),
});

export const ItinerarySchema = z.object({
  itineraryId: z.string().min(1),
  userId: z.string().min(1),
  title: z.string().optional(),
  segments: z.array(ItinerarySegmentSchema).min(1, 'Itinerary must contain at least one segment'),
});

export const ConnectionRiskSchema = z.object({
  connectionPair: z.object({
    fromSegmentId: z.string(),
    toSegmentId: z.string(),
  }),
  scheduledConnectionMinutes: z.number(),
  inboundDelayMinutes: z.number(),
  availableConnectionMinutes: z.number(),
  minimumConnectionTimeMinutes: z.number(),
  terminalChange: z.boolean(),
  isSameTicket: z.boolean(),
  riskLevel: z.enum(['LOW', 'MODERATE', 'HIGH', 'CRITICAL', 'UNKNOWN']),
  reasons: z.array(z.string()),
  isMissed: z.boolean(),
});

export const ItineraryImpactSchema = z.object({
  itineraryId: z.string(),
  userId: z.string(),
  assessedAt: z.string(),
  hasDisruptions: z.boolean(),
  disruptedSegments: z.array(z.string()),
  missedConnections: z.array(ConnectionRiskSchema),
  hotelImpact: z
    .object({
      segmentId: z.string(),
      hotelName: z.string(),
      scheduledCheckInStart: z.string(),
      checkInDeadline: z.string().optional(),
      lateCheckInRequired: z.boolean(),
      checkInDeadlinePassed: z.boolean(),
      notes: z.string(),
    })
    .optional(),
  transferImpact: z
    .object({
      segmentId: z.string(),
      transferType: z.string(),
      scheduledDeparture: z.string(),
      missedTransfer: z.boolean(),
      delayToleranceMinutes: z.number(),
      notes: z.string(),
    })
    .optional(),
  cascadeConsequences: z.array(z.string()),
  overallUrgency: z.enum(['low', 'medium', 'high', 'critical']),
  recommendedActionSummary: z.string(),
});

export const ItineraryAnalyzeInputSchema = z.object({
  itinerary: ItinerarySchema,
  knownDelays: z
    .record(
      z.string(),
      z.object({
        delayMinutes: z.number(),
        isCancelled: z.boolean().default(false),
        reason: z.string().optional(),
      }),
    )
    .optional(),
});

export const AlternativeOptionSchema = z.object({
  id: z.string(),
  type: z.enum(['flight', 'train', 'bus', 'transfer', 'reroute']),
  providerOrCarrier: z.string(),
  identifier: z.string().optional(),
  origin: z.string(),
  destination: z.string(),
  departureTime: z.string(),
  arrivalTime: z.string(),
  totalTravelTimeMinutes: z.number(),
  estimatedCost: z
    .object({
      amount: z.number(),
      currency: z.string(),
      isEstimated: z.boolean().optional(),
    })
    .optional(),
  reliabilityScore: z.number().min(0).max(1).optional(),
  numberOfConnections: z.number(),
  verifiedAvailability: z.boolean(),
  availabilityNotes: z.string(),
  bookingAuthorized: z.boolean().default(false),
  impactOnRemainingItinerary: z.string(),
  isEstimated: z.boolean().optional(),
  source: z.string().optional(),
});

export const AlternativesInputSchema = z.object({
  origin: z.string().min(1, 'Origin is required'),
  destination: z.string().min(1, 'Destination is required'),
  departureDate: z.string().optional(),
  departureAfter: z.string().optional(),
  date: z.string().optional(),
  timezone: z.string().optional(),
  preferredTransportTypes: z.array(z.enum(['flight', 'train', 'bus', 'transfer'])).optional(),
  maxConnections: z.number().int().min(0).max(3).optional(),
  urgency: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
});

export const RecoveryInputSchema = z.object({
  itinerary: ItinerarySchema.optional(),
  itineraryId: z.string().optional(),
  disruptedSegmentId: z.string().optional(),
  userLocation: z.string().optional(),
  userGoal: z.string().min(3, 'User goal or inquiry is required'),
  authorizeBooking: z.boolean().default(false),
});

export const RecoveryResponseSchema = z.object({
  recoveryId: z.string(),
  itineraryId: z.string().optional(),
  userId: z.string().optional(),
  disruptionSummary: z.string(),
  consequencesExplanation: z.string(),
  recommendedOptions: z.array(AlternativeOptionSchema),
  steps: z.array(
    z.object({
      stepNumber: z.number(),
      action: z.string(),
      actor: z.enum(['traveler', 'airline', 'operator', 'agent']),
      description: z.string(),
    }),
  ),
  requiresUserApproval: z.boolean(),
  authorizationGranted: z.boolean(),
});

export const MonitoringStartInputSchema = z.object({
  transportType: z.enum(['flight', 'train', 'bus', 'itinerary']),
  identifier: z
    .string()
    .min(1, 'Identifier (flight number, train number, itinerary id) is required'),
  date: z.string().optional(),
  origin: z.string().optional(),
  destination: z.string().optional(),
  checkIntervalMinutes: z.number().int().min(5).max(1440).default(30),
  itineraryId: z.string().optional(),
});

export const MonitoringQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20).optional(),
  status: z.enum(['ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED']).optional(),
});

export const DisruptionQueryListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20).optional(),
  type: z.string().optional(),
  location: z.string().optional(),
});

// LangGraph Disruption Agent I/O Schemas
export const DisruptionInputSchema = z
  .object({
    query: z.string().optional(),
    transportType: z.string().optional(),
    identifier: z.string().optional(),
    origin: z.string().optional(),
    destination: z.string().optional(),
    date: z.string().optional(),
    itinerary: ItinerarySchema.optional(),
  })
  .describe('DisruptionInputSchema');

export type DisruptionInput = z.infer<typeof DisruptionInputSchema>;

export const DisruptionOutputSchema = z
  .object({
    isDisrupted: z.boolean().default(false),
    disruptionType: z.string().optional(),
    delayMinutes: z.number().default(0),
    flightStatus: FlightStatusSchema.optional(),
    transportStatus: TransportStatusSchema.optional(),
    weatherDisruptions: z.array(WeatherDisruptionSchema).optional(),
    connectionRisk: ConnectionRiskSchema.optional(),
    itineraryImpact: ItineraryImpactSchema.optional(),
    alternativeOptions: z.array(AlternativeOptionSchema).default([]),
    recoveryPlan: RecoveryResponseSchema.optional(),
    explanation: z.string().optional(),
    requiresUserAction: z.boolean().default(false),
  })
  .describe('DisruptionOutputSchema');

export type DisruptionOutput = z.infer<typeof DisruptionOutputSchema>;
