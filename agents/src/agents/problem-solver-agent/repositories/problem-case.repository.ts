/**
 * MongoDB repository for persisted Problem Case records with in-memory fallback.
 * Enforces strict user data isolation and query filtering.
 */

import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { ProblemCaseRecord, ProblemCaseStatus, ProblemCategory } from '../types.js';

const logger = getLogger('ProblemCaseRepository');

export class ProblemCaseRepository {
  private readonly memoryStore = new Map<string, ProblemCaseRecord>();

  private getCollection(): Collection<ProblemCaseRecord & Document> | null {
    if (!mongoManager.isConnected()) return null;
    return mongoManager.getDatabase().collection<ProblemCaseRecord & Document>('problem_cases');
  }

  async save(record: ProblemCaseRecord): Promise<void> {
    this.memoryStore.set(record.problemId, { ...record });
    const col = this.getCollection();
    if (!col) return;

    try {
      await col.updateOne(
        { _id: record.problemId as unknown as Document['_id'] },
        { $set: record },
        { upsert: true },
      );
    } catch (err) {
      logger.warn(`Failed to persist problem case to MongoDB: ${(err as Error).message}`);
    }
  }

  async findById(problemId: string, userId?: string): Promise<ProblemCaseRecord | null> {
    const col = this.getCollection();
    if (col) {
      try {
        const query: Record<string, unknown> = { _id: problemId };
        if (userId) query.userId = userId;
        const found = await col.findOne(query as Parameters<typeof col.findOne>[0]);
        if (found) return found as unknown as ProblemCaseRecord;
      } catch (err) {
        logger.warn(`Failed to fetch problem case from MongoDB: ${(err as Error).message}`);
      }
    }

    const mem = this.memoryStore.get(problemId);
    if (!mem) return null;
    if (userId && mem.userId !== userId) return null;
    return { ...mem };
  }

  async findByUser(
    userId: string,
    page = 1,
    limit = 20,
    status?: ProblemCaseStatus,
    category?: ProblemCategory,
  ): Promise<{ items: ProblemCaseRecord[]; total: number }> {
    const col = this.getCollection();
    if (col) {
      try {
        const filter: Record<string, unknown> = { userId };
        if (status) filter.status = status;
        if (category) filter.category = category;

        const total = await col.countDocuments(filter as Parameters<typeof col.countDocuments>[0]);
        const items = (await col
          .find(filter as Parameters<typeof col.find>[0])
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .toArray()) as unknown as ProblemCaseRecord[];

        return { items, total };
      } catch (err) {
        logger.warn(`Failed to query problem cases from MongoDB: ${(err as Error).message}`);
      }
    }

    // In-memory fallback
    const all = Array.from(this.memoryStore.values())
      .filter(c => c.userId === userId)
      .filter(c => !status || c.status === status)
      .filter(c => !category || c.category === category)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const total = all.length;
    const items = all.slice((page - 1) * limit, page * limit);
    return { items, total };
  }

  async updateStatus(
    problemId: string,
    status: ProblemCaseStatus,
    userId?: string,
  ): Promise<boolean> {
    const existing = await this.findById(problemId, userId);
    if (!existing) return false;

    existing.status = status;
    existing.updatedAt = new Date().toISOString();
    if (status === 'RESOLVED') {
      existing.resolvedAt = new Date().toISOString();
    } else if (status === 'CLOSED') {
      existing.closedAt = new Date().toISOString();
    }

    await this.save(existing);
    return true;
  }

  async clear(): Promise<void> {
    this.memoryStore.clear();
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

export const problemCaseRepository = new ProblemCaseRepository();
