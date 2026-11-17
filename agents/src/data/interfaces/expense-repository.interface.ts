import { IExpense } from '../models/expense.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface IExpenseRepository {
  getById(expenseId: string, context?: RepositoryContext): Promise<IExpense | null>;
  listByTripId(tripId: string, context?: RepositoryContext): Promise<IExpense[]>;
  save(expense: IExpense, context?: RepositoryContext): Promise<IExpense>;
}

