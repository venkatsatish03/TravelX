import { z } from 'zod';
import { ExpenseItemSchema } from '../../shared/contracts/domain-payloads.schema.js';

export const ExpenseSchema = ExpenseItemSchema.extend({
  tripId: z.string().min(1),
  userId: z.string().min(1),
  description: z.string().default(''),
  date: z.string(),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional()
});

export type IExpense = z.infer<typeof ExpenseSchema>;

