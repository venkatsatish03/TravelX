import { config } from '../../shared/config.js';
import { AppError } from '../../shared/contracts/errors.js';

export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const IP_WINDOW_MS = 60 * 1000;
const MAX_KEYS = 50000;

interface Window {
  count: number;
  resetAt: number;
}

export class FixedWindowCounter {
  private readonly windows = new Map<string, Window>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private current(key: string): Window | undefined {
    const window = this.windows.get(key);
    if (window && window.resetAt <= this.now()) {
      this.windows.delete(key);
      return undefined;
    }
    return window;
  }

  private prune(): void {
    if (this.windows.size < MAX_KEYS) return;
    const now = this.now();
    for (const [key, window] of this.windows) if (window.resetAt <= now) this.windows.delete(key);
    if (this.windows.size >= MAX_KEYS) this.windows.clear();
  }

  blocked(key: string): number | null {
    const window = this.current(key);
    return window && window.count >= this.limit ? Math.ceil((window.resetAt - this.now()) / 1000) : null;
  }

  hit(key: string): void {
    const window = this.current(key);
    if (window) {
      window.count += 1;
      return;
    }
    this.prune();
    this.windows.set(key, { count: 1, resetAt: this.now() + this.windowMs });
  }

  clear(key?: string): void {
    if (key === undefined) this.windows.clear();
    else this.windows.delete(key);
  }
}

export const loginFailures = new FixedWindowCounter(LOGIN_FAILURE_LIMIT, LOGIN_FAILURE_WINDOW_MS);
export const authRequestsByIp = new FixedWindowCounter(config.AUTH_IP_LIMIT_PER_MIN, IP_WINDOW_MS);

export function tooManyAttempts(retryAfterSec: number): AppError {
  return new AppError('TOO_MANY_ATTEMPTS', 'Too many attempts. Try again later.', { retryAfterSec });
}

export function countIpRequest(ip: string): void {
  const retry = authRequestsByIp.blocked(ip);
  if (retry !== null) throw tooManyAttempts(retry);
  authRequestsByIp.hit(ip);
}
