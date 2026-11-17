# Tavira backend · Shared contracts

Both build docs depend on these four files. Whoever starts first commits them to `main` exactly as written. The other person pulls before writing code against them. Identical content means no merge conflict.

Paths are relative to `backend/`.

## 1. `src/shared/contracts/plan.ts` (deprecated)

**Deprecated.** The one-journey model in section 8 replaces the three plans. `GET /v1/trips/:id/plans` and `POST /v1/trips/:id/plans/:planId/select` are gone. Approvals, bookings, sync and community drafts still read the last saved `TripPlans` until they move to the journey. `MapPoint` now lives in `journey.ts`, and `plan.ts` re-exports it.

This is the shape the mobile app already renders (`tavira-app/src/types.ts`). Money is integer rupees (₹1,675 = 1675).

```ts
import { z } from 'zod';
import { MapPoint } from './journey.js';

/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export const StateLabel = z.enum(['Estimate', 'Quote', 'Optional', 'Confirmed', 'Not booked', 'Pay at gate']);
/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export type StateLabel = z.infer<typeof StateLabel>;

/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export const LegOption = z.object({
  label: z.string(),
  amount: z.number().int().nonnegative(),
});
/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export type LegOption = z.infer<typeof LegOption>;

export { MapPoint } from './journey.js';

/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export const Leg = z.object({
  id: z.string(),
  kind: z.enum(['road', 'train', 'flight', 'stay']),
  title: z.string(),
  subtitle: z.string(),
  state: StateLabel,
  amount: z.number().int().nonnegative().nullable().optional(),
  options: z.array(LegOption).min(1).optional(),
  change: z.object({ label: z.string(), picker: z.enum(['train', 'flight', 'bus']).optional() }).optional(),
  handoffUrl: z.string().url().nullable().optional(),
  from: MapPoint.optional(),
  to: MapPoint.optional(),
});
/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export type Leg = z.infer<typeof Leg>;

/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export const CostLine = z.object({
  label: z.string(),
  tag: z.string().optional(),
  amount: z.number().int().nullable(),
  note: z.string().optional(),
});
/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export type CostLine = z.infer<typeof CostLine>;

/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export const Plan = z.object({
  id: z.string(),
  tab: z.enum(['recommended', 'budget', 'comfort']),
  tabLabel: z.string(),
  badge: z.string(),
  badgeTone: z.enum(['ink', 'green', 'coral']),
  title: z.string(),
  subtitle: z.string(),
  total: z.number().int().nonnegative(),
  stats: z.array(z.object({ value: z.string(), label: z.string() })).length(3),
  costs: z.array(CostLine).min(1),
  why: z.string(),
  legs: z.array(Leg).min(1),
});
/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export type Plan = z.infer<typeof Plan>;

/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export const TripPlans = z.object({
  tripId: z.string(),
  title: z.string(),
  subtitle: z.string(),
  perLabel: z.string(),
  travellers: z.number().int().positive(),
  backup: z.object({ title: z.string(), subtitle: z.string() }),
  ctaNote: z.string(),
  plans: z.array(Plan).length(3),
});
/** @deprecated The one-journey model in journey.ts replaces the three plans. */
export type TripPlans = z.infer<typeof TripPlans>;
```

Rules:
- `tripId` in `TripPlans` is the trip **slug** (`chennai`, `araku`), because that is what the app sends.
- `plans` is always ordered `[recommended, budget, comfort]`.
- `plan.total` equals the sum of the non-null `costs[].amount`.
- For a leg with `options`, `options[0]` is the default, and the plan total already includes it.

## 2. `src/shared/contracts/tools.ts`

These are the tools the AI service can call through `/internal/tools/:name`. The `search_transport` output is the same shape as the app's picker screens.

