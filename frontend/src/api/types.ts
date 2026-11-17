export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  age: number;
}

/** POST /v1/auth/signup and /v1/auth/login */
export interface AuthResponse {
  accessToken: string;
  user: AuthUser;
  onboardingComplete: boolean;
}

export interface SignupBody {
  name: string;
  age: number;
  email: string;
  phone: string;
  password: string;
}

export interface LoginBody {
  email: string;
  password: string;
}

/** GET /v1/me */
export interface Me {
  id: string;
  name: string;
  phone: string;
  locale: string;
  email: string | null;
  age: number | null;
  homeCity: HomeCity | null;
  onboardingComplete: boolean;
}

/** The resolved home city (GET /v1/me, /v1/me/preferences). Older saves have only name, lat, lng. */
export interface HomeCity {
  name: string;
  lat: number;
  lng: number;
  city?: string;
  label?: string;
  resolvedFrom?: ResolvedFrom;
}

export interface AgentAccepted {
  executionId: string;
  tripId: string;
  status: string;
}

export type ExecutionStatus = 'queued' | 'running' | 'awaiting_input' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled' | 'timeout';

export interface ExecutionUpdate {
  executionId: string;
  tripId: string;
  status: ExecutionStatus;
  step?: string;
  message?: string;
  agent?: string;
  question?: string;
}

/** GET /v1/agent/executions/:id */
export interface ExecutionView {
  executionId: string;
  tripId: string | null;
  status: ExecutionStatus;
  question: string | null;
  steps: { label: string; agent?: string }[];
  errorMessage: string | null;
}

export interface JourneyUpdated {
  tripId: string;
  version: number;
  reason: string;
  changedFromStageId?: string;
}

/** POST /v1/voice/transcribe */
export interface Transcript {
  text: string;
  language: string | null;
  durationMs: number | null;
  confidence: number | null;
}

export interface MapPoint {
  name: string;
  lat: number;
  lng: number;
}

export type StageStatus = 'planned' | 'on_board' | 'done' | 'took_other';

export interface StageExtra {
  id: string;
  kind: 'break' | 'detour' | 'wait';
  title: string;
  place?: MapPoint;
  startAt?: string;
  durationMin: number;
  amount: number | null;
  valueState: 'estimate' | 'unknown';
}

export interface StageEvent {
  label: string;
  at: string;
  place: MapPoint;
  kind?: 'fixed' | 'sightseeing';
}

/** One stage of GET /v1/trips/:id/journey. Amounts are whole rupees. */
export interface JourneyStage {
  id: string;
  order: number;
  kind: 'event' | 'transport' | 'commute' | 'stay';
  title: string;
  subtitle: string;
  from?: MapPoint;
  to?: MapPoint;
  startAt: string;
  endAt: string;
  durationMin: number;
  mode?: 'train' | 'flight' | 'bus' | 'cab' | 'auto' | 'metro' | 'walk' | 'own';
  amount: number | null;
  valueState: 'quote' | 'estimate' | 'unknown';
  locked: boolean;
  extras?: StageExtra[];
  handoffUrl?: string;
  event?: StageEvent;
  status?: StageStatus;
  /** Set false by the backend when no other option exists for this stage. */
  alternativesAvailable?: boolean;
  /** The traveller gets to this point on their own; Tavira plans no ride (plan-fixes). */
  ownWay?: boolean;
}

/** GET /v1/trips/:id/journey */
export interface Journey {
  tripId: string;
  version: number;
  title: string;
  travellers: number;
  currency: 'INR';
  totals: {
    perPerson: number | null;
    group: number | null;
    headline: 'group' | 'person';
    travelMin: number;
    startAt: string;
    endAt: string;
  };
  stages: JourneyStage[];
  warnings: string[];
  /** Days with nothing planned (YYYY-MM-DD, or objects with a date), when the backend sends them. */
  freeDays?: (string | { date: string })[];
}

/** GET /v1/trips/:id/journey/versions */
export interface JourneyVersion {
  version: number;
  reason: 'plan' | 'alternative' | 'remove' | 'undo' | 'auto_heal';
  changedFromStageId: string | null;
  healSummary: string | null;
  createdAt: string;
}

export type BookingStatus = 'handoff' | 'confirmed' | 'failed' | 'cancelled';

/** A traveller's view of a booking. */
export interface BookingView {
  id: string;
  stageId: string | null;
  legId: string;
  journeyVersion: number | null;
  kind: 'train' | 'flight' | 'stay';
  title: string;
  provider: string;
  status: BookingStatus;
  handoffUrl: string | null;
  reference: string | null;
  amount: number | null;
}

