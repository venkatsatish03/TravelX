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

/**
 * A typed place swapped for a travel hub: Delhi → New Delhi (region_hub), Bangalore → Bengaluru (city), Vietnam → Hanoi
 * (country_hub, with the country's arrival cities in `options`), or, in search_transport, a town with no airport or
 * station for the mode to the nearest one (access_hub: Kodaikanal → Madurai for flights, Kodai Road for trains).
 */
export const ResolvedFrom = z.object({
  input: z.string(),
  city: z.string(),
  reason: z.enum(['region_hub', 'city', 'region_town', 'country_hub', 'access_hub']),
  options: z.array(z.string()).optional(),
});
export type ResolvedFrom = z.infer<typeof ResolvedFrom>;

export const TransportSearchResult = z.object({
  title: z.string(),
  subtitle: z.string(),
  note: z.string().optional(),
  filters: z.array(z.string()),
  cards: z.array(TransportOption),
  resolvedFrom: z.object({ from: ResolvedFrom.optional(), to: ResolvedFrom.optional() }).optional(),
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
  /** The country of `fromPoint` / `toPoint` when it is outside India. */
  fromCountry: z.string().optional(),
  toCountry: z.string().optional(),
  /** The town a typed `from` / `to` resolved to (left out for map points). */
  fromCity: z.string().optional(),
  toCity: z.string().optional(),
  /** As in search_transport: set for a typed place that was swapped for a hub (a country, a state). */
  resolvedFrom: z.object({ from: ResolvedFrom.optional(), to: ResolvedFrom.optional() }).optional(),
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
    output: z.object({ stays: z.array(StayResult), note: z.string().optional(), resolvedFrom: z.object({ near: ResolvedFrom.optional() }).optional() }),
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
