/**
 * MongoDB Repository for Translation History and Conversation Sessions.
 * Includes in-memory fallback for offline test environments.
 */

import { randomUUID } from 'node:crypto';
import { Collection, Document } from 'mongodb';
import { getLogger } from '../../../core/logger.js';
import { mongoManager } from '../../../database/mongodb.js';
import { ConversationMessage, ConversationSession, TranslationHistoryRecord } from '../types.js';

const logger = getLogger('TranslationRepository');

interface TranslationHistoryDoc extends Document, TranslationHistoryRecord {
  _id?: any;
}

interface ConversationSessionDoc extends Document, ConversationSession {
  _id?: any;
}

interface ConversationMessageDoc extends Document, ConversationMessage {
  _id?: any;
}

export class TranslationRepository {
  // In-memory fallback stores when MongoDB is offline
  private inMemoryHistory: Map<string, TranslationHistoryRecord> = new Map();
  private inMemorySessions: Map<string, ConversationSession> = new Map();
  private inMemoryMessages: Map<string, ConversationMessage[]> = new Map();

  private getHistoryCollection(): Collection<TranslationHistoryDoc> | null {
    if (!mongoManager.isConnected()) return null;
    return mongoManager.getDatabase().collection<TranslationHistoryDoc>('translation_history');
  }

  private getSessionsCollection(): Collection<ConversationSessionDoc> | null {
    if (!mongoManager.isConnected()) return null;
    return mongoManager.getDatabase().collection<ConversationSessionDoc>('conversation_sessions');
  }

  private getMessagesCollection(): Collection<ConversationMessageDoc> | null {
    if (!mongoManager.isConnected()) return null;
    return mongoManager.getDatabase().collection<ConversationMessageDoc>('conversation_messages');
  }

  // --- Translation History ---

  public async saveHistory(
    record: Omit<TranslationHistoryRecord, 'id' | 'createdAt'>,
  ): Promise<TranslationHistoryRecord> {
    const id = `th_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const fullRecord: TranslationHistoryRecord = {
      ...record,
      id,
      createdAt: new Date().toISOString(),
    };

    const col = this.getHistoryCollection();
    if (col) {
      try {
        await col.insertOne(fullRecord as any);
      } catch (err) {
        logger.warn(
          `Failed to insert history to MongoDB: ${(err as Error).message}. Storing in memory.`,
        );
        this.inMemoryHistory.set(id, fullRecord);
      }
    } else {
      this.inMemoryHistory.set(id, fullRecord);
    }

    return fullRecord;
  }

  public async getHistory(
    userId: string,
    limit = 50,
    offset = 0,
  ): Promise<{ records: TranslationHistoryRecord[]; total: number }> {
    const col = this.getHistoryCollection();
    if (col) {
      try {
        const query = { userId };
        const total = await col.countDocuments(query);
        const docs = await col
          .find(query)
          .sort({ createdAt: -1 })
          .skip(offset)
          .limit(limit)
          .toArray();

        return {
          records: docs.map(d => ({
            id: d.id,
            userId: d.userId,
            sourceLanguage: d.sourceLanguage,
            targetLanguage: d.targetLanguage,
            originalText: d.originalText,
            translatedText: d.translatedText,
            context: d.context,
            providerUsed: d.providerUsed,
            createdAt: d.createdAt,
            tags: d.tags,
          })),
          total,
        };
      } catch (err) {
        logger.warn(
          `Failed to query history from MongoDB: ${(err as Error).message}. Reading from memory.`,
        );
      }
    }

    // Fallback in-memory
    const userRecords = Array.from(this.inMemoryHistory.values())
      .filter(r => r.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return {
      records: userRecords.slice(offset, offset + limit),
      total: userRecords.length,
    };
  }

  public async getHistoryById(
    id: string,
    userId: string,
  ): Promise<TranslationHistoryRecord | null> {
    const col = this.getHistoryCollection();
    if (col) {
      try {
        const doc = await col.findOne({ id, userId });
        if (doc) {
          return {
            id: doc.id,
            userId: doc.userId,
            sourceLanguage: doc.sourceLanguage,
            targetLanguage: doc.targetLanguage,
            originalText: doc.originalText,
            translatedText: doc.translatedText,
            context: doc.context,
            providerUsed: doc.providerUsed,
            createdAt: doc.createdAt,
            tags: doc.tags,
          };
        }
      } catch (err) {
        logger.warn(`Failed to query history doc from MongoDB: ${(err as Error).message}`);
      }
    }

    const mem = this.inMemoryHistory.get(id);
    if (mem && mem.userId === userId) {
      return mem;
    }
    return null;
  }

  public async deleteHistoryById(id: string, userId: string): Promise<boolean> {
    const col = this.getHistoryCollection();
    if (col) {
      try {
        const res = await col.deleteOne({ id, userId });
        if (res.deletedCount > 0) return true;
      } catch (err) {
        logger.warn(`Failed to delete history doc from MongoDB: ${(err as Error).message}`);
      }
    }

    const mem = this.inMemoryHistory.get(id);
    if (mem && mem.userId === userId) {
      this.inMemoryHistory.delete(id);
      return true;
    }
    return false;
  }

  public async clearHistory(userId: string): Promise<number> {
    const col = this.getHistoryCollection();
    let deletedCount = 0;
    if (col) {
      try {
        const res = await col.deleteMany({ userId });
        deletedCount = res.deletedCount;
      } catch (err) {
        logger.warn(`Failed to delete user history from MongoDB: ${(err as Error).message}`);
      }
    }

    for (const [key, val] of this.inMemoryHistory.entries()) {
      if (val.userId === userId) {
        this.inMemoryHistory.delete(key);
        deletedCount++;
      }
    }

    return deletedCount;
  }

  // --- Conversation Sessions ---

  public async createConversationSession(
    session: Omit<ConversationSession, 'sessionId' | 'createdAt' | 'updatedAt' | 'messageCount'>,
  ): Promise<ConversationSession> {
    const sessionId = `cs_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date().toISOString();
    const fullSession: ConversationSession = {
      ...session,
      sessionId,
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
      status: 'active',
    };

    const col = this.getSessionsCollection();
    if (col) {
      try {
        await col.insertOne(fullSession as any);
      } catch (err) {
        logger.warn(`Failed to insert session to MongoDB: ${(err as Error).message}`);
        this.inMemorySessions.set(sessionId, fullSession);
      }
    } else {
      this.inMemorySessions.set(sessionId, fullSession);
    }

    this.inMemoryMessages.set(sessionId, []);
    return fullSession;
  }

