/**
 * MongoDB repository for Voice Sessions with in-memory fallback.
 * Enforces strict user isolation and session lifecycle tracking.
 */

import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { VoiceSessionRecord, VoiceSessionStatus } from '../types.js';

const logger = getLogger('VoiceSessionRepository');

export class VoiceSessionRepository {
  private readonly memoryStore = new Map<string, VoiceSessionRecord>();
  private indexesEnsured = false;

  private getCollection(): Collection<VoiceSessionRecord & Document> | null {
    if (!mongoManager.isConnected()) return null;
    const col = mongoManager
      .getDatabase()
      .collection<VoiceSessionRecord & Document>('voice_sessions');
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
      await col.createIndex({ sessionId: 1 }, { unique: true });
      await col.createIndex({ userId: 1, lastActiveAt: -1 });
      await col.createIndex({ status: 1 });
    } catch (err) {
      logger.warn(`Failed to create voice_sessions indexes: ${(err as Error).message}`);
    }
  }

  async save(session: VoiceSessionRecord): Promise<void> {
    this.memoryStore.set(session.sessionId, JSON.parse(JSON.stringify(session)));
    const col = this.getCollection();
    if (!col) return;

    try {
      await col.updateOne(
        { sessionId: session.sessionId } as Parameters<typeof col.updateOne>[0],
        { $set: session },
        { upsert: true },
      );
    } catch (err) {
      logger.warn(`Failed to persist voice session to MongoDB: ${(err as Error).message}`);
    }
  }

  async findById(sessionId: string): Promise<VoiceSessionRecord | null> {
    const memory = this.memoryStore.get(sessionId);
    if (memory) return JSON.parse(JSON.stringify(memory));

    const col = this.getCollection();
    if (!col) return null;

    try {
      const doc = await col.findOne({ sessionId } as Parameters<typeof col.findOne>[0]);
      if (doc) {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { _id, ...rest } = doc as unknown as { _id?: unknown } & VoiceSessionRecord;
        this.memoryStore.set(sessionId, rest);
        return rest;
      }
    } catch (err) {
      logger.warn(`MongoDB voice session lookup error: ${(err as Error).message}`);
    }
    return null;
  }

  async findByUserId(userId: string): Promise<VoiceSessionRecord[]> {
    const col = this.getCollection();
    if (col) {
      try {
        const cursor = col.find({ userId } as Parameters<typeof col.find>[0]);
        const docs = await cursor.toArray();
        if (docs.length > 0) {
          return docs.map((doc) => {
            // eslint-disable-next-line @typescript-eslint/no-unused-vars
            const { _id, ...rest } = doc as unknown as { _id?: unknown } & VoiceSessionRecord;
            return rest;
          });
        }
      } catch (err) {
        logger.warn(`MongoDB voice session list error: ${(err as Error).message}`);
      }
    }

    return Array.from(this.memoryStore.values()).filter((s) => s.userId === userId);
  }

  async delete(sessionId: string): Promise<boolean> {
    const existed = this.memoryStore.delete(sessionId);
    const col = this.getCollection();
    if (col) {
      try {
        const res = await col.deleteOne({ sessionId } as Parameters<typeof col.deleteOne>[0]);
        return (res.deletedCount ?? 0) > 0 || existed;
      } catch (err) {
        logger.warn(`Failed to delete voice session from MongoDB: ${(err as Error).message}`);
      }
    }
    return existed;
  }

  async countActive(): Promise<number> {
    const col = this.getCollection();
    if (col) {
      try {
        return await col.countDocuments({
          status: { $in: [VoiceSessionStatus.ACTIVE, VoiceSessionStatus.SPEAKING, VoiceSessionStatus.LISTENING] },
        } as Parameters<typeof col.countDocuments>[0]);
      } catch (err) {
        logger.warn(`Failed to count active voice sessions: ${(err as Error).message}`);
      }
    }

    let count = 0;
    for (const s of this.memoryStore.values()) {
      if (
        s.status === VoiceSessionStatus.ACTIVE ||
        s.status === VoiceSessionStatus.SPEAKING ||
        s.status === VoiceSessionStatus.LISTENING
      ) {
        count++;
      }
    }
    return count;
  }

  async cleanupInactive(maxIdleMs: number): Promise<number> {
    const threshold = new Date(Date.now() - maxIdleMs).toISOString();
    let cleaned = 0;

    for (const s of this.memoryStore.values()) {
      if (s.lastActiveAt < threshold && s.status !== VoiceSessionStatus.CLOSED) {
        s.status = VoiceSessionStatus.CLOSED;
        cleaned++;
      }
    }

    const col = this.getCollection();
    if (col) {
      try {
        const res = await col.updateMany(
          {
            lastActiveAt: { $lt: threshold },
            status: { $ne: VoiceSessionStatus.CLOSED },
          } as Parameters<typeof col.updateMany>[0],
          { $set: { status: VoiceSessionStatus.CLOSED } },
        );
        cleaned = Math.max(cleaned, res.modifiedCount ?? 0);
      } catch (err) {
        logger.warn(`Failed to cleanup inactive voice sessions in MongoDB: ${(err as Error).message}`);
      }
    }

    return cleaned;
  }

  clearMemory(): void {
    this.memoryStore.clear();
  }
}

export const voiceSessionRepository = new VoiceSessionRepository();
