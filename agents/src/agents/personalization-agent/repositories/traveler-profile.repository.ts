/**
 * MongoDB repository for Traveler Profiles with in-memory fallback.
 * Enforces strict user isolation.
 */

import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { TravelerProfileRecord } from '../types.js';

const logger = getLogger('TravelerProfileRepository');

export class TravelerProfileRepository {
  private readonly memoryStore = new Map<string, TravelerProfileRecord>();
  private indexesEnsured = false;

  private getCollection(): Collection<TravelerProfileRecord & Document> | null {
    if (!mongoManager.isConnected()) return null;
    const col = mongoManager.getDatabase().collection<TravelerProfileRecord & Document>('travelerProfiles');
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
      await col.createIndex({ userId: 1 }, { unique: true });
    } catch (err) {
      logger.warn(`Failed to create traveler_profiles indexes: ${(err as Error).message}`);
    }
  }

  async save(profile: TravelerProfileRecord): Promise<void> {
    this.memoryStore.set(profile.userId, { ...profile });
    const col = this.getCollection();
    if (!col) return;

    try {
      await col.updateOne(
        { userId: profile.userId } as Parameters<typeof col.updateOne>[0],
        { $set: profile },
        { upsert: true },
      );
    } catch (err) {
      logger.warn(`Failed to persist traveler profile to MongoDB: ${(err as Error).message}`);
    }
  }

  async findByUserId(userId: string): Promise<TravelerProfileRecord | null> {
    const col = this.getCollection();
    if (col) {
      try {
        const found = await col.findOne({ userId } as Parameters<typeof col.findOne>[0]);
        if (found) {
          // Sync to in-memory store
          this.memoryStore.set(userId, found as unknown as TravelerProfileRecord);
          return found as unknown as TravelerProfileRecord;
        }
      } catch (err) {
        logger.warn(`Failed to fetch traveler profile from MongoDB: ${(err as Error).message}`);
      }
    }

    const mem = this.memoryStore.get(userId);
    return mem ? { ...mem } : null;
  }

  async deleteByUserId(userId: string): Promise<boolean> {
    const memDeleted = this.memoryStore.delete(userId);
    const col = this.getCollection();
    if (!col) return memDeleted;

    try {
      const res = await col.deleteOne({ userId } as Parameters<typeof col.deleteOne>[0]);
      return res.deletedCount > 0 || memDeleted;
    } catch (err) {
      logger.warn(`Failed to delete traveler profile from MongoDB: ${(err as Error).message}`);
      return memDeleted;
    }
  }
}

export const travelerProfileRepository = new TravelerProfileRepository();

