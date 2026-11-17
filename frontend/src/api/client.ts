import type { PresenceView } from '../store/presence';
import { FileSystemUploadType, uploadAsync } from 'expo-file-system/legacy';
import { clearToken, loadToken, saveToken } from './session';
import type { BackendPreferences, PreferencesPatch } from '../lib/preferences';
import type {
  AgentAccepted,
  AuthResponse,
  BookingView,
  CircleBooking,
  CloneBody,
  CommunityPatch,
  CommunitySearchQuery,
  CommunityTripDetail,
  CommunityTripSummary,
  DisruptionResult,
  ExecutionView,
  Journey,
  JourneyVersion,
  LoginBody,
  Me,
  OfflineBundle,
  LocationSharingView,
  SharedPoint,
  SignupBody,
  StageOptions,
  StageStatus,
  StatusResult,
  Transcript,
} from './types';

export const baseUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '');

export const hasBackend = Boolean(baseUrl);

let accessToken: string | null = null;
let tokenLoaded = false;
let onSignedOut: (() => void) | null = null;

export const getAccessToken = () => accessToken;

/** Called once by the onboarding store so a rejected or missing token signs the user out. */
export const setSignedOutHandler = (handler: () => void) => {
  onSignedOut = handler;
};

export async function setSession(token: string): Promise<void> {
  accessToken = token;
  tokenLoaded = true;
  await saveToken(token);
}

export async function clearSession(): Promise<void> {
  accessToken = null;
  tokenLoaded = true;
  await clearToken();
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status?: number,
    public details?: unknown,
    public retryAfterSec?: number,
    public causeMessage?: string,
  ) {
    super(message);
  }
}

const networkError = (e: unknown) =>
  new ApiError('NETWORK', 'Can’t reach the Tavira server. Check the Wi-Fi and try again.', undefined, undefined, undefined, e instanceof Error ? `${e.name}: ${e.message}` : String(e));

interface SuccessEnvelope<T> {
  requestId: string;
  status: 'success';
  data: T;
  warnings?: string[];
}

interface FailedEnvelope {
  requestId: string;
  status: 'failed';
  code: string;
  message: string;
  details?: unknown;
}

type Envelope<T> = SuccessEnvelope<T> | FailedEnvelope;

const isEnvelope = (body: unknown): body is Envelope<unknown> =>
  typeof body === 'object' && body !== null && 'status' in body;

async function raw<T>(path: string, init: RequestInit, auth: boolean): Promise<T> {
  if (!baseUrl) throw new ApiError('NO_BACKEND', 'EXPO_PUBLIC_API_URL is not set');
  const res = await fetch(`${baseUrl}/v1${path}`, {
    ...init,
    headers: {
      // Fastify rejects an empty body sent as JSON, so bodiless calls (e.g. POST /me/onboarding/complete) send no content type.
      ...(typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
      ...(auth && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...init.headers,
    },
  }).catch((e: unknown) => {
    throw networkError(e);
  });
  const body: unknown = await res.json().catch(() => null);
  return unwrap<T>(res.status, body, res.statusText, Number(res.headers.get('retry-after')) || undefined);
}

function unwrap<T>(status: number, body: unknown, statusText: string, retryAfter?: number): T {
  const ok = status >= 200 && status < 300;
  if (isEnvelope(body) && body.status === 'failed') {
    throw new ApiError(body.code ?? `HTTP_${status}`, body.message ?? statusText, status, body.details, retryAfter);
  }
  if (!ok) throw new ApiError(`HTTP_${status}`, statusText || 'Request failed', status, undefined, retryAfter);
  if (!isEnvelope(body) || body.status !== 'success') throw new ApiError('BAD_RESPONSE', 'Unexpected response from server', status);
  return body.data as T;
}

/** The signed-in user's token, from memory or the secure store. Throws UNAUTHENTICATED when signed out. */
export async function ensureSession(): Promise<string> {
  if (!accessToken && !tokenLoaded) {
    accessToken = await loadToken();
    tokenLoaded = true;
  }
  if (!accessToken) throw new ApiError('UNAUTHENTICATED', 'Please sign in again.', 401);
  return accessToken;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  await ensureSession();
  return signedIn(() => raw<T>(path, init, true));
}

async function signedIn<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      await clearSession();
      onSignedOut?.();
    }
    throw e;
  }
}

const post = <T>(path: string, payload: unknown, idempotencyKey?: string) =>
  request<T>(path, {
    method: 'POST',
    body: payload === undefined ? undefined : JSON.stringify(payload),
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });

