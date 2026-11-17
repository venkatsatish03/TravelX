/**
 * Candidate and recommendation types for Agent 12 — Personalization Agent (Phase 2).
 * Covers typed candidates, constraint outcomes, weighted scoring, and explainability.
 */

export const CandidateType = {
  DESTINATION: 'destination',
  ACCOMMODATION: 'accommodation',
  FLIGHT: 'flight',
  TRAIN: 'train',
  TRANSPORT: 'transport',
  ACTIVITY: 'activity',
  RESTAURANT: 'restaurant',
  ITINERARY: 'itinerary',
  ALTERNATIVE: 'alternative',
} as const;

export type CandidateType = (typeof CandidateType)[keyof typeof CandidateType];

export const ConstraintOutcome = {
  PASS: 'PASS',
  FAIL: 'FAIL',
  UNKNOWN: 'UNKNOWN',
  NEEDS_VERIFICATION: 'NEEDS_VERIFICATION',
} as const;

export type ConstraintOutcome = (typeof ConstraintOutcome)[keyof typeof ConstraintOutcome];

export interface CandidatePrice {
  amount?: number;
  currency?: string;
  period?: 'per_night' | 'total' | 'per_person';
  tier?: 'budget' | 'moderate' | 'luxury' | 'ultra_luxury';
}

export interface CandidateLocation {
  city?: string;
  country?: string;
  region?: string;
  coordinates?: { lat: number; lng: number };
}

export interface CandidateAvailability {
  status: 'AVAILABLE' | 'UNAVAILABLE' | 'LIMITED' | 'UNKNOWN';
  verified?: boolean;
  provider?: string;
  checkedAt?: string;
}

export interface CandidateAccessibility {
  wheelchairAccessible?: boolean;
  stepFree?: boolean;
  quietSpace?: boolean;
  elevator?: boolean;
  verified?: boolean;
  details?: string[];
}

export interface BaseCandidate {
  id: string;
  name: string;
  type: CandidateType | string;
  description?: string;
  price?: CandidatePrice;
  location?: CandidateLocation;
  availability?: CandidateAvailability;
  accessibility?: CandidateAccessibility;
  tags?: string[];
  rating?: number; // 0.0 to 5.0
  metadata?: Record<string, unknown>;
}

export interface DestinationCandidate extends BaseCandidate {
  type: typeof CandidateType.DESTINATION | 'destination' | string;
  climate?: string;
  regions?: string[];
  interests?: string[];
  idealDurationDays?: number;
  pace?: 'relaxed' | 'balanced' | 'packed';
  budgetTier?: 'budget' | 'moderate' | 'luxury' | 'ultra_luxury';
  cultureAndHistoryRating?: number;
  natureAndAdventureRating?: number;
}

export interface AccommodationCandidate extends BaseCandidate {
  type: typeof CandidateType.ACCOMMODATION | 'accommodation' | string;
  hotelCategory?: 'boutique' | 'luxury' | 'resort' | 'hostel' | 'apartment' | 'hotel' | string;
  starRating?: number;
  amenities?: string[];
  chain?: string;
  roomType?: string;
  locationType?: 'city_center' | 'beachfront' | 'quiet_suburb' | 'mountain' | string;
  cancellationPolicy?: 'free_cancellation' | 'moderate' | 'non_refundable' | string;
}

export interface FlightCandidate extends BaseCandidate {
  type: typeof CandidateType.FLIGHT | 'flight' | string;
  airline?: string;
  flightNumber?: string;
  departureTime?: string;
  arrivalTime?: string;
  durationMinutes?: number;
  stops?: number;
  direct?: boolean;
  cabinClass?: 'ECONOMY' | 'PREMIUM_ECONOMY' | 'BUSINESS' | 'FIRST' | string;
  seatPitch?: string;
}

export interface TrainCandidate extends BaseCandidate {
  type: typeof CandidateType.TRAIN | typeof CandidateType.TRANSPORT | 'train' | 'transport' | string;
  mode?: 'HIGH_SPEED_RAIL' | 'REGIONAL_TRAIN' | 'BUS' | 'FERRY' | string;
  operator?: string;
  departureTime?: string;
  arrivalTime?: string;
  durationMinutes?: number;
  stops?: number;
  direct?: boolean;
  class?: 'STANDARD' | 'FIRST_CLASS' | 'SLEEPER' | string;
}

export interface ActivityCandidate extends BaseCandidate {
  type: typeof CandidateType.ACTIVITY | 'activity' | string;
  category?: 'cultural' | 'adventure' | 'relaxation' | 'culinary' | 'nature' | 'entertainment' | string;
  durationMinutes?: number;
  pace?: 'relaxed' | 'balanced' | 'packed';
  interests?: string[];
  outdoorIndoor?: 'outdoor' | 'indoor' | 'mixed';
  dietaryAccommodated?: string[];
}

