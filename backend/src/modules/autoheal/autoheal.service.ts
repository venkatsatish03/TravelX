import { isValidObjectId, Types } from 'mongoose';
import { AppError } from '../../shared/contracts/errors.js';
import type { Journey } from '../../shared/contracts/journey.js';
import { logger } from '../../shared/logger.js';
import { CircleMember, type IAgentExecution, type ITrip } from '../../shared/models.js';
import { enqueueAgentRun } from '../../shared/queues.js';
import { emitToTrip, emitToUser } from '../../shared/sockets.js';
import type { IReplanChange } from '../planning/agent-execution.model.js';
import { activeRunFor, createExecution } from '../planning/planning.service.js';
import { addJourneyWarning, currentJourneyWithStatus } from '../journey/journey.service.js';
import { findTrip, travellerIdsOf, tripKey } from '../trips/trips.service.js';
import { assessImpact, DEFAULT_LATE_MIN, healFailedText, healSummaryOf } from './autoheal.impact.js';
import { TripSignal, type ITripSignal, type SignalKind, type SignalOutcome, type SignalSource } from './autoheal.model.js';
import { now as clockNow, nowMs } from '../../shared/clock.js';

/** The same stage and kind within this window counts once. */
export const DEDUPE_MS = 30 * 60000;
/** A claim older than this is treated as abandoned (the process died mid-way). */
const CLAIM_TTL_MS = 5 * 60000;
/** An unhandled signal that waited this long behind a busy journey is dropped: the moment has passed. */
export const SIGNAL_MAX_WAIT_MS = 2 * 3600000;

export interface SignalInput {
  stageId: string;
  kind: SignalKind;
  minutes?: number | null | undefined;
  source: SignalSource;
  userId?: string | null | undefined;
  detectedAt?: Date;
}

export interface SignalView {
  id: string;
  tripId: string;
  stageId: string;
  kind: SignalKind;
  minutes: number | null;
  source: SignalSource;
  detectedAt: string;
  handledAt: string | null;
  outcome: SignalOutcome | null;
  message: string | null;
  executionId: string | null;
}

export type JourneyAlertKind = 'delay_minor' | 'healed' | 'heal_failed';

export function signalView(signal: ITripSignal, key: string): SignalView {
  return {
    id: String(signal._id),
    tripId: key,
    stageId: signal.stageId,
    kind: signal.kind,
    minutes: signal.minutes ?? null,
    source: signal.source,
    detectedAt: signal.detectedAt.toISOString(),
    handledAt: signal.handledAt?.toISOString() ?? null,
    outcome: signal.outcome ?? null,
    message: signal.message ?? null,
    executionId: signal.executionId ? String(signal.executionId) : null,
  };
}

/** Saves a signal unless the same stage and kind was seen in the last 30 minutes; then returns null. */
export async function recordSignal(trip: ITrip, input: SignalInput): Promise<ITripSignal | null> {
  const version = trip.currentJourneyVersion ?? 0;
  if (!version) return null;
  const detectedAt = input.detectedAt ?? clockNow();
  const recent = await TripSignal.exists({ tripId: trip._id, stageId: input.stageId, kind: input.kind, detectedAt: { $gt: new Date(detectedAt.getTime() - DEDUPE_MS) } }).exec();
  if (recent) return null;
  return TripSignal.create({
    tripId: trip._id,
    stageId: input.stageId,
    kind: input.kind,
    minutes: typeof input.minutes === 'number' ? Math.max(0, Math.round(input.minutes)) : null,
    source: input.source,
    userId: input.userId && isValidObjectId(input.userId) ? input.userId : null,
    version,
    detectedAt,
  });
}

/** Travellers and accepted circle members with an account: who gets journey.alert. */
async function alertRecipients(trip: ITrip): Promise<string[]> {
  const members = await CircleMember.find({ tripId: trip._id, inviteStatus: 'accepted', userId: { $ne: null } }, { userId: 1 }).lean().exec();
  return [...new Set([...travellerIdsOf(trip), ...members.map((m) => String(m.userId))])];
}

