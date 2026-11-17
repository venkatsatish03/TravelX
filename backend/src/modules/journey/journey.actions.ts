import { AppError } from '../../shared/contracts/errors.js';
import { isArrivalAnchor, isFixedEvent, Journey, type Stage } from '../../shared/contracts/journey.js';
import { AgentExecution, JourneyVersion, type ITrip } from '../../shared/models.js';
import { enqueueAgentRun } from '../../shared/queues.js';
import { emitToTrip } from '../../shared/sockets.js';
import type { IReplanChange } from '../planning/agent-execution.model.js';
import { assertJourneyIdle, createExecution } from '../planning/planning.service.js';
import { assertTraveller, assertTripMember, findTrip, tripKey } from '../trips/trips.service.js';
import { announceJourney, bookedStageIds, currentJourneyWithStatus, currentVersionRow, journeyFor, saveJourneyVersion, statusesFor, syncTripDates, type JourneyView, type SaveJourneyOptions, type StatusMap } from './journey.service.js';
import { HELD_STATUSES, type IStageStatus, type JourneyReason, type SettableStageStatus, type StageStatus } from './journey.model.js';
import { now as clockNow } from '../../shared/clock.js';

export interface JourneyVersionView {
  version: number;
  reason: JourneyReason;
  changedFromStageId: string | null;
  healSummary: string | null;
  createdAt: Date;
}

export interface StageStatusView {
  tripId: string;
  stageId: string;
  status: StageStatus;
  version: number;
  updatedAt: string;
}

function stageOf(journey: Journey, stageId: string): Stage {
  const stage = journey.stages.find((s) => s.id === stageId);
  if (!stage) throw new AppError('STAGE_NOT_FOUND', `No stage '${stageId}' in journey version ${journey.version}`);
  return stage;
}

/**
 * Fixed events (including "Arrive at …" anchors), stages the agent marked locked, on-board and done stages, and stages
 * with a confirmed booking can't be replanned. Sightseeing stops can.
 */
function assertUnlocked(stage: Stage, statuses: StatusMap = new Map(), booked: ReadonlySet<string> = new Set()): void {
  const status = statuses.get(stage.id);
  if (status && HELD_STATUSES.includes(status)) throw new AppError('STAGE_LOCKED', `Stage '${stage.id}' is ${status === 'done' ? 'done' : 'on board'} and keeps its time and place`, { stageId: stage.id, reason: status });
  if (isFixedEvent(stage)) {
    const what = stage.event && isArrivalAnchor(stage.event.label) ? 'an arrival anchor' : 'an event';
    throw new AppError('STAGE_LOCKED', `Stage '${stage.id}' is ${what} and keeps its time and place`, { stageId: stage.id, reason: 'event' });
  }
  if (stage.locked) throw new AppError('STAGE_LOCKED', `Stage '${stage.id}' is locked`, { stageId: stage.id, reason: 'locked' });
  if (booked.has(stage.id)) throw new AppError('STAGE_LOCKED', `Stage '${stage.id}' is booked`, { stageId: stage.id, reason: 'booked' });
}

async function travellerTrip(tripId: string, userId: string): Promise<ITrip> {
  const trip = await findTrip(tripId);
  await assertTraveller(trip, userId);
  return trip;
}

async function repeatOf(requestId: string, userId: string): Promise<{ executionId: string } | null> {
  const existing = await AgentExecution.findOne({ requestId }).exec();
  if (!existing) return null;
  if (String(existing.userId) !== userId) throw new AppError('VALIDATION_FAILED', 'x-correlation-id was already used');
  return { executionId: String(existing._id) };
}

async function startReplan(userId: string, requestId: string, trip: ITrip, goal: string, change: IReplanChange): Promise<{ executionId: string }> {
  const { execution, created } = await createExecution(requestId, userId, trip, goal, change);
  if (created) await enqueueAgentRun({ executionId: String(execution._id) });
  return { executionId: String(execution._id) };
}

export async function requestAlternative(userId: string, requestId: string, tripId: string, stageId: string, hint?: string): Promise<{ executionId: string }> {
  const trip = await travellerTrip(tripId, userId);
  const repeat = await repeatOf(requestId, userId);
  if (repeat) return repeat;
  const { journey, statuses, booked } = await currentJourneyWithStatus(trip);
  const stage = stageOf(journey, stageId);
  assertUnlocked(stage, statuses, booked);
  // The planner found no other way for this stage (a cab with no auto or metro option): say so now, no agent run.
  if (stage.alternativesAvailable === false) {
    throw new AppError('NO_ALTERNATIVE', `There's no other way to do ${stage.title}, so it stays in your plan`, { stageId, reason: 'none_available' });
  }
  await assertJourneyIdle(trip);
  const goal = `Find an alternative to ${stage.title}${hint ? ` (${hint})` : ''}`;
  return startReplan(userId, requestId, trip, goal, { stageId, action: 'alternative', ...(hint ? { hint } : {}) });
}

export async function requestStageRemoval(userId: string, requestId: string, tripId: string, stageId: string): Promise<{ executionId: string }> {
  const trip = await travellerTrip(tripId, userId);
  const repeat = await repeatOf(requestId, userId);
  if (repeat) return repeat;
  const { journey, statuses, booked } = await currentJourneyWithStatus(trip);
  const stage = stageOf(journey, stageId);
  assertUnlocked(stage, statuses, booked);
  await assertJourneyIdle(trip);
  return startReplan(userId, requestId, trip, `Remove ${stage.title} from the journey`, { stageId, action: 'remove' });
}

