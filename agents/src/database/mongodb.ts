import { Db, MongoClient } from 'mongodb';
import { getEnv } from '../config/env.js';
import { getLogger } from '../core/logger.js';
import { sanitizeUri } from '../core/security.js';

const logger = getLogger('MongoDB');

export class MongoDBManager {
  private client: MongoClient | null = null;
  private db: Db | null = null;

  async connect(): Promise<void> {
    const env = getEnv();
    try {
      logger.info(`Connecting to MongoDB at ${sanitizeUri(env.MONGODB_URI)}...`);
      this.client = new MongoClient(env.MONGODB_URI, {
        serverSelectionTimeoutMS: 2000,
      });
      await this.client.connect();
      this.db = this.client.db(env.MONGODB_DATABASE);
      await this.db.command({ ping: 1 });
      logger.info(`Successfully connected to MongoDB database '${env.MONGODB_DATABASE}'.`);
    } catch (err) {
      logger.warn(
        `MongoDB connection failed: ${(err as Error).message}. Engine running with degraded DB capabilities.`,
      );
      this.db = null;
    }
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      logger.info('Closing MongoDB client connection...');
      await this.client.close();
      this.client = null;
      this.db = null;
    }
  }

  getDatabase(): Db {
    if (!this.db) {
      throw new Error('MongoDB client is not connected.');
    }
    return this.db;
  }

  async ping(): Promise<boolean> {
    if (!this.db) return false;
    try {
      await this.db.command({ ping: 1 });
      return true;
    } catch {
      return false;
    }
  }

  isConnected(): boolean {
    return this.db !== null;
  }
}

export const mongoManager = new MongoDBManager();