```ts
import { z } from 'zod';
import { CommunityTripDetail } from './community.js';
import { MapPoint } from './journey.js';
import { Preferences } from './preferences.js';

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const IsoTime = z.string().datetime({ offset: true });

export const PlaceInput = z.union([z.string().trim().min(2).max(200), MapPoint]);
export type PlaceInput = z.infer<typeof PlaceInput>;

export const COMMUTE_MODES = ['cab', 'auto', 'metro', 'walk'] as const;
export const CommuteMode = z.enum(COMMUTE_MODES);
export type CommuteMode = z.infer<typeof CommuteMode>;

export const TransportOption = z.object({
  id: z.string(),
  mode: z.enum(['train', 'flight', 'bus']),
  name: z.string(),
  travelClass: z.string(),
  amount: z.number().int().nonnegative(),
  depart: z.string(),
  arrive: z.string(),
  departAt: IsoTime,
  arriveAt: IsoTime,
  duration: z.string(),
  durationMin: z.number().int().positive(),
  from: z.string(),
  tag: z.string(),
  tone: z.enum(['ok', 'wait', 'risk']),
  note: z.string(),
  valueState: z.enum(['quote', 'estimate']),
  retrievedAt: z.string(),
  fareComputedAt: z.string().optional(),
  fromPoint: MapPoint.optional(),
  toPoint: MapPoint.optional(),
});
export type TransportOption = z.infer<typeof TransportOption>;

export const TransportSearchResult = z.object({
  title: z.string(),
  subtitle: z.string(),
  note: z.string().optional(),
  filters: z.array(z.string()),
  cards: z.array(TransportOption),
});
export type TransportSearchResult = z.infer<typeof TransportSearchResult>;

export const StayResult = z.object({
  id: z.string(),
  name: z.string(),
  subtitle: z.string(),
  amount: z.number().int().nonnegative(),
  nights: z.number().int().positive(),
  totalAmount: z.number().int().nonnegative(),
  valueState: z.enum(['quote', 'estimate']),
  handoffUrl: z.string().url().nullable().optional(),
  lat: MapPoint.shape.lat.optional(),
  lng: MapPoint.shape.lng.optional(),
});
export type StayResult = z.infer<typeof StayResult>;

export const CommuteEstimate = z.object({
  fromPoint: MapPoint,
  toPoint: MapPoint,
  km: z.number().nonnegative(),
  minutes: z.number().int().nonnegative(),
  amount: z.number().int().nonnegative().nullable(),
  valueState: z.literal('estimate'),
  note: z.string().optional(),
});
export type CommuteEstimate = z.infer<typeof CommuteEstimate>;

export const BookingStatus = z.object({
  id: z.string(),
  legId: z.string(),
  kind: z.enum(['train', 'flight', 'stay']),
  provider: z.string(),
  status: z.enum(['handoff', 'confirmed', 'failed', 'cancelled']),
  handoffUrl: z.string().nullable(),
  reference: z.string().nullable(),
  amount: z.number().int().nonnegative(),
});
export type BookingStatus = z.infer<typeof BookingStatus>;

export const TripSummaryTool = z.object({
  id: z.string(),
  slug: z.string().nullable(),
  title: z.string(),
  kind: z.enum(['time_critical', 'leisure']),
  purpose: z.string(),
  status: z.string(),
  origin: z.object({ label: z.string(), city: z.string() }),
  destination: z.object({ label: z.string(), city: z.string() }).nullable(),
  originPoint: MapPoint.optional(),
  destinationPoint: MapPoint.optional(),
  startDate: z.string(),
  endDate: z.string(),
  deadline: z.string().nullable(),
  travellers: z.number().int().positive(),
  budgetPerPerson: z.number().int().nonnegative().nullable(),
  selectedPlanId: z.string().nullable(),
});
export type TripSummaryTool = z.infer<typeof TripSummaryTool>;

export const CircleSummaryEntry = z.object({ name: z.string(), role: z.enum(['traveller', 'family', 'friend']) });
export type CircleSummaryEntry = z.infer<typeof CircleSummaryEntry>;

export const BookingSummary = z.object({
  id: z.string(),
  legId: z.string(),
  kind: z.enum(['train', 'flight', 'stay']),
  title: z.string(),
  status: z.enum(['handoff', 'confirmed', 'failed', 'cancelled']),
  provider: z.string(),
  amount: z.number().int().nonnegative(),
});
export type BookingSummary = z.infer<typeof BookingSummary>;

export const LastLocationPoint = z.object({
  lat: z.number(),
  lng: z.number(),
  accuracyM: z.number(),
  capturedAt: z.string(),
});

export const LastLocationEntry = z.discriminatedUnion('shared', [
  z.object({ userId: z.string(), name: z.string(), shared: z.literal(true), point: LastLocationPoint.nullable(), ageSec: z.number().int().nonnegative().nullable(), stale: z.boolean() }),
  z.object({ userId: z.string(), name: z.string(), shared: z.literal(false), reason: z.enum(['not_shared', 'not_allowed']) }),
]);
export type LastLocationEntry = z.infer<typeof LastLocationEntry>;

export const readOnlyToolSchemas = {
  get_trip: {
    input: z.object({ tripId: z.string() }),
    output: z.object({ trip: TripSummaryTool, circle: z.array(CircleSummaryEntry) }),
  },
  get_bookings: {
    input: z.object({ tripId: z.string() }),
    output: z.object({ bookings: z.array(BookingSummary) }),
  },
  get_last_locations: {
    input: z.object({ tripId: z.string() }),
    output: z.object({ locations: z.array(LastLocationEntry) }),
  },
  get_community_trip: {
    input: z.object({ tripId: z.string(), communityTripId: z.string() }),
    output: z.object({ communityTrip: CommunityTripDetail }),
  },
  get_traveller_preferences: {
    input: z.object({ tripId: z.string() }),
    output: z.object({ preferences: Preferences, travellerAge: z.number().int().nullable(), onboardingComplete: z.boolean() }),
  },
} as const;

export const toolSchemas = {
  search_transport: {
    input: z
      .object({
        tripId: z.string(),
        from: PlaceInput,
        to: PlaceInput,
        date: IsoDate,
        mode: z.enum(['train', 'flight', 'bus']),
        departAfter: IsoTime.optional(),
        arriveBy: IsoTime.optional(),
        travelClass: z.string().optional(),
      })
      .refine((v) => !v.departAfter || !v.arriveBy || Date.parse(v.departAfter) < Date.parse(v.arriveBy), { path: ['arriveBy'], message: 'arriveBy must be after departAfter' }),
    output: TransportSearchResult,
  },
  search_stays: {
    input: z
      .object({ tripId: z.string(), near: PlaceInput, checkIn: IsoDate, checkOut: IsoDate })
      .refine((v) => v.checkOut > v.checkIn, { path: ['checkOut'], message: 'checkOut must be after checkIn' }),
    output: z.object({ stays: z.array(StayResult), note: z.string().optional() }),
  },
  estimate_commute: {
    input: z.object({ tripId: z.string(), from: PlaceInput, to: PlaceInput, mode: CommuteMode, departAt: IsoTime.optional() }),
    output: CommuteEstimate,
  },
  get_booking_status: {
    input: z.object({ tripId: z.string() }),
    output: z.object({ bookings: z.array(BookingStatus) }),
  },
  ...readOnlyToolSchemas,
} as const;

export type ToolName = keyof typeof toolSchemas;
export const toolNames = Object.keys(toolSchemas) as ToolName[];
export type ToolInput<N extends ToolName> = z.infer<(typeof toolSchemas)[N]['input']>;
export type ToolOutput<N extends ToolName> = z.infer<(typeof toolSchemas)[N]['output']>;

export interface ToolContext {
  userId: string;
  tripId: string;
  correlationId: string;
}

export type ToolHandlers = {
  [N in ToolName]: (input: ToolInput<N>, ctx: ToolContext) => Promise<ToolOutput<N>>;
};
```

The read-only tools in `readOnlyToolSchemas` (`get_trip`, `get_bookings`, `get_last_locations`, `get_community_trip`) are scoped to the tool token's trip like the others. None of them returns a phone number or a booking reference. `get_last_locations` answers as a circle member with `canSeeLocation` would see it: travellers without `family_sharing` come back `{ shared: false, reason: 'not_shared' }`. `get_community_trip` returns only the public view of a published or link-only trip.

## 3. `src/shared/contracts/errors.ts`

