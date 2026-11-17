import { getLogger } from '../core/logger.js';

const logger = getLogger('EmergencyService');

export class EmergencyService {
  async getEmergencyContacts(country: string): Promise<Record<string, string>> {
    logger.debug(`Fetching emergency contacts for ${country}`);
    return {
      country,
      police: '112',
      ambulance: '112',
      fire: '112',
    };
  }
}

export const emergencyService = new EmergencyService();
