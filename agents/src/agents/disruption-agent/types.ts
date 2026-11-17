/**
 * Data contracts and type definitions for the Travel Disruption Agent.
 */

export type DisruptionDataStatus = 'live' | 'cached' | 'stale' | 'unavailable';

export interface DisruptionSourceMetadata {
  provider: string;
  sourceUrl?: string;
  retrievedAt: string;
  eventTimestamp?: string;
  lastUpdatedAt?: string;
  status: DisruptionDataStatus;
  liveProviderStatus?: DisruptionDataStatus;
  isCached?: boolean;
  confidence: number;
}

export type FlightOperationalStatus =
  'SCHEDULED' | 'ACTIVE' | 'LANDED' | 'DELAYED' | 'CANCELLED' | 'DIVERTED' | 'UNKNOWN';

export interface FlightStatus {
  flightNumber: string;
  airline?: string | null;
  originAirport?: string | null;
  destinationAirport?: string | null;
  scheduledDeparture?: string | null;
  estimatedDeparture?: string | null;
  actualDeparture?: string | null;
  scheduledArrival?: string | null;
  estimatedArrival?: string | null;
  actualArrival?: string | null;
  status: FlightOperationalStatus;
  delayMinutes: number | null;
  departureGate?: string | null;
  departureTerminal?: string | null;
  arrivalGate?: string | null;
  arrivalTerminal?: string | null;
  aircraftType?: string | null;
  sourceMetadata: DisruptionSourceMetadata;
}

export type TransitType = 'train' | 'metro' | 'bus' | 'ferry' | 'transfer';
export type TransitOperationalStatus =
  'ON_TIME' | 'DELAYED' | 'CANCELLED' | 'SUSPENDED' | 'DIVERTED' | 'UNKNOWN';

export interface TransportStatus {
  serviceId: string;
  transportType: TransitType;
  operator: string;
  routeName?: string | null;
  originStation?: string | null;
  destinationStation?: string | null;
  scheduledDeparture?: string | null;
  estimatedDeparture?: string | null;
  actualDeparture?: string | null;
  status: TransitOperationalStatus;
  delayMinutes: number | null;
  platformOrTrack?: string | null;
  affectedStations?: string[] | null;
  serviceInterruptionReason?: string | null;
  sourceMetadata: DisruptionSourceMetadata;
}

export type WeatherDisruptionType =
  | 'rain'
  | 'flood'
  | 'cyclone'
  | 'typhoon'
  | 'snow'
  | 'heatwave'
  | 'wildfire'
  | 'earthquake'
  | 'tsunami'
  | 'severe_wind'
  | 'metar_restriction'
  | 'other';

export type WeatherCategory =
  'observation' | 'forecast' | 'official_warning' | 'confirmed_transport_impact';

export type SeverityLevel = 'low' | 'moderate' | 'high' | 'severe' | 'extreme';

export interface WeatherDisruption {
  id: string;
  location: string;
  coordinates?: { lat: number; lon: number };
  distanceKm?: number | null;
  scope?: 'local' | 'regional' | 'global';
  weatherType: WeatherDisruptionType;
  category: WeatherCategory;
  severity: SeverityLevel;
  title: string;
  description: string;
  startTime?: string;
  endTime?: string;
  eventTimestamp?: string;
  source?: string;
  transportImpactConfirmed: boolean;
  transportImpactConfidence?: number;
  sourceMetadata: DisruptionSourceMetadata;
}

export type StrikeDisruptionType =
  | 'strike'
  | 'protest'
  | 'border_closure'
  | 'airspace_closure'
  | 'road_closure'
  | 'operational_restriction';

export interface StrikeDisruption {
  id: string;
  disruptionType: StrikeDisruptionType;
  affectedLocation: string;
  affectedOperators: string[];
  geographicScope: string;
  startTime: string;
  expectedEndTime?: string;
  description: string;
  confidence: number;
  sourceMetadata: DisruptionSourceMetadata;
}

export type SegmentType = 'flight' | 'train' | 'bus' | 'metro' | 'transfer' | 'hotel' | 'activity';