```ts
export const errorStatus = {
  VALIDATION_FAILED: 400,
  TRIP_REQUIRED: 400,
  INVALID_SELECTION: 400,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  NOT_TRIP_MEMBER: 403,
  TOOL_SCOPE_DENIED: 403,
  NOT_TRIP_OWNER: 403,
  CONSENT_REQUIRED: 403,
  LOCATION_NOT_ALLOWED: 403,
  NOT_FOUND: 404,
  TRIP_NOT_FOUND: 404,
  USER_NOT_FOUND: 404,
  TOOL_NOT_FOUND: 404,
  STAGE_NOT_FOUND: 404,
  /** @deprecated Use JOURNEY_NOT_READY. */
  PLANS_NOT_READY: 409,
  JOURNEY_NOT_READY: 409,
  JOURNEY_BUSY: 409,
  STAGE_LOCKED: 409,
  NOTHING_TO_UNDO: 409,
  NO_ALTERNATIVE: 409,
  APPROVAL_EXPIRED: 409,
  APPROVAL_NOT_CONFIRMED: 409,
  COMMUNITY_TRIP_HELD: 409,
  EMAIL_TAKEN: 409,
  PHONE_TAKEN: 409,
  IDEMPOTENCY_KEY_REUSED: 422,
  CONTENT_REJECTED: 422,
  TOO_MANY_ATTEMPTS: 429,
  AI_SERVICE_FAILED: 502,
  AI_OUTPUT_INVALID: 502,
  PROVIDER_UNAVAILABLE: 503,
  INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof errorStatus;

export class AppError extends Error {
  readonly statusCode: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.statusCode = errorStatus[code];
  }
}
```

## 4. `src/shared/request-user.ts`

```ts
declare module 'fastify' {
  interface FastifyRequest {
    user?: { id: string };
    correlationId: string;
  }
}

export {};
```

## Response format (both of you rely on this)

Route handlers **return plain data**. Sanjeev's app builder wraps it automatically:

```json
{ "requestId": "c0a8…", "status": "success", "data": { … }, "warnings": [], "createdAt": "2026-11-10T14:00:00.000Z", "schemaVersion": "1.0" }
```

Errors: throw `new AppError(code, message, details?)`. They come back as:

```json
{ "requestId": "c0a8…", "status": "failed", "code": "TRIP_NOT_FOUND", "message": "No trip 'goa'", "details": null }
```

The mobile app already reads exactly these two shapes.

## Interfaces you call across the split

| Exported by | File | Signature | Used by |
| --- | --- | --- | --- |
| Samith | `src/modules/trips/trips.service.ts` | `findTrip(idOrSlug: string): Promise<ITrip>` (throws `TRIP_NOT_FOUND`) | Sanjeev |
| Samith | `src/modules/trips/trips.service.ts` | `assertTripMember(trip: ITrip, userId: string): void` (throws `NOT_TRIP_MEMBER`) | Sanjeev |
| Samith | `src/modules/trips/trips.service.ts` | `savePlanVersion(idOrSlug: string, plans: TripPlans, createdBy: string): Promise<{ version: number }>` | Sanjeev |
| Samith | `src/modules/ranking/ranking.service.ts` | `buildPlans(idOrSlug: string): Promise<TripPlans>` | Sanjeev |
| Samith | `src/providers/tools.ts` | `export const toolHandlers: ToolHandlers` | Sanjeev |
| Samith | `src/modules/trips/trips.routes.ts` | `export async function tripsRoutes(app: FastifyInstance): Promise<void>` | Sanjeev mounts it |
| Samith | `src/modules/auth/auth.model.ts` | `User` model (already exists) | Sanjeev |
| Samith | `src/modules/planning/agent-execution.model.ts` | `AgentExecution` model (already exists, Samith adjusts) | Sanjeev |
| Samith | `src/modules/audit/audit.model.ts` | `ToolInvocation` model (already exists) | Sanjeev |
| Sanjeev | `src/apps/build-app.ts` | `buildApp(): Promise<FastifyInstance>` with auth, envelope, error handling | both, in tests |
| Sanjeev | `src/shared/sockets.ts` | `emitToTrip(tripId: string, event: string, payload: unknown): void` | Samith (optional) |
| Samith | `src/providers/geo/cities.ts` | `findCity(text: string): City \| null` | Sanjeev (message extraction) |
| Samith | `src/modules/trips/trips.service.ts` | `createTrip(draft: TripDraft, ownerId: string): Promise<{ id: string; tripId: string }>` | Sanjeev |
| Samith | `src/modules/ranking/ranking.service.ts` | `buildPlans` now works for **any** trip, not only demo slugs | Sanjeev |

---

## Part 2 · Live-demo hardening (added after the first sprint plan)

The app must plan **any** Indian trip a judge asks for, and keep working if the AI service or an external API fails. Both build docs have a Part 2 that implements this. It adds one shared file.

### 5. `src/shared/contracts/trip.ts`

Sanjeev commits it to `main` first, the same way as Step 1.

```ts
import { z } from 'zod';
import { MapPoint } from './journey.js';

export const IST_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?\+05:30$/;
export const IstDateTime = z.string().regex(IST_ISO, 'Use an ISO time with the +05:30 offset, like 2026-11-20T10:00:00+05:30');

export const TripEvent = z.object({
  id: z.string().min(1),
  label: z.string().trim().min(1).max(120),
  at: IstDateTime,
  place: MapPoint,
  placeText: z.string().trim().min(2).max(200),
});
export type TripEvent = z.infer<typeof TripEvent>;

export const TripEventInput = TripEvent.pick({ label: true, at: true, placeText: true });
export type TripEventInput = z.infer<typeof TripEventInput>;

export const MAX_TRIP_EVENTS = 10;

export const TripDraft = z.object({
  origin: z.string().trim().min(2),
  destination: z.string().trim().min(2),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  deadline: z.string().datetime({ offset: true }).nullable().default(null),
  deadlineLabel: z.string().nullable().default(null),
  travellers: z.number().int().min(1).max(12).default(1),
  budgetPerPerson: z.number().int().positive().nullable().default(null),
  purpose: z.enum(['business', 'leisure']).default('leisure'),
  title: z.string().trim().min(1).max(200).optional(),
  events: z.array(TripEventInput).max(MAX_TRIP_EVENTS).optional(),
});
export type TripDraft = z.infer<typeof TripDraft>;

export const TripCreateBody = TripDraft.extend({ origin: TripDraft.shape.origin.optional() });
export type TripCreateBody = z.infer<typeof TripCreateBody>;

export interface City {
  name: string;
  aliases: string[];
  state: string;
  lat: number;
  lng: number;
  station: { code: string; name: string } | null;
  airport: { iata: string; name: string; distanceKm: number } | null;
  metro: boolean;
}
```

