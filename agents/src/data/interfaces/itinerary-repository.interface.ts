import { IItinerary } from '../models/itinerary.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface IItineraryRepository {
  getById(itineraryId: string, context?: RepositoryContext): Promise<IItinerary | null>;
  getByTripId(tripId: string, context?: RepositoryContext): Promise<IItinerary | null>;
  save(itinerary: IItinerary, context?: RepositoryContext): Promise<IItinerary>;
}

