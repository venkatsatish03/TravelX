/**
 * Privacy, Consent and User Control Service.
 * Ensures travelers maintain absolute agency over their personalization data.
 */

import { getLogger } from '../../../core/logger.js';
import { feedbackRepository } from '../repositories/feedback.repository.js';
import { interactionRepository } from '../repositories/interaction.repository.js';
import { learningAuditRepository } from '../repositories/learning-audit.repository.js';
import { preferenceRepository } from '../repositories/preference.repository.js';
import { travelerProfileRepository } from '../repositories/traveler-profile.repository.js';
import { UserConsentRecord } from '../types.js';
import { travelerProfileService } from './traveler-profile.service.js';
import { orchestrationPersonalizationService } from './orchestration-personalization.service.js';

const logger = getLogger('PrivacyConsentService');

export class PrivacyConsentService {
  public async getConsent(userId: string): Promise<UserConsentRecord> {
    const profile = await travelerProfileRepository.findByUserId(userId);
    if (!profile) {
      return {
        optedInAt: new Date().toISOString(),
        version: '1.0',
        allowBehavioralTracking: true,
        allowSensitiveDataStorage: false,
      };
    }
    return profile.consent;
  }

  public async optIn(userId: string): Promise<{ success: boolean; personalizationEnabled: boolean }> {
    let profile = await travelerProfileRepository.findByUserId(userId);
    const now = new Date().toISOString();

    if (!profile) {
      profile = await travelerProfileService.createProfile(userId, {
        personalizationEnabled: true,
      });
    } else {
      profile.personalizationEnabled = true;
      profile.consent.optedInAt = now;
      profile.consent.optedOutAt = undefined;
      profile.updatedAt = now;
      await travelerProfileRepository.save(profile);
    }

    orchestrationPersonalizationService.refreshContext(userId);
    logger.info({ userId }, 'Traveler opted in to personalization');
    return { success: true, personalizationEnabled: true };
  }

  public async optOut(userId: string): Promise<{ success: boolean; personalizationEnabled: boolean }> {
    const profile = await travelerProfileRepository.findByUserId(userId);
    const now = new Date().toISOString();

    if (profile) {
      profile.personalizationEnabled = false;
      profile.consent.optedOutAt = now;
      profile.updatedAt = now;
      await travelerProfileRepository.save(profile);
    }

    orchestrationPersonalizationService.refreshContext(userId);
    logger.info({ userId }, 'Traveler opted out of personalization');
    return { success: true, personalizationEnabled: false };
  }

  public async getSettings(userId: string): Promise<{
    personalizationEnabled: boolean;
    consent: Record<string, unknown>;
    storedPreferencesCount: number;
    behavioralRecordsCount: number;
  }> {
    const profile = await travelerProfileRepository.findByUserId(userId);
    const preferences = await preferenceRepository.findByUser(userId);
    const feedback = await feedbackRepository.findByUser(userId, 1, 1);

    return {
      personalizationEnabled: profile ? profile.personalizationEnabled : false,
      consent: profile ? (profile.consent as unknown as Record<string, unknown>) : {},
      storedPreferencesCount: preferences.length,
      behavioralRecordsCount: feedback.total,
    };
  }

  public async exportUserData(userId: string): Promise<Record<string, unknown>> {
    const profile = await travelerProfileRepository.findByUserId(userId);
    const preferences = await preferenceRepository.findByUser(userId);
    const feedback = await feedbackRepository.findByUser(userId, 1, 1000);
    const interactions = await interactionRepository.findByUser(userId, { limit: 1000 });
    const auditLogs = await learningAuditRepository.findByUser(userId, 1000);

    return {
      userId,
      exportVersion: '1.0',
      exportedAt: new Date().toISOString(),
      profile: profile || null,
      preferences,
      feedback: feedback.items,
      interactions,
      auditLogs,
    };
  }

  public async purgeAllUserData(userId: string): Promise<{
    profileDeleted: boolean;
    preferencesDeleted: number;
    feedbackDeleted: number;
    interactionsDeleted?: number;
    auditLogsDeleted?: number;
  }> {
    const preferencesDeleted = await preferenceRepository.deleteAllByUser(userId);
    const feedbackDeleted = await feedbackRepository.deleteAllByUser(userId);
    const interactionsDeleted = await interactionRepository.deleteAllByUser(userId);
    const auditLogsDeleted = await learningAuditRepository.deleteAllByUser(userId);
    const profileDeleted = await travelerProfileRepository.deleteByUserId(userId);
    orchestrationPersonalizationService.refreshContext(userId);

    logger.info({ userId, preferencesDeleted, feedbackDeleted, interactionsDeleted, auditLogsDeleted, profileDeleted }, 'Traveler data purged');
    return { profileDeleted, preferencesDeleted, feedbackDeleted, interactionsDeleted, auditLogsDeleted };
  }
}

export const privacyConsentService = new PrivacyConsentService();

