import { isValidObjectId } from 'mongoose';
import { AppError } from '../../shared/contracts/errors.js';
import { AgentExecution, Trip, type IAgentExecution, type ITrip } from '../../shared/models.js';
import type { IReplanChange } from './agent-execution.model.js';
import { enqueueAgentRun } from '../../shared/queues.js';
import { todayIst } from '../../providers/live/ist.js';
import { preferencesOf } from '../profile/profile.read.js';
import { assertTraveller, findTrip, tripKey } from '../trips/trips.service.js';
import { nowMs } from '../../shared/clock.js';

export const TRIP_PLANNER_AGENT = 'trip_planner_agent';

export interface QueuedExecution {
  executionId: string;
  tripId: string;
  status: IAgentExecution['status'];
}

export interface ExecutionView {
  executionId: string;
  warnings: string[];
  tripId: string | null;
  status: string;
  mode: 'plan' | 'replan';
  question: string | null;
  suggestions: string[];
  steps: IAgentExecution['steps'];
  errorMessage: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

function isDuplicateKey(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;
}

export async function createExecution(requestId: string, userId: string, trip: ITrip, goal: string, change?: IReplanChange): Promise<{ execution: IAgentExecution; created: boolean }> {
  try {
    const execution = await AgentExecution.create({
      requestId,
      userId,
      tripId: trip._id,
      agent: TRIP_PLANNER_AGENT,
      goal,
      mode: change ? 'replan' : 'plan',
      ...(change ? { change } : {}),
      status: 'queued',
    });
    return { execution, created: true };
  } catch (err) {
    if (!isDuplicateKey(err)) throw err;
    const existing = await AgentExecution.findOne({ requestId }).exec();
    if (!existing || String(existing.userId) !== userId) throw new AppError('VALIDATION_FAILED', 'x-correlation-id was already used');
    return { execution: existing, created: false };
  }
}

/** A run that has not moved for this long is treated as dead, so a crashed worker can't block the trip forever. */
export const STALE_RUN_MS = 15 * 60000;

export async function activeRunFor(trip: ITrip): Promise<IAgentExecution | null> {
  return AgentExecution.findOne({ tripId: trip._id, status: { $in: ['queued', 'running'] }, updatedAt: { $gte: new Date(nowMs() - STALE_RUN_MS) } }).exec();
}

export async function assertJourneyIdle(trip: ITrip): Promise<void> {
  const active = await activeRunFor(trip);
  if (active) throw new AppError('JOURNEY_BUSY', 'Another change to this journey is still running; wait for it to finish', { executionId: String(active._id), mode: active.mode ?? 'plan' });
}

export const DRAFT_TRIP_TITLE = 'New trip';

async function draftTrip(ownerId: string): Promise<ITrip> {
  const home = (await preferencesOf(ownerId)).homeCity;
  if (!home) throw new AppError('VALIDATION_FAILED', 'Set a home city in your preferences, or send a tripId', { field: 'origin', reason: 'no_home_city' });
  const today = todayIst();
  return Trip.create({
    ownerId,
    travellers: 1,
    title: DRAFT_TRIP_TITLE,
    origin: { label: home.label ?? home.name, name: home.name, formatted: home.name, lat: home.lat, lng: home.lng, city: home.city ?? home.name, state: '', placeId: `home:${home.lat},${home.lng}` },
    destinations: [],
    startDate: new Date(`${today}T00:00:00+05:30`),
    endDate: new Date(`${today}T23:59:59+05:30`),
    status: 'draft',
    currency: 'INR',
  });
}

export async function startTripFromMessage(userId: string, requestId: string, message: string): Promise<QueuedExecution> {
  const existing = await AgentExecution.findOne({ requestId }).exec();
  if (existing) {
    if (String(existing.userId) !== userId) throw new AppError('VALIDATION_FAILED', 'x-correlation-id was already used');
    return { executionId: String(existing._id), tripId: await tripKeyFor(existing.tripId) ?? '', status: existing.status };
  }
  const trip = await draftTrip(userId);
  const { execution, created } = await createExecution(requestId, userId, trip, message);
  if (!created) await Trip.deleteOne({ _id: trip._id }).exec();
  const executionId = String(execution._id);
  if (created) await enqueueAgentRun({ executionId });
  return { executionId, tripId: created ? tripKey(trip) : (await tripKeyFor(execution.tripId)) ?? '', status: execution.status };
}

/**
 * The goal for a message on a trip. An answer to the planner's open question ("When do you want to go to Goa?" ->
 * "Tomorrow") is sent with the request it answers, so the planner still knows where to go. The app already sends
 * the whole exchange ("<request>\n\nTavira asked: …\nMy answer: …"); such a message, or one that repeats the request,
 * is sent as it is.
 */
export const REPLY_MARKER = 'Tavira asked:';

export async function goalFor(trip: ITrip, message: string): Promise<string> {
  if (message.includes(REPLY_MARKER)) return message;
  const last = await AgentExecution.findOne({ tripId: trip._id }).sort({ createdAt: -1, _id: -1 }).exec();
  if (!last || last.status !== 'awaiting_input' || (last.mode ?? 'plan') !== 'plan' || !last.question) return message;
  if (message.includes(last.goal.trim())) return message;
  return `${last.goal}\n\n${REPLY_MARKER} ${last.question}\nMy answer: ${message}`;
}

export async function sendMessage(userId: string, requestId: string, tripId: string, message: string): Promise<QueuedExecution> {
  const trip = await findTrip(tripId);
  await assertTraveller(trip, userId);
  const { execution, created } = await createExecution(requestId, userId, trip, await goalFor(trip, message));
  const executionId = String(execution._id);
  if (created) await enqueueAgentRun({ executionId });
  return { executionId, tripId: tripKey(trip), status: execution.status };
}

async function tripKeyFor(tripId: unknown): Promise<string | null> {
  if (!tripId) return null;
  try {
    return tripKey(await findTrip(String(tripId)));
  } catch {
    return String(tripId);
  }
}

export async function getExecution(executionId: string, userId: string): Promise<ExecutionView> {
  const execution = isValidObjectId(executionId) ? await AgentExecution.findById(executionId).exec() : null;
  if (!execution || String(execution.userId) !== userId) throw new AppError('NOT_FOUND', `No execution '${executionId}'`);
  return {
    executionId: String(execution._id),
    tripId: await tripKeyFor(execution.tripId),
    status: execution.status,
    mode: execution.mode ?? 'plan',
    question: execution.question ?? null,
    suggestions: execution.suggestions ?? [],
    steps: execution.steps,
    errorMessage: execution.errorMessage ?? null,
    warnings: execution.warnings ?? [],
    startedAt: execution.startedAt,
    finishedAt: execution.finishedAt ?? null,
  };
}
