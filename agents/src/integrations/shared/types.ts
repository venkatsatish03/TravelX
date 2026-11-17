/**
 * Shared Provider and External Integration Types for JOURNEY AI ENGINE.
 *
 * Defines explicit data provenance, circuit breaker states, and standardized
 * health check reporting across all external travel APIs.
 */

export type DataProvenanceSourceType =
  | 'LIVE_API'
  | 'DATABASE_CACHE'
  | 'HISTORICAL_ESTIMATE'
  | 'DEGRADED'
  | 'UNAVAILABLE'
  | 'NOT_CONFIGURED';

export interface DataProvenanceMetadata {
  provider: string;
  endpoint?: string;
  sourceType: DataProvenanceSourceType;
  retrievedAt: string;
  freshnessSeconds?: number;
  confidence: number;
  cached?: boolean;
  latencyMs?: number;
  warnings?: string[];
}

export type CircuitBreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerConfig {
  failureThreshold: number;
  cooldownPeriodMs: number;
  successThreshold: number;
}

export interface RetryConfig {
  maxRetries: number;
  initialDelayMs: number;
  maxDelayMs: number;
  backoffFactor: number;
  jitter: boolean;
}

export interface CacheConfig {
  ttlSeconds: number;
  keyPrefix: string;
}

export interface RateLimitConfig {
  maxRequests: number;
  windowMs: number;
}

export interface ProviderHealthCheck {
  providerName: string;
  category:
    | 'transport'
    | 'destinations'
    | 'weather'
    | 'finance'
    | 'safety'
    | 'translation'
    | 'voice'
    | 'llm';
  isConfigured: boolean;
  status: 'ACTIVE' | 'DEGRADED' | 'NOT_CONFIGURED' | 'UNAVAILABLE';
  latencyMs?: number;
  lastCheckedAt: string;
  error?: string;
  details?: Record<string, unknown>;
}

