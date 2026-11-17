/**
 * Preference Management Service.
 * Implements provenance priority, confidence scoring, behavioral decay, and sensitive trait protection.
 */

import { getLogger } from '../../../core/logger.js';
import {
  InvalidPreferenceError,
  PreferenceNotFoundError,
  SensitiveInferenceBlockedError,
} from '../errors.js';
import { preferenceRepository } from '../repositories/preference.repository.js';
import { PreferenceCreateInput, PreferenceQueryInput, PreferenceUpdateInput } from '../schemas.js';
import { PreferenceCategory, PreferenceOrigin, StoredPreferenceRecord } from '../types.js';
import { travelerProfileRepository } from '../repositories/traveler-profile.repository.js';
import { orchestrationPersonalizationService } from './orchestration-personalization.service.js';

const logger = getLogger('PreferenceManagementService');

// Forbidden sensitive traits that must never be inferred or stored
const PROHIBITED_SENSITIVE_TRAITS = [
  'religion',
  'religious_beliefs',
  'ethnicity',
  'race',
  'political_views',
  'political_affiliation',
  'health_condition',
  'medical_history',
  'sexual_orientation',
  'sexuality',
  'caste',
];

export class PreferenceManagementService {
  /**
   * Validates that the preference does not violate sensitive trait privacy rules.
   */
  public validateSensitiveTraits(key: string, category: string, origin: PreferenceOrigin): void {
    const lowerKey = key.toLowerCase();
    const lowerCat = category.toLowerCase();

    for (const trait of PROHIBITED_SENSITIVE_TRAITS) {
      if (lowerKey.includes(trait) || lowerCat.includes(trait)) {
        throw new SensitiveInferenceBlockedError(trait);
      }
    }

    if (origin !== PreferenceOrigin.USER_DECLARED) {
      if (
        lowerCat === PreferenceCategory.DIETARY_ACCESSIBILITY ||
        lowerKey.includes('diet') ||
        lowerKey.includes('allergy') ||
        lowerKey.includes('disability') ||
        lowerKey.includes('wheelchair') ||
        lowerKey.includes('accessibility')
      ) {
        throw new SensitiveInferenceBlockedError(
          'Dietary and accessibility needs cannot be inferred from behavior. They must be explicitly declared by the traveler.',
        );
      }
    }
  }

  /**
   * Applies half-life exponential decay to behavioral signals.
   */
  public applyDecay(record: StoredPreferenceRecord): number {
    if (record.origin === PreferenceOrigin.USER_DECLARED) {
      return 1.0; // User declared never decays
    }

    if (!record.decayPolicy) {
      return record.confidenceScore;
    }

    const ageInDays =
      (Date.now() - new Date(record.lastObservedAt || record.updatedAt).getTime()) /
      (1000 * 60 * 60 * 24);

    if (ageInDays <= 0) return record.confidenceScore;

    const decayFactor = Math.pow(0.5, ageInDays / record.decayPolicy.halfLifeDays);
    const decayed = record.confidenceScore * decayFactor;

    return Math.max(record.decayPolicy.minimumConfidence, Number(decayed.toFixed(3)));
  }

  public async setPreference(
    userId: string,
    input: PreferenceCreateInput,
  ): Promise<StoredPreferenceRecord> {
    const { category, preferenceKey, preferenceValue, origin, isSensitive, decayPolicy, metadata } =
      input;

    // 1. Guard against sensitive traits
    this.validateSensitiveTraits(preferenceKey, category, origin);

    // If sensitive data like dietary/accessibility is supplied, check user consent
    if (isSensitive) {
      const profile = await travelerProfileRepository.findByUserId(userId);
      if (profile && !profile.consent.allowSensitiveDataStorage) {
        throw new InvalidPreferenceError(
          'Cannot store sensitive dietary/accessibility preference without explicit user consent for sensitive data.',
        );
      }
    }

    // 2. Bound behavioral confidence
    let confidenceScore = input.confidenceScore ?? (origin === PreferenceOrigin.USER_DECLARED ? 1.0 : 0.6);
    if (origin === PreferenceOrigin.OBSERVED_BEHAVIOR && confidenceScore > 0.7) {
      confidenceScore = 0.7; // Behavioral cap
    }
    if (origin === PreferenceOrigin.SYSTEM_INFERRED && confidenceScore > 0.6) {
      confidenceScore = 0.6; // Inferred cap
    }

    const existing = await preferenceRepository.findByKey(userId, preferenceKey);
    const now = new Date().toISOString();

    // 3. Provenance & Priority Rules
    if (existing) {
      // Rule 1: Declared preferences beat inferred/behavioral preferences
      if (
        existing.origin === PreferenceOrigin.USER_DECLARED &&
        origin !== PreferenceOrigin.USER_DECLARED
      ) {
        logger.info(
          { userId, preferenceKey },
          'Ignoring inferred preference because user-declared preference takes priority',
        );
        return existing;
      }

      // Rule 2: User correction overrides older inferred or declared preferences
      if (origin === PreferenceOrigin.USER_DECLARED) {
        existing.preferenceValue = preferenceValue;
        existing.origin = PreferenceOrigin.USER_DECLARED;
        existing.confidenceScore = 1.0;
        existing.isInferred = false;
        existing.userConfirmed = true;
        existing.updatedAt = now;
        existing.lastObservedAt = now;
        existing.category = category;
        if (metadata) existing.metadata = { ...existing.metadata, ...metadata };

        await preferenceRepository.save(existing);
        return existing;
      }

      // Rule 3: Updating behavioral/inferred signals with recency
      existing.preferenceValue = preferenceValue;
      existing.confidenceScore = confidenceScore;
      existing.updatedAt = now;
      existing.lastObservedAt = now;
      if (decayPolicy) existing.decayPolicy = decayPolicy;
      if (metadata) existing.metadata = { ...existing.metadata, ...metadata };

      await preferenceRepository.save(existing);
      return existing;
    }

    // New preference
    const record: StoredPreferenceRecord = {
      preferenceId: `PREF-${userId}-${preferenceKey}`.toLowerCase(),
      userId,
      category,
      preferenceKey,
      preferenceValue,
      origin,
      confidenceScore,
      createdAt: now,
      updatedAt: now,
      lastObservedAt: now,
      decayPolicy:
        decayPolicy ||
        (origin === PreferenceOrigin.OBSERVED_BEHAVIOR
          ? { halfLifeDays: 90, minimumConfidence: 0.2 }
          : undefined),
      userConfirmed: origin === PreferenceOrigin.USER_DECLARED,
      isInferred: origin === PreferenceOrigin.SYSTEM_INFERRED || origin === PreferenceOrigin.OBSERVED_BEHAVIOR,
      isSensitive: Boolean(isSensitive),
      metadata,
    };

    await preferenceRepository.save(record);
    return record;
  }