async function saveAndAnnounce(trip: ITrip, journey: Journey, userId: string, options: SaveJourneyOptions): Promise<JourneyView> {
  const saved = await saveJourneyVersion(trip, { title: journey.title, stages: journey.stages, warnings: journey.warnings, ...(journey.freeDays ? { freeDays: journey.freeDays } : {}) }, userId, options);
  await syncTripDates(trip, saved);
  announceJourney(trip, saved, options);
  const [statuses, booked] = await Promise.all([statusesFor(trip, saved.version), bookedStageIds(trip)]);
  return journeyFor(saved, 'traveller', statuses, booked);
}

export async function selectStageAlternative(
  userId: string,
  tripId: string,
  stageId: string,
  alternativeId: string,
): Promise<JourneyView> {
  const trip = await travellerTrip(tripId, userId);
  await assertJourneyIdle(trip);
  const { journey, statuses, booked } = await currentJourneyWithStatus(trip);
  const stage = stageOf(journey, stageId);
  assertUnlocked(stage, statuses, booked);

  const alt = (stage.alternatives ?? []).find((a) => a.id === alternativeId);
  if (!alt) {
    throw new AppError('INVALID_SELECTION', `Alternative '${alternativeId}' not found for stage '${stageId}'`);
  }

  // Replace stage with chosen alternative option
  const updatedStage: Stage = {
    ...stage,
    title: alt.title,
    subtitle: alt.subtitle ?? stage.subtitle,
    amount: alt.amount ?? stage.amount,
    valueState: alt.valueState ?? stage.valueState,
    startAt: alt.startAt ?? stage.startAt,
    endAt: alt.endAt ?? stage.endAt,
    durationMin: alt.durationMin ?? stage.durationMin,
    mode: alt.mode ?? stage.mode,
    handoffUrl: alt.handoffUrl ?? stage.handoffUrl,
    source: alt.source ?? stage.source,
  };

  const stageIndex = journey.stages.findIndex((s) => s.id === stageId);
  const stages = [...journey.stages];
  stages[stageIndex] = updatedStage;

  return saveAndAnnounce(trip, { ...journey, stages }, userId, {
    reason: 'alternative',
    changedFromStageId: stageId,
  });
}

export async function removeExtra(userId: string, tripId: string, stageId: string, extraId: string): Promise<JourneyView> {
  const trip = await travellerTrip(tripId, userId);
  const { journey } = await currentJourneyWithStatus(trip);
  const stage = stageOf(journey, stageId);
  if (!stage.extras.some((e) => e.id === extraId)) throw new AppError('STAGE_NOT_FOUND', `Stage '${stageId}' has no extra '${extraId}'`);
  await assertJourneyIdle(trip);
  const stages = journey.stages.map((s) => (s.id === stageId ? { ...s, extras: s.extras.filter((e) => e.id !== extraId) } : s));
  return saveAndAnnounce(trip, { ...journey, stages }, userId, { reason: 'remove', changedFromStageId: stageId });
}

export async function undoJourney(userId: string, tripId: string): Promise<JourneyView> {
  const trip = await travellerTrip(tripId, userId);
  const current = await currentVersionRow(trip);
  await assertJourneyIdle(trip);
  const from = current.restoredFrom ?? current.version;
  const previous = from > 1 ? await JourneyVersion.findOne({ tripId: trip._id, version: from - 1 }).lean().exec() : null;
  if (!previous) throw new AppError('NOTHING_TO_UNDO', `Journey version ${current.version} has nothing before it to go back to`);
  const restored = Journey.parse(previous.journey);
  try {
    return await saveAndAnnounce(trip, restored, userId, { reason: 'undo', restoredFrom: previous.restoredFrom ?? previous.version });
  } catch (err) {
    if (err instanceof AppError && err.code === 'AI_OUTPUT_INVALID') throw new AppError('NOTHING_TO_UNDO', `Journey version ${previous.version} no longer fits the trip's events`, err.details);
    throw err;
  }
}

export async function listVersions(userId: string, tripId: string): Promise<JourneyVersionView[]> {
  const trip = await findTrip(tripId);
  await assertTripMember(trip, userId);
  const rows = await JourneyVersion.find({ tripId: trip._id }, { version: 1, reason: 1, changedFromStageId: 1, healSummary: 1, createdAt: 1 }).sort({ version: -1 }).lean().exec();
  return rows.map((r) => ({ version: r.version, reason: r.reason, changedFromStageId: r.changedFromStageId ?? null, healSummary: r.healSummary ?? null, createdAt: r.createdAt }));
}

/**
 * Stores a traveller's live status for a stage on the current version (no new version). On-board and done stages are
 * then locked for replans. Every change is kept in statusHistory. Emits stage.status.updated to the trip room.
 */
export async function setStageStatus(userId: string, tripId: string, stageId: string, status: SettableStageStatus): Promise<StageStatusView> {
  const trip = await travellerTrip(tripId, userId);
  const { journey, row } = await currentJourneyWithStatus(trip);
  stageOf(journey, stageId);
  const updatedAt = clockNow();
  const entry = { stageId, status, updatedAt, updatedBy: userId } as unknown as IStageStatus;
  const stageStatus = [...(row.stageStatus ?? []).filter((s) => s.stageId !== stageId), entry];
  const res = await JourneyVersion.updateOne(
    { _id: row._id },
    { $set: { stageStatus }, $push: { statusHistory: { ...entry, version: row.version } } },
  ).exec();
  if (!res.matchedCount) throw new AppError('JOURNEY_BUSY', 'The journey changed while the status was saved; reload and try again');
  const key = tripKey(trip);
  emitToTrip(key, 'stage.status.updated', { tripId: key, stageId, status });
  return { tripId: key, stageId, status, version: row.version, updatedAt: updatedAt.toISOString() };
}
