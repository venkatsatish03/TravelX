import { IMemoryRecord, MemoryCategory } from '../models/memory.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface IMemoryRepository {
  getMemoriesForUser(
    userId: string,
    category?: MemoryCategory,
    tripId?: string,
    context?: RepositoryContext
  ): Promise<IMemoryRecord[]>;
  saveMemory(
    memory: Omit<IMemoryRecord, 'memoryId'>,
    context?: RepositoryContext
  ): Promise<IMemoryRecord>;
}
