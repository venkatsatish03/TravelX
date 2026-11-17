/**
 * MongoDB Repository for Phrasebook Favorites.
 * Includes in-memory fallback for offline test environments.
 */

import { randomUUID } from 'node:crypto';
import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { PhrasebookCategory, PhrasebookFavorite } from '../types.js';

const logger = getLogger('PhrasebookRepository');

interface PhrasebookFavoriteDoc extends Document, PhrasebookFavorite {
  _id?: any;
}

export class PhrasebookRepository {
  private inMemoryFavorites: Map<string, PhrasebookFavorite> = new Map();

  private getCollection(): Collection<PhrasebookFavoriteDoc> | null {
    if (!mongoManager.isConnected()) return null;
    return mongoManager.getDatabase().collection<PhrasebookFavoriteDoc>('phrasebook_favorites');
  }

  public async addFavorite(
    userId: string,
    phraseId: string,
    category: PhrasebookCategory,
  ): Promise<PhrasebookFavorite> {
    const existing = await this.getFavorite(userId, phraseId);
    if (existing) return existing;

    const id = `fav_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const favorite: PhrasebookFavorite = {
      id,
      userId,
      phraseId,
      category,
      savedAt: new Date().toISOString(),
    };

    const col = this.getCollection();
    if (col) {
      try {
        await col.insertOne(favorite as any);
      } catch (err) {
        logger.warn(`Failed to insert favorite into MongoDB: ${(err as Error).message}`);
        this.inMemoryFavorites.set(`${userId}:${phraseId}`, favorite);
      }
    } else {
      this.inMemoryFavorites.set(`${userId}:${phraseId}`, favorite);
    }

    return favorite;
  }

  public async getFavorite(userId: string, phraseId: string): Promise<PhrasebookFavorite | null> {
    const col = this.getCollection();
    if (col) {
      try {
        const doc = await col.findOne({ userId, phraseId });
        if (doc) return doc as any;
      } catch (err) {
        logger.warn(`Failed to query favorite from MongoDB: ${(err as Error).message}`);
      }
    }

    return this.inMemoryFavorites.get(`${userId}:${phraseId}`) || null;
  }

  public async getFavoritesByUser(userId: string): Promise<PhrasebookFavorite[]> {
    const col = this.getCollection();
    if (col) {
      try {
        const docs = await col.find({ userId }).sort({ savedAt: -1 }).toArray();
        if (docs.length > 0) return docs as any;
      } catch (err) {
        logger.warn(`Failed to query favorites by user from MongoDB: ${(err as Error).message}`);
      }
    }

    return Array.from(this.inMemoryFavorites.values())
      .filter(f => f.userId === userId)
      .sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime());
  }

  public async removeFavorite(userId: string, phraseId: string): Promise<boolean> {
    const col = this.getCollection();
    if (col) {
      try {
        const res = await col.deleteOne({ userId, phraseId });
        if (res.deletedCount > 0) return true;
      } catch (err) {
        logger.warn(`Failed to delete favorite from MongoDB: ${(err as Error).message}`);
      }
    }

    const key = `${userId}:${phraseId}`;
    if (this.inMemoryFavorites.has(key)) {
      this.inMemoryFavorites.delete(key);
      return true;
    }
    return false;
  }
}

export const phrasebookRepository = new PhrasebookRepository();
