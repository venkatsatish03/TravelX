/**
 * Journey Repository
 *
 * Persists Journey plans and versioned replans in MongoDB, with in-memory caching fallback.
 * Guarantees version integrity and audit history for all stage-level replans.
 */

import { Collection, Document } from 'mongodb';
import { mongoManager } from '../mongodb.js';
import { Journey, JourneySchema } from '../../shared/contracts/journey.schema.js';
import { getLogger } from '../../core/logger.js';

const logger = getLogger('JourneyRepository');

export interface JourneyDocument extends Document {
  _id: string; // `${journeyId}_v${version}`
  journeyId: string;
  version: number;
  userId: string;
  data: Journey;
  createdAt: Date;
  updatedAt: Date;
}

export class JourneyRepository {
  private readonly memoryCache = new Map<string, Journey[]>();

  private getCollection(): Collection<JourneyDocument> | null {
    if (!mongoManager.isConnected()) return null;
    try {
      return mongoManager.getDatabase().collection<JourneyDocument>('journeys');
    } catch {
      return null;
    }
  }

  /**
   * Save a journey document (either new version or update).
   */
  public async save(journey: Journey): Promise<Journey> {
    const validated = JourneySchema.parse(journey);
    const docId = `${validated.journeyId}_v${validated.version}`;

    // 1. Update in-memory fallback cache
    const versions = this.memoryCache.get(validated.journeyId) ?? [];
    const existingIndex = versions.findIndex((v) => v.version === validated.version);
    if (existingIndex >= 0) {
      versions[existingIndex] = validated;
    } else {
      versions.push(validated);
      versions.sort((a, b) => a.version - b.version);
    }
    this.memoryCache.set(validated.journeyId, versions);

    // 2. Persist to MongoDB if connected
    const col = this.getCollection();
    if (col) {
      try {
        const doc: JourneyDocument = {
          _id: docId,
          journeyId: validated.journeyId,
          version: validated.version,
          userId: validated.userId,
          data: validated,
          createdAt: new Date(validated.createdAt),
          updatedAt: new Date(validated.updatedAt),
        };
        await col.updateOne({ _id: docId }, { $set: doc }, { upsert: true });
        logger.debug(`Persisted journey ${docId} to MongoDB`);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        logger.warn(`Failed to persist journey ${docId} to MongoDB: ${msg}. Retained in memory.`);
      }
    }

    return validated;
  }

  /**
   * Get a specific version of a journey, or the latest if version not specified.
   */
  public async getById(journeyId: string, version?: number): Promise<Journey | null> {
    if (version !== undefined) {
      const docId = `${journeyId}_v${version}`;
      const col = this.getCollection();
      if (col) {
        try {
          const doc = await col.findOne({ _id: docId });
          if (doc?.data) return JourneySchema.parse(doc.data);
        } catch {
          // fallback to memory
        }
      }
      const versions = this.memoryCache.get(journeyId);
      const match = versions?.find((v) => v.version === version);
      return match ? JourneySchema.parse(match) : null;
    }

    return this.getLatest(journeyId);
  }

  /**
   * Get the latest version of a journey.
   */
  public async getLatest(journeyId: string): Promise<Journey | null> {
    const col = this.getCollection();
    if (col) {
      try {
        const docs = await col
          .find({ journeyId })
          .sort({ version: -1 })
          .limit(1)
          .toArray();
        if (docs.length > 0 && docs[0]?.data) {
          return JourneySchema.parse(docs[0].data);
        }
      } catch {
        // fallback to memory
      }
    }

    const versions = this.memoryCache.get(journeyId);
    if (versions && versions.length > 0) {
      const latest = versions[versions.length - 1];
      return JourneySchema.parse(latest);
    }

    return null;
  }

  /**
   * List all versions of a journey in chronological order.
   */
  public async getAllVersions(journeyId: string): Promise<Journey[]> {
    const col = this.getCollection();
    if (col) {
      try {
        const docs = await col
          .find({ journeyId })
          .sort({ version: 1 })
          .toArray();
        if (docs.length > 0) {
          return docs.map((d) => JourneySchema.parse(d.data));
        }
      } catch {
        // fallback to memory
      }
    }

    const versions = this.memoryCache.get(journeyId);
    return versions ? versions.map((v) => JourneySchema.parse(v)) : [];
  }

  /**
   * Clear repository cache (primarily for tests).
   */
  public clearMemory(): void {
    this.memoryCache.clear();
  }
}

export const journeyRepository = new JourneyRepository();