  public async getPreference(
    userId: string,
    preferenceKey: string,
  ): Promise<StoredPreferenceRecord> {
    const record = await preferenceRepository.findByKey(userId, preferenceKey);
    if (!record) {
      throw new PreferenceNotFoundError(preferenceKey, userId);
    }
    // Return with effective decayed confidence
    const effectiveConfidence = this.applyDecay(record);
    return { ...record, confidenceScore: effectiveConfidence };
  }

  public async listPreferences(
    userId: string,
    query: PreferenceQueryInput = {},
  ): Promise<StoredPreferenceRecord[]> {
    const raw = await preferenceRepository.findByUser(userId, query.category, query.origin);

    const minConf = query.minConfidence ?? 0.0;
    const results: StoredPreferenceRecord[] = [];
    const includeInferred = query.includeInferred !== false;

    for (const p of raw) {
      if (!includeInferred && p.isInferred) {
        continue;
      }
      const effectiveConf = this.applyDecay(p);
      if (effectiveConf >= minConf) {
        results.push({ ...p, confidenceScore: effectiveConf });
      }
    }

    return results;
  }

  public async updatePreference(
    userId: string,
    preferenceKey: string,
    input: PreferenceUpdateInput,
  ): Promise<StoredPreferenceRecord> {
    const existing = await preferenceRepository.findByKey(userId, preferenceKey);
    if (!existing) {
      throw new PreferenceNotFoundError(preferenceKey, userId);
    }

    const now = new Date().toISOString();
    existing.preferenceValue = input.preferenceValue;
    if (input.confidenceScore !== undefined) {
      existing.confidenceScore = input.confidenceScore;
    }
    if (input.userConfirmed !== undefined) {
      existing.userConfirmed = input.userConfirmed;
      if (input.userConfirmed) {
        existing.origin = PreferenceOrigin.USER_DECLARED;
        existing.isInferred = false;
        existing.confidenceScore = 1.0;
      }
    }
    if (input.metadata) {
      existing.metadata = { ...existing.metadata, ...input.metadata };
    }
    existing.updatedAt = now;
    existing.lastObservedAt = now;

    await preferenceRepository.save(existing);
    return existing;
  }

  public async deletePreference(userId: string, preferenceKey: string): Promise<boolean> {
    const deleted = await preferenceRepository.deleteByKey(userId, preferenceKey);
    if (!deleted) {
      throw new PreferenceNotFoundError(preferenceKey, userId);
    }
    orchestrationPersonalizationService.refreshContext(userId);
    return true;
  }

  public async resetPreferences(userId: string): Promise<number> {
    const count = await preferenceRepository.deleteAllByUser(userId);
    orchestrationPersonalizationService.refreshContext(userId);
    return count;
  }

  public async deletePreferencesByCategory(userId: string, category: string): Promise<number> {
    const userPrefs = await preferenceRepository.findByUser(userId, category);
    let count = 0;
    for (const p of userPrefs) {
      const deleted = await preferenceRepository.deleteByKey(userId, p.preferenceKey);
      if (deleted) count++;
    }
    orchestrationPersonalizationService.refreshContext(userId);
    logger.info({ userId, category, count }, 'Preferences reset for category');
    return count;
  }
}

export const preferenceManagementService = new PreferenceManagementService();
