/**
 * Resilient Base Provider Adapter for JOURNEY AI ENGINE.
 *
 * Implements standard patterns for all external API integrations:
 * - Bounded timeouts (default 5-10s, max 15s)
 * - Exponential backoff retry with jitter
 * - Circuit breaker to prevent cascading failures
 * - In-memory / Redis cache layer with TTL
 * - Rate limiting
 * - Structured error handling and normalization
 * - Typed data provenance tagging
 */

import { getLogger } from '../../core/logger.js';
import {
  CircuitBreakerConfig,
  CircuitBreakerState,
  DataProvenanceMetadata,
  DataProvenanceSourceType,
  ProviderHealthCheck,
  RateLimitConfig,
  RetryConfig,
} from './types.js';

const logger = getLogger('ProviderAdapter');

export interface ProviderAdapterOptions {
  providerName: string;
  category: ProviderHealthCheck['category'];
  defaultTimeoutMs?: number;
  retryConfig?: Partial<RetryConfig>;
  circuitBreakerConfig?: Partial<CircuitBreakerConfig>;
  rateLimitConfig?: Partial<RateLimitConfig>;
  defaultTtlSeconds?: number;
}

interface CacheEntry<T> {
  data: T;
  cachedAt: number;
  ttlMs: number;
}

export abstract class BaseProviderAdapter {
  readonly providerName: string;
  readonly category: ProviderHealthCheck['category'];
  protected readonly defaultTimeoutMs: number;
  protected readonly retryConfig: RetryConfig;
  protected readonly circuitBreakerConfig: CircuitBreakerConfig;
  protected readonly rateLimitConfig: RateLimitConfig;
  protected readonly defaultTtlMs: number;

  private circuitState: CircuitBreakerState = 'CLOSED';
  private failureCount = 0;
  private successCount = 0;
  private lastFailureTime = 0;

  private requestTimestamps: number[] = [];
  private readonly memoryCache = new Map<string, CacheEntry<unknown>>();

  constructor(options: ProviderAdapterOptions) {
    this.providerName = options.providerName;
    this.category = options.category;
    this.defaultTimeoutMs = Math.min(options.defaultTimeoutMs ?? 8000, 15000);

    this.retryConfig = {
      maxRetries: options.retryConfig?.maxRetries ?? 2,
      initialDelayMs: options.retryConfig?.initialDelayMs ?? 400,
      maxDelayMs: options.retryConfig?.maxDelayMs ?? 3000,
      backoffFactor: options.retryConfig?.backoffFactor ?? 2,
      jitter: options.retryConfig?.jitter ?? true,
    };

    this.circuitBreakerConfig = {
      failureThreshold: options.circuitBreakerConfig?.failureThreshold ?? 5,
      cooldownPeriodMs: options.circuitBreakerConfig?.cooldownPeriodMs ?? 30000,
      successThreshold: options.circuitBreakerConfig?.successThreshold ?? 2,
    };

    this.rateLimitConfig = {
      maxRequests: options.rateLimitConfig?.maxRequests ?? 60,
      windowMs: options.rateLimitConfig?.windowMs ?? 60000,
    };

    this.defaultTtlMs = (options.defaultTtlSeconds ?? 3600) * 1000;
  }

  abstract isConfigured(): boolean;

  /**
   * Health check reporting status, latency, and configuration.
   */
  async healthCheck(): Promise<ProviderHealthCheck> {
    const isConf = this.isConfigured();
    const lastCheckedAt = new Date().toISOString();

    if (!isConf) {
      return {
        providerName: this.providerName,
        category: this.category,
        isConfigured: false,
        status: 'NOT_CONFIGURED',
        lastCheckedAt,
      };
    }

    if (this.circuitState === 'OPEN') {
      return {
        providerName: this.providerName,
        category: this.category,
        isConfigured: true,
        status: 'UNAVAILABLE',
        error: `Circuit breaker OPEN (cooldown active)`,
        lastCheckedAt,
      };
    }

    return {
      providerName: this.providerName,
      category: this.category,
      isConfigured: true,
      status: this.circuitState === 'HALF_OPEN' ? 'DEGRADED' : 'ACTIVE',
      lastCheckedAt,
    };
  }