export interface RestaurantCandidate extends BaseCandidate {
  type: typeof CandidateType.RESTAURANT | 'restaurant' | string;
  cuisine?: string[];
  dietaryOptions?: string[];
  allergenFree?: string[];
  priceTier?: 'budget' | 'moderate' | 'fine_dining' | string;
  ambiance?: string[];
}

export interface ItineraryActivityItem {
  id: string;
  name: string;
  category?: string;
  durationMinutes?: number;
  openingHoursVerified?: boolean;
}

export interface ItineraryCandidate extends BaseCandidate {
  type: typeof CandidateType.ITINERARY | 'itinerary' | string;
  totalDays?: number;
  pace?: 'relaxed' | 'balanced' | 'packed';
  activities?: ItineraryActivityItem[];
  estimatedBudget?: number;
  restTimeRatio?: number; // 0.0 to 1.0
  geographicCoherence?: 'high' | 'medium' | 'low' | 'unverified';
}

export interface AlternativeCandidate extends BaseCandidate {
  type: typeof CandidateType.ALTERNATIVE | 'alternative' | string;
  originalCandidateId?: string;
  reason?: string;
  tradeoff?: string;
}


export type CandidateItem =
  | DestinationCandidate
  | AccommodationCandidate
  | FlightCandidate
  | TrainCandidate
  | ActivityCandidate
  | RestaurantCandidate
  | ItineraryCandidate
  | AlternativeCandidate
  | BaseCandidate;

export interface CandidateConstraintEvaluation {
  constraintName: string;
  outcome: ConstraintOutcome;
  reason: string;
  verified: boolean;
}

export interface ScoringDimensionWeights {
  budgetMatch: number;
  travelStyle: number;
  activityInterests: number;
  accommodation: number;
  transportation: number;
  tripPace: number;
  destinationEnvironment: number;
  convenience: number;
  feedback: number;
}

export const DEFAULT_SCORING_WEIGHTS: ScoringDimensionWeights = {
  budgetMatch: 0.2, // 20%
  travelStyle: 0.15, // 15%
  activityInterests: 0.2, // 20%
  accommodation: 0.1, // 10%
  transportation: 0.1, // 10%
  tripPace: 0.1, // 10%
  destinationEnvironment: 0.05, // 5%
  convenience: 0.05, // 5%
  feedback: 0.05, // 5%
};

export interface CandidateDimensionScores {
  budgetMatch: number;
  travelStyle: number;
  activityInterests: number;
  accommodation: number;
  transportation: number;
  tripPace: number;
  destinationEnvironment: number;
  convenience: number;
  feedback: number;
}

export interface RecommendationExplanation {
  summary: string;
  keyMatches: string[];
  penaltiesOrGaps: string[];
  constraintsSummary: {
    passed: string[];
    failed: string[];
    unverified: string[];
  };
  behavioralInfluence: {
    applied: boolean;
    detail?: string;
  };
  comparisonWithTop?: string;
}

export interface RankedCandidate {
  candidate: CandidateItem;
  rank: number;
  rawMatchScore: number; // 0 to 100
  constraintStatus: ConstraintOutcome;
  passedConstraints: string[];
  failedConstraints: string[];
  unverifiedConstraints: string[];
  dimensionScores: CandidateDimensionScores;
  confidenceScore: number; // 0.0 to 1.0
  dataCompleteness: number; // 0 to 100
  scoreCoverage: number; // 0 to 100
  finalRankingScore: number; // 0 to 100
  matchPercentage: number; // 0 to 100
  explanation: RecommendationExplanation;
}

export interface TripContextInput {
  destination?: string;
  startDate?: string;
  endDate?: string;
  travelersCount?: number;
  tripDurationDays?: number;
  currentTripBudget?: {
    max?: number;
    min?: number;
    currency?: string;
    flexibility?: 'strict' | 'moderate' | 'flexible';
  };
  currentTripTravelStyle?: string;
  currentTripPace?: 'relaxed' | 'balanced' | 'packed';
  weatherContext?: {
    condition?: string;
    verified?: boolean;
  };
  currentItinerary?: Record<string, unknown>;
  disruptionContext?: Record<string, unknown>;
  bookingStatus?: Record<string, unknown>;
  explicitConstraints?: {
    maxBudget?: number;
    requiredAmenities?: string[];
    directOnly?: boolean;
    requiredDietary?: string[];
    requiredAccessibility?: string[];
    excludedChains?: string[];
    excludedAirlines?: string[];
  };
}

export interface RankingOptions {
  weights?: Partial<ScoringDimensionWeights>;
  diversityFactor?: number; // 0.0 (pure score) to 1.0 (max diversity), default 0.2
  limit?: number;
  includeExplanations?: boolean;
  useLlm?: boolean;
}

