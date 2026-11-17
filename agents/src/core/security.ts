import { getEnv } from '../config/env.js';
import { AuthenticationError } from './errors.js';

export function maskSensitiveString(value?: string | null): string {
  if (!value) return '';
  if (value.length <= 8) return '********';
  return `${value.slice(0, 3)}...${value.slice(-3)}`;
}

/**
 * Sanitizes connection URIs (e.g. MongoDB, Redis) by redacting embedded passwords and usernames.
 */
export function sanitizeUri(uri?: string | null): string {
  if (!uri) return '';
  try {
    const url = new URL(uri);
    if (url.password) url.password = '***';
    if (url.username) url.username = '***';
    return url.toString();
  } catch {
    // Fallback regex redacting user:password@
    return uri.replace(/:([^:@]+)@/, ':***@');
  }
}

export function sanitizeObject<T extends Record<string, unknown>>(data: T): T {
  const sensitiveKeys = new Set([
    'password',
    'secret',
    'token',
    'key',
    'authorization',
    'apikey',
    'api_key',
  ]);

  const sanitized: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(data)) {
    if (sensitiveKeys.has(k.toLowerCase()) && typeof v === 'string') {
      sanitized[k] = maskSensitiveString(v);
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      sanitized[k] = sanitizeObject(v as Record<string, unknown>);
    } else if (Array.isArray(v)) {
      sanitized[k] = v.map(item =>
        item && typeof item === 'object' ? sanitizeObject(item as Record<string, unknown>) : item,
      );
    } else {
      sanitized[k] = v;
    }
  }

  return sanitized as T;
}

export function verifyServiceToken(authHeader?: string): boolean {
  const env = getEnv();
  if (env.APP_ENV === 'development' || env.APP_ENV === 'test') {
    return true;
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AuthenticationError('Missing or malformed Authorization header');
  }

  const token = authHeader.slice(7).trim();
  if (token !== env.JWT_SECRET) {
    throw new AuthenticationError('Invalid or expired service authentication token');
  }

  return true;
}
