import { IBudget } from '../models/budget.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface IBudgetRepository {
  getByTripId(tripId: string, context?: RepositoryContext): Promise<IBudget | null>;
  save(budget: IBudget, context?: RepositoryContext): Promise<IBudget>;
}