/** The "notify" step: a journey.alert to every traveller's and circle member's own room, so it reaches them off the trip screen too. */
export async function notifyJourneyAlert(trip: ITrip, kind: JourneyAlertKind, message: string, extra: { stageId: string; version?: number }): Promise<void> {
  const key = tripKey(trip);
  const payload = { tripId: key, kind, message, ...extra };
  for (const userId of await alertRecipients(trip)) emitToUser(userId, 'journey.alert', payload);
}

async function finish(signal: ITripSignal, outcome: SignalOutcome, fields: { message?: string; executionId?: string } = {}): Promise<ITripSignal> {
  signal.outcome = outcome;
  signal.handledAt = clockNow();
  signal.claimedAt = null;
  if (fields.message !== undefined) signal.message = fields.message;
  if (fields.executionId) signal.executionId = new Types.ObjectId(fields.executionId);
  await signal.save();
  return signal;
}

async function claim(signalId: string): Promise<ITripSignal | null> {
  const now = nowMs();
  return TripSignal.findOneAndUpdate(
    { _id: signalId, handledAt: null, $or: [{ claimedAt: null }, { claimedAt: { $lt: new Date(now - CLAIM_TTL_MS) } }] },
    { $set: { claimedAt: new Date(now) } },
    { new: true },
  ).exec();
}

/** delay and running_late always carry minutes (the contract needs them); a check-in without a number counts as DEFAULT_LATE_MIN. */
function signalMinutes(signal: ITripSignal): { minutes?: number } {
  if (typeof signal.minutes === 'number') return { minutes: signal.minutes };
  return signal.kind === 'delay' || signal.kind === 'running_late' ? { minutes: DEFAULT_LATE_MIN } : {};
}

async function startHeal(trip: ITrip, signal: ITripSignal, impact: { fromStageId: string; shift: IReplanChange['shift']; reason: string; cause: string }): Promise<string> {
  const change: IReplanChange = {
    stageId: impact.fromStageId,
    action: 'heal',
    signal: { stageId: signal.stageId, kind: signal.kind, ...signalMinutes(signal), source: signal.source, detectedAt: signal.detectedAt.toISOString() },
    reason: impact.reason,
    cause: impact.cause,
    signalId: String(signal._id),
    shift: impact.shift ?? null,
  };
  const goal = `Heal the journey: ${impact.reason}. Re-plan from stage ${impact.fromStageId} so every following event is still reached.`;
  const { execution, created } = await createExecution(`heal-${String(signal._id)}`, String(trip.ownerId), trip, goal, change);
  if (created) await enqueueAgentRun({ executionId: String(execution._id) });
  return String(execution._id);
}

export interface ProcessResult {
  /** 'busy' leaves the signal for the next watcher tick; 'skipped' means another process has it or it was already handled. */
  status: 'handled' | 'busy' | 'skipped';
  signal: ITripSignal | null;
}

/**
 * Runs the impact check for one signal. Minor: a warning on the current version and a journey.alert, no replan.
 * Otherwise a heal run is queued (outcome 'healing'). While another run holds the journey (JOURNEY_BUSY) the signal waits.
 */
export async function processSignal(signalId: string): Promise<ProcessResult> {
  const signal = await claim(signalId);
  if (!signal) return { status: 'skipped', signal: await TripSignal.findById(signalId).exec() };
  try {
    const trip = await findTrip(String(signal.tripId));
    if (nowMs() - signal.detectedAt.getTime() > SIGNAL_MAX_WAIT_MS) return { status: 'handled', signal: await finish(signal, 'expired') };
    if (await activeRunFor(trip)) {
      signal.claimedAt = null;
      await signal.save();
      return { status: 'busy', signal };
    }
    const { journey, statuses, booked } = await currentJourneyWithStatus(trip);
    const impact = assessImpact(journey, statuses, { stageId: signal.stageId, kind: signal.kind, minutes: signal.minutes }, booked);
    if (impact.verdict === 'ignore') return { status: 'handled', signal: await finish(signal, 'ignored', { message: impact.why }) };
    if (impact.verdict === 'minor') {
      await addJourneyWarning(trip, impact.warning);
      await notifyJourneyAlert(trip, 'delay_minor', impact.warning, { stageId: signal.stageId, version: journey.version });
      return { status: 'handled', signal: await finish(signal, 'minor', { message: impact.warning }) };
    }
    const executionId = await startHeal(trip, signal, impact);
    return { status: 'handled', signal: await finish(signal, 'healing', { message: impact.reason, executionId }) };
  } catch (err) {
    await TripSignal.updateOne({ _id: signal._id }, { $set: { claimedAt: null } }).exec();
    throw err;
  }
}

