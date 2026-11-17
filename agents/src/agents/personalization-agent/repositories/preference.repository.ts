/**
 * MongoDB repository for Stored Preferences with in-memory fallback.
 * Enforces provenance preservation and user isolation.
 */

import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { PreferenceOrigin, StoredPreferenceRecord } from '../types.js';

const logger = getLogger('PreferenceRepository');

export class PreferenceRepository {
  private readonly memoryStore = new Map<string, StoredPreferenceRecord>();
  private indexesEnsured = false;

  private getCollection(): Collection<StoredPreferenceRecord & Document> | null {
    if (!mongoManager.isConnected()) return null;
    const col = mongoManager.getDatabase().collection<StoredPreferenceRecord & Document>('traveler_preferences');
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
      await col.createIndex({ userId: 1, preferenceKey: 1 }, { unique: true });
      await col.createIndex({ userId: 1, category: 1 });
      await col.createIndex({ userId: 1, origin: 1 });
      await col.createIndex({ userId: 1, scope: 1 });
      await col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    } catch (err) {
      logger.warn(`Failed to create traveler_preferences indexes: ${(err as Error).message}`);
    }
  }

  private makeKey(userId: string, preferenceKey: string): string {
    return `${userId}:${preferenceKey.toLowerCase()}`;
  }

  async save(record: StoredPreferenceRecord): Promise<void> {
    const key = this.makeKey(record.userId, record.preferenceKey);
    this.memoryStore.set(key, { ...record });

    const col = this.getCollection();
    if (!col) return;

    try {
      await col.updateOne(
        { userId: record.userId, preferenceKey: record.preferenceKey } as Parameters<typeof col.updateOne>[0],
        { $set: record },
        { upsert: true },
      );
    } catch (err) {
      logger.warn(`Failed to persist preference to MongoDB: ${(err as Error).message}`);
    }
  }

  private isExpired(record: StoredPreferenceRecord): boolean {
    if (!record.expiresAt) return false;
    return new Date(record.expiresAt).getTime() <= Date.now();
  }

  async findByKey(userId: string, preferenceKey: string): Promise<StoredPreferenceRecord | null> {
    const col = this.getCollection();
    if (col) {
      try {
        const found = await col.findOne({
          userId,
          preferenceKey: { $regex: new RegExp(`^${preferenceKey}$`, 'i') },
        } as Parameters<typeof col.findOne>[0]);
        if (found) {
          const rec = found as unknown as StoredPreferenceRecord;
          if (this.isExpired(rec)) {
            await this.deleteByKey(userId, rec.preferenceKey);
            return null;
          }
          this.memoryStore.set(this.makeKey(userId, rec.preferenceKey), rec);
          return rec;
        }
      } catch (err) {
        logger.warn(`Failed to fetch preference from MongoDB: ${(err as Error).message}`);
      }
    }

    const key = this.makeKey(userId, preferenceKey);
    const mem = this.memoryStore.get(key);
    if (mem) {
      if (this.isExpired(mem)) {
        this.memoryStore.delete(key);
        return null;
      }
      return { ...mem };
    }
    return null;
  }

  async findByUser(
    userId: string,
    category?: string,
    origin?: PreferenceOrigin,
  ): Promise<StoredPreferenceRecord[]> {
    const now = Date.now();
    const col = this.getCollection();
    if (col) {
      try {
        const filter: Record<string, unknown> = { userId };
        if (category) filter.category = category;
        if (origin) filter.origin = origin;

        const found = await col
          .find(filter as Parameters<typeof col.find>[0])
          .sort({ updatedAt: -1 })
          .toArray();

        const records = (found as unknown as StoredPreferenceRecord[]).filter(
          r => !r.expiresAt || new Date(r.expiresAt).getTime() > now,
        );
        for (const r of records) {
          this.memoryStore.set(this.makeKey(r.userId, r.preferenceKey), r);
        }
        return records;
      } catch (err) {
        logger.warn(`Failed to query preferences from MongoDB: ${(err as Error).message}`);
      }
    }

    // In-memory fallback
    return Array.from(this.memoryStore.values())
      .filter(p => p.userId === userId)
      .filter(p => !this.isExpired(p))
      .filter(p => !category || p.category.toLowerCase() === category.toLowerCase())
      .filter(p => !origin || p.origin === origin)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  async findInferredByUser(userId: string): Promise<StoredPreferenceRecord[]> {
    const all = await this.findByUser(userId);
    return all.filter(
      p =>
        p.isInferred ||
        p.origin === PreferenceOrigin.SYSTEM_INFERRED ||
        p.origin === PreferenceOrigin.OBSERVED_BEHAVIOR,
    );
  }

  async findTemporaryByUser(userId: string): Promise<StoredPreferenceRecord[]> {
    const all = await this.findByUser(userId);
    return all.filter(p => p.scope === 'TEMPORARY' || !!p.expiresAt);
  }

  async deleteByKey(userId: string, preferenceKey: string): Promise<boolean> {
    const key = this.makeKey(userId, preferenceKey);
    const memDeleted = this.memoryStore.delete(key);

    const col = this.getCollection();
    if (!col) return memDeleted;

    try {
      const res = await col.deleteOne({
        userId,
        preferenceKey: { $regex: new RegExp(`^${preferenceKey}$`, 'i') },
      } as Parameters<typeof col.deleteOne>[0]);
      return res.deletedCount > 0 || memDeleted;
    } catch (err) {
      logger.warn(`Failed to delete preference from MongoDB: ${(err as Error).message}`);
      return memDeleted;
    }
  }

  async deleteAllByUser(userId: string): Promise<number> {
    let memDeletedCount = 0;
    for (const [k, p] of this.memoryStore.entries()) {
      if (p.userId === userId) {
        this.memoryStore.delete(k);
        memDeletedCount++;
      }
    }

    const col = this.getCollection();
    if (!col) return memDeletedCount;

    try {
      const res = await col.deleteMany({ userId } as Parameters<typeof col.deleteMany>[0]);
      return res.deletedCount || memDeletedCount;
    } catch (err) {
      logger.warn(`Failed to delete all preferences from MongoDB: ${(err as Error).message}`);
      return memDeletedCount;
    }
  }
}

export const preferenceRepository = new PreferenceRepository();

