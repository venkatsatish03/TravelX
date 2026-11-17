import { JsonBaseRepository } from './json-base.repository.js';
import { IExpense, ExpenseSchema } from '../models/expense.types.js';
import { IExpenseRepository } from '../interfaces/expense-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonExpenseRepository extends JsonBaseRepository<IExpense, string> implements IExpenseRepository {
  constructor(fixtureFileName: string = 'expenses.json') {
    super('Expense', 'expenseId', fixtureFileName, ExpenseSchema);
  }

  public async getById(expenseId: string, context?: RepositoryContext): Promise<IExpense | null> {
    return this.findById(expenseId, context);
  }

  public async listByTripId(tripId: string, context?: RepositoryContext): Promise<IExpense[]> {
    return this.findMany((e) => e.tripId === tripId, context);
  }
}

export const jsonExpenseRepository = new JsonExpenseRepository();

