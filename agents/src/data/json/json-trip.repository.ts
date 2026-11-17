import { JsonBaseRepository } from './json-base.repository.js';
import { ITrip, TripSchema } from '../models/trip.types.js';
import { ITripRepository } from '../interfaces/trip-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonTripRepository extends JsonBaseRepository<ITrip, string> implements ITripRepository {
  constructor(fixtureFileName: string = 'trips.json') {
    super('Trip', 'tripId', fixtureFileName, TripSchema);
  }

  public async getById(tripId: string, context?: RepositoryContext): Promise<ITrip | null> {
    return this.findById(tripId, context);
  }

  public async listByUser(userId: string, context?: RepositoryContext): Promise<ITrip[]> {
    return this.findMany(
      (trip) => trip.userId === userId || trip.participantUserIds.includes(userId),
      context
    );
  }
}

export const jsonTripRepository = new JsonTripRepository();
