/**
 * MongoDB repository for Feedback Events with in-memory fallback.
 */

import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { FeedbackAction, FeedbackEventRecord } from '../types.js';

const logger = getLogger('FeedbackRepository');

export class FeedbackRepository {
  private readonly memoryStore: FeedbackEventRecord[] = [];
  private indexesEnsured = false;

  private getCollection(): Collection<FeedbackEventRecord & Document> | null {
    if (!mongoManager.isConnected()) return null;
    const col = mongoManager.getDatabase().collection<FeedbackEventRecord & Document>('traveler_feedback');
    if (!this.indexesEnsured) {
      this.indexesEnsured = true;
      this.ensureIndexes().catch(() => {});
    }
    return col;
  }

  async ensureIndexes(): Promise<void> {
    const col = this.getCollection();
    if (!col) return;
    try {
      await col.createIndex({ userId: 1, timestamp: -1 });
      await col.createIndex({ userId: 1, entityType: 1, entityId: 1 });
      await col.createIndex({ userId: 1, action: 1 });
    } catch (err) {
      logger.warn(`Failed to create traveler_feedback indexes: ${(err as Error).message}`);
    }
  }

  async save(event: FeedbackEventRecord): Promise<void> {
    this.memoryStore.push({ ...event });
    const col = this.getCollection();
    if (!col) return;

    try {
      await col.insertOne(event as unknown as Parameters<typeof col.insertOne>[0]);
    } catch (err) {
      logger.warn(`Failed to persist feedback to MongoDB: ${(err as Error).message}`);
    }
  }

  async findByUser(
    userId: string,
    page = 1,
    limit = 20,
    entityType?: string,
    action?: FeedbackAction,
  ): Promise<{ items: FeedbackEventRecord[]; total: number }> {
    const col = this.getCollection();
    if (col) {
      try {
        const filter: Record<string, unknown> = { userId };
        if (entityType) filter.entityType = entityType;
        if (action) filter.action = action;

        const total = await col.countDocuments(filter as Parameters<typeof col.countDocuments>[0]);
        const items = (await col
          .find(filter as Parameters<typeof col.find>[0])
          .sort({ timestamp: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .toArray()) as unknown as FeedbackEventRecord[];

        return { items, total };
      } catch (err) {
        logger.warn(`Failed to fetch feedback events from MongoDB: ${(err as Error).message}`);
      }
    }

    // In-memory fallback
    const filtered = this.memoryStore
      .filter(f => f.userId === userId)
      .filter(f => !entityType || f.entityType === entityType)
      .filter(f => !action || f.action === action)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    const total = filtered.length;
    const items = filtered.slice((page - 1) * limit, page * limit);
    return { items, total };
  }

  async deleteById(userId: string, feedbackId: string): Promise<boolean> {
    const idx = this.memoryStore.findIndex(f => f.userId === userId && f.feedbackId === feedbackId);
    let memDeleted = false;
    if (idx >= 0) {
      this.memoryStore.splice(idx, 1);
      memDeleted = true;
    }

    const col = this.getCollection();
    if (!col) return memDeleted;

    try {
      const res = await col.deleteOne({ userId, feedbackId } as Parameters<typeof col.deleteOne>[0]);
      return res.deletedCount > 0 || memDeleted;
    } catch (err) {
      logger.warn(`Failed to delete feedback event from MongoDB: ${(err as Error).message}`);
      return memDeleted;
    }
  }

  async deleteAllByUser(userId: string): Promise<number> {
    let removedCount = 0;
    for (let i = this.memoryStore.length - 1; i >= 0; i--) {
      if (this.memoryStore[i].userId === userId) {
        this.memoryStore.splice(i, 1);
        removedCount++;
      }
    }

    const col = this.getCollection();
    if (!col) return removedCount;

    try {
      const res = await col.deleteMany({ userId } as Parameters<typeof col.deleteMany>[0]);
      return res.deletedCount || removedCount;
    } catch (err) {
      logger.warn(`Failed to delete feedback events from MongoDB: ${(err as Error).message}`);
      return removedCount;
    }
  }
}

export const feedbackRepository = new FeedbackRepository();
