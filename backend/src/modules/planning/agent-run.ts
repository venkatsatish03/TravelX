import { runAgent } from '../../integrations/ai/client.js';
import { signToolToken } from '../../integrations/ai/tokens.js';
import { config } from '../../shared/config.js';
import { NeedsInputData, PlanModeData, ReplanChange, ReplanModeData, type AgentMode, type AgentRequest, type AgentResponse } from '../../shared/contracts/agent.js';
import { AppError } from '../../shared/contracts/errors.js';
import type { Journey } from '../../shared/contracts/journey.js';
import { TripPlans } from '../../shared/contracts/plan.js';
import { logger } from '../../shared/logger.js';
import { AgentExecution, type IAgentExecution, type ITrip } from '../../shared/models.js';
import type { AgentRunJob } from '../../shared/queues.js';
import { emitToTrip } from '../../shared/sockets.js';
import { istDate } from '../../providers/live/ist.js';
import { applyPlannedTrip, saveAgentJourney } from '../journey/journey.agent.js';
import { currentJourneyWithStatus } from '../journey/journey.service.js';
import { withShift } from '../autoheal/autoheal.impact.js';
import { healSummaryFor, onHealFailed, onHealSaved } from '../autoheal/autoheal.service.js';
import { travellerProfile } from '../profile/profile.read.js';
import { eventsOf, findTrip, savePlanVersion, travellersOf, tripDeadline, tripKey, tripPoints } from '../trips/trips.service.js';
import { now as clockNow } from '../../shared/clock.js';
import { CLONE_MESSAGE } from '../community/clone-message.js';

function emitUpdate(execution: IAgentExecution, key: string, extra: { step?: string; message?: string; question?: string; suggestions?: string[] } = {}): void {
  emitToTrip(key, 'agent.execution.updated', {
    executionId: String(execution._id),
    tripId: key,
    status: execution.status,
    agent: execution.agent,
    ...extra,
  });
}

export function agentContext(trip: ITrip): Record<string, unknown> {
  return {
    toolBaseUrl: config.PUBLIC_BASE_URL,
    trip: {
      id: tripKey(trip),
      title: trip.title,
      status: trip.status,
      travellers: travellersOf(trip),
      origin: trip.origin.label,
      destination: trip.destinations[0]?.label ?? null,
      startDate: istDate(trip.startDate.toISOString()),
      endDate: istDate(trip.endDate.toISOString()),
      deadline: tripDeadline(trip),
      // A draft trip (started from a message) carries today as a placeholder; only later trips have dates the traveller set.
      datesSet: trip.status !== 'draft',
    },
    events: eventsOf(trip),
    ...tripPoints(trip),
    travellers: travellersOf(trip),
    criticalEvents: (trip.criticalEvents ?? []).map((event) => ({
      label: event.label,
      date: new Date(event.date).toISOString(),
      location: event.location,
      mustArriveBefore: event.mustArriveBefore ? new Date(event.mustArriveBefore).toISOString() : undefined,
    })),
    ...(trip.sourceItinerary ? { sourceItinerary: trip.sourceItinerary } : {}),
  };
}

export async function ownerContext(trip: ITrip): Promise<{ preferences: Record<string, unknown>; travellerAge: number | null }> {
  const { preferences, travellerAge } = await travellerProfile(String(trip.ownerId));
  return { preferences, travellerAge };
}