### 6. `src/shared/contracts/community.ts`

Shapes for community trips (Block C). `SourceItinerary` is what the planner receives as `AgentRequest.context.sourceItinerary` when a user clones a community trip. It holds the published journey to personalise: legs with per-person amounts and optional map points, planned costs and the author's tips. It never carries booking references, phone numbers, other travellers' names or the home address.

```ts
import { z } from 'zod';
import { MapPoint } from './journey.js';

export const Season = z.enum(['winter', 'summer', 'monsoon', 'post_monsoon']);
export type Season = z.infer<typeof Season>;

export const CommunityGroup = z.enum(['solo', 'pair', 'family', 'group']);
export type CommunityGroup = z.infer<typeof CommunityGroup>;

export const Experience = z.enum(['travelled', 'planned']);
export type Experience = z.infer<typeof Experience>;

export const AuthorDisplay = z.string().min(1).max(60).nullable();
export type AuthorDisplay = z.infer<typeof AuthorDisplay>;

export const ItineraryLeg = z.object({
  kind: z.enum(['road', 'train', 'flight', 'stay']),
  title: z.string(),
  subtitle: z.string(),
  amount: z.number().int().nonnegative().nullable(),
  from: MapPoint.optional(),
  to: MapPoint.optional(),
});
export type ItineraryLeg = z.infer<typeof ItineraryLeg>;

export const CommunityCosts = z.object({
  planned: z.number().int().nonnegative(),
  actual: z.number().int().nonnegative().nullable(),
  label: z.enum(['planned', 'actual']),
});
export type CommunityCosts = z.infer<typeof CommunityCosts>;

export const SourceItinerary = z.object({
  communityTripId: z.string(),
  version: z.number().int().positive(),
  title: z.string(),
  origin: z.string(),
  destination: z.string(),
  durationDays: z.number().int().positive(),
  season: Season,
  legs: z.array(ItineraryLeg),
  costs: CommunityCosts,
  experience: Experience.nullable(),
  tips: z.array(z.string()),
});
export type SourceItinerary = z.infer<typeof SourceItinerary>;

export const CommunityTripSummary = z.object({
  id: z.string(),
  version: z.number().int().positive(),
  status: z.enum(['draft', 'published', 'unlisted', 'removed']),
  title: z.string(),
  origin: z.string(),
  destination: z.string(),
  durationDays: z.number().int().positive(),
  season: Season,
  travelStyle: z.array(z.string()),
  group: CommunityGroup,
  transportModes: z.array(z.string()),
  interests: z.array(z.string()),
  costs: CommunityCosts,
  experience: Experience.nullable(),
  authorDisplay: AuthorDisplay,
  publishedAt: z.string().nullable(),
  followers: z.number().int().nonnegative(),
  clones: z.number().int().nonnegative(),
  isAuthor: z.boolean(),
});
export type CommunityTripSummary = z.infer<typeof CommunityTripSummary>;

export const CommunityTripDetail = CommunityTripSummary.extend({
  accessibility: z.string().nullable(),
  itinerary: z.array(ItineraryLeg),
  tips: z.array(z.string()),
  heldForReview: z.boolean().optional(),
});
export type CommunityTripDetail = z.infer<typeof CommunityTripDetail>;
```

`authorDisplay` is the author's first name and last initial ("Aarav S."), or `null` when the author publishes with `showAuthorName: false`. It never contains a phone number or a full surname. `experience` is `travelled` when the source trip ended before today (IST) at the latest publish, else `planned`; it is `null` until first published.

Error codes for Block C: `CONTENT_REJECTED` (422, the publish text has a phone number, email or URL; `details` lists `{ field, kind }`) and `COMMUNITY_TRIP_HELD` (409, the trip was unlisted after three reports and can't be made public until reviewed).

### 7. Signup, login and onboarding preferences

Email and password accounts with onboarding answers. No OTP and no email verification. Committed to `main` before the `sanjeev/onboarding` branch.

Error codes: `EMAIL_TAKEN` (409) and `PHONE_TAKEN` (409) on signup, `INVALID_CREDENTIALS` (401) for an unknown email, a wrong password or an account with no password, and `TOO_MANY_ATTEMPTS` (429) for 5 failed logins per email in 15 minutes or 20 signup and login requests per IP per minute.

`src/shared/contracts/phone.ts` is used wherever a phone is saved or compared (signup, circle invite, circle join, demo login):

```ts
import { z } from 'zod';

const SEPARATORS = /[\s\-.()[\]{}]/g;
export const E164 = /^\+[1-9]\d{7,14}$/;

export function normalisePhone(raw: string): string | null {
  const digits = raw.trim().replace(SEPARATORS, '');
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`;
  if (/^0\d{10}$/.test(digits)) return `+91${digits.slice(1)}`;
  if (/^91\d{10}$/.test(digits)) return `+${digits}`;
  return E164.test(digits) ? digits : null;
}

export const PHONE_MESSAGE = 'Phone must be an Indian mobile number or E.164, like +919900000001';

export const PhoneInput = z.string().transform((value, ctx) => {
  const phone = normalisePhone(value);
  if (phone) return phone;
  ctx.addIssue({ code: 'custom', message: PHONE_MESSAGE });
  return z.NEVER;
});
```

`src/shared/contracts/auth.ts`:

```ts
import { z } from 'zod';
import { PhoneInput } from './phone.js';

export const Email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const Password = z
  .string()
  .min(8)
  .max(72)
  .regex(/[A-Za-z]/, 'Password needs at least one letter')
  .regex(/\d/, 'Password needs at least one digit');

