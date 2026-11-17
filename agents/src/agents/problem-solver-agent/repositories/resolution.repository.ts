/**
 * MongoDB repository for Resolution Options with in-memory fallback.
 */

import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { ResolutionOption } from '../types.js';

const logger = getLogger('ResolutionRepository');

export interface StoredResolutionOption extends ResolutionOption, Document {
  _id: string;
  problemId: string;
  updatedAt: string;
}

export class ResolutionRepository {
  private readonly memoryStore = new Map<string, StoredResolutionOption>();

  private getCollection(): Collection<StoredResolutionOption> | null {
    if (!mongoManager.isConnected()) return null;
    return mongoManager.getDatabase().collection<StoredResolutionOption>('resolution_options');
  }

  async saveMany(problemId: string, options: ResolutionOption[]): Promise<void> {
    const now = new Date().toISOString();
    const docs: StoredResolutionOption[] = options.map(opt => ({
      ...opt,
      _id: `${problemId}_${opt.optionId}`,
      problemId,
      updatedAt: now,
    }));

    for (const d of docs) {
      this.memoryStore.set(d._id, d);
    }

    const col = this.getCollection();
    if (!col) return;

    try {
      for (const d of docs) {
        await col.updateOne({ _id: d._id }, { $set: d }, { upsert: true });
      }
    } catch (err) {
      logger.warn(`Failed to persist resolution options to MongoDB: ${(err as Error).message}`);
    }
  }

  async findByProblemId(problemId: string): Promise<ResolutionOption[]> {
    const col = this.getCollection();
    if (col) {
      try {
        const found = await col.find({ problemId }).toArray();
        if (found.length > 0) return found;
      } catch (err) {
        logger.warn(`Failed to fetch resolution options from MongoDB: ${(err as Error).message}`);
      }
    }

    return Array.from(this.memoryStore.values()).filter(d => d.problemId === problemId);
  }

  async updateOptionStatus(
    problemId: string,
    optionId: string,
    status: ResolutionOption['status'],
  ): Promise<boolean> {
    const id = `${problemId}_${optionId}`;
    const item = this.memoryStore.get(id);
    if (item) {
      item.status = status;
      item.updatedAt = new Date().toISOString();
    }

    const col = this.getCollection();
    if (col) {
      try {
        await col.updateOne({ _id: id }, { $set: { status, updatedAt: new Date().toISOString() } });
      } catch {
        // Ignored
      }
    }

    return Boolean(item);
  }

  async clear(): Promise<void> {
    this.memoryStore.clear();
  }
}

export const resolutionRepository = new ResolutionRepository();
