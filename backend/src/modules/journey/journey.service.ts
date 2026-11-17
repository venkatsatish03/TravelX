import { z } from 'zod';
import { istDate } from '../../providers/live/ist.js';
import { AppError } from '../../shared/contracts/errors.js';
import { computeTotals, FreeDay, Journey, Stage, validateJourney } from '../../shared/contracts/journey.js';
import { Booking, JourneyVersion, Trip, type IJourneyVersion, type ITrip } from '../../shared/models.js';
import { emitToTrip } from '../../shared/sockets.js';
import { eventsOf, travellersOf, tripKey, type TripRole } from '../trips/trips.service.js';
import type { IStageStatus, JourneyReason, StageStatus } from './journey.model.js';

export interface JourneyDraft {
  title?: string;
  stages: unknown[];
  warnings?: string[];
  freeDays?: unknown[];
}

export interface SaveJourneyOptions {
  reason: JourneyReason;
  changedFromStageId?: string;
  restoredFrom?: number;
  healSummary?: string;
}

/** A stage as the app gets it: the Journey contract's stage plus its live status. */
export type StageView = Journey['stages'][number] & { status: StageStatus };
export type JourneyView = Omit<Journey, 'stages'> & { stages: StageView[] };
export type StatusMap = ReadonlyMap<string, StageStatus>;

function isDuplicateKey(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;
}

function parsed<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError('AI_OUTPUT_INVALID', `${what} does not match the Journey contract`, result.error.issues);
  return result.data;
}

export function buildJourney(trip: ITrip, draft: JourneyDraft, version: number): Journey {
  // A stage's status lives in the version's stageStatus list, not in the stored journey.
  const stages = parsed(z.array(Stage).min(1), draft.stages, 'The journey').map(({ status: _status, ...stage }) => stage);
  const travellers = travellersOf(trip);
  const check = validateJourney({ stages }, { events: eventsOf(trip) });
  if (check.errors.length) throw new AppError('AI_OUTPUT_INVALID', 'The journey breaks the trip timeline', { errors: check.errors });
  return parsed(
    Journey,
    {
      tripId: tripKey(trip),
      version,
      title: draft.title ?? trip.title,
      travellers,
      currency: 'INR',
      totals: computeTotals(stages, travellers),
      stages,
      // validateJourney's warnings name stage ids: for the logs and the AI team, not the traveller.
      warnings: [...new Set(draft.warnings ?? [])],
      ...(draft.freeDays?.length ? { freeDays: parsed(z.array(FreeDay), draft.freeDays, 'The free days') } : {}),
    },
    'The journey',
  );
}

async function nextVersion(trip: ITrip): Promise<number> {
  const latest = await JourneyVersion.findOne({ tripId: trip._id }, { version: 1 }).sort({ version: -1 }).lean().exec();
  return Math.max(latest?.version ?? 0, trip.currentJourneyVersion ?? 0) + 1;
}

/** Statuses on the current version for stages that are still in `journey` (same id), so on-board and done carry over. */
async function carriedStatus(trip: ITrip, journey: Journey): Promise<Pick<IJourneyVersion, 'stageStatus' | 'statusHistory'>> {
  const current = trip.currentJourneyVersion ? await JourneyVersion.findOne({ tripId: trip._id, version: trip.currentJourneyVersion }, { stageStatus: 1, statusHistory: 1 }).lean<IJourneyVersion>().exec() : null;
  const ids = new Set(journey.stages.map((s) => s.id));
  return { stageStatus: (current?.stageStatus ?? []).filter((s) => ids.has(s.stageId)), statusHistory: current?.statusHistory ?? [] };
}

export async function saveJourneyVersion(trip: ITrip, draft: JourneyDraft, createdBy: string, options: SaveJourneyOptions): Promise<Journey> {
  const version = await nextVersion(trip);
  const journey = buildJourney(trip, draft, version);
  const status = await carriedStatus(trip, journey);
  try {
    await JourneyVersion.create({
      tripId: trip._id,
      version,
      journey,
      createdBy,
      reason: options.reason,
      changedFromStageId: options.changedFromStageId ?? null,
      restoredFrom: options.restoredFrom ?? null,
      healSummary: options.healSummary ?? null,
      ...status,
    });
  } catch (err) {
    if (isDuplicateKey(err)) throw new AppError('JOURNEY_BUSY', 'Another change to this journey was saved first; reload and try again');
    throw err;
  }
  await Trip.updateOne({ _id: trip._id }, { $max: { currentJourneyVersion: version } }).exec();
  trip.currentJourneyVersion = Math.max(trip.currentJourneyVersion ?? 0, version);
  return journey;
}

