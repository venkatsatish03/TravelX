/**
 * MongoDB repository for actively monitored journeys with in-memory fallback.
 */

import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { MonitoredJourney } from '../types.js';

const logger = getLogger('MonitoringRepository');

export interface MonitoredJourneyDoc extends Document, MonitoredJourney {
  _id: string;
}

export class MonitoringRepository {
  private readonly memoryStore = new Map<string, MonitoredJourneyDoc>();

  private getCollection(): Collection<MonitoredJourneyDoc> | null {
    if (!mongoManager.isConnected()) return null;
    return mongoManager.getDatabase().collection<MonitoredJourneyDoc>('monitored_journeys');
  }

  async save(journey: MonitoredJourney): Promise<void> {
    const doc: MonitoredJourneyDoc = {
      ...journey,
      _id: journey.monitorId,
    };
    this.memoryStore.set(journey.monitorId, doc);

    const col = this.getCollection();
    if (!col) return;
    try {
      await col.updateOne({ _id: doc._id }, { $set: doc }, { upsert: true });
    } catch (err) {
      logger.warn(`Failed to persist monitored journey to MongoDB: ${(err as Error).message}`);
    }
  }

  async findById(monitorId: string): Promise<MonitoredJourney | null> {
    const col = this.getCollection();
    if (col) {
      try {
        const found = await col.findOne({ _id: monitorId });
        if (found) return found;
      } catch (err) {
        logger.warn(`Failed to find monitored journey in MongoDB: ${(err as Error).message}`);
      }
    }
    return this.memoryStore.get(monitorId) ?? null;
  }

  async findByUserAndIdentifier(
    userId: string,
    transportType: string,
    identifier: string,
    date?: string,
  ): Promise<MonitoredJourney | null> {
    const normId = identifier.trim().toUpperCase();
    const col = this.getCollection();
    if (col) {
      try {
        const filter: Record<string, unknown> = {
          userId,
          transportType,
          identifier: { $regex: new RegExp(`^${normId}$`, 'i') },
        };
        if (date) filter.date = date;
        const found = await col.findOne(filter);
        if (found) return found;
      } catch (err) {
        logger.warn(
          `Failed to find monitor by user/identifier in MongoDB: ${(err as Error).message}`,
        );
      }
    }

    for (const record of this.memoryStore.values()) {
      if (
        record.userId === userId &&
        record.transportType === transportType &&
        record.identifier.trim().toUpperCase() === normId &&
        (!date || record.date === date)
      ) {
        return record;
      }
    }
    return null;
  }

  async list(
    userId?: string,
    page = 1,
    limit = 20,
    status?: string,
  ): Promise<{ items: MonitoredJourney[]; total: number }> {
    const col = this.getCollection();
    if (col) {
      try {
        const filter: Record<string, unknown> = {};
        if (userId) filter.userId = userId;
        if (status) filter.status = status;

        const total = await col.countDocuments(filter);
        const items = await col
          .find(filter)
          .skip((page - 1) * limit)
          .limit(limit)
          .sort({ createdAt: -1 })
          .toArray();

        return { items, total };
      } catch (err) {
        logger.warn(`Failed to query monitored journeys from MongoDB: ${(err as Error).message}`);
      }
    }

    let records = Array.from(this.memoryStore.values());
    if (userId) records = records.filter(r => r.userId === userId);
    if (status) records = records.filter(r => r.status === status);

    const total = records.length;
    const items = records.slice((page - 1) * limit, page * limit);
    return { items, total };
  }

  async findActive(): Promise<MonitoredJourney[]> {
    const col = this.getCollection();
    if (col) {
      try {
        return await col.find({ status: 'ACTIVE' }).toArray();
      } catch {
        // Fallback to memory
      }
    }
    return Array.from(this.memoryStore.values()).filter(r => r.status === 'ACTIVE');
  }

  async delete(monitorId: string): Promise<boolean> {
    const existed = this.memoryStore.delete(monitorId);
    const col = this.getCollection();
    if (col) {
      try {
        const res = await col.deleteOne({ _id: monitorId });
        return res.deletedCount > 0 || existed;
      } catch (err) {
        logger.warn(`Failed to delete monitored journey from MongoDB: ${(err as Error).message}`);
      }
    }
    return existed;
  }
}

export const monitoringRepository = new MonitoringRepository();
