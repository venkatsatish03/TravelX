/**
 * Problem Context Service.
 * Retrieves and aggregates user itinerary, bookings, preferences, and problem history safely.
 */

import { getLogger } from '../../../core/logger.js';
import { preferenceRepository } from '../../../database/repositories/preference.repository.js';
import { tripRepository } from '../../../database/repositories/trip.repository.js';
import { problemCaseRepository } from '../repositories/problem-case.repository.js';
import { ProblemCaseRecord } from '../types.js';

const logger = getLogger('ProblemContextService');

export interface ProblemContextData {
  userId: string;
  activeTripDestination?: string;
  itinerary?: Record<string, unknown>;
  preferences?: {
    dietaryRestrictions?: string[];
    budgetLevel?: string;
    travelPace?: string;
  };
  previousProblemCases: ProblemCaseRecord[];
  bookingReferences: string[];
}

export class ProblemContextService {
  async retrieveContext(
    userId: string,
    explicitItinerary?: Record<string, unknown>,
    explicitBookingReferences?: string[],
  ): Promise<ProblemContextData> {
    logger.debug(`Retrieving context for traveler user ${userId}`);

    let activeTripDestination: string | undefined;
    let itinerary = explicitItinerary;

    // 1. Fetch active trip from database if explicit itinerary not provided
    try {
      const activeTrip = await tripRepository.getActiveUserTrip(userId);
      if (activeTrip) {
        activeTripDestination = activeTrip.destination;
        if (!itinerary && activeTrip.itinerary) {
          itinerary = activeTrip.itinerary;
        }
      }
    } catch (err) {
      logger.debug(`Trip repository lookup skipped: ${(err as Error).message}`);
    }

    // 2. Fetch user preferences
    let preferences: ProblemContextData['preferences'];
    try {
      const prefs = await preferenceRepository.getByUserId(userId);
      if (prefs) {
        preferences = {
          dietaryRestrictions: prefs.dietaryRestrictions,
          budgetLevel: prefs.budgetLevel,
          travelPace: prefs.travelPace,
        };
      }
    } catch (err) {
      logger.debug(`Preference lookup skipped: ${(err as Error).message}`);
    }

    // 3. Fetch past problem cases for this user
    let previousProblemCases: ProblemCaseRecord[] = [];
    try {
      const list = await problemCaseRepository.findByUser(userId, 1, 5);
      previousProblemCases = list.items;
    } catch (err) {
      logger.debug(`Previous problem lookup skipped: ${(err as Error).message}`);
    }

    return {
      userId,
      activeTripDestination,
      itinerary,
      preferences,
      previousProblemCases,
      bookingReferences: explicitBookingReferences || [],
    };
  }
}

export const problemContextService = new ProblemContextService();