export async function currentVersionRow(trip: ITrip): Promise<IJourneyVersion> {
  const version = trip.currentJourneyVersion ?? 0;
  const stored = version ? await JourneyVersion.findOne({ tripId: trip._id, version }).lean<IJourneyVersion>().exec() : null;
  if (!stored) throw new AppError('JOURNEY_NOT_READY', 'The journey for this trip is not ready yet');
  return stored;
}

export async function currentJourney(trip: ITrip): Promise<Journey> {
  return Journey.parse((await currentVersionRow(trip)).journey);
}

export function statusMapOf(row: Pick<IJourneyVersion, 'stageStatus'> | null | undefined): Map<string, StageStatus> {
  return new Map((row?.stageStatus ?? []).map((s: IStageStatus) => [s.stageId, s.status]));
}

/** Ids of the stages with a confirmed booking (a booking's legId is its stage id). These are locked for replans and heals. */
export async function bookedStageIds(trip: ITrip): Promise<Set<string>> {
  const rows = await Booking.find({ tripId: trip._id, status: 'confirmed' }, { legId: 1 }).lean().exec();
  return new Set(rows.map((r) => r.legId));
}

/** The current journey with its stage statuses and the ids of its booked stages. */
export async function currentJourneyWithStatus(trip: ITrip): Promise<{ journey: Journey; statuses: Map<string, StageStatus>; booked: Set<string>; row: IJourneyVersion }> {
  const [row, booked] = await Promise.all([currentVersionRow(trip), bookedStageIds(trip)]);
  return { journey: Journey.parse(row.journey), statuses: statusMapOf(row), booked, row };
}

export async function statusesFor(trip: ITrip, version: number): Promise<Map<string, StageStatus>> {
  return statusMapOf(await JourneyVersion.findOne({ tripId: trip._id, version }, { stageStatus: 1 }).lean<IJourneyVersion>().exec());
}

/** Adds a warning to the current version in place (no new version), e.g. an auto-heal note. Returns false if it was already there. */
export async function addJourneyWarning(trip: ITrip, warning: string): Promise<boolean> {
  const version = trip.currentJourneyVersion ?? 0;
  if (!version) return false;
  const res = await JourneyVersion.updateOne({ tripId: trip._id, version, 'journey.warnings': { $ne: warning } }, { $push: { 'journey.warnings': warning } }).exec();
  return res.modifiedCount > 0;
}

/** Moves the trip's start and end dates to the journey's first and last stage. Saves only if they changed. */
export async function syncTripDates(trip: ITrip, journey: Pick<Journey, 'totals'>): Promise<void> {
  trip.startDate = new Date(`${istDate(journey.totals.startAt)}T00:00:00+05:30`);
  trip.endDate = new Date(`${istDate(journey.totals.endAt)}T23:59:59+05:30`);
  if (trip.isModified()) await trip.save();
}

export function announceJourney(trip: ITrip, journey: Pick<Journey, 'version'>, options: SaveJourneyOptions): void {
  const key = tripKey(trip);
  emitToTrip(key, 'journey.updated', { tripId: key, version: journey.version, reason: options.reason, ...(options.changedFromStageId ? { changedFromStageId: options.changedFromStageId } : {}) });
}

/** A booked stage shows as locked. Circle members get no handoff links. */
export function journeyFor(journey: Journey, role: TripRole, statuses: StatusMap = new Map(), booked: ReadonlySet<string> = new Set()): JourneyView {
  const stages = journey.stages.map((stage) => ({ ...stage, ...(booked.has(stage.id) ? { locked: true } : {}), status: statuses.get(stage.id) ?? 'planned' }));
  if (role === 'traveller') return { ...journey, stages };
  return { ...journey, stages: stages.map(({ handoffUrl: _handoffUrl, ...stage }) => stage) };
}