async function modeContext(trip: ITrip, execution: IAgentExecution): Promise<{ context: Record<string, unknown>; base?: Journey }> {
  if (execution.mode !== 'replan') return { context: {} };
  if (!execution.change) throw new AppError('VALIDATION_FAILED', 'A replan run needs a change');
  const { stageId, action, hint, signal, reason } = execution.change;
  const current = await currentJourneyWithStatus(trip);
  // An on-board heal: the traveller is on the delayed stage, so it ends later before anything is re-planned.
  const shifted = action === 'heal' ? withShift(current.journey, execution.change.shift) : current.journey;
  // Stages carry their status (Stage.status) as well as the stageStatus map; the agent returns unchanged stages as sent.
  // A stage with a confirmed booking is sent locked, so the agent keeps it as it keeps events.
  const base = { ...shifted, stages: shifted.stages.map((s) => ({ ...s, ...(current.booked.has(s.id) ? { locked: true } : {}), status: current.statuses.get(s.id) ?? 'planned' })) };
  const stageStatus = Object.fromEntries(current.statuses);
  const draft = { stageId, action, ...(hint ? { hint } : {}), ...(action === 'heal' && signal ? { signal } : {}), ...(action === 'heal' && reason ? { reason } : {}) };
  const checked = ReplanChange.safeParse(draft);
  if (!checked.success) throw new AppError('VALIDATION_FAILED', 'The replan change does not match the ReplanChange contract', checked.error.issues);
  const change = checked.data;
  return { context: { currentJourney: base, change, ...(Object.keys(stageStatus).length ? { stageStatus } : {}) }, base };
}

export const AI_NOT_CONFIGURED = 'AI service not configured';

/**
 * The plan run a community clone queued: the agent plans the source itinerary for the trip's own travellers, dates and
 * origin (context.cloneRun), and the plan can't lower the travellers the clone asked for.
 */
function isCloneRun(execution: IAgentExecution, trip: ITrip): boolean {
  return execution.mode !== 'replan' && Boolean(trip.sourceItinerary) && execution.goal === CLONE_MESSAGE;
}

async function callAgent(execution: IAgentExecution, trip: ITrip, key: string): Promise<{ res: AgentResponse; base?: Journey }> {
  if (!config.AI_SERVICE_URL) throw new AppError('AI_SERVICE_FAILED', AI_NOT_CONFIGURED);
  const userId = String(execution.userId);
  const mode: AgentMode = execution.mode ?? 'plan';
  const { context, base } = await modeContext(trip, execution);
  const request: AgentRequest = {
    requestId: execution.requestId,
    userId,
    tripId: key,
    agent: execution.agent,
    mode,
    message: execution.goal,
    context: { ...agentContext(trip), ...(await ownerContext(trip)), ...context, ...(isCloneRun(execution, trip) ? { cloneRun: true } : {}) },
    approval: null,
  };
  const res = await runAgent(request, signToolToken({ sub: userId, tripId: key, requestId: execution.requestId }));
  if (res.status === 'failed') {
    const why = res.warnings.length ? `: ${res.warnings.join('; ')}` : '';
    const alert = typeof res.data.alert === 'string' && res.data.alert.trim() ? res.data.alert.trim() : undefined;
    throw new AppError('AI_SERVICE_FAILED', `AI service reported the run as failed${why}`, { warnings: res.warnings, ...(alert ? { alert } : {}) });
  }
  return base ? { res, base } : { res };
}

function shaped<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: unknown } } }, value: unknown, what: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new AppError('AI_OUTPUT_INVALID', what, parsed.error.issues);
  return parsed.data;
}

async function saveLegacyPlans(key: string, data: AgentResponse['data'], userId: string, warnings: string[]): Promise<number | null> {
  if (data.plans === undefined) return null;
  const plans = TripPlans.safeParse(data.plans);
  if (!plans.success) {
    warnings.push('The deprecated plans in the answer were not valid and were not saved');
    return null;
  }
  return (await savePlanVersion(key, plans.data, userId, warnings)).version;
}

