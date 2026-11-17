/**
 * MongoDB repository for persisted disruption events with in-memory fallback.
 */

import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';

const logger = getLogger('DisruptionRepository');

export interface DisruptionRecord extends Document {
  _id: string;
  type: string;
  identifier?: string;
  location?: string;
  status: string;
  details: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export class DisruptionRepository {
  private readonly memoryStore = new Map<string, DisruptionRecord>();

  private getCollection(): Collection<DisruptionRecord> | null {
    if (!mongoManager.isConnected()) return null;
    return mongoManager.getDatabase().collection<DisruptionRecord>('disruptions');
  }

  async save(record: DisruptionRecord): Promise<void> {
    this.memoryStore.set(record._id, record);
    const col = this.getCollection();
    if (!col) return;
    try {
      await col.updateOne({ _id: record._id }, { $set: record }, { upsert: true });
    } catch (err) {
      logger.warn(`Failed to persist disruption to MongoDB: ${(err as Error).message}`);
    }
  }

  async findById(id: string): Promise<DisruptionRecord | null> {
    const col = this.getCollection();
    if (col) {
      try {
        const found = await col.findOne({ _id: id });
        if (found) return found;
      } catch (err) {
        logger.warn(`Failed to fetch disruption from MongoDB: ${(err as Error).message}`);
      }
    }
    return this.memoryStore.get(id) ?? null;
  }

  async list(
    page = 1,
    limit = 20,
    type?: string,
    location?: string,
  ): Promise<{ items: DisruptionRecord[]; total: number }> {
    const col = this.getCollection();
    if (col) {
      try {
        const filter: Record<string, unknown> = {};
        if (type) filter.type = type;
        if (location) filter.location = { $regex: location, $options: 'i' };

        const total = await col.countDocuments(filter);
        const items = await col
          .find(filter)
          .skip((page - 1) * limit)
          .limit(limit)
          .sort({ updatedAt: -1 })
          .toArray();

        return { items, total };
      } catch (err) {
        logger.warn(`Failed to query disruptions from MongoDB: ${(err as Error).message}`);
      }
    }

    let records = Array.from(this.memoryStore.values());
    if (type) records = records.filter(r => r.type === type);
    if (location) {
      const loc = location.toLowerCase();
      records = records.filter(r => r.location?.toLowerCase().includes(loc));
    }

    const total = records.length;
    const items = records.slice((page - 1) * limit, page * limit);
    return { items, total };
  }
}

export const disruptionRepository = new DisruptionRepository();
