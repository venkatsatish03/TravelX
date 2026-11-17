/**
 * Core type definitions for Agent 12 — Personalization Agent.
 * Covers Traveler Profiles, Structured Preferences, Provenance, Feedback, and Integration Context.
 */

export const PreferenceOrigin = {
  USER_DECLARED: 'USER_DECLARED',
  USER_FEEDBACK: 'USER_FEEDBACK',
  OBSERVED_BEHAVIOR: 'OBSERVED_BEHAVIOR',
  SYSTEM_INFERRED: 'SYSTEM_INFERRED',
} as const;

export type PreferenceOrigin = (typeof PreferenceOrigin)[keyof typeof PreferenceOrigin];

export const PreferenceCategory = {
  BUDGET: 'budget',
  ACCOMMODATION: 'accommodation',
  TRANSPORTATION: 'transportation',
  TRAVEL_STYLE: 'travel_style',
  ACTIVITY_INTERESTS: 'activity_interests',
  TRIP_PACE: 'trip_pace',
  DIETARY_ACCESSIBILITY: 'dietary_accessibility',
  OTHER: 'other',
} as const;

export type PreferenceCategory = (typeof PreferenceCategory)[keyof typeof PreferenceCategory];

export const FeedbackAction = {
  RECOMMENDATION_IMPRESSION: 'RECOMMENDATION_IMPRESSION',
  CLICK: 'CLICK',
  SAVE: 'SAVE',
  BOOK: 'BOOK',
  COMPLETE: 'COMPLETE',
  LIKE: 'LIKE',
  DISLIKE: 'DISLIKE',
  SKIP: 'SKIP',
  SELECT: 'SELECT',
  CANCEL: 'CANCEL',
  USER_CORRECTION: 'USER_CORRECTION',
} as const;

export type FeedbackAction = (typeof FeedbackAction)[keyof typeof FeedbackAction];
export type InteractionEventType = FeedbackAction;

export const PreferenceScope = {
  LONG_TERM: 'LONG_TERM',
  CURRENT_TRIP: 'CURRENT_TRIP',
  TEMPORARY: 'TEMPORARY',
  SESSION: 'SESSION',
} as const;

export type PreferenceScope = (typeof PreferenceScope)[keyof typeof PreferenceScope];

export const FeedbackEntityType = {
  DESTINATION: 'destination',
  ACTIVITY: 'activity',
  DINING: 'dining',
  ACCOMMODATION: 'accommodation',
  TRANSPORT: 'transport',
  ITINERARY: 'itinerary',
  OTHER: 'other',
} as const;

export type FeedbackEntityType = (typeof FeedbackEntityType)[keyof typeof FeedbackEntityType];

export interface PreferenceDecayPolicy {
  halfLifeDays: number;
  minimumConfidence: number;
}

export interface StoredPreferenceRecord {
  preferenceId: string;
  userId: string;
  category: PreferenceCategory | string;
  preferenceKey: string;
  preferenceValue: unknown;
  origin: PreferenceOrigin;
  confidenceScore: number; // 0.0 to 1.0
  createdAt: string;
  updatedAt: string;
  lastObservedAt: string;
  decayPolicy?: PreferenceDecayPolicy;
  userConfirmed: boolean;
  isInferred: boolean;
  isSensitive?: boolean;
  scope?: PreferenceScope;
  tripId?: string;
  expiresAt?: string;
  evidenceCount?: number;
  supportingInteractions?: string[];
  explanation?: string;
  previousState?: {
    preferenceValue: unknown;
    confidenceScore: number;
    origin: PreferenceOrigin;
  };
  metadata?: Record<string, unknown>;
}

export interface InteractionEventRecord {
  eventId: string;
  userId: string;
  eventType: FeedbackAction;
  candidateId: string;
  candidateCategory: string;
  timestamp: string;
  associatedDimension?: string;
  sourceAgent?: string;
  tripId?: string;
  sessionId?: string;
  cancellationReason?: string;
  correctionDetails?: {
    preferenceKey: string;
    correctedValue?: unknown;
    reason?: string;
  };
  metadata?: Record<string, unknown>;
}

