/**
 * MongoDB repository for Interaction Events with in-memory fallback.
 * Enforces idempotency via event deduplication and user isolation.
 */

import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { InteractionEventRecord } from '../types.js';

const logger = getLogger('InteractionRepository');

export class InteractionRepository {
  private readonly memoryStore = new Map<string, InteractionEventRecord>();
  private indexesEnsured = false;

  private getCollection(): Collection<InteractionEventRecord & Document> | null {
    if (!mongoManager.isConnected()) return null;
    const col = mongoManager.getDatabase().collection<InteractionEventRecord & Document>('traveler_interactions');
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
      await col.createIndex({ userId: 1, eventId: 1 }, { unique: true });
      await col.createIndex({ userId: 1, timestamp: -1 });
      await col.createIndex({ userId: 1, eventType: 1 });
      await col.createIndex({ userId: 1, candidateCategory: 1 });
    } catch (err) {
      logger.warn(`Failed to create traveler_interactions indexes: ${(err as Error).message}`);
    }
  }

  private makeKey(userId: string, eventId: string): string {
    return `${userId}:${eventId}`;
  }

  async save(record: InteractionEventRecord): Promise<{ isDuplicate: boolean; record: InteractionEventRecord }> {
    const key = this.makeKey(record.userId, record.eventId);

    // Check in-memory store
    const existing = this.memoryStore.get(key);
    if (existing) {
      return { isDuplicate: true, record: existing };
    }

    const col = this.getCollection();
    if (col) {
      try {
        const found = await col.findOne({ userId: record.userId, eventId: record.eventId } as Parameters<typeof col.findOne>[0]);
        if (found) {
          const rec = found as unknown as InteractionEventRecord;
          this.memoryStore.set(key, rec);
          return { isDuplicate: true, record: rec };
        }
        await col.insertOne(record as unknown as Parameters<typeof col.insertOne>[0]);
      } catch (err: unknown) {
        // If mongo unique constraint caught duplicate
        if ((err as { code?: number }).code === 11000) {
          const found = await col.findOne({ userId: record.userId, eventId: record.eventId } as Parameters<typeof col.findOne>[0]);
          if (found) {
            const rec = found as unknown as InteractionEventRecord;
            this.memoryStore.set(key, rec);
            return { isDuplicate: true, record: rec };
          }
        }
        logger.warn(`Failed to persist interaction to MongoDB: ${(err as Error).message}`);
      }
    }

    this.memoryStore.set(key, { ...record });
    return { isDuplicate: false, record };
  }

  async findByUser(
    userId: string,
    filter?: { limit?: number; eventType?: string; candidateCategory?: string; associatedDimension?: string },
  ): Promise<InteractionEventRecord[]> {
    const limit = filter?.limit ?? 50;
    const col = this.getCollection();
    if (col) {
      try {
        const query: Record<string, unknown> = { userId };
        if (filter?.eventType) query.eventType = filter.eventType;
        if (filter?.candidateCategory) query.candidateCategory = filter.candidateCategory;
        if (filter?.associatedDimension) query.associatedDimension = filter.associatedDimension;

        const found = await col
          .find(query as Parameters<typeof col.find>[0])
          .sort({ timestamp: -1 })
          .limit(limit)
          .toArray();

        return found as unknown as InteractionEventRecord[];
      } catch (err) {
        logger.warn(`Failed to query interactions from MongoDB: ${(err as Error).message}`);
      }
    }

    return Array.from(this.memoryStore.values())
      .filter(i => i.userId === userId)
      .filter(i => !filter?.eventType || i.eventType === filter.eventType)
      .filter(i => !filter?.candidateCategory || i.candidateCategory.toLowerCase() === filter.candidateCategory.toLowerCase())
      .filter(i => !filter?.associatedDimension || i.associatedDimension === filter.associatedDimension)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  async countByUser(userId: string): Promise<number> {
    const col = this.getCollection();
    if (col) {
      try {
        return await col.countDocuments({ userId } as Parameters<typeof col.countDocuments>[0]);
      } catch (err) {
        logger.warn(`Failed to count interactions from MongoDB: ${(err as Error).message}`);
      }
    }

    return Array.from(this.memoryStore.values()).filter(i => i.userId === userId).length;
  }

  async deleteAllByUser(userId: string): Promise<number> {
    let memCount = 0;
    for (const [k, v] of this.memoryStore.entries()) {
      if (v.userId === userId) {
        this.memoryStore.delete(k);
        memCount++;
      }
    }

    const col = this.getCollection();
    if (!col) return memCount;

    try {
      const res = await col.deleteMany({ userId } as Parameters<typeof col.deleteMany>[0]);
      return res.deletedCount || memCount;
    } catch (err) {
      logger.warn(`Failed to delete interactions from MongoDB: ${(err as Error).message}`);
      return memCount;
    }
  }
}

export const interactionRepository = new InteractionRepository();