export const SignupBody = z.object({
  name: z.string().trim().min(2).max(60),
  age: z.number().int().min(13).max(100),
  email: Email,
  phone: PhoneInput,
  password: Password,
});
export type SignupBody = z.infer<typeof SignupBody>;

export const LoginBody = z.object({
  email: Email,
  password: z.string().min(1).max(200),
});
export type LoginBody = z.infer<typeof LoginBody>;

export const AuthUser = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  age: z.number().int(),
});
export type AuthUser = z.infer<typeof AuthUser>;

export const AuthResponse = z.object({
  accessToken: z.string(),
  user: AuthUser,
  onboardingComplete: z.boolean(),
});
export type AuthResponse = z.infer<typeof AuthResponse>;
```

`src/shared/contracts/preferences.ts`. Every field is optional. `homeCity` is sent as text and resolved with the `search_transport` place resolver (region → hub, district → city), then stored as `{ name, city, label, lat, lng, resolvedFrom? }` (see API.md, Home city); an unknown city is `VALIDATION_FAILED` with `details: { field: 'homeCity', value, suggestions }`. In a PATCH, `null` clears a field.

```ts
import { z } from 'zod';

export const INTERESTS = ['beaches', 'mountains', 'heritage', 'nightlife', 'adventure', 'food', 'nature', 'spiritual', 'shopping'] as const;
export const TRANSPORT_MODES = ['train', 'flight', 'bus', 'road'] as const;
export const TRAIN_CLASSES = ['SL', '3A', '2A', '1A', 'any'] as const;
export const BUDGET_STYLES = ['budget', 'mid', 'comfort'] as const;
export const PACES = ['RELAXED', 'BALANCED', 'PACKED'] as const;
export const TRAVELS_WITH = ['solo', 'partner', 'family', 'friends'] as const;
export const DIETS = ['veg', 'nonveg', 'vegan', 'jain'] as const;
export const STAYS = ['hostel', 'budget_hotel', 'premium', 'homestay'] as const;

function uniqueList<T extends readonly [string, ...string[]]>(values: T) {
  return z
    .array(z.enum(values))
    .max(values.length * 2)
    .transform((list) => [...new Set(list)]);
}

export const TransportPreference = z
  .strictObject({
    preferred: uniqueList(TRANSPORT_MODES).default([]),
    avoid: uniqueList(TRANSPORT_MODES).default([]),
  })
  .superRefine((value, ctx) => {
    const both = value.preferred.filter((mode) => value.avoid.includes(mode));
    if (both.length) ctx.addIssue({ code: 'custom', path: ['avoid'], message: `A mode can't be both preferred and avoided: ${both.join(', ')}` });
  });
export type TransportPreference = z.infer<typeof TransportPreference>;

const HomeCityResolvedFrom = z.object({ input: z.string(), city: z.string(), reason: z.enum(['region_hub', 'city', 'region_town']) });
export const HomeCity = z.object({
  name: z.string(),          // shown, and where trips without an origin start: the typed text, or the hub city if swapped
  lat: z.number(),
  lng: z.number(),
  city: z.string().optional(),     // the resolved town
  label: z.string().optional(),    // the text as typed
  resolvedFrom: HomeCityResolvedFrom.optional(),
});
export type HomeCity = z.infer<typeof HomeCity>;

const answerShape = {
  interests: uniqueList(INTERESTS),
  transport: TransportPreference,
  trainClass: z.enum(TRAIN_CLASSES),
  budgetStyle: z.enum(BUDGET_STYLES),
  pace: z.enum(PACES),
  travelsWith: uniqueList(TRAVELS_WITH),
  diet: z.enum(DIETS),
  stay: uniqueList(STAYS),
};

const HomeCityText = z.string().trim().min(2).max(120);

export const PreferencesInput = z.strictObject({
  interests: answerShape.interests.optional(),
  transport: answerShape.transport.optional(),
  trainClass: answerShape.trainClass.optional(),
  budgetStyle: answerShape.budgetStyle.optional(),
  pace: answerShape.pace.optional(),
  travelsWith: answerShape.travelsWith.optional(),
  diet: answerShape.diet.optional(),
  stay: answerShape.stay.optional(),
  homeCity: HomeCityText.optional(),
});
export type PreferencesInput = z.infer<typeof PreferencesInput>;

export const PreferencesPatch = z.strictObject({
  interests: answerShape.interests.nullable().optional(),
  transport: answerShape.transport.nullable().optional(),
  trainClass: answerShape.trainClass.nullable().optional(),
  budgetStyle: answerShape.budgetStyle.nullable().optional(),
  pace: answerShape.pace.nullable().optional(),
  travelsWith: answerShape.travelsWith.nullable().optional(),
  diet: answerShape.diet.nullable().optional(),
  stay: answerShape.stay.nullable().optional(),
  homeCity: HomeCityText.nullable().optional(),
});
export type PreferencesPatch = z.infer<typeof PreferencesPatch>;

export const Preferences = z.object({
  interests: answerShape.interests.optional(),
  transport: answerShape.transport.optional(),
  trainClass: answerShape.trainClass.optional(),
  budgetStyle: answerShape.budgetStyle.optional(),
  pace: answerShape.pace.optional(),
  travelsWith: answerShape.travelsWith.optional(),
  diet: answerShape.diet.optional(),
  stay: answerShape.stay.optional(),
  homeCity: HomeCity.optional(),
});
export type Preferences = z.infer<typeof Preferences>;

export const PreferencesView = z.object({
  preferences: Preferences,
  onboardingComplete: z.boolean(),
});
export type PreferencesView = z.infer<typeof PreferencesView>;