export interface ItinerarySegment {
  segmentId: string;
  type: SegmentType;
  title: string;
  identifier?: string;
  origin?: string;
  destination?: string;
  scheduledStart: string;
  scheduledEnd: string;
  terminal?: string;
  gate?: string;
  ticketType?: 'same_ticket' | 'separate_ticket';
  checkInDeadline?: string;
  minimumConnectionTimeMinutes?: number;
  notes?: string;
}

export interface Itinerary {
  itineraryId: string;
  userId: string;
  title?: string;
  segments: ItinerarySegment[];
}

export type ConnectionRiskLevel = 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL' | 'UNKNOWN';

export interface ConnectionRisk {
  connectionPair: {
    fromSegmentId: string;
    toSegmentId: string;
  };
  scheduledConnectionMinutes: number;
  inboundDelayMinutes: number;
  availableConnectionMinutes: number;
  minimumConnectionTimeMinutes: number;
  terminalChange: boolean;
  isSameTicket: boolean;
  riskLevel: ConnectionRiskLevel;
  reasons: string[];
  isMissed: boolean;
}

export interface HotelImpact {
  segmentId: string;
  hotelName: string;
  scheduledCheckInStart: string;
  checkInDeadline?: string;
  lateCheckInRequired: boolean;
  checkInDeadlinePassed: boolean;
  notes: string;
}

export interface TransferImpact {
  segmentId: string;
  transferType: string;
  scheduledDeparture: string;
  missedTransfer: boolean;
  delayToleranceMinutes: number;
  notes: string;
}

export interface ItineraryImpactResult {
  itineraryId: string;
  userId: string;
  assessedAt: string;
  hasDisruptions: boolean;
  disruptedSegments: string[];
  missedConnections: ConnectionRisk[];
  hotelImpact?: HotelImpact;
  transferImpact?: TransferImpact;
  cascadeConsequences: string[];
  overallUrgency: 'low' | 'medium' | 'high' | 'critical';
  recommendedActionSummary: string;
}

export interface AlternativeOption {
  id: string;
  type: 'flight' | 'train' | 'bus' | 'transfer' | 'reroute';
  providerOrCarrier: string;
  identifier?: string;
  origin: string;
  destination: string;
  departureTime: string;
  arrivalTime: string;
  totalTravelTimeMinutes: number;
  estimatedCost?: {
    amount: number;
    currency: string;
    isEstimated?: boolean;
  };
  reliabilityScore?: number;
  numberOfConnections: number;
  verifiedAvailability: boolean;
  availabilityNotes: string;
  bookingAuthorized: boolean;
  impactOnRemainingItinerary: string;
  isEstimated?: boolean;
  source?: string;
}

export interface AlternativesResult {
  providerStatus: DisruptionDataStatus;
  requestedDepartureDate?: string;
  message: string;
  alternatives: AlternativeOption[];
}

export interface DisruptionRecoveryPlan {
  recoveryId: string;
  itineraryId?: string;
  userId?: string;
  disruptionSummary: string;
  consequencesExplanation: string;
  recommendedOptions: AlternativeOption[];
  steps: Array<{
    stepNumber: number;
    action: string;
    actor: 'traveler' | 'airline' | 'operator' | 'agent';
    description: string;
  }>;
  requiresUserApproval: boolean;
  authorizationGranted: boolean;
}

export type MonitoringJobStatus = 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';

export interface MonitoredJourney {
  monitorId: string;
  userId: string;
  itineraryId?: string;
  transportType: 'flight' | 'train' | 'bus' | 'itinerary';
  identifier: string;
  date?: string;
  origin?: string;
  destination?: string;
  status: MonitoringJobStatus;
  checkIntervalMinutes: number;
  lastCheckedAt?: string;
  lastKnownStatus?: string;
  lastKnownDelayMinutes?: number;
  alertsDispatchedCount: number;
  createdAt: string;
  expiresAt: string;
}

export interface DisruptionNotification {
  id: string;
  userId: string;
  monitorId?: string;
  whatChanged: string;
  affectedPart: string;
  urgency: 'low' | 'medium' | 'high' | 'critical';
  whatShouldTravelerDo: string;
  availableAlternativesSummary: string;
  dispatchedAt: string;
  channels: Array<'push' | 'email' | 'sms'>;
}