  public async getConversationSession(sessionId: string): Promise<ConversationSession | null> {
    const col = this.getSessionsCollection();
    if (col) {
      try {
        const doc = await col.findOne({ sessionId });
        if (doc) return doc as any;
      } catch (err) {
        logger.warn(`Failed to get session from MongoDB: ${(err as Error).message}`);
      }
    }

    return this.inMemorySessions.get(sessionId) || null;
  }

  public async saveConversationMessage(
    message: Omit<ConversationMessage, 'messageId' | 'timestamp'>,
  ): Promise<ConversationMessage> {
    const messageId = `msg_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const fullMessage: ConversationMessage = {
      ...message,
      messageId,
      timestamp: new Date().toISOString(),
    };

    const col = this.getMessagesCollection();
    if (col) {
      try {
        await col.insertOne(fullMessage as any);
        const sCol = this.getSessionsCollection();
        if (sCol) {
          await sCol.updateOne(
            { sessionId: message.sessionId },
            { $inc: { messageCount: 1 }, $set: { updatedAt: fullMessage.timestamp } },
          );
        }
      } catch (err) {
        logger.warn(`Failed to insert message to MongoDB: ${(err as Error).message}`);
      }
    }

    // In-memory update
    const messages = this.inMemoryMessages.get(message.sessionId) || [];
    messages.push(fullMessage);
    this.inMemoryMessages.set(message.sessionId, messages);

    const session = this.inMemorySessions.get(message.sessionId);
    if (session) {
      session.messageCount++;
      session.updatedAt = fullMessage.timestamp;
    }

    return fullMessage;
  }

  public async getConversationMessages(sessionId: string): Promise<ConversationMessage[]> {
    const col = this.getMessagesCollection();
    if (col) {
      try {
        const docs = await col.find({ sessionId }).sort({ timestamp: 1 }).toArray();
        if (docs.length > 0) {
          return docs as any;
        }
      } catch (err) {
        logger.warn(`Failed to query messages from MongoDB: ${(err as Error).message}`);
      }
    }

    return this.inMemoryMessages.get(sessionId) || [];
  }

  public async deleteConversationSession(sessionId: string): Promise<boolean> {
    const col = this.getSessionsCollection();
    if (col) {
      try {
        await col.deleteOne({ sessionId });
        const mCol = this.getMessagesCollection();
        if (mCol) await mCol.deleteMany({ sessionId });
      } catch (err) {
        logger.warn(`Failed to delete session from MongoDB: ${(err as Error).message}`);
      }
    }

    this.inMemorySessions.delete(sessionId);
    this.inMemoryMessages.delete(sessionId);
    return true;
  }
}

export const translationRepository = new TranslationRepository();
