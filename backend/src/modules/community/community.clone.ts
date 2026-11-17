import { SourceItinerary } from '../../shared/contracts/community.js';
import { AppError } from '../../shared/contracts/errors.js';
import { isDuplicateKeyError } from '../../shared/batch.js';
import { AgentExecution, Trip, type ITrip } from '../../shared/models.js';
import { istIso } from '../../providers/live/ist.js';
import { sendMessage } from '../planning/planning.service.js';
import { createTrip, tripKey } from '../trips/trips.service.js';
import { CLONE_MESSAGE } from './clone-message.js';
import { CommunityTrip, type ICommunityTrip } from './community.model.js';
import type { CloneBody } from './community.schemas.js';
import { detailOf, viewableCommunityTrip } from './community.service.js';

export { CLONE_MESSAGE };

export interface CloneResult {
  tripId: string;
  executionId: string;
}

function sourceItinerary(doc: ICommunityTrip, userId: string): SourceItinerary {
  const detail = detailOf(doc, userId);
  return SourceItinerary.parse({
    communityTripId: detail.id,
    version: detail.version,
    title: detail.title,
    origin: detail.origin,
    destination: detail.destination,
    durationDays: detail.durationDays,
    season: detail.season,
    legs: detail.itinerary,
    costs: detail.costs,
    experience: detail.experience,
    tips: detail.tips,
  });
}

async function existingClone(userId: string, cloneKey: string, communityTripId: string): Promise<ITrip | null> {
  const trip = await Trip.findOne({ ownerId: userId, cloneKey }).exec();
  if (trip && String(trip.clonedFrom?.communityTripId) !== communityTripId) {
    throw new AppError('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used to clone a different trip');
  }
  return trip;
}

async function plannerFor(trip: ITrip, userId: string, requestId: string): Promise<CloneResult> {
  const execution = await AgentExecution.findOne({ tripId: trip._id }).sort({ startedAt: 1, _id: 1 }).exec();
  if (execution) return { tripId: tripKey(trip), executionId: String(execution._id) };
  const queued = await sendMessage(userId, requestId, tripKey(trip), CLONE_MESSAGE);
  return { tripId: queued.tripId, executionId: queued.executionId };
}

export async function cloneCommunityTrip(cid: string, userId: string, requestId: string, cloneKey: string | undefined, body: CloneBody): Promise<CloneResult> {
  if (!cloneKey) throw new AppError('IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header to clone a trip');
  const doc = await viewableCommunityTrip(cid, userId);
  const communityTripId = String(doc._id);
  const repeat = await existingClone(userId, cloneKey, communityTripId);
  if (repeat) return plannerFor(repeat, userId, requestId);

  const endDate = istIso(body.startDate, '12:00', doc.durationDays - 1).slice(0, 10);
  let created: { id: string };
  try {
    created = await createTrip(
      {
        origin: body.origin,
        destination: doc.destination,
        startDate: body.startDate,
        endDate,
        deadline: null,
        deadlineLabel: null,
        travellers: body.travellers,
        budgetPerPerson: body.budgetPerPerson ?? null,
        purpose: doc.travelStyle.includes('business') ? 'business' : 'leisure',
      },
      userId,
      { clone: { clonedFrom: { communityTripId, version: doc.version, authorId: String(doc.authorId) }, sourceItinerary: sourceItinerary(doc, userId), cloneKey }, arrivalAnchor: true },
    );
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
    const raced = await existingClone(userId, cloneKey, communityTripId);
    if (!raced) throw err;
    return plannerFor(raced, userId, requestId);
  }
  await CommunityTrip.updateOne({ _id: doc._id }, { $inc: { clones: 1 } }).exec();
  return plannerFor(await Trip.findById(created.id).orFail().exec(), userId, requestId);
}