/** GET /v1/trips */
export interface TripListItem {
  id: string;
  slug: string | null;
  title: string;
  startDate: string;
  status: string;
  role: 'traveller' | 'circle';
  /** Only the owner can delete; others can leave. */
  isOwner?: boolean;
  /** False for a draft that never got a journey. */
  hasJourney?: boolean;
  destination?: string | null;
  /** Set when the trip is finished (status 'completed'). */
  completedAt?: string | null;
  /** Owner's display name, only on trips you follow (role 'circle'). */
  ownerName?: string | null;
}

export interface TravelDestination {
  name: string;
  lat: number;
  lng: number;
}

/** POST/DELETE /v1/trips/:id/complete */
export interface CompletionView {
  tripId: string;
  status: string;
  completedAt: string | null;
  undoUntil: string | null;
  destinations: TravelDestination[];
}

/** GET /v1/me/travel-map */
export interface TravelMapTrip {
  tripId: string;
  title: string;
  completedAt: string;
  destinations: TravelDestination[];
}

/** GET /v1/trips/:id (the fields the app reads) */
export interface TripDetail {
  id: string;
  slug: string | null;
  title: string;
  status: string;
  isOwner: boolean;
  completedAt: string | null;
  completedDestinations: TravelDestination[];
  destinations: { city: string; label: string }[];
  /** Owner only. */
  deletion?: { bookingsWithPnr: number; communityPublished: boolean };
}

export interface DeleteView {
  tripId: string;
  deletedAt: string;
  restoreUntil: string;
  unpublished: boolean;
}

/** A circle member as a traveller sees it (and as members see their own entry). */
export interface CircleMember {
  id: string;
  tripId: string;
  userId: string | null;
  name: string;
  phone: string;
  role: 'traveller' | 'family' | 'friend';
  canSeeLocation: boolean;
  inviteStatus: 'invited' | 'accepted' | 'removed';
  acceptedAt: string | null;
  /** In GET /v1/trips/:id/circle: only on 'invited' members, and only when the viewer is a traveller. */
  inviteCode?: string;
}

/** POST /v1/trips/:id/circle: the member plus its 8-character code. */
export interface CircleInvite extends CircleMember {
  inviteCode: string;
}

export interface InviteBody {
  name: string;
  phone: string;
  role: 'traveller' | 'family' | 'friend';
  canSeeLocation: boolean;
}

/** GET /v1/trips/:id/circle. Circle members get only { name, role } for other members. */
export interface CircleView {
  members: (CircleMember | { name: string; role: CircleMember['role'] })[];
  /** `presence` is whether the traveller's app is connected (see EVENTS.md Presence). */
  travellers: { userId: string; name: string; phone: string; presence?: PresenceView }[];
}

export type ConsentPurpose = 'location_tracking' | 'family_sharing' | 'sms_alerts';

/** GET /v1/consents (one per purpose) and PUT /v1/consents/:purpose */
export interface ConsentView {
  purpose: string;
  granted: boolean;
  scope: string | null;
  grantedAt: string | null;
  revokedAt: string | null;
  policyVersion: string | null;
}

/** One GPS reading for POST /v1/trips/:id/locations/batch */
export interface LocationPointInput {
  clientPointId: string;
  lat: number;
  lng: number;
  accuracyM: number;
  speed?: number | null;
  heading?: number | null;
  capturedAt: string;
}

export interface LocationAck {
  accepted: string[];
  duplicates: string[];
  rejected: { id: string; index: number; reason: 'invalid' | 'too_old' | 'in_future' }[];
}

export interface PointView {
  lat: number;
  lng: number;
  accuracyM: number;
  capturedAt: string;
  receivedAt?: string;
}

/** GET /v1/trips/:id/locations/last: one entry per traveller. */
export type LastLocationEntry =
  | { userId: string; name: string; shared: true; point: PointView | null; ageSec: number | null; stale: boolean; presence?: PresenceView }
  | { userId: string; name: string; shared: false; reason: 'not_shared' | 'not_allowed'; presence?: PresenceView };

export interface Trail {
  userId: string;
  from: string;
  to: string;
  total: number;
  points: PointView[];
}

export type CheckInKind = 'ok' | 'delayed' | 'need_help' | 'sos';

export interface CheckInInput {
  clientId: string;
  kind: CheckInKind;
  capturedAt: string;
  lat?: number;
  lng?: number;
  note?: string;
}

export interface CheckInView {
  id: string;
  tripId: string;
  userId: string;
  clientId: string;
  kind: CheckInKind;
  note: string | null;
  lat: number | null;
  lng: number | null;
  hasLocation: boolean;
  capturedAt: string;
  receivedAt: string;
  via: string;
  seenBy: { userId: string; name: string; seenAt: string }[];
}

