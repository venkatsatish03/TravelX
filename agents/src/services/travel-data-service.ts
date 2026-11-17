import { getLogger } from '../core/logger.js';
import { TripDocument, tripRepository } from '../database/repositories/trip.repository.js';

const logger = getLogger('TravelDataService');

export class TravelDataService {
  async getActiveTrip(userId: string, tripId?: string): Promise<TripDocument | null> {
    logger.debug(`Fetching active trip for user ${userId} (tripId: ${tripId})`);
    if (tripId) {
      return await tripRepository.getById(tripId);
    }
    return await tripRepository.getActiveUserTrip(userId);
  }

  async getDestinationMetadata(destination: string): Promise<Record<string, unknown>> {
    logger.debug(`Fetching metadata for destination: ${destination}`);
    return {
      destination,
      status: 'ready',
    };
  }
}

export const travelDataService = new TravelDataService();
