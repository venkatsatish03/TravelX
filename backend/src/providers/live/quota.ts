import { config } from '../../shared/config.js';
import { AppError } from '../../shared/contracts/errors.js';
import { ProviderQuota } from './quota.model.js';

export function currentMonth(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function quotaLimit(provider: string): number | undefined {
  return config.PROVIDER_MONTHLY_LIMITS[provider];
}

function isDuplicateKey(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;
}

export async function takeQuota(provider: string): Promise<void> {
  const limit = quotaLimit(provider);
  if (limit === undefined) return;
  const month = currentMonth();
  const underLimit = { provider, month, used: { $lt: limit } };
  try {
    await ProviderQuota.updateOne(underLimit, { $inc: { used: 1 } }, { upsert: true }).exec();
    return;
  } catch (err) {
    if (!isDuplicateKey(err)) throw err;
  }
  const retried = await ProviderQuota.updateOne(underLimit, { $inc: { used: 1 } }).exec();
  if (retried.matchedCount === 0) {
    throw new AppError('PROVIDER_UNAVAILABLE', `${provider} monthly quota used up`, { provider, reason: 'quota', limit });
  }
}

export async function quotaUsage(): Promise<Record<string, { used: number; limit: number }>> {
  const month = currentMonth();
  const rows = await ProviderQuota.find({ month }).lean().exec();
  const used = new Map(rows.map((row) => [row.provider, row.used]));
  return Object.fromEntries(
    Object.entries(config.PROVIDER_MONTHLY_LIMITS).map(([provider, limit]) => [provider, { used: used.get(provider) ?? 0, limit }]),
  );
}
