/**
 * Traveler Profile Service.
 * Manages profile lifecycle, completeness scoring, and user consent.
 */

import { getLogger } from '../../../core/logger.js';
import { ProfileNotFoundError } from '../errors.js';
import { preferenceRepository } from '../repositories/preference.repository.js';
import { travelerProfileRepository } from '../repositories/traveler-profile.repository.js';
import { TravelerProfileCreateInput, TravelerProfileUpdateInput } from '../schemas.js';
import { TravelerProfileRecord } from '../types.js';

const logger = getLogger('TravelerProfileService');

export class TravelerProfileService {
  /**
   * Calculates completeness percentage (0 to 100) based on profile attributes and preferences.
   */
  public async calculateCompleteness(profile: TravelerProfileRecord): Promise<number> {
    let score = 0;
    // Core profile fields (40 points total)
    if (profile.displayName) score += 10;
    if (profile.preferredLanguage) score += 10;
    if (profile.defaultCurrency) score += 5;
    if (profile.preferredUnits) score += 5;
    if (profile.homeCountry) score += 5;
    if (profile.travelExperienceLevel) score += 5;

    // Preference presence (60 points total)
    const preferences = await preferenceRepository.findByUser(profile.userId);
    const categories = new Set(preferences.map(p => p.category));

    if (categories.has('budget')) score += 10;
    if (categories.has('accommodation')) score += 10;
    if (categories.has('transportation')) score += 10;
    if (categories.has('travel_style')) score += 10;
    if (categories.has('activity_interests')) score += 10;
    if (categories.has('trip_pace')) score += 10;

    return Math.min(100, score);
  }

  public async getProfile(userId: string): Promise<TravelerProfileRecord | null> {
    return travelerProfileRepository.findByUserId(userId);
  }

  public async getProfileOrThrow(userId: string): Promise<TravelerProfileRecord> {
    const profile = await travelerProfileRepository.findByUserId(userId);
    if (!profile) {
      throw new ProfileNotFoundError(userId);
    }
    return profile;
  }

  public async createProfile(
    userId: string,
    input: TravelerProfileCreateInput,
  ): Promise<TravelerProfileRecord> {
    const existing = await travelerProfileRepository.findByUserId(userId);
    const now = new Date().toISOString();

    const consent = {
      optedInAt: now,
      version: '1.0',
      allowBehavioralTracking: input.allowBehavioralTracking ?? true,
      allowSensitiveDataStorage: input.allowSensitiveDataStorage ?? false,
    };

    const profile: TravelerProfileRecord = {
      userId,
      displayName: input.displayName || existing?.displayName,
      preferredLanguage: input.preferredLanguage || existing?.preferredLanguage || 'en',
      homeCountry: input.homeCountry || existing?.homeCountry,
      defaultCurrency: input.defaultCurrency || existing?.defaultCurrency || 'USD',
      preferredUnits: input.preferredUnits || existing?.preferredUnits || 'metric',
      travelExperienceLevel: input.travelExperienceLevel || existing?.travelExperienceLevel,
      personalizationEnabled: input.personalizationEnabled ?? existing?.personalizationEnabled ?? true,
      completeness: 0,
      consent: existing?.consent || consent,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    profile.completeness = await this.calculateCompleteness(profile);
    await travelerProfileRepository.save(profile);
    logger.info({ userId }, 'Traveler profile created/persisted');
    return profile;
  }

  public async updateProfile(
    userId: string,
    input: TravelerProfileUpdateInput,
  ): Promise<TravelerProfileRecord> {
    const existing = await this.getProfileOrThrow(userId);
    const now = new Date().toISOString();

    if (input.displayName !== undefined) existing.displayName = input.displayName;
    if (input.preferredLanguage !== undefined) existing.preferredLanguage = input.preferredLanguage;
    if (input.homeCountry !== undefined) existing.homeCountry = input.homeCountry;
    if (input.defaultCurrency !== undefined) existing.defaultCurrency = input.defaultCurrency;
    if (input.preferredUnits !== undefined) existing.preferredUnits = input.preferredUnits;
    if (input.travelExperienceLevel !== undefined)
      existing.travelExperienceLevel = input.travelExperienceLevel;
    if (input.personalizationEnabled !== undefined)
      existing.personalizationEnabled = input.personalizationEnabled;

    if (input.allowBehavioralTracking !== undefined) {
      existing.consent.allowBehavioralTracking = input.allowBehavioralTracking;
    }
    if (input.allowSensitiveDataStorage !== undefined) {
      existing.consent.allowSensitiveDataStorage = input.allowSensitiveDataStorage;
    }

    existing.updatedAt = now;
    existing.completeness = await this.calculateCompleteness(existing);

    await travelerProfileRepository.save(existing);
    logger.info({ userId }, 'Traveler profile updated');
    return existing;
  }

  public async deleteProfile(userId: string): Promise<boolean> {
    const deleted = await travelerProfileRepository.deleteByUserId(userId);
    if (deleted) {
      // Cascade delete user preferences
      await preferenceRepository.deleteAllByUser(userId);
      logger.info({ userId }, 'Traveler profile and associated preferences deleted');
    }
    return deleted;
  }
}

export const travelerProfileService = new TravelerProfileService();

