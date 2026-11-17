import { preferenceLearner } from './preference-learner.js';
import { crossUserAggregator } from './cross-user-aggregator.js';
import { rollbackManager } from './rollback-manager.js';
import { repositoryContainer } from '../../data/container/container.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { logger } from '../../shared/logger/logger.js';

export interface FeedbackIngestionPayload {
  userId: string;
  tripId?: string;
  agent: string;
  rating: number; // 1-5
  feedbackText: string;
  category: 'PREFERENCE_CORRECTION' | 'VERIFIED_OUTCOME' | 'GENERAL_OBSERVATION';
  explicitPreferenceUpdate?: {
    key: string;
    value: unknown;
  };
  verifiedOutcome?: Record<string, unknown>;
}

export class RslService {
  public async ingestFeedback(feedback: FeedbackIngestionPayload): Promise<ILearningRecord | null> {
    logger.info({ userId: feedback.userId, agent: feedback.agent, category: feedback.category }, 'Ingesting traveler feedback for RSL');

    // 1. If explicit preference update is provided, update personal learning
    if (feedback.explicitPreferenceUpdate) {
      return preferenceLearner.recordPersonalPreference({
        userId: feedback.userId,
        agent: feedback.agent,
        domain: feedback.category,
        patternKey: feedback.explicitPreferenceUpdate.key,
        preferenceData: { value: feedback.explicitPreferenceUpdate.value },
        isExplicitInstruction: true,
        actorId: feedback.userId,
        reason: feedback.feedbackText
      });
    }

    // 2. If verified outcome is reported (e.g. actual wait time at airport or consulate)
    if (feedback.verifiedOutcome) {
      const patternKey = `outcome_${feedback.agent}_${Date.now()}`;
      return crossUserAggregator.stageCollectivePattern({
        agent: feedback.agent,
        domain: 'VERIFIED_OUTCOME',
        patternKey,
        anonymizedInsight: feedback.verifiedOutcome,
        confidenceScore: feedback.rating >= 4 ? 0.9 : 0.6,
        sampleCount: 1,
        actorId: 'system_rsl_ingest',
        reason: `Aggregated from verified outcome (Rating: ${feedback.rating}/5)`
      });
    }

    return null;
  }

  /**
   * Retrieves all active learning rules for a given user and agent,
   * with personal explicit instructions given highest priority over collective patterns.
   */
  public async getEffectiveLearningPatterns(userId: string, agent: string): Promise<Record<string, unknown>> {
    const records = await repositoryContainer.learningRepository.getActiveRecordsForUser(userId, agent);

    const mergedPatterns: Record<string, unknown> = {};
    for (const record of records) {
      mergedPatterns[record.patternKey] = record.patternValue;
    }

    return mergedPatterns;
  }

  public get rollback(): typeof rollbackManager {
    return rollbackManager;
  }
}

export const rslService = new RslService();