async function saveJourneyFrom(execution: IAgentExecution, trip: ITrip, res: AgentResponse, base?: Journey): Promise<void> {
  const userId = String(execution.userId);
  if (execution.mode === 'replan') {
    const { journey } = shaped(ReplanModeData, res.data, 'A replan answer needs data.journey');
    const change = execution.change!;
    if (change.action === 'heal') {
      let summary = '';
      const saved = await saveAgentJourney(trip, journey, {
        requestId: execution.requestId,
        createdBy: userId,
        reason: 'auto_heal',
        action: 'heal',
        changedFromStageId: change.stageId,
        ...(base ? { base } : {}),
        summarize: (next) => (summary = healSummaryFor(change, base ?? next, next, res.warnings[0])),
      });
      await onHealSaved(execution, trip, saved, summary);
      return;
    }
    await saveAgentJourney(trip, journey, { requestId: execution.requestId, createdBy: userId, reason: change.action, changedFromStageId: change.stageId, ...(base ? { base } : {}) });
    return;
  }
  const { trip: planned, journey } = shaped(PlanModeData, res.data, 'A plan answer needs data.trip and data.journey');
  await applyPlannedTrip(trip, planned, { keepTravellers: isCloneRun(execution, trip) });
  await saveAgentJourney(trip, journey, { requestId: execution.requestId, createdBy: userId, reason: 'plan' });
}

function warningsOf(err: unknown): string[] {
  const details = err instanceof AppError ? (err.details as { warnings?: unknown } | undefined) : undefined;
  return Array.isArray(details?.warnings) ? details.warnings.filter((w): w is string => typeof w === 'string') : [];
}

async function markFailed(execution: IAgentExecution, key: string, err: unknown): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  execution.status = 'failed';
  execution.errorMessage = err instanceof AppError ? `${err.code}: ${message}` : message;
  execution.finishedAt = clockNow();
  const warnings = warningsOf(err);
  if (warnings.length) execution.warnings = warnings;
  try {
    await execution.save();
  } catch (saveErr) {
    logger.error({ err: saveErr, executionId: String(execution._id) }, 'Could not mark execution failed');
  }
  emitUpdate(execution, key, { message: execution.errorMessage });
}

async function pause(execution: IAgentExecution, key: string, res: AgentResponse): Promise<void> {
  const asked = res.status === 'needs_input' ? shaped(NeedsInputData, res.data, 'needs_input requires data.question') : null;
  const question = asked ? asked.question : res.data.question;
  const suggestions = asked?.suggestions?.length ? asked.suggestions : undefined;
  execution.status = res.status === 'needs_input' ? 'awaiting_input' : 'awaiting_approval';
  execution.question = question ?? null;
  execution.suggestions = suggestions;
  await execution.save();
  emitUpdate(execution, key, { ...(question ? { question } : {}), ...(suggestions ? { suggestions } : {}) });
}

export async function runAgentJob({ executionId }: AgentRunJob): Promise<void> {
  const execution = await AgentExecution.findById(executionId).exec();
  if (!execution) {
    logger.error({ executionId }, 'agent-run job for missing execution');
    return;
  }
  if (execution.status === 'completed') return;

  let key = String(execution.tripId);
  try {
    const trip = await findTrip(key);
    key = tripKey(trip);

    execution.status = 'running';
    execution.errorMessage = undefined;
    await execution.save();
    emitUpdate(execution, key);

    const { res, base } = await callAgent(execution, trip, key);
    const warnings = [...res.warnings];
    execution.warnings = warnings;
    if (res.status === 'needs_input' || res.status === 'requires_approval') {
      await pause(execution, key, res);
      return;
    }

    await saveJourneyFrom(execution, trip, res, base);
    const planVersion = await saveLegacyPlans(key, res.data, String(execution.userId), warnings);

    execution.status = 'completed';
    execution.warnings = warnings;
    execution.finishedAt = clockNow();
    await execution.save();
    emitUpdate(execution, key);
    if (planVersion !== null) emitToTrip(key, 'trip.plan.ready', { tripId: key, version: planVersion, warnings });
  } catch (err) {
    await markFailed(execution, key, err);
    if (execution.change?.action === 'heal') await onHealFailed(execution, err);
    throw err;
  }
}
