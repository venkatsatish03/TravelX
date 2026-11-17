import { ITrip } from '../models/trip.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface ITripRepository {
  getById(tripId: string, context?: RepositoryContext): Promise<ITrip | null>;
  listByUser(userId: string, context?: RepositoryContext): Promise<ITrip[]>;
  save(trip: ITrip, context?: RepositoryContext): Promise<ITrip>;
}

