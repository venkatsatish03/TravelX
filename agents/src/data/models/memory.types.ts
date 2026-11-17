import { z } from 'zod';

export const MemoryCategorySchema = z.enum([
  'WORKING',
  'EPISODIC',
  'SEMANTIC',
  'USER_PREFERENCE',
  'LEARNING_HISTORY'
]);
export type MemoryCategory = z.infer<typeof MemoryCategorySchema>;

export const MemoryRecordSchema = z.object({
  memoryId: z.string().min(1),
  userId: z.string().min(1),
  tripId: z.string().optional(),
  category: MemoryCategorySchema,
  key: z.string().min(1),
  content: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()).optional(),
  expiresAt: z.date().optional(),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional()
});

export type IMemoryRecord = z.infer<typeof MemoryRecordSchema>;
