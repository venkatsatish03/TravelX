/**
 * Adaptive Learning and Preference Evolution Engine.
 * Implements deterministic behavioral inference, confidence adjustment,
 * conflict detection, explainable learning, rollback, and temporary preferences.
 */

import { getLogger } from '../../../core/logger.js';
import { preferenceRepository } from '../repositories/preference.repository.js';
import { learningAuditRepository } from '../repositories/learning-audit.repository.js';
import { interactionRepository } from '../repositories/interaction.repository.js';
import {
  FeedbackAction,
  InferredPreferenceRecord,
  InteractionEventRecord,
  LearningAuditRecord,
  LearningStatusSummary,
  PreferenceOrigin,
  PreferenceScope,
  StoredPreferenceRecord,
} from '../types.js';

const logger = getLogger('PreferenceLearningService');

export const LEARNING_CONFIG = {
  MIN_EVIDENCE_THRESHOLD: 3,
  MAX_INFERRED_CONFIDENCE: 0.85,
  BASE_INFERRED_CONFIDENCE: 0.45,
  CONFIDENCE_INCREMENT: 0.15,
  CONFIDENCE_DECREMENT: 0.20,
  CONFLICT_UNCERTAINTY_PENALTY: 0.25,
  DEFAULT_INFERRED_TTL_DAYS: 30,
  DEFAULT_TEMPORARY_TTL_DAYS: 14,
} as const;

export interface CorrectPreferenceInput {
  preferenceKey: string;
  correctedValue?: unknown;
  category?: string;
  reason?: string;
}

export interface TemporaryPreferenceInput {
  category: string;
  preferenceKey: string;
  preferenceValue?: unknown;
  ttlHours?: number;
  expiresAt?: string;
  metadata?: Record<string, unknown>;
}

export class PreferenceLearningService {
  /**
   * Process a verified interaction event and update learned preferences if thresholds are met.
   */
  public async processInteraction(event: InteractionEventRecord): Promise<void> {
    const { userId, eventType, candidateCategory, associatedDimension } = event;

    // 1. Never learn from neutral impressions or skips alone
    if (eventType === FeedbackAction.RECOMMENDATION_IMPRESSION || eventType === FeedbackAction.SKIP) {
      return;
    }

    // 2. Cancellation handling
    if (eventType === FeedbackAction.CANCEL) {
      const reason = event.cancellationReason?.toLowerCase() || '';
      // If cancelled for price/budget, adjust budget sensitivity, not category interest
      if (reason.includes('price') || reason.includes('budget') || reason.includes('expensive')) {
        await this.handleBudgetSensitivitySignal(userId, event);
      }
      // Non-price cancellations (emergency, schedule) are neutral and do not count as dislike
      return;
    }

    // 3. User explicit correction
    if (eventType === FeedbackAction.USER_CORRECTION && event.correctionDetails) {
      await this.correctPreference(userId, {
        preferenceKey: event.correctionDetails.preferenceKey,
        correctedValue: event.correctionDetails.correctedValue,
        category: candidateCategory,
        reason: event.correctionDetails.reason || 'User direct correction event',
      });
      return;
    }

    // 4. Group recent interactions for this category or dimension
    const dimension = associatedDimension || candidateCategory;
    const recent = await interactionRepository.findByUser(userId, {
      candidateCategory,
      limit: 20,
    });

    const positiveActions: FeedbackAction[] = [
      FeedbackAction.LIKE,
      FeedbackAction.SAVE,
      FeedbackAction.BOOK,
      FeedbackAction.COMPLETE,
      FeedbackAction.SELECT,
    ];

    const positiveEvents = recent.filter(e => positiveActions.includes(e.eventType));
    const negativeEvents = recent.filter(e => e.eventType === FeedbackAction.DISLIKE);

    // 5. Conflict Detection: both positive and negative signals present
    if (positiveEvents.length >= 2 && negativeEvents.length >= 2) {
      await this.handlePreferenceConflict(userId, dimension, positiveEvents, negativeEvents);
      return;
    }

    // 6. Positive Evidence Threshold
    if (positiveEvents.length >= LEARNING_CONFIG.MIN_EVIDENCE_THRESHOLD) {
      await this.handlePositiveEvidence(userId, dimension, candidateCategory, positiveEvents);
      return;
    }

    // 7. Negative Evidence Threshold
    if (negativeEvents.length >= LEARNING_CONFIG.MIN_EVIDENCE_THRESHOLD) {
      await this.handleNegativeEvidence(userId, dimension, candidateCategory, negativeEvents);
      return;
    }
  }

