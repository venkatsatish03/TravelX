import { Redis } from 'ioredis';
import { getEnv } from '../config/env.js';
import { getLogger } from '../core/logger.js';
import { sanitizeUri } from '../core/security.js';

const logger = getLogger('Redis');

export class RedisManager {
  private client: Redis | null = null;
  private connected = false;

  async connect(): Promise<void> {
    const env = getEnv();
    try {
      logger.info(`Connecting to Redis at ${sanitizeUri(env.REDIS_URL)}...`);
      this.client = new Redis(env.REDIS_URL, {
        connectTimeout: 2000,
        maxRetriesPerRequest: 1,
        retryStrategy: () => null, // Do not auto-retry endlessly on failure
        lazyConnect: true,
      });

      this.client.on('error', err => {
        logger.debug(`Redis background notice: ${(err as Error).message}`);
      });

      await this.client.connect();
      await this.client.ping();
      this.connected = true;
      logger.info('Successfully connected to Redis.');
    } catch (err) {
      logger.warn(
        `Redis connection test failed: ${(err as Error).message}. Engine will run with in-memory or degraded caching.`,
      );
      this.connected = false;
      if (this.client) {
        this.client.disconnect(false);
      }
    }
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      logger.info('Closing Redis connection...');
      try {
        await this.client.quit();
      } catch {
        this.client.disconnect();
      }
      this.client = null;
      this.connected = false;
    }
  }

  async ping(): Promise<boolean> {
    if (!this.client || !this.connected) return false;
    try {
      const res = await this.client.ping();
      return res === 'PONG';
    } catch {
      return false;
    }
  }

  getClient(): Redis | null {
    return this.connected ? this.client : null;
  }

  isConnected(): boolean {
    return this.connected;
  }

  // Cache helper operations with TTL
  async get(key: string): Promise<string | null> {
    if (!this.connected || !this.client) return null;
    try {
      return await this.client.get(key);
    } catch {
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (!this.connected || !this.client) return;
    try {
      if (ttlSeconds) {
        await this.client.set(key, value, 'EX', ttlSeconds);
      } else {
        await this.client.set(key, value);
      }
    } catch (err) {
      logger.warn(`Failed to set Redis key ${key}: ${(err as Error).message}`);
    }
  }

  async del(key: string): Promise<void> {
    if (!this.connected || !this.client) return;
    try {
      await this.client.del(key);
    } catch (err) {
      logger.warn(`Failed to delete Redis key ${key}: ${(err as Error).message}`);
    }
  }
}

export const redisManager = new RedisManager();