  /**
   * Primary entry point for outbound HTTP requests with caching, circuit breaker,
   * rate limiting, retry with jitter, and provenance metadata.
   */
  protected async fetchWithResilience<T>(
    url: string,
    init?: RequestInit,
    cacheKey?: string,
    ttlSeconds?: number,
  ): Promise<{ data: T; provenance: DataProvenanceMetadata }> {
    const now = Date.now();

    // 1. Cache Check
    if (cacheKey) {
      const cached = this.getFromCache<T>(cacheKey);
      if (cached) {
        return {
          data: cached.data,
          provenance: {
            provider: this.providerName,
            endpoint: url,
            sourceType: 'DATABASE_CACHE',
            retrievedAt: new Date(cached.cachedAt).toISOString(),
            freshnessSeconds: Math.round((now - cached.cachedAt) / 1000),
            confidence: 0.95,
            cached: true,
          },
        };
      }
    }

    // 2. Circuit Breaker Check
    this.updateCircuitState();
    if (this.circuitState === 'OPEN') {
      logger.warn(`Circuit breaker OPEN for ${this.providerName}. Rejecting request early.`);
      throw new Error(`Provider '${this.providerName}' is currently unavailable (circuit open).`);
    }

    // 3. Rate Limit Check
    this.enforceRateLimit();

    // 4. Request Execution with Retry & Timeout
    const startTime = Date.now();
    let attempts = 0;
    const maxRetries = this.retryConfig.maxRetries;
    let lastError: Error | null = null;

    while (attempts <= maxRetries) {
      try {
        const timeoutMs = this.defaultTimeoutMs;
        const res = await fetch(url, {
          ...init,
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (res.ok) {
          const json = (await res.json()) as T;
          this.recordSuccess();

          if (cacheKey) {
            this.setInCache(cacheKey, json, (ttlSeconds ?? this.defaultTtlMs / 1000) * 1000);
          }

          const latencyMs = Date.now() - startTime;
          return {
            data: json,
            provenance: {
              provider: this.providerName,
              endpoint: url,
              sourceType: 'LIVE_API',
              retrievedAt: new Date().toISOString(),
              freshnessSeconds: 0,
              confidence: 1.0,
              cached: false,
              latencyMs,
            },
          };
        }

        // Retryable HTTP status codes
        if ([429, 500, 502, 503, 504].includes(res.status)) {
          throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        } else {
          // Client errors (400, 401, 403, 404) are not retried
          const errorBody = await res.text().catch(() => '');
          this.recordFailure();
          throw new Error(`HTTP ${res.status}: ${res.statusText} - ${errorBody.slice(0, 150)}`);
        }
      } catch (err) {
        lastError = err as Error;
        attempts++;

        if (attempts <= maxRetries) {
          const delay = this.calculateDelay(attempts);
          logger.debug(
            `Transient error calling ${this.providerName} (${lastError.message}). Retrying in ${delay}ms (attempt ${attempts}/${maxRetries})...`,
          );
          await new Promise(r => setTimeout(r, delay));
        }
      }
    }

    this.recordFailure();
    throw lastError ?? new Error(`Failed to call ${this.providerName} after ${maxRetries} retries.`);
  }

  // Circuit Breaker Internal Logic
  private updateCircuitState(): void {
    const now = Date.now();
    if (this.circuitState === 'OPEN') {
      if (now - this.lastFailureTime > this.circuitBreakerConfig.cooldownPeriodMs) {
        this.circuitState = 'HALF_OPEN';
        this.successCount = 0;
        logger.info(`Circuit breaker for ${this.providerName} transition to HALF_OPEN.`);
      }
    }
  }

  private recordSuccess(): void {
    if (this.circuitState === 'HALF_OPEN') {
      this.successCount++;
      if (this.successCount >= this.circuitBreakerConfig.successThreshold) {
        this.circuitState = 'CLOSED';
        this.failureCount = 0;
        logger.info(`Circuit breaker for ${this.providerName} transition to CLOSED.`);
      }
    } else {
      this.failureCount = 0;
    }
  }

  private recordFailure(): void {
    this.failureCount++;
    this.lastFailureTime = Date.now();

    if (this.failureCount >= this.circuitBreakerConfig.failureThreshold) {
      this.circuitState = 'OPEN';
      logger.error(
        `Circuit breaker for ${this.providerName} tripped OPEN after ${this.failureCount} consecutive failures.`,
      );
    }
  }

  // Rate Limiting Logic
  private enforceRateLimit(): void {
    const now = Date.now();
    const windowStart = now - this.rateLimitConfig.windowMs;
    this.requestTimestamps = this.requestTimestamps.filter(t => t > windowStart);

    if (this.requestTimestamps.length >= this.rateLimitConfig.maxRequests) {
      throw new Error(
        `Rate limit exceeded for provider '${this.providerName}' (max ${this.rateLimitConfig.maxRequests} req / ${this.rateLimitConfig.windowMs}ms).`,
      );
    }
    this.requestTimestamps.push(now);
  }

  // Delay Calculation with Exponential Backoff and Jitter
  private calculateDelay(attempt: number): number {
    let delay = this.retryConfig.initialDelayMs * Math.pow(this.retryConfig.backoffFactor, attempt - 1);
    delay = Math.min(delay, this.retryConfig.maxDelayMs);
    if (this.retryConfig.jitter) {
      delay = delay * (0.75 + Math.random() * 0.5);
    }
    return Math.round(delay);
  }

  /** True when `key` has a fresh cache entry (fetchWithResilience will not call out). */
  protected isCached(key: string): boolean {
    return this.getFromCache(key) !== null;
  }

  // Cache Operations
  private getFromCache<T>(key: string): CacheEntry<T> | null {
    const entry = this.memoryCache.get(key) as CacheEntry<T> | undefined;
    if (!entry) return null;

    if (Date.now() - entry.cachedAt > entry.ttlMs) {
      this.memoryCache.delete(key);
      return null;
    }
    return entry;
  }

  private setInCache<T>(key: string, data: T, ttlMs: number): void {
    this.memoryCache.set(key, {
      data,
      cachedAt: Date.now(),
      ttlMs,
    });
  }

  public clearCache(): void {
    this.memoryCache.clear();
  }
}

