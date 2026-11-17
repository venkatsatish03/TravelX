import { AppError } from '../../shared/contracts/errors.js';
import { isDuplicateKeyError } from '../../shared/batch.js';
import { CommunityTrip } from '../community/community.model.js';
import { isAuthor, viewableCommunityTrip } from '../community/community.service.js';
import { Report } from './moderation.model.js';

export const REPORTS_TO_HOLD = 3;

export async function reportCommunityTrip(cid: string, userId: string, reason: string): Promise<{ reported: true }> {
  const doc = await viewableCommunityTrip(cid, userId);
  if (isAuthor(doc, userId)) throw new AppError('VALIDATION_FAILED', "You can't report your own trip");
  try {
    await Report.create({ communityTripId: doc._id, userId, reason });
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
    return { reported: true };
  }
  const reporters = await Report.countDocuments({ communityTripId: doc._id }).exec();
  if (reporters >= REPORTS_TO_HOLD) {
    await CommunityTrip.updateOne({ _id: doc._id, heldForReview: false }, { $set: { status: 'unlisted', heldForReview: true } }).exec();
  }
  return { reported: true };
}