/** GET/PATCH /v1/me/preferences */
export interface PreferencesView {
  preferences: BackendPreferences;
  onboardingComplete: boolean;
}

const del = <T>(path: string) => request<T>(path, { method: 'DELETE' });

const trip = (tripId: string) => `/trips/${encodeURIComponent(tripId)}`;
const stage = (tripId: string, stageId: string) => `${trip(tripId)}/journey/stages/${encodeURIComponent(stageId)}`;
const community = (cid: string) => `/community/${encodeURIComponent(cid)}`;

const queryString = (q: object) => {
  const parts = Object.entries(q)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `?${parts.join('&')}` : '';
};

const headerValue = (headers: Record<string, string>, name: string) =>
  Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];

async function uploadFile<T>(path: string, uri: string, fieldName: string, mimeType: string): Promise<T> {
  if (!baseUrl) throw new ApiError('NO_BACKEND', 'EXPO_PUBLIC_API_URL is not set');
  const token = await ensureSession();
  const fileUri = uri.startsWith('file://') ? uri : `file://${uri}`;
  return signedIn(async () => {
    const res = await uploadAsync(`${baseUrl}/v1${path}`, fileUri, {
      httpMethod: 'POST',
      uploadType: FileSystemUploadType.MULTIPART,
      fieldName,
      mimeType,
      headers: { Authorization: `Bearer ${token}` },
    }).catch((e: unknown) => {
      throw networkError(e);
    });
    let body: unknown = null;
    try {
      body = JSON.parse(res.body);
    } catch {
      body = null;
    }
    return unwrap<T>(res.status, body, '', Number(headerValue(res.headers, 'retry-after')) || undefined);
  });
}

const publicPost = <T>(path: string, payload: unknown) => raw<T>(path, { method: 'POST', body: JSON.stringify(payload) }, false);

