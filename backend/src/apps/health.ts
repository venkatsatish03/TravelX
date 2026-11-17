import { config } from '../shared/config.js';
import { checkMongoHealth } from '../shared/mongoose.js';
import { getRedis } from '../shared/redis.js';
import { providerStatus } from '../providers/index.js';

export const PROBE_TIMEOUT_MS = 2000;

type Probe = 'ok' | 'off' | 'down';

function withTimeout<T>(work: Promise<T>, fallback: T, ms = PROBE_TIMEOUT_MS): Promise<T> {
  return Promise.race([work.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms).unref())]);
}

async function mongo(): Promise<'ok' | 'down'> {
  return (await withTimeout(checkMongoHealth(), false)) ? 'ok' : 'down';
}

async function redis(): Promise<Probe> {
  const connection = getRedis();
  if (!connection) return 'off';
  return withTimeout(connection.ping().then((r) => (r === 'PONG' ? 'ok' : 'down')), 'down');
}

async function ai(): Promise<Probe> {
  if (!config.AI_SERVICE_URL) return 'off';
  const url = `${config.AI_SERVICE_URL.replace(/\/$/, '')}/health`;
  return withTimeout(
    fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }).then((res) => (res.ok ? 'ok' : 'down')),
    'down',
  );
}

async function providers() {
  const fallback = { live: [] as string[], demoSafe: config.DEMO_SAFE, railradarPlan: config.RAILRADAR_PLAN, quota: {}, error: 'quota unavailable' };
  return withTimeout(providerStatus(), fallback);
}

export async function deepHealth() {
  const [mongoState, redisState, aiState, providerState] = await Promise.all([mongo(), redis(), ai(), providers()]);
  return { mongo: mongoState, redis: redisState, ai: aiState, demoSafe: config.DEMO_SAFE, providers: providerState };
}
