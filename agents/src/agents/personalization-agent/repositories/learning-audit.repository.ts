/**
 * MongoDB repository for Learning Audit Logs with in-memory fallback.
 * Tracks all automated preference inferences, corrections, rollbacks, and detected conflicts.
 */

import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { LearningAuditRecord } from '../types.js';

const logger = getLogger('LearningAuditRepository');

export class LearningAuditRepository {
  private readonly memoryStore: LearningAuditRecord[] = [];
  private indexesEnsured = false;

  private getCollection(): Collection<LearningAuditRecord & Document> | null {
    if (!mongoManager.isConnected()) return null;
    const col = mongoManager.getDatabase().collection<LearningAuditRecord & Document>('learning_audit_log');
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
      await col.createIndex({ userId: 1, action: 1 });
      await col.createIndex({ userId: 1, preferenceKey: 1 });
    } catch (err) {
      logger.warn(`Failed to create learning_audit_log indexes: ${(err as Error).message}`);
    }
  }

  async save(record: LearningAuditRecord): Promise<void> {
    this.memoryStore.push({ ...record });
    const col = this.getCollection();
    if (!col) return;

    try {
      await col.insertOne(record as unknown as Parameters<typeof col.insertOne>[0]);
    } catch (err) {
      logger.warn(`Failed to persist learning audit log to MongoDB: ${(err as Error).message}`);
    }
  }

  async findByUser(userId: string, limit = 50): Promise<LearningAuditRecord[]> {
    const col = this.getCollection();
    if (col) {
      try {
        const found = await col
          .find({ userId } as Parameters<typeof col.find>[0])
          .sort({ timestamp: -1 })
          .limit(limit)
          .toArray();

        return found as unknown as LearningAuditRecord[];
      } catch (err) {
        logger.warn(`Failed to query learning audit logs from MongoDB: ${(err as Error).message}`);
      }
    }

    return this.memoryStore
      .filter(a => a.userId === userId)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  async countConflictsByUser(userId: string): Promise<number> {
    const col = this.getCollection();
    if (col) {
      try {
        return await col.countDocuments({ userId, action: 'CONFLICT_DETECTED' } as Parameters<typeof col.countDocuments>[0]);
      } catch (err) {
        logger.warn(`Failed to count conflicts from MongoDB: ${(err as Error).message}`);
      }
    }

    return this.memoryStore.filter(a => a.userId === userId && a.action === 'CONFLICT_DETECTED').length;
  }

  async deleteAllByUser(userId: string): Promise<number> {
    let memCount = 0;
    for (let i = this.memoryStore.length - 1; i >= 0; i--) {
      if (this.memoryStore[i].userId === userId) {
        this.memoryStore.splice(i, 1);
        memCount++;
      }
    }

    const col = this.getCollection();
    if (!col) return memCount;

    try {
      const res = await col.deleteMany({ userId } as Parameters<typeof col.deleteMany>[0]);
      return res.deletedCount || memCount;
    } catch (err) {
      logger.warn(`Failed to delete learning audit logs from MongoDB: ${(err as Error).message}`);
      return memCount;
    }
  }
}

export const learningAuditRepository = new LearningAuditRepository();

