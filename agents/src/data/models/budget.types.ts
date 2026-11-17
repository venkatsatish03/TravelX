import { z } from 'zod';

export const BudgetSchema = z.object({
  budgetId: z.string().min(1),
  tripId: z.string().min(1),
  userId: z.string().min(1),
  baseCurrency: z.string().length(3).default('INR'),
  totalBudgetLimit: z.number().nonnegative(),
  categoryAllocations: z.record(z.string(), z.number().nonnegative()).default({}),
  alertThresholds: z.object({
    warningPercent: z.number().default(80),
    criticalPercent: z.number().default(100)
  }).default({ warningPercent: 80, criticalPercent: 100 }),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional()
});

export type IBudget = z.infer<typeof BudgetSchema>;

