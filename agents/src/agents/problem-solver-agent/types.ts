/**
 * Core type definitions for the JOURNEY AI Travel Problem Solver Agent.
 */

export type ProblemCategory =
  | 'flight'
  | 'accommodation'
  | 'baggage'
  | 'transportation'
  | 'documents'
  | 'financial'
  | 'safety'
  | 'general'
  | 'mixed'
  | 'unknown';

export type ProblemSubtype =
  // Flight
  | 'missed_flight'
  | 'flight_cancellation'
  | 'flight_delay'
  | 'denied_boarding'
  | 'overbooking'
  | 'name_mismatch'
  | 'seat_issue'
  | 'missed_connection'
  | 'checkin_failure'
  | 'boarding_pass_unavailable'
  // Accommodation
  | 'hotel_reservation_not_found'
  | 'accommodation_overbooking'
  | 'room_unavailable'
  | 'incorrect_room_category'
  | 'checkin_denied'
  | 'unexpected_charges'
  | 'accommodation_cancellation'
  // Baggage
  | 'lost_baggage'
  | 'delayed_baggage'
  | 'damaged_baggage'
  | 'missing_luggage'
  | 'incorrect_delivery'
  | 'tracking_unavailable'
  // Transportation
  | 'missed_train'
  | 'train_cancellation'
  | 'bus_cancellation'
  | 'metro_interruption'
  | 'taxi_unavailable'
  | 'driver_cancellation'
  | 'wrong_pickup_location'
  | 'vehicle_breakdown'
  // Documents & Immigration
  | 'lost_passport'
  | 'lost_visa'
  | 'damaged_travel_documents'
  | 'visa_uncertainty'
  | 'immigration_questioning'
  | 'missing_travel_docs'
  | 'expired_documents'
  // Financial
  | 'payment_failure'
  | 'duplicate_payment'
  | 'unexpected_hotel_charge'
  | 'refund_pending'
  | 'charged_unconfirmed'
  | 'currency_issue'
  | 'card_blocked'
  // Safety & Medical
  | 'medical_emergency'
  | 'accident'
  | 'theft'
  | 'harassment'
  | 'unsafe_accommodation'
  | 'lost_person'
  | 'natural_disaster'
  | 'urgent_assistance'
  // General
  | 'lost_phone'
  | 'no_internet'
  | 'language_barrier'
  | 'unable_to_locate_accommodation'
  | 'missed_activity'
  | 'docs_inaccessible'
  | 'unexpected_itinerary_change'
  // Other
  | 'general_inquiry'
  | 'unknown_subtype';

export type ProblemUrgency = 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
export type ProblemSeverity = 'minor' | 'moderate' | 'major' | 'critical';

export type ProblemCaseStatus =
  | 'OPEN'
  | 'ANALYZING'
  | 'WAITING_FOR_USER'
  | 'WAITING_FOR_PROVIDER'
  | 'ACTION_REQUIRED'
  | 'IN_PROGRESS'
  | 'RESOLVED'
  | 'CLOSED'
  | 'ESCALATED';

export type ActionConfirmationStatus =
  | 'CONFIRMED'
  | 'EXECUTION_PENDING'
  | 'EXECUTED'
  | 'EXECUTION_FAILED';

export type ResolutionSourceType =
  | 'verified_live_provider'
  | 'cached_provider'
  | 'official_reference'
  | 'ai_recommendation';

export type ProblemEventType =
  | 'CREATED'
  | 'CLASSIFIED'
  | 'SPECIALIST_INVOKED'
  | 'CLARIFICATION_REQUESTED'
  | 'OPTION_SELECTED'
  | 'ACTION_CONFIRMED'
  | 'ACTION_EXECUTED'
  | 'ESCALATED'
  | 'REOPENED'
  | 'RESOLVED'
  | 'CLOSED';

export interface ResolutionOption {
  optionId: string;
  description: string;
  action: string;
  expectedOutcome: string;
  estimatedTime: string;
  estimatedCost?: string | number;
  isEstimatedCost?: boolean;
  risks: string[];
  dependencies: string[];
  sources: string[];
  sourceType?: ResolutionSourceType;
  confidence: number;
  requiresConfirmation: boolean;
  status: 'recommended' | 'available' | 'confirmed' | 'executed' | 'rejected';
}

export interface ProblemUnderstanding {
  category: ProblemCategory;
  subtype: ProblemSubtype;
  description: string;
  affectedSegments: string[];
  userLocation?: string;
  urgency: ProblemUrgency;
  severity: ProblemSeverity;
  severityScore: number;
  userImpact: string;
  requiredInformation: string[];
  isInformationMissing: boolean;
  clarificationQuestions: string[];
  specialistAgents: string[];
  immediateActions: string[];
  potentialResolutions: string[];
  confidence: number;
  evidence: string[];
  legalDisclaimer?: string;
  emergencyNotice?: string;
}

export interface ProblemCaseRecord {
  _id: string; // problemId
  problemId: string;
  userId: string;
  category: ProblemCategory;
  subtype: ProblemSubtype;
  title: string;
  description: string;
  urgency: ProblemUrgency;
  severity: ProblemSeverity;
  status: ProblemCaseStatus;
  userLocation?: string;
  affectedItinerary?: Record<string, unknown>;
  bookingReferences?: string[];
  currentResolutionOptions: ResolutionOption[];
  selectedOptionId?: string;
  executedActions: string[];
  clarificationPending?: boolean;
  clarificationQuestions?: string[];
  specialistOutputs?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  closedAt?: string;
}

export interface ProblemEventRecord {
  _id: string;
  eventId: string;
  problemId: string;
  userId: string;
  eventType: ProblemEventType;
  description: string;
  agent: string;
  metadata: Record<string, unknown>;
  timestamp: string;
}

export interface SpecialistCoordinationResult {
  agentName: string;
  status: 'completed' | 'success' | 'failure' | 'failed' | 'skipped' | 'unavailable';
  data?: Record<string, unknown>;
  summary: string;
  sources: string[];
  executionTimeMs: number;
  error?: string;
}

export interface EscalationResult {
  escalationId: string;
  problemId: string;
  status: 'ESCALATED';
  escalationStatus: 'RECORDED';
  supportIntegrationStatus: 'NOT_INTEGRATED';
  notificationStatus: 'LOGGED_INTERNALLY';
  assignedQueue: string | null;
  queueStatus: 'UNASSIGNED_EVENT_RECORDED';
  emergencyNotice: string;
  timestamp: string;
}

export interface SupportDraftMessage {
  recipientType: 'airline' | 'hotel' | 'insurance' | 'police' | 'embassy' | 'general_support';
  subject: string;
  body: string;
  channel: 'email' | 'chat' | 'in_person_script';
  suggestedAttachments: string[];
}
