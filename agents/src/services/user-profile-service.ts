import { getLogger } from '../core/logger.js';
import {
  preferenceRepository,
  UserPreferencesDocument,
} from '../database/repositories/preference.repository.js';
import { userRepository, UserProfileDocument } from '../database/repositories/user.repository.js';

const logger = getLogger('UserProfileService');

export class UserProfileService {
  async getUserProfile(userId: string): Promise<UserProfileDocument | null> {
    logger.debug(`Fetching user profile for ${userId}`);
    return await userRepository.getById(userId);
  }

  async getUserPreferences(userId: string): Promise<UserPreferencesDocument | null> {
    logger.debug(`Fetching preferences for user ${userId}`);
    return await preferenceRepository.getByUserId(userId);
  }
}

export const userProfileService = new UserProfileService();
