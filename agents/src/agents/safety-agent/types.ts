/**
 * Domain types and enumerations for the Safety Agent.
 */

export const RiskLevel = {
  LOW: 'LOW',
  MODERATE: 'MODERATE',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL',
  UNKNOWN: 'UNKNOWN',
} as const;

export type RiskLevel = (typeof RiskLevel)[keyof typeof RiskLevel];

export const RiskConfidence = {
  HIGH: 'high',
  MEDIUM: 'medium',
  LOW: 'low',
} as const;

export type RiskConfidence = (typeof RiskConfidence)[keyof typeof RiskConfidence];

export const SafetyAssessmentStatus = {
  SUCCESS: 'success',
  PARTIAL: 'partial',
  UNAVAILABLE: 'unavailable',
  ERROR: 'error',
} as const;

export type SafetyAssessmentStatus =
  (typeof SafetyAssessmentStatus)[keyof typeof SafetyAssessmentStatus];

export const TravelMode = {
  PUBLIC_TRANSIT: 'public_transit',
  WALKING: 'walking',
  RENTAL_CAR: 'rental_car',
  RIDESHARE: 'rideshare',
} as const;

export type TravelMode = (typeof TravelMode)[keyof typeof TravelMode];

export interface StructuredDestination {
  country?: string | null;
  city?: string | null;
  area?: string | null;
  subArea?: string | null;
  name?: string | null;
}

export interface TravelerProfileContext {
  travelerType?: 'solo' | 'family' | 'group' | 'senior' | 'business';
  hasChildren?: boolean;
  accessibilityNeeds?: string[];
  plannedNightTravel?: boolean;
  nationality?: string;
  travelMode?: TravelMode;
}

export interface SourceProvenance {
  sourceName: string;
  sourceUrl: string;
  sourceType:
    | 'official_government_advisory'
    | 'official_tourism_portal'
    | 'consular_archive'
    | 'scam_database'
    | 'government'
    | 'official_tourism'
    | 'other';
  isOfficial: boolean;
  retrievedAt: string;
  publishedAt: string | null;
  updatedAt: string | null;
  httpStatus: number | null;
  isCached: boolean;
  isStale: boolean;
  evidenceExcerpt: string;
  confidence: 'high' | 'medium' | 'low';
}

export interface GovernmentAdvisory {
  sourceCountry: string; // e.g. "US", "IN", "UK", "AU"
  sourceName: string; // e.g. "US Department of State"
  destinationCountry: string;
  advisoryLevel: string; // e.g. "Level 1: Exercise Normal Precautions"
  summary: string;
  detailsUrl: string;
  publishedAt: string | null;
  updatedAt: string | null;
  retrievedAt: string;
  isOfficial: boolean;
  isCached: boolean;
  isStale: boolean;
  httpStatus?: number | null;
  evidence?: string;
  evidenceExcerpt?: string;
  confidence?: 'high' | 'medium' | 'low';
}

export interface ScamReport {
  scamName: string;
  description: string;
  howItOperates: string;
  location: string;
  typicalLocations: string[];
  riskLevel: RiskLevel;
  severity: RiskLevel;
  warningSigns: string[];
  preventionSteps: string[];
  victimActionSteps: string[];
  sourceUrl?: string;
  sourceTitle?: string;
  evidenceExcerpt?: string;
  retrievedAt?: string;
  publishedAt?: string | null;
  updatedAt?: string | null;
  confidence: 'high' | 'medium' | 'low';
  isOfficial: boolean;
  isCached: boolean;
  sources: string[];
}

export interface EmergencyContact {
  type:
    | 'police'
    | 'ambulance'
    | 'fire'
    | 'tourist_police'
    | 'tourist_assistance'
    | 'embassy'
    | 'hospital'
    | 'helpline';
  name: string;
  number: string;
  country?: string;
  coverageScope?: string;
  operatingHours?: string | null;
  languages?: string[];
  isOfficial: boolean;
  verifiedAt: string;
  sourceUrl?: string;
  notes?: string;
  address?: string;
}

export interface AreaRiskAssessment {
  areaName: string;
  city: string;
  country: string;
  riskLevel: RiskLevel;
  knownHazards: string[];
  timeSpecificRisks: string[];
  emergencyInfrastructureNearby: boolean;
  publicTransitSafety: string;
  sources: string[];
  sourceUrl?: string;
  evidence?: string;
  evidenceExcerpt?: string;
  geographicScope?: string;
  retrievedAt?: string;
  publishedAt?: string | null;
  confidence?: RiskConfidence;
  isOfficial?: boolean;
}

export interface LevelRiskAssessment {
  level: RiskLevel;
  explanation: string;
  confidence: RiskConfidence;
  confidenceReasons: string[];
  evidenceSources: string[];
}

export interface RiskBreakdown {
  countryRisk: LevelRiskAssessment;
  cityRisk: LevelRiskAssessment | null;
  neighborhoodRisk: LevelRiskAssessment | null;
  subAreaRisk: LevelRiskAssessment | null;
}

export interface ProviderExecutionStatus {
  providerId: string;
  providerName: string;
  status: 'live' | 'cached' | 'stale' | 'unavailable' | 'not_applicable';
  httpStatus?: number | null;
  sourceUrl?: string;
  lastUpdated?: string | null;
  retrievedAt: string;
  reason?: string;
}

export interface SafetyMonitoringTarget {
  destination: string;
  relevantRiskCategories: string[];
  advisorySource: string;
  lastCheckedAt: string;
  advisoryValidity: string;
  severityChanged: boolean;
  monitoringStatus: 'active' | 'paused' | 'stopped';
}
