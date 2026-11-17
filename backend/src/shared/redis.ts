import { Redis } from 'ioredis';
import { config } from './config.js';

let connection: Redis | undefined;

export function getRedis(): Redis | undefined {
  if (!config.REDIS_URL) return undefined;
  connection ??= new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  return connection;
}