  private async handlePositiveEvidence(
    userId: string,
    dimension: string,
    candidateCategory: string,
    evidence: InteractionEventRecord[],
  ): Promise<void> {
    const prefKey = `preferred_${dimension}`.toLowerCase();
    const existing = await preferenceRepository.findByKey(userId, prefKey);

    // Safeguard: Never overwrite explicit USER_DECLARED preference
    if (existing && existing.origin === PreferenceOrigin.USER_DECLARED) {
      logger.info({ userId, prefKey }, 'Skipping learned preference: user-declared preference takes precedence');
      return;
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + LEARNING_CONFIG.DEFAULT_INFERRED_TTL_DAYS * 86400000).toISOString();
    const evidenceIds = evidence.map(e => e.eventId);

    if (existing) {
      // Gradually adjust confidence upwards
      const newConfidence = Math.min(
        LEARNING_CONFIG.MAX_INFERRED_CONFIDENCE,
        Number((existing.confidenceScore + LEARNING_CONFIG.CONFIDENCE_INCREMENT).toFixed(2)),
      );

      const updated: StoredPreferenceRecord = {
        ...existing,
        confidenceScore: newConfidence,
        updatedAt: now.toISOString(),
        lastObservedAt: now.toISOString(),
        expiresAt,
        evidenceCount: evidence.length,
        supportingInteractions: evidenceIds,
        explanation: `Inferred from ${evidence.length} positive interactions (${[...new Set(evidence.map(e => e.eventType))].join(', ')}) for '${dimension}' in ${candidateCategory}.`,
      };

      await preferenceRepository.save(updated);

      await learningAuditRepository.save({
        auditId: `AUD-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        userId,
        action: 'CONFIDENCE_ADJUSTED',
        preferenceKey: prefKey,
        oldConfidence: existing.confidenceScore,
        newConfidence,
        reason: `Confidence increased after ${evidence.length} consistent positive signals for '${dimension}'`,
        evidenceIds,
        timestamp: now.toISOString(),
      });
      return;
    }

    // New inference
    const record: StoredPreferenceRecord = {
      preferenceId: `PREF-INF-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId,
      category: candidateCategory,
      preferenceKey: prefKey,
      preferenceValue: dimension,
      origin: PreferenceOrigin.OBSERVED_BEHAVIOR,
      confidenceScore: LEARNING_CONFIG.BASE_INFERRED_CONFIDENCE,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      lastObservedAt: now.toISOString(),
      userConfirmed: false,
      isInferred: true,
      scope: PreferenceScope.LONG_TERM,
      expiresAt,
      evidenceCount: evidence.length,
      supportingInteractions: evidenceIds,
      explanation: `Inferred based on ${evidence.length} positive interactions for '${dimension}' in ${candidateCategory} across recent sessions.`,
    };

    await preferenceRepository.save(record);

    await learningAuditRepository.save({
      auditId: `AUD-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId,
      action: 'INFERRED',
      preferenceKey: prefKey,
      newValue: dimension,
      newConfidence: LEARNING_CONFIG.BASE_INFERRED_CONFIDENCE,
      reason: `Inferred preference created after meeting minimum threshold (${evidence.length} signals)`,
      evidenceIds,
      timestamp: now.toISOString(),
    });
  }

  private async handleNegativeEvidence(
    userId: string,
    dimension: string,
    candidateCategory: string,
    evidence: InteractionEventRecord[],
  ): Promise<void> {
    const prefKey = `preferred_${dimension}`.toLowerCase();
    const existing = await preferenceRepository.findByKey(userId, prefKey);

    // Safeguard: Never overwrite explicit USER_DECLARED preference
    if (existing && existing.origin === PreferenceOrigin.USER_DECLARED) {
      return;
    }

    const now = new Date();
    const evidenceIds = evidence.map(e => e.eventId);

    if (existing && (existing.origin === PreferenceOrigin.SYSTEM_INFERRED || existing.origin === PreferenceOrigin.OBSERVED_BEHAVIOR)) {
      const newConfidence = Math.max(0.1, Number((existing.confidenceScore - LEARNING_CONFIG.CONFIDENCE_DECREMENT).toFixed(2)));

      if (newConfidence <= 0.15) {
        // Drop weak inferred preference
        await preferenceRepository.deleteByKey(userId, prefKey);
        await learningAuditRepository.save({
          auditId: `AUD-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          userId,
          action: 'EXPIRED',
          preferenceKey: prefKey,
          oldConfidence: existing.confidenceScore,
          newConfidence: 0,
          reason: `Inferred preference removed due to ${evidence.length} repeated dislikes`,
          evidenceIds,
          timestamp: now.toISOString(),
        });
      } else {
        const updated: StoredPreferenceRecord = {
          ...existing,
          confidenceScore: newConfidence,
          updatedAt: now.toISOString(),
        };
        await preferenceRepository.save(updated);
        await learningAuditRepository.save({
          auditId: `AUD-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          userId,
          action: 'CONFIDENCE_ADJUSTED',
          preferenceKey: prefKey,
          oldConfidence: existing.confidenceScore,
          newConfidence,
          reason: `Confidence decreased due to repeated dislikes`,
          evidenceIds,
          timestamp: now.toISOString(),
        });
      }
    }
  }

  private async handlePreferenceConflict(
    userId: string,
    dimension: string,
    positiveEvents: InteractionEventRecord[],
    negativeEvents: InteractionEventRecord[],
  ): Promise<void> {
    const prefKey = `preferred_${dimension}`.toLowerCase();
    const existing = await preferenceRepository.findByKey(userId, prefKey);

    if (!existing || existing.origin === PreferenceOrigin.USER_DECLARED) {
      return;
    }

    const now = new Date().toISOString();
    const newConfidence = Math.max(0.15, Number((existing.confidenceScore - LEARNING_CONFIG.CONFLICT_UNCERTAINTY_PENALTY).toFixed(2)));

    const updated: StoredPreferenceRecord = {
      ...existing,
      confidenceScore: newConfidence,
      updatedAt: now,
      explanation: `Uncertainty detected: mixed feedback (${positiveEvents.length} positive, ${negativeEvents.length} negative). Confidence reduced conservatively.`,
    };

    await preferenceRepository.save(updated);

    await learningAuditRepository.save({
      auditId: `AUD-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId,
      action: 'CONFLICT_DETECTED',
      preferenceKey: prefKey,
      oldConfidence: existing.confidenceScore,
      newConfidence,
      reason: `Conflicting signals detected (${positiveEvents.length} positive vs ${negativeEvents.length} negative)`,
      evidenceIds: [...positiveEvents.map(e => e.eventId), ...negativeEvents.map(e => e.eventId)],
      timestamp: now,
    });
  }

  private async handleBudgetSensitivitySignal(userId: string, event: InteractionEventRecord): Promise<void> {
    const prefKey = 'budget_sensitivity';
    const existing = await preferenceRepository.findByKey(userId, prefKey);
    if (existing && existing.origin === PreferenceOrigin.USER_DECLARED) return;

    const now = new Date().toISOString();
    const updated: StoredPreferenceRecord = {
      preferenceId: existing?.preferenceId || `PREF-INF-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId,
      category: 'budget',
      preferenceKey: prefKey,
      preferenceValue: 'high_sensitivity',
      origin: PreferenceOrigin.OBSERVED_BEHAVIOR,
      confidenceScore: 0.60,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      lastObservedAt: now,
      userConfirmed: false,
      isInferred: true,
      explanation: `Learned from cancellation citing price/budget constraints on ${event.candidateCategory}.`,
    };

    await preferenceRepository.save(updated);
  }

  public async correctPreference(userId: string, input: CorrectPreferenceInput): Promise<StoredPreferenceRecord> {
    const existing = await preferenceRepository.findByKey(userId, input.preferenceKey);
    const now = new Date().toISOString();

    const previousState = existing
      ? {
          preferenceValue: existing.preferenceValue,
          confidenceScore: existing.confidenceScore,
          origin: existing.origin,
        }
      : undefined;

    const updated: StoredPreferenceRecord = {
      preferenceId: existing?.preferenceId || `PREF-CORR-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId,
      category: input.category || existing?.category || 'other',
      preferenceKey: input.preferenceKey,
      preferenceValue: input.correctedValue,
      origin: PreferenceOrigin.USER_FEEDBACK,
      confidenceScore: 1.0,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      lastObservedAt: now,
      userConfirmed: true,
      isInferred: false,
      scope: PreferenceScope.LONG_TERM,
      explanation: `Direct user correction: ${input.reason || 'User corrected previously inferred preference.'}`,
      previousState,
    };

    await preferenceRepository.save(updated);

    await learningAuditRepository.save({
      auditId: `AUD-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId,
      action: 'CORRECTED',
      preferenceKey: input.preferenceKey,
      oldValue: existing?.preferenceValue,
      newValue: input.correctedValue,
      oldConfidence: existing?.confidenceScore,
      newConfidence: 1.0,
      reason: input.reason || 'User corrected inferred preference',
      timestamp: now,
    });

    return updated;
  }

  public async rollbackPreference(
    userId: string,
    preferenceKey: string,
  ): Promise<{ rolledBack: boolean; record?: StoredPreferenceRecord }> {
    const existing = await preferenceRepository.findByKey(userId, preferenceKey);
    if (!existing) {
      return { rolledBack: false };
    }

    const now = new Date().toISOString();

    if (existing.previousState) {
      // Revert to previous state
      const reverted: StoredPreferenceRecord = {
        ...existing,
        preferenceValue: existing.previousState.preferenceValue,
        confidenceScore: existing.previousState.confidenceScore,
        origin: existing.previousState.origin,
        updatedAt: now,
        isInferred: existing.previousState.origin === PreferenceOrigin.SYSTEM_INFERRED || existing.previousState.origin === PreferenceOrigin.OBSERVED_BEHAVIOR,
        previousState: undefined,
        explanation: 'Reverted to previous preference state via rollback.',
      };

      await preferenceRepository.save(reverted);

      await learningAuditRepository.save({
        auditId: `AUD-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        userId,
        action: 'ROLLEDBACK',
        preferenceKey,
        oldValue: existing.preferenceValue,
        newValue: reverted.preferenceValue,
        reason: 'Restored previous preference state',
        timestamp: now,
      });

      return { rolledBack: true, record: reverted };
    }

    // If it was newly inferred without previous state, remove it
    await preferenceRepository.deleteByKey(userId, preferenceKey);

    await learningAuditRepository.save({
      auditId: `AUD-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId,
      action: 'ROLLEDBACK',
      preferenceKey,
      oldValue: existing.preferenceValue,
      reason: 'Inferred preference deleted via rollback',
      timestamp: now,
    });

    return { rolledBack: true };
  }

  public async getInferredPreferences(userId: string): Promise<InferredPreferenceRecord[]> {
    const inferred = await preferenceRepository.findInferredByUser(userId);
    return inferred.map(p => ({
      preferenceKey: p.preferenceKey,
      inferredValue: p.preferenceValue,
      category: p.category as string,
      provenance: p.origin,
      confidence: p.confidenceScore,
      evidenceCount: p.evidenceCount || 0,
      supportingInteractions: p.supportingInteractions || [],
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      expiresAt: p.expiresAt,
      explanation: p.explanation || 'Automatically learned from interaction patterns.',
      canRollback: true,
    }));
  }

  public async addTemporaryPreference(
    userId: string,
    input: TemporaryPreferenceInput,
  ): Promise<StoredPreferenceRecord> {
    const now = new Date();
    const ttlHours = input.ttlHours ?? LEARNING_CONFIG.DEFAULT_TEMPORARY_TTL_DAYS * 24;
    const expiresAt = input.expiresAt || new Date(now.getTime() + ttlHours * 3600000).toISOString();

    const record: StoredPreferenceRecord = {
      preferenceId: `PREF-TEMP-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId,
      category: input.category,
      preferenceKey: input.preferenceKey,
      preferenceValue: input.preferenceValue,
      origin: PreferenceOrigin.USER_FEEDBACK,
      confidenceScore: 0.9,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      lastObservedAt: now.toISOString(),
      userConfirmed: true,
      isInferred: false,
      scope: PreferenceScope.TEMPORARY,
      expiresAt,
      metadata: input.metadata,
      explanation: `Temporary preference active until ${expiresAt}.`,
    };

    await preferenceRepository.save(record);
    return record;
  }

  public async getTemporaryPreferences(userId: string): Promise<StoredPreferenceRecord[]> {
    return preferenceRepository.findTemporaryByUser(userId);
  }

  public async getLearningStatus(userId: string): Promise<LearningStatusSummary> {
    const totalInteractions = await interactionRepository.countByUser(userId);
    const inferences = await preferenceRepository.findInferredByUser(userId);
    const temps = await preferenceRepository.findTemporaryByUser(userId);
    const conflicts = await learningAuditRepository.countConflictsByUser(userId);
    const audits = await learningAuditRepository.findByUser(userId, 1);

    return {
      userId,
      totalInteractions,
      activeInferencesCount: inferences.length,
      temporaryPreferencesCount: temps.length,
      conflictsDetectedCount: conflicts,
      lastLearnedAt: audits.length > 0 ? audits[0].timestamp : undefined,
    };
  }

  public async getAuditHistory(userId: string, limit = 50): Promise<LearningAuditRecord[]> {
    return learningAuditRepository.findByUser(userId, limit);
  }
}

export const preferenceLearningService = new PreferenceLearningService();