export const PREFERENCE_KEYS = Object.keys(PreferencesInput.shape) as (keyof PreferencesInput)[];
```

`TripCreateBody` (in `trip.ts`) is the `POST /v1/trips` body: `TripDraft` with `origin` optional. Without one the trip starts from the owner's `homeCity`, else `VALIDATION_FAILED` with `details.field: 'origin'`.

The planner receives the trip owner's answers as `AgentRequest.context.preferences` (a `Preferences`, `{}` when none) and their age as `context.travellerAge` (number or null), on every run including clones. The read-only tool `get_traveller_preferences` returns the same for the tool token's user only. Preferences, age and email go only to the user themselves and to the agent: never to circle members, community trips, socket events or logs.

### 8. `src/shared/contracts/journey.ts` · one journey per trip

Committed to `main` before the `sanjeev/journey-1` branch. A trip has **one** journey, shown as a timeline. It replaces the three plans in section 1.

```ts
import { z } from 'zod';
import type { TripEvent } from './trip.js';

const Iso = z.string().datetime({ offset: true });
const Rupees = z.number().int().nonnegative();
const Minutes = z.number().int().nonnegative();

export const MapPoint = z.object({
  name: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type MapPoint = z.infer<typeof MapPoint>;

export const Extra = z.object({
  id: z.string().min(1),
  kind: z.enum(['break', 'detour', 'wait']),
  title: z.string(),
  place: MapPoint.optional(),
  startAt: Iso.optional(),
  durationMin: Minutes,
  amount: Rupees.nullable(),
  valueState: z.enum(['estimate', 'unknown']),
});
export type Extra = z.infer<typeof Extra>;

export const StageKind = z.enum(['event', 'transport', 'commute', 'stay']);
export type StageKind = z.infer<typeof StageKind>;

export const StageMode = z.enum(['train', 'flight', 'bus', 'cab', 'auto', 'metro', 'walk']);
export type StageMode = z.infer<typeof StageMode>;

export const StageEventKind = z.enum(['fixed', 'sightseeing']);
export const StageEvent = z.object({ label: z.string(), at: Iso, place: MapPoint, kind: StageEventKind.default('fixed') });
export type StageEvent = z.infer<typeof StageEvent>;

export const Stage = z
  .object({
    id: z.string().min(1),
    order: z.number().int(),
    kind: StageKind,
    title: z.string(),
    subtitle: z.string(),
    from: MapPoint.optional(),
    to: MapPoint.optional(),
    startAt: Iso,
    endAt: Iso,
    durationMin: Minutes,
    mode: StageMode.optional(),
    amount: Rupees.nullable(),
    valueState: z.enum(['quote', 'estimate', 'unknown']),
    locked: z.boolean(),
    extras: z.array(Extra),
    handoffUrl: z.string().url().optional(),
    source: z.object({ name: z.string(), retrievedAt: z.string() }).optional(),
    event: StageEvent.optional(),
  })
  .superRefine((stage, ctx) => {
    if (stage.kind === 'event' && !stage.event) ctx.addIssue({ code: 'custom', path: ['event'], message: 'An event stage needs event' });
    if (stage.kind !== 'event' && stage.event) ctx.addIssue({ code: 'custom', path: ['event'], message: 'Only event stages carry event' });
    if (stage.kind === 'event' && stage.event?.kind !== 'sightseeing' && !stage.locked) ctx.addIssue({ code: 'custom', path: ['locked'], message: 'Fixed event stages are always locked' });
    if (stage.kind === 'event' && stage.event?.kind === 'sightseeing' && stage.locked) ctx.addIssue({ code: 'custom', path: ['locked'], message: 'Sightseeing stops are never locked' });
  });
export type Stage = z.infer<typeof Stage>;

export const JourneyTotals = z.object({
  perPerson: Rupees.nullable(),
  group: Rupees.nullable(),
  headline: z.enum(['group', 'person']),
  approxPortionPerPerson: Rupees,
  travelMin: Minutes,
  startAt: Iso,
  endAt: Iso,
});
export type JourneyTotals = z.infer<typeof JourneyTotals>;

export const Journey = z.object({
  tripId: z.string(),
  version: z.number().int().positive(),
  title: z.string(),
  travellers: z.number().int().positive(),
  currency: z.literal('INR'),
  totals: JourneyTotals,
  stages: z.array(Stage).min(1),
  warnings: z.array(z.string()),
});
export type Journey = z.infer<typeof Journey>;

export const ARRIVAL_PREFIX = 'Arrive';
export const ARRIVAL_ANCHOR_TIME = '14:00';
export function isArrivalAnchor(label: string): boolean;

export const PEOPLE_PER_ROOM = 2;
export const MIN_EVENT_BUFFER_MIN = 30;
export const MAX_CONNECT_KM = 2;

export function roomsFor(travellers: number): number;
export function computeTotals(stages: Stage[], travellers: number): JourneyTotals;
export function validateJourney(journey: Pick<Journey, 'stages'>, trip: { events: Pick<TripEvent, 'id' | 'label' | 'at'>[] }): { errors: string[]; warnings: string[] };
```

Rules:
- `tripId` is the trip slug, or its Mongo id when it has none. `version` is the journey version, starting at 1. Every change saves a new version; undo saves a new version too, with the content of the one before.
- There is no return-home stage. The journey ends at the last event.
- **Arrival anchors.** A leisure trip has no events of its own, so it gets one: an event labelled `Arrive in <destination>` or `Arrive at <destination>` (`isArrivalAnchor`). A clone gets `Arrive in <destination>` at its `startDate` 14:00 IST, at the destination. In plan mode, when the trip has no events, the agent adds `Arrive at <destination>` itself. An anchor's event stage may have no duration (`startAt = endAt`) and be the journey's last stage. `validateJourney` checks it like any other event. A trip whose only events are anchors stays `kind: 'leisure'`.
- Money is whole rupees. `amount` is **per person**, except on a `stay` stage, where it is **per room** (2 people a room). Extras are always per person.
- `valueState` is `quote` (from a live adapter or a fixture), `estimate` (commutes, extras, offline formulas) or `unknown` (`amount: null`). Extras are only ever `estimate` or `unknown`. The app marks estimates as approximate.
- Event stages carry `event`; no other kind carries `event`. `event.kind` is `'fixed'` (the default: one of the trip's events or an arrival anchor) or `'sightseeing'` (a stop the planner added). Fixed events are always `locked`. Sightseeing stops are never `locked`: they can be replaced or removed, and replans and heals don't freeze around them (freezing stops at the last fixed event). `isFixedEvent(stage)` and `isSightseeing(stage)` tell them apart.
- A stage with a confirmed booking (a `Booking` with `status: 'confirmed'` and `legId` = the stage id) is locked too: the backend shows it `locked: true` and sends it locked to the agent. A locked stage cannot be replaced or removed (`STAGE_LOCKED`).
- Circle members get the journey without any `handoffUrl`.

`computeTotals(stages, travellers)` is pure. The backend calls it on every save and never trusts totals from the agent:
- rooms = ⌈travellers ÷ 2⌉.
- `perPerson` is each person's share: every non-stay stage and extra `amount` as it is, plus, for each stay, room price × rooms ÷ travellers rounded to the nearest rupee. Null amounts are skipped. It is `null` only when every amount is null.
- `group` is every non-stay amount × `travellers` plus every room price × rooms. `null` when `perPerson` is. It can differ from `perPerson × travellers` only by the stay rounding (3 people, 2 rooms at ₹2,999: ₹1,999 each, ₹5,998 for the group).
- `headline` is `group` when `travellers > 1`, else `person`. Both totals are always present.
- `approxPortionPerPerson` is the same per-person sum over the `estimate` amounts only (stages and extras), with estimated stays shared the same way.
- `travelMin` is the sum of `durationMin` over `transport` and `commute` stages.
- `startAt` and `endAt` are the first stage's `startAt` and the last stage's `endAt`, by `order`.

`validateJourney(journey, trip)` is pure. Errors make the backend reject the journey; warnings are saved in `journey.warnings`.
- **Errors:** stages not in `startAt` order, `order` not increasing, a stage ending before it starts, a stage starting before an earlier stage has ended (overlap), a trip event with no fixed event stage whose `event.at` is the same instant, a fixed event stage that is not locked or whose `startAt` is not the event time. Sightseeing stops are checked like any other stage (order, overlap, connections), not as trip events.
- **Warnings:** the stage before an event ending less than 30 min before it (an overlap is an error instead), and consecutive stages more than 2 km apart. A stage ends at `to`, else its event place, else `from`; it starts at `from`, else its event place, else `to`. Stages without points are not checked.

`trip.ts` adds `TripEvent`: a trip has an ordered list of events, each `{ id, label, at, place, placeText }`, where `at` is an ISO time with `+05:30`. `POST /v1/trips` takes optional `events: [{ label, at, placeText }]` (up to 10, each `placeText` geocoded into `place`) and an optional `title`. Without `events`, a `deadline` becomes one event at the destination. The trip's origin still defaults to the owner's `homeCity`. `criticalEvents` stays on the trip for older readers, written from the events.

Error codes: `JOURNEY_NOT_READY` (409, not 404: the trip exists, its journey doesn't yet) before the first journey is saved, including on `GET /v1/trips/:id/journey`; `JOURNEY_BUSY` (409) while a re-plan is running or when two saves race, `STAGE_NOT_FOUND` (404), `STAGE_LOCKED` (409) for replacing or removing a locked stage, and `NOTHING_TO_UNDO` (409) at version 1. `PLANS_NOT_READY` is deprecated, and `NOT_ENOUGH_FEASIBLE_PLANS` is removed.

### 9. Per-hop tools, voice to trip and agent journeys (journey-2)

Committed to `main` before the `sanjeev/journey-2` branch. The agent now searches **each hop** of the journey, not the whole trip, and returns one `Journey` (section 8).

**Tools** (section 2 has the full schemas). The tool token's `tripId` still scopes every call, and a date in the past still returns no options, with the note `Travel date has passed`.
- `search_transport { tripId, from, to, date, mode, departAfter?, arriveBy?, travelClass? }`. `from` and `to` are text (geocoded) or a `MapPoint` (reverse-geocoded for its city). The providers are the same as before: RailRadar with the IR fare table, and SerpApi with the live airport lookup, behind the same cache and quota guard. Cards leave before `departAfter` or arrive after `arriveBy` are dropped. Cards now carry ISO `departAt` and `arriveAt` next to the `HH:MM` `depart`/`arrive`, plus `fromPoint`/`toPoint` as before.
- `search_stays { tripId, near, checkIn, checkOut }`. `near` is text or a `MapPoint`. Each stay has `amount` (per room per night), `nights` and `totalAmount` (per room for the whole stay).
- `estimate_commute { tripId, from, to, mode: 'cab' | 'auto' | 'metro' | 'walk', departAt? }` → `{ fromPoint, toPoint, km, minutes, amount, valueState: 'estimate', note? }`. `fromPoint` and `toPoint` are the points the backend resolved. Estimating the last mile to an event's `placeText` is how the agent learns the venue's `MapPoint`: it is the same geocode the backend saves on the event. `km` is the OSRM driving distance. Cab and auto fares are that distance on the commute rate table (`src/providers/live/commute-rates.ts`), always `estimate`. An auto ride over 15 km has `amount: null`. Walk and metro give minutes only, with `amount: null`, unless `METRO_FLAT_FARE` is set, which then becomes the metro amount. If OSRM is down, the distance is the straight line × 1.3 and `note` says so.

**Agent contract** (`src/shared/contracts/agent.ts`):

```ts
import { z } from 'zod';
import { Journey, MapPoint } from './journey.js';
import { TripPlans } from './plan.js';
import { Preferences } from './preferences.js';
import { MAX_TRIP_EVENTS, TripEvent, TripEventInput } from './trip.js';

export const AgentMode = z.enum(['plan', 'replan']);
export type AgentMode = z.infer<typeof AgentMode>;

export const ReplanChange = z.object({
  stageId: z.string().min(1),
  action: z.enum(['alternative', 'remove']),
  hint: z.string().trim().min(1).max(500).optional(),
});
export type ReplanChange = z.infer<typeof ReplanChange>;

export const AgentTripContext = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  travellers: z.number().int().positive(),
  startDate: z.string(),
  endDate: z.string(),
  origin: z.string(),
  destination: z.string().nullable(),
  deadline: z.string().nullable(),
});
export type AgentTripContext = z.infer<typeof AgentTripContext>;

