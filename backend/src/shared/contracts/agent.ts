import { z } from 'zod';
import { Journey, MapPoint, StageStatus } from './journey.js';
import { TripPlans } from './plan.js';
import { Preferences } from './preferences.js';
import { MAX_TRIP_EVENTS, TripEvent, TripEventInput } from './trip.js';

export const AgentMode = z.enum(['plan', 'replan']);
export type AgentMode = z.infer<typeof AgentMode>;

export const SignalKind = z.enum(['delay', 'cancel', 'running_late', 'weather']);
export type SignalKind = z.infer<typeof SignalKind>;

export const SignalSource = z.enum(['checkin', 'location', 'live_status', 'simulated']);
export type SignalSource = z.infer<typeof SignalSource>;

/** A disruption the backend detected, as sent to the agent with action 'heal'. delay and running_late always carry minutes. */
export const HealSignal = z
  .object({
    kind: SignalKind,
    minutes: z.number().int().nonnegative().optional(),
    source: SignalSource,
    /** The stage the disruption is on (for an on-board delay, not the stage the heal starts from). */
    stageId: z.string().min(1).optional(),
    detectedAt: z.string().optional(),
  })
  .refine((s) => (s.kind !== 'delay' && s.kind !== 'running_late') || s.minutes !== undefined, { path: ['minutes'], message: 'delay and running_late signals need minutes' });
export type HealSignal = z.infer<typeof HealSignal>;

export const ReplanChange = z
  .object({
    stageId: z.string().min(1),
    action: z.enum(['alternative', 'remove', 'heal']),
    hint: z.string().trim().min(1).max(500).optional(),
    /** heal only, required there: what went wrong. */
    signal: HealSignal.optional(),
    /** heal only, required there: why the backend could not absorb it, e.g. "Train 12760 is 90 min late, so you'd reach Interview 10 min after it starts (30 min needed)". */
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .superRefine((change, ctx) => {
    if (change.action !== 'heal') return;
    if (!change.signal) ctx.addIssue({ code: 'custom', path: ['signal'], message: "action 'heal' needs signal" });
    if (!change.reason) ctx.addIssue({ code: 'custom', path: ['reason'], message: "action 'heal' needs reason" });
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
  /** false when startDate/endDate are only a draft trip's defaults (today), not dates the traveller set. */
  datesSet: z.boolean().optional(),
});
export type AgentTripContext = z.infer<typeof AgentTripContext>;

export const AgentContext = z.object({
  toolBaseUrl: z.string(),
  trip: AgentTripContext,
  events: z.array(TripEvent),
  originPoint: MapPoint.optional(),
  preferences: Preferences,
  travellerAge: z.number().int().nullable(),
  currentJourney: Journey.optional(),
  change: ReplanChange.optional(),
  /** Replans: stage id → 'on_board' | 'done' | 'took_other'. Stages not listed are 'planned'. On-board and done stages must come back unchanged. */
  stageStatus: z.record(z.string(), StageStatus).optional(),
}).passthrough();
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
export const NeedsInputData = z.object({
  question: z.string().trim().min(1).max(500),
  /** One-tap answers the app can offer ("Tomorrow", "This weekend"). */
  suggestions: z.array(z.string().trim().min(1).max(60)).max(6).optional(),
});

export const AgentResponse = z.object({
  requestId: z.string(),
  status: z.enum(['success', 'partial', 'requires_approval', 'needs_input', 'failed']),
  data: z.object({
    trip: PlannedTrip.optional(),
    journey: z.unknown().optional(),
    question: z.string().optional(),
    suggestions: z.array(z.string()).optional(),
    /** A failed heal: one line for the traveller ("You'll be about 15 min late for your 10:30 meeting"), used as the alert. */
    alert: z.string().optional(),
    /** @deprecated Send journey; plans are read only by flows that move to the journey in prompt 3. */
    plans: TripPlans.optional(),
  }).passthrough(),
  /** For a heal, warnings[0] is the heal summary: one line for the traveller (the backend writes one if it is missing). */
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
