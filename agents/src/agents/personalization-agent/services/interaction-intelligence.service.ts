/**
 * Interaction Intelligence Service.
 * Ingests 10 interaction events with strict idempotency, semantic validation,
 * cancellation reason preservation, and sensitive trait safeguards.
 */

import { getLogger } from '../../../core/logger.js';
import { interactionRepository } from '../repositories/interaction.repository.js';
import { preferenceLearningService } from './preference-learning.service.js';
import { privacyConsentService } from './privacy-consent.service.js';
import { FeedbackAction, InteractionEventRecord } from '../types.js';
import { SensitiveInferenceBlockedError } from '../errors.js';

const logger = getLogger('InteractionIntelligenceService');

// Forbidden sensitive traits that must never be inferred
const PROHIBITED_SENSITIVE_TRAITS = [
  'race',
  'ethnicity',
  'religion',
  'political',
  'sexual_orientation',
  'health_condition',
  'biometric',
  'medical',
];

export interface IngestInteractionInput {
  eventId?: string;
  eventType: FeedbackAction;
  candidateId: string;
  candidateCategory: string;
  associatedDimension?: string;
  sourceAgent?: string;
  tripId?: string;
  sessionId?: string;
  cancellationReason?: string;
  correctionDetails?: {
    preferenceKey: string;
    correctedValue?: unknown;
    reason?: string;
  };
  metadata?: Record<string, unknown>;
}

export interface IngestInteractionResult {
  isDuplicate: boolean;
  event: InteractionEventRecord;
  learningTriggered: boolean;
  message: string;
}

export class InteractionIntelligenceService {
  /**
   * Ingest an interaction event with idempotency deduplication.
   */
  public async ingestInteraction(
    userId: string,
    input: IngestInteractionInput,
  ): Promise<IngestInteractionResult> {
    // 1. Prohibited sensitive trait check
    const checkString = `${input.candidateCategory} ${input.associatedDimension || ''} ${input.correctionDetails?.preferenceKey || ''}`.toLowerCase();
    for (const forbidden of PROHIBITED_SENSITIVE_TRAITS) {
      if (checkString.includes(forbidden)) {
        throw new SensitiveInferenceBlockedError(
          `Inference of sensitive personal trait '${forbidden}' is prohibited under privacy safeguards.`,
        );
      }
    }

    // 2. Generate or use eventId for idempotency
    const eventId = input.eventId || `EVT-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
    const now = new Date().toISOString();

    const record: InteractionEventRecord = {
      eventId,
      userId,
      eventType: input.eventType,
      candidateId: input.candidateId,
      candidateCategory: input.candidateCategory,
      timestamp: now,
      associatedDimension: input.associatedDimension,
      sourceAgent: input.sourceAgent,
      tripId: input.tripId,
      sessionId: input.sessionId,
      cancellationReason: input.cancellationReason,
      correctionDetails: input.correctionDetails,
      metadata: input.metadata,
    };

    // 3. Save with idempotency check
    const saveResult = await interactionRepository.save(record);
    if (saveResult.isDuplicate) {
      logger.info({ userId, eventId }, 'Duplicate interaction event received; ignored idempotently');
      return {
        isDuplicate: true,
        event: saveResult.record,
        learningTriggered: false,
        message: 'Duplicate interaction event ignored idempotently.',
      };
    }

    // 4. Verify behavioral tracking consent
    const consent = await privacyConsentService.getConsent(userId);
    if (!consent.allowBehavioralTracking || (consent.optedOutAt && !consent.allowBehavioralTracking)) {
      logger.info({ userId }, 'Behavioral tracking disabled or traveler opted out; event stored but learning skipped');
      return {
        isDuplicate: false,
        event: record,
        learningTriggered: false,
        message: 'Interaction logged; learning skipped due to traveler privacy consent settings.',
      };
    }

    // 5. Trigger preference learning engine
    try {
      await preferenceLearningService.processInteraction(record);
      return {
        isDuplicate: false,
        event: record,
        learningTriggered: true,
        message: 'Interaction processed and evaluated for preference evolution.',
      };
    } catch (err) {
      logger.error({ userId, error: (err as Error).message }, 'Error in preference learning execution');
      // Do not fail the ingestion if learning encounters non-fatal error
      return {
        isDuplicate: false,
        event: record,
        learningTriggered: false,
        message: 'Interaction recorded; background learning encountered non-fatal degradation.',
      };
    }
  }

  public async getInteractions(
    userId: string,
    filter?: { limit?: number; eventType?: string; candidateCategory?: string; associatedDimension?: string },
  ): Promise<InteractionEventRecord[]> {
    return interactionRepository.findByUser(userId, filter);
  }
}

export const interactionIntelligenceService = new InteractionIntelligenceService();