export const AgentContext = z.looseObject({
  toolBaseUrl: z.string(),
  trip: AgentTripContext,
  events: z.array(TripEvent),
  originPoint: MapPoint.optional(),
  preferences: Preferences,
  travellerAge: z.number().int().nullable(),
  currentJourney: Journey.optional(),
  change: ReplanChange.optional(),
});
export type AgentContext = z.infer<typeof AgentContext>;

export const AgentRequest = z.object({
  requestId: z.string(),
  userId: z.string(),
  tripId: z.string(),
  agent: z.string(),
  mode: AgentMode,
  message: z.string().min(1),
  context: z.record(z.string(), z.unknown()),
  approval: z.object({ approvalId: z.string() }).nullable(),
});
export type AgentRequest = z.infer<typeof AgentRequest>;

export const PlannedTrip = z.object({
  title: z.string().trim().min(1).max(200),
  travellers: z.number().int().min(1).max(12),
  events: z.array(TripEventInput).max(MAX_TRIP_EVENTS),
});
export type PlannedTrip = z.infer<typeof PlannedTrip>;

export const PlanModeData = z.object({ trip: PlannedTrip, journey: z.unknown() });
export const ReplanModeData = z.object({ journey: z.unknown() });
export const NeedsInputData = z.object({ question: z.string().trim().min(1).max(500) });