/** Records a signal and processes it at once. Returns null when it was a duplicate. */
export async function raiseSignal(trip: ITrip, input: SignalInput): Promise<ProcessResult | null> {
  const signal = await recordSignal(trip, input);
  if (!signal) return null;
  return processSignal(String(signal._id));
}

/** Processes every unhandled signal, oldest first. */
export async function processPendingSignals(limit = 100): Promise<number> {
  const pending = await TripSignal.find({ handledAt: null }, { _id: 1 }).sort({ detectedAt: 1 }).limit(limit).lean().exec();
  let handled = 0;
  for (const row of pending) {
    try {
      if ((await processSignal(String(row._id))).status === 'handled') handled += 1;
    } catch (err) {
      logger.error({ err, signalId: String(row._id) }, 'Could not process a trip signal');
    }
  }
  return handled;
}

// ── Heal results, called by the agent run ────────────────────────────────────────────────────────────────────────

export function healCause(change: IReplanChange): string {
  return change.cause ?? change.reason ?? 'Your plan was disrupted';
}

/** The heal summary for a saved heal: the agent's own line if it sent one, else one built from what changed. */
export function healSummaryFor(change: IReplanChange, base: Journey, next: Journey, fromAgent: unknown): string {
  if (typeof fromAgent === 'string' && fromAgent.trim()) return fromAgent.trim().slice(0, 300);
  return healSummaryOf(base, next, change.stageId, healCause(change));
}

export async function onHealSaved(execution: IAgentExecution, trip: ITrip, journey: Journey, healSummary: string): Promise<void> {
  const key = tripKey(trip);
  emitToTrip(key, 'journey.healed', { tripId: key, version: journey.version, healSummary });
  await notifyJourneyAlert(trip, 'healed', healSummary, { stageId: execution.change?.stageId ?? '', version: journey.version });
  if (execution.change?.signalId) await TripSignal.updateOne({ _id: execution.change.signalId }, { $set: { outcome: 'healed', message: healSummary } }).exec();
}

/** The agent's one line for the traveller on a failed heal (data.alert), e.g. "You'll be about 15 min late ...". */
function agentAlert(err: unknown): string | null {
  const details = err instanceof AppError ? (err.details as { alert?: unknown } | undefined) : undefined;
  return typeof details?.alert === 'string' && details.alert.trim() ? details.alert.trim() : null;
}

/**
 * A heal that found nothing (or was rejected) keeps the current version, adds a warning to it and tells everyone. The
 * agent's alert (how late the traveller will be) is used when it sent one, else a general note.
 */
export async function onHealFailed(execution: IAgentExecution, err: unknown): Promise<void> {
  try {
    const trip = await findTrip(String(execution.tripId));
    const { journey } = await currentJourneyWithStatus(trip);
    const text = agentAlert(err) ?? healFailedText(journey, execution.change?.stageId ?? '');
    await addJourneyWarning(trip, text);
    await notifyJourneyAlert(trip, 'heal_failed', text, { stageId: execution.change?.stageId ?? '', version: journey.version });
    if (execution.change?.signalId) await TripSignal.updateOne({ _id: execution.change.signalId }, { $set: { outcome: 'heal_failed', message: text } }).exec();
    logger.warn({ executionId: String(execution._id), err: err instanceof Error ? err.message : String(err) }, 'auto-heal found no way through');
  } catch (inner) {
    logger.error({ err: inner, executionId: String(execution._id) }, 'Could not record a failed heal');
  }
}

export async function listSignals(trip: ITrip, limit = 50): Promise<SignalView[]> {
  const key = tripKey(trip);
  const rows = await TripSignal.find({ tripId: trip._id }).sort({ detectedAt: -1 }).limit(limit).exec();
  return rows.map((r) => signalView(r, key));
}

export function assertDemoTools(enabled: boolean): void {
  if (!enabled) throw new AppError('NOT_FOUND', 'Demo tools are off (set DEMO_TOOLS=1)');
}
