import { JsonBaseRepository } from './json-base.repository.js';
import { IItinerary, ItinerarySchema } from '../models/itinerary.types.js';
import { IItineraryRepository } from '../interfaces/itinerary-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonItineraryRepository extends JsonBaseRepository<IItinerary, string> implements IItineraryRepository {
  constructor(fixtureFileName: string = 'itineraries.json') {
    super('Itinerary', 'itineraryId', fixtureFileName, ItinerarySchema);
  }

  public async getById(itineraryId: string, context?: RepositoryContext): Promise<IItinerary | null> {
    return this.findById(itineraryId, context);
  }

  public async getByTripId(tripId: string, context?: RepositoryContext): Promise<IItinerary | null> {
    return this.findOne((itin) => itin.tripId === tripId, context);
  }
}

export const jsonItineraryRepository = new JsonItineraryRepository();

