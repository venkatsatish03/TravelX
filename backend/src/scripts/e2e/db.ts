import mongoose from 'mongoose';
import { e2eDbName, required, sourceDbName } from './env.js';

export type Db = mongoose.mongo.Db;

export interface Dbs {
  source: Db;
  e2e: Db;
  close(): Promise<void>;
}

export interface Prepared {
  month: string;
  baseline: Record<string, number>;
  cacheCopied: number;
  quotaCopied: number;
  startedAt: Date;
}

export function currentMonth(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export async function openDbs(): Promise<Dbs> {
  const connection = await mongoose.createConnection(required('MONGODB_URL'), { serverSelectionTimeoutMS: 10000 }).asPromise();
  const client = connection.getClient();
  return {
    source: client.db(sourceDbName()),
    e2e: client.db(e2eDbName()),
    close: () => connection.close(),
  };
}

async function quotaFor(db: Db, month: string): Promise<Record<string, number>> {
  const rows = await db.collection('providerQuota').find({ month }).toArray();
  return Object.fromEntries(rows.map((r) => [String(r['provider']), Number(r['used'] ?? 0)]));
}

export async function prepare(dbs: Dbs, copyCache = true): Promise<Prepared> {
  const startedAt = new Date();
  const month = currentMonth(startedAt);
  await dbs.e2e.dropDatabase();
  const cache = copyCache ? await dbs.source.collection('providerCache').find({ expiresAt: { $gt: startedAt } }).toArray() : [];
  const quota = await dbs.source.collection('providerQuota').find().toArray();
  if (cache.length) await dbs.e2e.collection('providerCache').insertMany(cache);
  if (quota.length) await dbs.e2e.collection('providerQuota').insertMany(quota);
  return { month, baseline: await quotaFor(dbs.e2e, month), cacheCopied: cache.length, quotaCopied: quota.length, startedAt };
}

export async function usage(dbs: Dbs, prepared: Prepared): Promise<Record<string, number>> {
  const now = await quotaFor(dbs.e2e, prepared.month);
  const providers = new Set([...Object.keys(now), ...Object.keys(prepared.baseline)]);
  return Object.fromEntries([...providers].map((p) => [p, Math.max(0, (now[p] ?? 0) - (prepared.baseline[p] ?? 0))]));
}

export async function newCacheEntries(dbs: Dbs, prepared: Prepared): Promise<Record<string, number>> {
  const rows = await dbs.e2e
    .collection('providerCache')
    .aggregate<{ _id: string; n: number }>([{ $match: { createdAt: { $gte: prepared.startedAt } } }, { $group: { _id: '$provider', n: { $sum: 1 } } }])
    .toArray();
  return Object.fromEntries(rows.map((r) => [r._id, r.n]));
}

export async function mergeBack(dbs: Dbs, prepared: Prepared, used: Record<string, number>): Promise<Record<string, number>> {
  const now = new Date();
  for (const [provider, delta] of Object.entries(used)) {
    if (delta <= 0) continue;
    await dbs.source
      .collection('providerQuota')
      .updateOne(
        { provider, month: prepared.month },
        { $inc: { used: delta }, $set: { updatedAt: now }, $setOnInsert: { createdAt: now, __v: 0 } },
        { upsert: true },
      );
  }
  return quotaFor(dbs.source, prepared.month);
}
