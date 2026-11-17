import { JsonBaseRepository } from './json-base.repository.js';
import { IMemoryRecord, MemoryCategory, MemoryRecordSchema } from '../models/memory.types.js';
import { IMemoryRepository } from '../interfaces/memory-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonMemoryRepository extends JsonBaseRepository<IMemoryRecord, string> implements IMemoryRepository {
  constructor(fixtureFileName: string = 'memories.json') {
    super('Memory', 'memoryId', fixtureFileName, MemoryRecordSchema);
  }

  public async getMemoriesForUser(
    userId: string,
    category?: MemoryCategory,
    tripId?: string,
    context?: RepositoryContext
  ): Promise<IMemoryRecord[]> {
    return this.findMany(
      (m) =>
        m.userId === userId &&
        (!category || m.category === category) &&
        (!tripId || m.tripId === tripId),
      context
    );
  }

  public async saveMemory(
    memory: Omit<IMemoryRecord, 'memoryId'>,
    context?: RepositoryContext
  ): Promise<IMemoryRecord> {
    const memoryId = `mem_${memory.userId}_${memory.category.toLowerCase()}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const fullRecord: IMemoryRecord = {
      ...memory,
      memoryId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    return this.save(fullRecord, context);
  }
}

export const jsonMemoryRepository = new JsonMemoryRepository();
