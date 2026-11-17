import { JsonBaseRepository } from './json-base.repository.js';
import { IBudget, BudgetSchema } from '../models/budget.types.js';
import { IBudgetRepository } from '../interfaces/budget-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonBudgetRepository extends JsonBaseRepository<IBudget, string> implements IBudgetRepository {
  constructor(fixtureFileName: string = 'budgets.json') {
    super('Budget', 'budgetId', fixtureFileName, BudgetSchema);
  }

  public async getByTripId(tripId: string, context?: RepositoryContext): Promise<IBudget | null> {
    return this.findOne((b) => b.tripId === tripId, context);
  }
}

export const jsonBudgetRepository = new JsonBudgetRepository();

