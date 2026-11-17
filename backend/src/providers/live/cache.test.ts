import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

const flags = vi.hoisted(() => ({ demoSafe: false }));

vi.mock('../../shared/config.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../shared/config.js')>();
  const config = Object.create(real.config, { DEMO_SAFE: { get: () => flags.demoSafe } });
  return { ...real, config };
});

const { cached, cacheKey } = await import('./cache.js');
const { quotaUsage, takeQuota } = await import('./quota.js');
const { ProviderCache } = await import('./cache.model.js');
const { ProviderQuota } = await import('./quota.model.js');

let mongo: MongoMemoryServer;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([ProviderCache.init(), ProviderQuota.init()]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  flags.demoSafe = false;
  await Promise.all([ProviderCache.deleteMany({}), ProviderQuota.deleteMany({})]);
});

async function used(provider: string): Promise<number> {
  return (await quotaUsage())[provider]?.used ?? 0;
}

describe('cached', () => {
  it('serves the second call from the cache without touching the quota', async () => {
    const fn = vi.fn(async () => ({ answer: 42 }));

    const first = await cached('railradar', ['between', 'SC', 'MAS'], fn);
    expect(first).toMatchObject({ value: { answer: 42 }, fromCache: false });
    expect(await used('railradar')).toBe(1);

    const second = await cached('railradar', ['between', 'SC', 'MAS'], fn);
    expect(second).toMatchObject({ value: { answer: 42 }, fromCache: true, retrievedAt: first.retrievedAt });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(await used('railradar')).toBe(1);
  });

  it('keys are stable regardless of object key order', () => {
    expect(cacheKey('x', { a: 1, b: [1, { c: 2, d: 3 }] })).toBe(cacheKey('x', { b: [1, { d: 3, c: 2 }], a: 1 }));
    expect(cacheKey('x', { a: 1 })).not.toBe(cacheKey('y', { a: 1 }));
  });

  it('shares one in-flight promise between identical concurrent calls', async () => {
    const fn = vi.fn(async () => 'once');
    const results = await Promise.all([cached('serpapi', ['f'], fn), cached('serpapi', ['f'], fn), cached('serpapi', ['f'], fn)]);
    expect(results.map((r) => r.value)).toEqual(['once', 'once', 'once']);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(await used('serpapi')).toBe(1);
  });

  it('caches null answers so a miss is not repeated', async () => {
    const fn = vi.fn(async () => null);
    await cached('osm-nominatim', ['geocode', 'asdfgh'], fn);
    const again = await cached('osm-nominatim', ['geocode', 'asdfgh'], fn);
    expect(again).toMatchObject({ value: null, fromCache: true });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not cache failures', async () => {
    const fn = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce('up');
    await expect(cached('serpapi', ['retry'], fn)).rejects.toThrow('down');
    expect((await cached('serpapi', ['retry'], fn)).value).toBe('up');
  });

  it('ignores expired entries', async () => {
    const fn = vi.fn(async () => 'fresh');
    await cached('osrm', ['r'], fn, { ttlSec: 1 });
    await ProviderCache.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await cached('osrm', ['r'], fn)).fromCache).toBe(false);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('DEMO_SAFE plus a miss throws without calling fn or using quota', async () => {
    flags.demoSafe = true;
    const fn = vi.fn(async () => 'live');
    await expect(cached('serpapi', ['miss'], fn)).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      details: { reason: 'demo_safe_cache_miss' },
    });
    expect(fn).not.toHaveBeenCalled();
    expect(await used('serpapi')).toBe(0);
  });

  it('DEMO_SAFE still serves cached answers', async () => {
    await cached('serpapi', ['hit'], async () => 'warm');
    flags.demoSafe = true;
    expect(await cached('serpapi', ['hit'], async () => 'live')).toMatchObject({ value: 'warm', fromCache: true });
  });
});

describe('takeQuota', () => {
  it('stops at the monthly limit, even under concurrency', async () => {
    const results = await Promise.allSettled(Array.from({ length: 100 }, () => takeQuota('railradar')));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(95);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected?.reason).toMatchObject({ code: 'PROVIDER_UNAVAILABLE', details: { reason: 'quota', provider: 'railradar' } });
    expect(await used('railradar')).toBe(95);
  });

  it('concurrent first calls of a month all succeed instead of racing on the insert', async () => {
    for (let round = 0; round < 5; round += 1) {
      await ProviderQuota.deleteMany({});
      const results = await Promise.allSettled(Array.from({ length: 20 }, () => takeQuota('serpapi')));
      expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
      expect(await used('serpapi')).toBe(20);
    }
  });

  it('does not count providers without a monthly limit', async () => {
    await takeQuota('osm-nominatim');
    expect(await ProviderQuota.countDocuments()).toBe(0);
  });

  it('a quota failure inside cached never calls fn', async () => {
    await ProviderQuota.create({ provider: 'serpapi', month: new Date().toISOString().slice(0, 7), used: 240 });
    const fn = vi.fn(async () => 'x');
    await expect(cached('serpapi', ['over'], fn)).rejects.toMatchObject({ details: { reason: 'quota' } });
    expect(fn).not.toHaveBeenCalled();
  });
});
