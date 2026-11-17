/**
 * MongoDB repository for assessed itinerary impacts with in-memory fallback.
 */

import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { ItineraryImpactResult } from '../types.js';

const logger = getLogger('ItineraryImpactRepository');

export interface ItineraryImpactDoc extends Document, ItineraryImpactResult {
  _id: string;
}

export class ItineraryImpactRepository {
  private readonly memoryStore = new Map<string, ItineraryImpactDoc>();

  private getCollection(): Collection<ItineraryImpactDoc> | null {
    if (!mongoManager.isConnected()) return null;
    return mongoManager.getDatabase().collection<ItineraryImpactDoc>('itinerary_impacts');
  }

  async save(impact: ItineraryImpactResult): Promise<void> {
    const doc: ItineraryImpactDoc = {
      ...impact,
      _id: impact.itineraryId,
    };
    this.memoryStore.set(impact.itineraryId, doc);

    const col = this.getCollection();
    if (!col) return;
    try {
      await col.updateOne({ _id: doc._id }, { $set: doc }, { upsert: true });
    } catch (err) {
      logger.warn(`Failed to persist itinerary impact to MongoDB: ${(err as Error).message}`);
    }
  }

  async findByItineraryId(itineraryId: string): Promise<ItineraryImpactResult | null> {
    const col = this.getCollection();
    if (col) {
      try {
        const found = await col.findOne({ _id: itineraryId });
        if (found) return found;
      } catch (err) {
        logger.warn(`Failed to find itinerary impact in MongoDB: ${(err as Error).message}`);
      }
    }
    return this.memoryStore.get(itineraryId) ?? null;
  }
}

export const itineraryImpactRepository = new ItineraryImpactRepository();