/** A circle member's view of a booking: no amounts, references or links. */
export interface CircleBooking {
  stageId: string | null;
  kind: 'train' | 'flight' | 'stay';
  title: string;
  status: BookingStatus;
  reference?: string | null;
}

export interface ResolvedFrom {
  input: string;
  city: string;
  reason: 'region_hub' | 'city' | 'region_town';
}

export interface TransportOption {
  id: string;
  mode: 'train' | 'flight' | 'bus';
  name: string;
  travelClass: string;
  amount: number;
  depart: string;
  arrive: string;
  departAt: string;
  arriveAt: string;
  duration: string;
  durationMin: number;
  from: string;
  tag: string;
  tone: 'ok' | 'wait' | 'risk';
  note: string;
  valueState: 'quote' | 'estimate';
}

/** GET /v1/trips/:id/journey/stages/:stageId/options */
export interface StageOptions {
  stageId: string;
  mode: 'train' | 'flight' | 'bus';
  date: string;
  title: string;
  subtitle: string;
  note?: string;
  filters: string[];
  cards: TransportOption[];
  resolvedFrom?: { from?: ResolvedFrom; to?: ResolvedFrom };
}

export interface StatusResult {
  tripId: string;
  stageId: string;
  status: StageStatus;
  version: number;
  updatedAt: string;
}

export interface DisruptionResult {
  duplicate: boolean;
  waiting?: boolean;
  signal: { id: string; stageId: string; kind: string; minutes: number | null; outcome: string | null; message: string | null; executionId: string | null } | null;
}

export interface JourneyHealed {
  tripId: string;
  version: number;
  healSummary: string;
}

export interface JourneyAlert {
  tripId: string;
  kind: 'delay_minor' | 'healed' | 'heal_failed';
  message: string;
  stageId: string | null;
  version: number;
}

export interface StageStatusUpdated {
  tripId: string;
  stageId: string;
  status: StageStatus;
}

export interface BookingUpdated {
  bookingId: string;
  tripId: string;
  stageId: string | null;
  legId: string;
  status: BookingStatus;
  reference?: string | null;
}

export type Season = 'winter' | 'summer' | 'monsoon' | 'post_monsoon';
export type CommunityGroup = 'solo' | 'pair' | 'family' | 'group';

export interface ItineraryLeg {
  kind: 'road' | 'train' | 'flight' | 'stay';
  title: string;
  subtitle: string;
  amount: number | null;
  from?: MapPoint;
  to?: MapPoint;
}

export interface CommunityTripSummary {
  id: string;
  version: number;
  status: 'draft' | 'published' | 'unlisted' | 'removed';
  title: string;
  origin: string;
  destination: string;
  durationDays: number;
  season: Season;
  travelStyle: string[];
  group: CommunityGroup;
  transportModes: string[];
  interests: string[];
  costs: { planned: number; actual: number | null; label: 'planned' | 'actual' };
  experience: 'travelled' | 'planned' | null;
  authorDisplay: string | null;
  publishedAt: string | null;
  followers: number;
  clones: number;
  isAuthor: boolean;
}

export interface CommunityTripDetail extends CommunityTripSummary {
  accessibility: string | null;
  itinerary: ItineraryLeg[];
  tips: string[];
  heldForReview?: boolean;
}

export interface CommunitySearchQuery {
  destination?: string;
  maxDays?: number;
  maxBudget?: number;
  transport?: 'road' | 'train' | 'flight';
  group?: CommunityGroup;
  season?: Season;
  q?: string;
  cursor?: string;
}

export interface CommunityPatch {
  title?: string;
  tips?: string[];
  interests?: string[];
  accessibility?: string | null;
}

export interface CloneBody {
  startDate: string;
  travellers: number;
  budgetPerPerson?: number | null;
  origin: string;
}

/** GET /v1/trips/:id/offline-bundle (the fields the app reads). */
export interface OfflineBundle {
  version: number;
  journey: Journey | null;
  bookings: (BookingView | CircleBooking)[];
  bookingsByStage: Record<string, BookingView | CircleBooking>;
  generatedAt: string;
}

/** GET/PUT /v1/trips/:id/location-sharing. Only the latest point, never a history. */
export interface SharedPoint {
  lat: number;
  lng: number;
  accuracyM: number;
  capturedAt: string;
}

export type LocationSharingView =
  | { enabled: false }
  | { enabled: true; userId: string; point: SharedPoint | null; updatedAt: string | null };

/** `location.updated` on the trip room with source 'sharing'. */
export type SharingEvent =
  | { tripId: string; userId: string; source: 'sharing'; enabled: false }
  | ({ tripId: string; userId: string; source: 'sharing'; enabled: true } & SharedPoint);