export const AgentResponse = z.object({
  requestId: z.string(),
  status: z.enum(['success', 'partial', 'requires_approval', 'needs_input', 'failed']),
  data: z.looseObject({
    trip: PlannedTrip.optional(),
    journey: z.unknown().optional(),
    question: z.string().optional(),
    /** @deprecated Send journey; plans are read only by flows that move to the journey in prompt 3. */
    plans: TripPlans.optional(),
  }),
  warnings: z.array(z.string()).default([]),
  sources: z.array(z.object({ name: z.string(), retrievedAt: z.string() })).default([]),
  schemaVersion: z.string(),
});
export type AgentResponse = z.infer<typeof AgentResponse>;

export const AgentEvent = z.object({
  requestId: z.string(),
  step: z.string(),
  status: z.enum(['started', 'finished', 'needs_input', 'failed']),
  message: z.string().optional(),
  agent: z.string().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  sources: z.array(z.object({ name: z.string(), retrievedAt: z.string() })).optional(),
});
export type AgentEvent = z.infer<typeof AgentEvent>;
```

- `POST /v1/agent/messages` without a `tripId` creates a draft trip: the sender is the owner, the origin is their `homeCity` (`VALIDATION_FAILED` on `origin` if they have none), there is 1 traveller and no events. The run uses `mode: 'plan'`. Preferences carry no headcount, so the agent sets `travellers` in its answer.
- `context` always has `trip`, `events` (`[]` for a new trip), `originPoint`, `preferences` and `travellerAge`. For `replan` it also has `currentJourney` and `change: { stageId, action, hint? }`. The older keys (`travellers`, `destinationPoint`, `criticalEvents`, `sourceItinerary`) are still sent.
- **Plan mode** answers `data: { trip: { title, travellers, events: [{ label, at, placeText }] }, journey }`. The backend geocodes each event place. An unknown place is `AI_OUTPUT_INVALID` with `details.field` of the form `trip.events.N.placeText`. The events replace the trip's events, keeping the id of any event with the same label, time and place. The title, travellers, destinations and dates are updated from the answer. **Replan mode** answers `data: { journey }`.
- `needs_input` (`data.question`) saves the execution as `awaiting_input`. `requires_approval` saves it as `awaiting_approval`. Both emit `agent.execution.updated` with `question` when there is one.

**Saving a journey from the agent** (both modes). The trip and the journey are saved only if every step passes:
1. Fixed event stages are forced to `locked: true` and sightseeing stops to `locked: false`. An event with no `kind` whose label starts with `Sightseeing:` (the agents' earlier marker) is read as `kind: 'sightseeing'`; any other event without `kind` is `fixed`.
2. The journey is parsed with `Journey`. A bad shape is `AI_OUTPUT_INVALID` with the zod issues.
3. Totals are recomputed with `computeTotals`; the agent's totals are ignored. `tripId`, `version` and `travellers` come from the backend too.
4. `validateJourney` runs against the trip's events (the new events in plan mode). Any error is `AI_OUTPUT_INVALID` with `details.errors`.
5. Every train or flight `transport` stage, and every priced `stay` stage, must match a tool result from **this execution**: `search_transport` cards by mode, `name` (or train number) and `amount`; `search_stays` results by `name` and either `totalAmount` or `amount`. An unmatched stage is `AI_OUTPUT_INVALID` with `details.errors`. A stay with `amount: null` and `valueState: 'unknown'` (staying with family, say) is not checked.
6. The journey is saved as a new `JourneyVersion` (`reason` is `plan`, or the replan `action`, with `changedFromStageId`), and `journey.updated { tripId, version, reason, changedFromStageId? }` goes to the trip room.

`data.plans` is deprecated. If the agent still sends it, the backend stores it for the approval, booking, sync and community flows, which move to the journey in prompt 3, and emits `trip.plan.ready`. An invalid `plans` is a warning, not a failure.

`docs/reference/SAMPLE-JOURNEY.json` is the target output: a real run of "an interview in Bangalore at 12:00 on 15 Nov, then a conference in Navi Mumbai at 10:00 on 16 Nov" from Hyderabad.

### The data rule (both of you)

Every price and time returned anywhere comes from this chain, in this order:

1. **Demo fixture.** Only for the slugs `chennai` and `araku`. Hand-made, so the rehearsed demo is identical every time.
2. **Live adapter**, when one exists and `DEMO_SAFE` is false. 3 s timeout.
3. **Cache.** The last good live answer for the same input, up to 6 h old.
4. **Estimator.** Offline formulas from distance. Never fails for a known city. `valueState: 'estimate'`.

The chain only fails when a city is unknown. Nothing is ever shown as a quote unless it came from a live adapter or a fixture. Estimates never invent train numbers or flight numbers.

For a trip without a slug, `TripPlans.tripId` is the trip's Mongo id string.
