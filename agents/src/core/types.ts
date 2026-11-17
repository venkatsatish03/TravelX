/**
 * Common application types and interfaces.
 */

export interface HealthCheckResult {
  status: 'ok' | 'degraded' | 'error';
  timestamp: string;
  details?: Record<string, unknown>;
}

export interface ProviderHealth {
  provider: string;
  configured: boolean;
  status: string;
  model?: string;
  endpoint?: string;
}

export interface BaseStateContext {
  [key: string]: unknown;
}
