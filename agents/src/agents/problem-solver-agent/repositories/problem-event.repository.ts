/**
 * MongoDB repository for persisted Problem Event audit records with in-memory fallback.
 */

import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { ProblemEventRecord } from '../types.js';

const logger = getLogger('ProblemEventRepository');

export class ProblemEventRepository {
  private readonly memoryStore: ProblemEventRecord[] = [];

  private getCollection(): Collection<ProblemEventRecord & Document> | null {
    if (!mongoManager.isConnected()) return null;
    return mongoManager.getDatabase().collection<ProblemEventRecord & Document>('problem_events');
  }

  async save(record: ProblemEventRecord): Promise<void> {
    this.memoryStore.push({ ...record });
    const col = this.getCollection();
    if (!col) return;

    try {
      await col.insertOne(record as unknown as ProblemEventRecord & Document);
    } catch (err) {
      logger.warn(`Failed to persist problem event to MongoDB: ${(err as Error).message}`);
    }
  }

  async findByProblemId(problemId: string, userId?: string): Promise<ProblemEventRecord[]> {
    const col = this.getCollection();
    if (col) {
      try {
        const query: Record<string, unknown> = { problemId };
        if (userId) query.userId = userId;
        const events = (await col
          .find(query as Parameters<typeof col.find>[0])
          .sort({ timestamp: 1 })
          .toArray()) as unknown as ProblemEventRecord[];
        if (events.length > 0) return events;
      } catch (err) {
        logger.warn(`Failed to fetch events from MongoDB: ${(err as Error).message}`);
      }
    }

    return this.memoryStore
      .filter(e => e.problemId === problemId && (!userId || e.userId === userId))
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }

  async clear(): Promise<void> {
    this.memoryStore.length = 0;
    const col = this.getCollection();
    if (col) {
      try {
        await col.deleteMany({});
      } catch {
        // Ignored
      }
    }
  }
}

export const problemEventRepository = new ProblemEventRepository();