export const api = {
  signup: (body: SignupBody) => publicPost<AuthResponse>('/auth/signup', body),
  login: (body: LoginBody) => publicPost<AuthResponse>('/auth/login', body),
  me: () => request<Me>('/me'),
  listTrips: () => request<TripListItem[]>('/trips'),
  getTrip: (tripId: string) => request<TripDetail>(trip(tripId)),
  completeTrip: (tripId: string) => request<CompletionView>(`${trip(tripId)}/complete`, { method: 'POST' }),
  undoCompleteTrip: (tripId: string) => request<CompletionView>(`${trip(tripId)}/complete`, { method: 'DELETE' }),
  travelMap: () => request<TravelMapTrip[]>('/me/travel-map'),
  deleteTrip: (tripId: string, unpublish = false) => request<DeleteView>(trip(tripId), { method: 'DELETE', body: JSON.stringify(unpublish ? { unpublish: true } : {}) }),
  restoreTrip: (tripId: string) => request<{ tripId: string; restored: boolean }>(`${trip(tripId)}/restore`, { method: 'POST' }),
  leaveTrip: (tripId: string) => request<{ tripId: string; left: true }>(`${trip(tripId)}/leave`, { method: 'POST' }),
  deleteDrafts: () => request<{ deleted: number; tripIds: string[]; skipped: string[] }>('/trips/drafts', { method: 'DELETE' }),
  getCircle: (tripId: string) => request<CircleView>(`/trips/${tripId}/circle`),
  inviteToCircle: (tripId: string, body: InviteBody) => post<CircleInvite>(`/trips/${tripId}/circle`, body),
  joinCircle: (inviteCode: string) => post<CircleMember>('/circle/join', { inviteCode }),
  removeCircleMember: (tripId: string, memberId: string) =>
    request<CircleMember>(`/trips/${tripId}/circle/${memberId}`, { method: 'DELETE' }),
  getConsents: () => request<ConsentView[]>('/consents'),
  putConsent: (purpose: ConsentPurpose, granted: boolean) =>
    request<ConsentView>(`/consents/${purpose}`, { method: 'PUT', body: JSON.stringify({ granted }) }),
  postLocations: (tripId: string, points: LocationPointInput[]) => post<LocationAck>(`/trips/${tripId}/locations/batch`, { points }),
  getSharing: (tripId: string) => request<LocationSharingView>(`${trip(tripId)}/location-sharing`),
  setSharing: (tripId: string, enabled: boolean) =>
    request<LocationSharingView>(`${trip(tripId)}/location-sharing`, { method: 'PUT', body: JSON.stringify({ enabled }) }),
  sharePoint: (tripId: string, point: SharedPoint) => post<LocationSharingView>(`${trip(tripId)}/location-sharing/point`, point),
  lastLocations: (tripId: string) => request<LastLocationEntry[]>(`/trips/${tripId}/locations/last`),
  trail: (tripId: string, userId: string) => request<Trail>(`/trips/${tripId}/locations/trail?userId=${encodeURIComponent(userId)}`),
  listCheckins: (tripId: string) => request<CheckInView[]>(`/trips/${tripId}/checkins`),
  postCheckin: (tripId: string, body: CheckInInput) => post<CheckInView>(`/trips/${tripId}/checkins`, body),
  markCheckinSeen: (tripId: string, checkinId: string) => post<CheckInView>(`/trips/${tripId}/checkins/${checkinId}/seen`, undefined),
  getPreferences: () => request<PreferencesView>('/me/preferences'),
  patchPreferences: (patch: PreferencesPatch) =>
    request<PreferencesView>('/me/preferences', { method: 'PATCH', body: JSON.stringify(patch) }),
  completeOnboarding: () =>
    request<{ onboardingComplete: true; onboardingCompletedAt: string }>('/me/onboarding/complete', { method: 'POST' }),
  sendAgentMessage: (tripId: string | null, message: string) =>
    post<AgentAccepted>('/agent/messages', tripId ? { tripId, message } : { message }),
  getExecution: (executionId: string) => request<ExecutionView>(`/agent/executions/${executionId}`),
  getJourney: (tripId: string) => request<Journey>(`${trip(tripId)}/journey`),
  journeyVersions: (tripId: string) => request<JourneyVersion[]>(`${trip(tripId)}/journey/versions`),
  findAlternative: (tripId: string, stageId: string, hint?: string) =>
    post<{ executionId: string }>(`${stage(tripId, stageId)}/alternative`, hint ? { hint } : {}),
  removeStage: (tripId: string, stageId: string) => del<{ executionId: string }>(stage(tripId, stageId)),
  removeExtra: (tripId: string, stageId: string, extraId: string) =>
    del<Journey>(`${stage(tripId, stageId)}/extras/${encodeURIComponent(extraId)}`),
  undoJourney: (tripId: string) => post<Journey>(`${trip(tripId)}/journey/undo`, undefined),
  setStageStatus: (tripId: string, stageId: string, status: Exclude<StageStatus, 'planned'>) =>
    post<StatusResult>(`${stage(tripId, stageId)}/status`, { status }),
  simulateDelay: (tripId: string, stageId: string, minutes: number) =>
    post<DisruptionResult>(`${trip(tripId)}/journey/simulate-disruption`, { stageId, kind: 'delay', minutes }),
  stageOptions: (tripId: string, stageId: string) => request<StageOptions>(`${stage(tripId, stageId)}/options`),
  bookStage: (tripId: string, stageId: string, idempotencyKey: string) =>
    post<BookingView>(`${stage(tripId, stageId)}/booking`, undefined, idempotencyKey),
  addBookingReference: (tripId: string, stageId: string, reference: string) =>
    post<BookingView>(`${stage(tripId, stageId)}/booking/reference`, { reference }),
  offlineBundle: (tripId: string) => request<OfflineBundle>(`${trip(tripId)}/offline-bundle`),
  listBookings: (tripId: string) => request<(BookingView | CircleBooking)[]>(`${trip(tripId)}/bookings`),
  transcribe: (uri: string) => uploadFile<Transcript>('/voice/transcribe', uri, 'audio', 'audio/m4a'),
  publishDraft: (tripId: string) => post<CommunityTripDetail>(`${trip(tripId)}/publish-draft`, undefined),
  searchCommunity: (q: CommunitySearchQuery) =>
    request<{ results: CommunityTripSummary[]; nextCursor: string | null }>(`/community/search${queryString(q)}`),
  communityTrip: (cid: string) => request<CommunityTripDetail>(community(cid)),
  editCommunityTrip: (cid: string, patch: CommunityPatch) =>
    request<CommunityTripDetail>(community(cid), { method: 'PATCH', body: JSON.stringify(patch) }),
  publishCommunityTrip: (cid: string, showAuthorName: boolean) =>
    post<CommunityTripDetail>(`${community(cid)}/publish`, { showAuthorName }),
  follow: (cid: string) => post<{ following: boolean; followers: number }>(`${community(cid)}/follow`, undefined),
  unfollow: (cid: string) => del<{ following: boolean; followers: number }>(`${community(cid)}/follow`),
  myFollows: () => request<(CommunityTripSummary & { followedAt: string })[]>('/me/follows'),
  cloneCommunityTrip: (cid: string, body: CloneBody, idempotencyKey: string) =>
    post<{ tripId: string; executionId: string }>(`${community(cid)}/clone`, body, idempotencyKey),
};