export interface LearningAuditRecord {
  auditId: string;
  userId: string;
  action: 'INFERRED' | 'CORRECTED' | 'ROLLEDBACK' | 'CONFIDENCE_ADJUSTED' | 'EXPIRED' | 'CONFLICT_DETECTED';
  preferenceKey: string;
  oldValue?: unknown;
  newValue?: unknown;
  oldConfidence?: number;
  newConfidence?: number;
  reason: string;
  evidenceIds?: string[];
  timestamp: string;
}

export interface InferredPreferenceRecord {
  preferenceKey: string;
  inferredValue: unknown;
  category: string;
  provenance: PreferenceOrigin;
  confidence: number;
  evidenceCount: number;
  supportingInteractions: string[];
  createdAt: string;
  updatedAt: string;
  expiresAt?: string;
  explanation: string;
  canRollback: boolean;
}

export interface LearningStatusSummary {
  userId: string;
  totalInteractions: number;
  activeInferencesCount: number;
  temporaryPreferencesCount: number;
  conflictsDetectedCount: number;
  lastLearnedAt?: string;
}

export interface UserConsentRecord {
  optedInAt: string;
  optedOutAt?: string;
  version: string;
  allowBehavioralTracking: boolean;
  allowSensitiveDataStorage: boolean;
}

export interface TravelerProfileRecord {
  userId: string;
  displayName?: string;
  preferredLanguage: string;
  homeCountry?: string;
  defaultCurrency: string;
  preferredUnits: 'metric' | 'imperial';
  travelExperienceLevel?: 'novice' | 'intermediate' | 'experienced' | 'expert';
  personalizationEnabled: boolean;
  completeness: number; // 0 to 100 percentage
  consent: UserConsentRecord;
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackEventRecord {
  feedbackId: string;
  userId: string;
  entityType: FeedbackEntityType | string;
  entityId: string;
  action: FeedbackAction;
  rating?: number; // 1 to 5
  comment?: string;
  context?: Record<string, unknown>;
  sourceAgent?: string;
  tripId?: string;
  timestamp: string;
}

/**
 * Standardized Personalization Context for LangGraph shared state consumption
 * across all 12 agents.
 */
export interface PersonalizationContext {
  userId: string;
  personalizationEnabled: boolean;
  contextVersion?: string;
  generatedAt: string;
  expiresAt?: string;
  dataCompleteness?: number;
  missingContextIndicators?: string[];
  currentTripOverrides?: Record<string, unknown>;
  explicitlyDeclaredLogisticalConstraints?: {
    dietaryRestrictions: string[];
    allergies: string[];
    accessibilityNeeds: string[];
  };
  relevantFeedbackSummary?: {
    positiveCount: number;
    negativeCount: number;
    recentCategories: string[];
  };
  relevantDeclaredPreferences?: Record<string, unknown>;
  relevantLearnedPreferences?: Array<{
    key: string;
    value: unknown;
    confidence: number;
    origin: PreferenceOrigin;
  }>;
  profileSummary: {
    displayName?: string;
    preferredLanguage: string;
    defaultCurrency: string;
    preferredUnits: 'metric' | 'imperial';
    travelExperienceLevel?: string;
    homeCountry?: string;
  };
  budget: {
    min?: number;
    max?: number;
    currency: string;
    flexibility: 'strict' | 'moderate' | 'flexible';
    prioritySpending: string[];
    tier?: string;
  };
  accommodation: {
    preferredTypes: string[];
    preferredClass?: string;
    requiredAmenities: string[];
    locationPreference?: string;
    pricePreference?: string;
  };
  transportation: {
    preferredModes: string[];
    preferredAirlines: string[];
    seatPreference?: string;
    directOnly: boolean;
  };
  travelStyle: string[];
  activityInterests: string[];
  tripPace: 'relaxed' | 'balanced' | 'packed';
  dietaryAndAccessibility: {
    dietaryRestrictions: string[];
    allergies: string[];
    accessibilityNeeds: string[];
    isSensitive: boolean;
  };
  otherPreferences: Record<string, unknown>;
  declaredPreferencesCount: number;
  inferredPreferencesCount: number;
  confidenceLevel: 'high' | 'moderate' | 'low' | 'none';
  provenanceSummary: Record<string, { origin: PreferenceOrigin; confidence: number }>;
}
