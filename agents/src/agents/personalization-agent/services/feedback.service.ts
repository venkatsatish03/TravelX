/**
 * Behavior and Feedback Capture Service.
 * Implements conservative signal aggregation without jumping to conclusions on single events.
 */

import { getLogger } from '../../../core/logger.js';
import { feedbackRepository } from '../repositories/feedback.repository.js';
import { preferenceRepository } from '../repositories/preference.repository.js';
import { FeedbackQueryInput, FeedbackSubmitInput } from '../schemas.js';
import { FeedbackAction, FeedbackEventRecord, PreferenceOrigin } from '../types.js';

const logger = getLogger('FeedbackService');

export class FeedbackService {
  /**
   * Records a user feedback event and evaluates if conservative behavioral signals warrant preference inference.
   */
  public async submitFeedback(
    userId: string,
    input: FeedbackSubmitInput,
  ): Promise<FeedbackEventRecord> {
    const feedbackId = `FBK-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const now = new Date().toISOString();

    const record: FeedbackEventRecord = {
      feedbackId,
      userId,
      entityType: input.entityType,
      entityId: input.entityId,
      action: input.action,
      rating: input.rating,
      comment: input.comment,
      context: input.context,
      sourceAgent: input.sourceAgent,
      tripId: input.tripId,
      timestamp: now,
    };

    await feedbackRepository.save(record);
    logger.info({ userId, action: input.action, entityId: input.entityId }, 'Feedback event captured');

    // Conservative Signal Aggregator:
    // Only infer if >= 3 consistent feedback actions occurred for this entity type or tag
    await this.aggregateSignalsSafely(userId, input.entityType);

    return record;
  }

  public async getFeedbackHistory(
    userId: string,
    query: FeedbackQueryInput = {},
  ): Promise<{ items: FeedbackEventRecord[]; total: number; page: number; limit: number }> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const { items, total } = await feedbackRepository.findByUser(
      userId,
      page,
      limit,
      query.entityType,
      query.action,
    );

    return { items, total, page, limit };
  }

  public async clearFeedbackHistory(userId: string): Promise<number> {
    const deletedCount = await feedbackRepository.deleteAllByUser(userId);
    logger.info({ userId, deletedCount }, 'Feedback history cleared');
    return deletedCount;
  }

  public async undoFeedback(userId: string, feedbackId: string): Promise<boolean> {
    const deleted = await feedbackRepository.deleteById(userId, feedbackId);
    logger.info({ userId, feedbackId, deleted }, 'Feedback event undone/deleted');
    return deleted;
  }

  /**
   * Evaluates recent feedback for recurring patterns.
   * Enforces rule: Never convert a single click or skip into a permanent preference.
   */
  private async aggregateSignalsSafely(userId: string, entityType: string): Promise<void> {
    const recent = await feedbackRepository.findByUser(userId, 1, 10, entityType);
    if (recent.total < 3) {
      // Under threshold — do not infer preferences yet
      return;
    }

    const positiveActions: FeedbackAction[] = [
      FeedbackAction.LIKE,
      FeedbackAction.SAVE,
      FeedbackAction.BOOK,
      FeedbackAction.COMPLETE,
      FeedbackAction.SELECT,
    ];

    const positiveCount = recent.items.filter(i => positiveActions.includes(i.action)).length;

    // If traveler consistently likes or selects this entity type across multiple sessions
    if (positiveCount >= 3) {
      const prefKey = `preferred_${entityType}_interest`.toLowerCase();
      const existing = await preferenceRepository.findByKey(userId, prefKey);

      // Never overwrite user-declared preference
      if (existing && existing.origin === PreferenceOrigin.USER_DECLARED) {
        return;
      }

      const now = new Date().toISOString();
      const inferredConfidence = Math.min(0.6, 0.3 + positiveCount * 0.05);

      await preferenceRepository.save({
        preferenceId: `PREF-${userId}-${prefKey}`.toLowerCase(),
        userId,
        category: 'activity_interests',
        preferenceKey: prefKey,
        preferenceValue: true,
        origin: PreferenceOrigin.OBSERVED_BEHAVIOR,
        confidenceScore: inferredConfidence,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
        lastObservedAt: now,
        decayPolicy: { halfLifeDays: 60, minimumConfidence: 0.15 },
        userConfirmed: false,
        isInferred: true,
        metadata: { inferredFromCount: positiveCount, entityType },
      });

      logger.info({ userId, prefKey, confidence: inferredConfidence }, 'Observed behavior preference updated');
    }
  }
}

export const feedbackService = new FeedbackService();

