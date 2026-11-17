/**
 * Application constants and enumerations for Tavira — Intelligent Travel Companion & Planner in TypeScript.
 */

export const AgentName = {
  TRIP_PLANNER: 'trip_planner_agent',
  DESTINATION: 'destination_agent',
  BOOKING: 'booking_agent',
  ITINERARY: 'itinerary_agent',
  BUDGET: 'budget_agent',
  LOCAL_DISCOVERY: 'local_discovery_agent',
  TRAVEL_COMPANION: 'travel_companion_agent',
  SAFETY: 'safety_agent',
  TRANSLATOR: 'translator_agent',
  DISRUPTION: 'disruption_agent',
  PROBLEM_SOLVER: 'problem_solver_agent',
  PERSONALIZATION: 'personalization_agent',
  VOICE: 'voice_agent',
} as const;

export type AgentName = (typeof AgentName)[keyof typeof AgentName];

export const AgentExecutionStatus = {
  SUCCESS: 'success',
  FAILURE: 'failure',
  IN_PROGRESS: 'in_progress',
  NOT_IMPLEMENTED: 'not_implemented',
  REQUIRES_ACTION: 'requires_action',
  SKIPPED: 'skipped',
} as const;

export type AgentExecutionStatus = (typeof AgentExecutionStatus)[keyof typeof AgentExecutionStatus];

export const TravelIntent = {
  TRIP_PLANNING: 'trip_planning',
  DESTINATION_DISCOVERY: 'destination_discovery',
  BOOKING_RESERVATION: 'booking_reservation',
  ITINERARY_MANAGEMENT: 'itinerary_management',
  BUDGET_EXPENSE: 'budget_expense',
  LOCAL_DISCOVERY: 'local_discovery',
  LOCAL_GUIDE: 'local_guide',
  SAFETY_INQUIRY: 'safety_inquiry',
  TRANSLATION: 'translation',
  FLIGHT_DISRUPTION: 'flight_disruption',
  HOTEL_DISRUPTION: 'hotel_disruption',
  TRANSPORT_DISRUPTION: 'transport_disruption',
  PROBLEM_SOLVING: 'problem_solving',
  LOST_PASSPORT: 'lost_passport',
  LOST_LUGGAGE: 'lost_luggage',
  EMERGENCY_ASSISTANCE: 'emergency_assistance',
  PERSONALIZED_RECOMMENDATION: 'personalized_recommendation',
  PREFERENCE_UPDATE: 'preference_update',
  VOICE_SESSION: 'voice_session',
  COMPLEX_TRAVEL_DISRUPTION: 'complex_travel_disruption',
  AMBIGUOUS: 'ambiguous',
  UNSUPPORTED: 'unsupported',
} as const;

export type TravelIntent = (typeof TravelIntent)[keyof typeof TravelIntent];

export const ExecutionMode = {
  SINGLE: 'single',
  MULTI: 'multi',
  UNSUPPORTED: 'unsupported',
  AMBIGUOUS: 'ambiguous',
} as const;

export type ExecutionMode = (typeof ExecutionMode)[keyof typeof ExecutionMode];

export const DEFAULT_TIMEOUT_MS = 30000;
export const DEFAULT_AGENT_TIMEOUT_MS = 30000;
export const MAX_CONVERSATION_HISTORY = 50;
export const DEFAULT_RECURSION_LIMIT = 25;
export const API_V1_PREFIX = '/api/v1';
