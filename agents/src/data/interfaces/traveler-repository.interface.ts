import { ITraveler } from '../models/traveler.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface ITravelerRepository {
  getById(userId: string, context?: RepositoryContext): Promise<ITraveler | null>;
  getByEmail(email: string, context?: RepositoryContext): Promise<ITraveler | null>;
  save(traveler: ITraveler, context?: RepositoryContext): Promise<ITraveler>;
}

