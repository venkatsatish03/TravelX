import { config } from '../../shared/config.js';
import { AppError } from '../../shared/contracts/errors.js';
import { logger } from '../../shared/logger.js';

export interface GetJsonOptions {
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean | undefined>;
  timeoutMs?: number;
}

class RetryableError extends Error {
  constructor(readonly status: number | null) {
    super(status ? `HTTP ${status}` : 'network error');
  }
}

function buildUrl(url: string, query: GetJsonOptions['query']): URL {
  const target = new URL(url);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) target.searchParams.set(key, String(value));
  }
  return target;
}

function safeTarget(target: URL): string {
  return `${target.host}${target.pathname}`;
}

async function attempt(provider: string, target: URL, options: GetJsonOptions): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(target, {
      headers: { accept: 'application/json', ...options.headers },
      signal: AbortSignal.timeout(options.timeoutMs ?? config.PROVIDER_TIMEOUT_MS),
    });
  } catch {
    throw new RetryableError(null);
  }
  if (res.status >= 500) throw new RetryableError(res.status);
  if (!res.ok) {
    throw new AppError('PROVIDER_UNAVAILABLE', `${provider} failed`, { provider, status: res.status, body: await readBody(res) });
  }
  try {
    return await res.json();
  } catch {
    throw new AppError('PROVIDER_UNAVAILABLE', `${provider} failed`, { provider, status: res.status, reason: 'invalid_json' });
  }
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 300);
  }
}

export async function getJson<T>(provider: string, url: string, options: GetJsonOptions = {}): Promise<T> {
  const target = buildUrl(url, options.query);
  if (config.PROVIDER_FIXTURES === 'replay') {
    throw new AppError('PROVIDER_UNAVAILABLE', `${provider} is not called while replaying fixtures`, { provider, reason: 'replay_blocks_http' });
  }
  for (let tries = 1; ; tries += 1) {
    logger.info({ provider, target: safeTarget(target), tries }, 'provider http');
    try {
      return (await attempt(provider, target, options)) as T;
    } catch (err) {
      if (!(err instanceof RetryableError)) throw err;
      logger.warn({ provider, target: safeTarget(target), status: err.status, tries }, 'provider request failed');
      if (tries >= 2) throw new AppError('PROVIDER_UNAVAILABLE', `${provider} failed`, { provider, status: err.status });
    }
  }
}
