import { createHash } from 'node:crypto';
import { config } from '../../shared/config.js';
import { AppError } from '../../shared/contracts/errors.js';
import { logger } from '../../shared/logger.js';
import { ProviderCache } from './cache.model.js';
import { FixtureStore } from './fixtures.js';
import { takeQuota } from './quota.js';
import { stableStringify } from '../../shared/stable-json.js';

export { stableStringify };

export interface Cached<T> {
  value: T;
  retrievedAt: string;
  fromCache: boolean;
}

export interface CacheOptions {
  ttlSec?: number;
}

export const THIRTY_DAYS_SEC = 30 * 24 * 3600;

const inFlight = new Map<string, Promise<Cached<unknown>>>();

export const fixtures = new FixtureStore({
  mode: config.PROVIDER_FIXTURES,
  ...(config.PROVIDER_FIXTURES_DIR ? { dir: config.PROVIDER_FIXTURES_DIR } : {}),
  secrets: [config.SERPAPI_KEY, config.RAILRADAR_API_KEY],
});

export function cacheKey(provider: string, keyParts: unknown): string {
  return createHash('sha256').update(`${provider}\n${stableStringify(keyParts)}`).digest('hex');
}

async function readCache<T>(key: string): Promise<Cached<T> | undefined> {
  const hit = await ProviderCache.findOne({ key, expiresAt: { $gt: new Date() } }).lean().exec();
  if (!hit) return undefined;
  return { value: hit.value as T, retrievedAt: hit.createdAt.toISOString(), fromCache: true };
}

async function fetchAndStore<T>(provider: string, key: string, fn: () => Promise<T>, ttlSec: number): Promise<Cached<T>> {
  const cachedValue = await readCache<T>(key);
  if (cachedValue) return cachedValue;
  if (config.DEMO_SAFE) {
    throw new AppError('PROVIDER_UNAVAILABLE', `${provider} has no cached answer`, { provider, reason: 'demo_safe_cache_miss' });
  }
  await takeQuota(provider);
  const value = await fn();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + ttlSec * 1000);
  try {
    await ProviderCache.updateOne({ key }, { $set: { provider, value, createdAt, expiresAt } }, { upsert: true }).exec();
  } catch (err) {
    logger.error({ err, provider }, 'Could not write provider cache');
  }
  return { value, retrievedAt: createdAt.toISOString(), fromCache: false };
}

export function cached<T>(provider: string, keyParts: unknown, fn: () => Promise<T>, options: CacheOptions = {}): Promise<Cached<T>> {
  if (fixtures.mode === 'replay') {
    return Promise.resolve().then(() => ({ value: fixtures.replay<T>(provider, keyParts), retrievedAt: new Date().toISOString(), fromCache: true }));
  }
  const key = cacheKey(provider, keyParts);
  const pending = inFlight.get(key);
  if (pending) return pending as Promise<Cached<T>>;
  const run = fetchAndStore(provider, key, fn, options.ttlSec ?? config.PROVIDER_CACHE_TTL_SEC)
    .then((result) => {
      fixtures.record(provider, keyParts, result.value);
      return result;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, run as Promise<Cached<unknown>>);
  return run;
}
