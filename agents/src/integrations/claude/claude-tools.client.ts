/**
 * Authenticated HTTP Client for Claude Backend Integration Tools.
 * Calls:
 *  - POST {toolBaseUrl}/internal/tools/search_transport
 *  - POST {toolBaseUrl}/internal/tools/search_stays
 *  - POST {toolBaseUrl}/internal/tools/estimate_commute
 *
 * Enforces strict security (Bearer token is never logged, persisted or exposed),
 * timeout handling, bounded retries for idempotent requests, and structured error states.
 */

import { logger } from '../../core/logger.js';
import {
  TransportSearchResult,
  TransportOption,
  StayResult,
  CommuteEstimate,
  PlaceInput,
  CommuteMode,
  toolSchemas,
} from '../../shared/contracts/tools.js';

export class ClaudeToolsError extends Error {
  constructor(
    message: string,
    public readonly code: 'NOT_CONFIGURED' | 'UNAVAILABLE' | 'TIMEOUT' | 'RESPONSE_ERROR' | 'PARSE_ERROR',
    public readonly statusCode?: number,
    /** The backend's error code, e.g. 'VALIDATION_FAILED'. */
    public readonly toolCode?: string,
    /** The backend's error details, e.g. { field, value, reason, suggestions }. */
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ClaudeToolsError';
  }
}

export class ClaudeToolsNotConfiguredError extends ClaudeToolsError {
  constructor(message = 'Claude tools baseUrl is not configured in context or environment') {
    super(message, 'NOT_CONFIGURED');
    this.name = 'ClaudeToolsNotConfiguredError';
  }
}

export class ClaudeToolsUnavailableError extends ClaudeToolsError {
  constructor(message = 'Claude tools endpoint is unavailable or unreachable', statusCode?: number) {
    super(message, 'UNAVAILABLE', statusCode);
    this.name = 'ClaudeToolsUnavailableError';
  }
}

export class ClaudeToolsTimeoutError extends ClaudeToolsError {
  constructor(message = 'Request to Claude tools endpoint timed out') {
    super(message, 'TIMEOUT', 504);
    this.name = 'ClaudeToolsTimeoutError';
  }
}

/** A place the backend could not use, replaced by its first suggestion (VALIDATION_FAILED + details.suggestions). */
export interface PlaceSubstitution {
  tool: string;
  field: string;
  from: string;
  to: string;
}

export interface ClaudeToolsClientConfig {
  baseUrl?: string;
  token?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

export interface StaysSearchResult {
  stays: StayResult[];
  note?: string;
  warnings?: string[];
}

export interface SearchTransportParams {
  tripId: string;
  from?: PlaceInput;
  to?: PlaceInput;
  date?: string;
  mode: 'train' | 'flight' | 'bus';
  departAfter?: string;
  arriveBy?: string;
  travelClass?: string;
}

export interface SearchStaysParams {
  tripId: string;
  near: PlaceInput;
  checkIn?: string;
  checkOut?: string;
}

export interface EstimateCommuteParams {
  tripId: string;
  from: PlaceInput;
  to: PlaceInput;
  mode: CommuteMode;
  departAt?: string;
}

export class ClaudeToolsClient {
  private readonly baseUrl?: string;
  private readonly token?: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  /** Every substitution made by the suggestion retry, for the caller to tell the traveller. */
  public readonly substitutions: PlaceSubstitution[] = [];

  constructor(config: ClaudeToolsClientConfig = {}) {
    this.baseUrl =
      config.baseUrl?.trim() ||
      process.env.CLAUDE_TOOL_BASE_URL?.trim() ||
      process.env.TOOL_BASE_URL?.trim();
    this.token =
      config.token?.trim() ||
      process.env.CLAUDE_AUTH_TOKEN?.trim() ||
      process.env.AUTH_TOKEN?.trim();
    this.timeoutMs = config.timeoutMs ?? 25000;
    this.maxRetries = config.maxRetries ?? 2;
  }

  public isConfigured(): boolean {
    return Boolean(this.baseUrl && this.baseUrl.length > 0);
  }

  /**
   * Search transport (train or flight) from Claude's real tool backend.
   */
  public async searchTransport(
    arg1: string | SearchTransportParams,
    arg2?: 'train' | 'flight' | 'bus',
  ): Promise<TransportSearchResult> {
    let payload: Record<string, unknown>;
    if (typeof arg1 === 'object') {
      payload = {
        tripId: arg1.tripId,
        from: arg1.from,
        to: arg1.to,
        date: arg1.date,
        mode: arg1.mode,
        ...(arg1.departAfter ? { departAfter: arg1.departAfter } : {}),
        ...(arg1.arriveBy ? { arriveBy: arg1.arriveBy } : {}),
        ...(arg1.travelClass ? { travelClass: arg1.travelClass } : {}),
      };
    } else {
      payload = { tripId: arg1, mode: arg2 || 'train' };
    }

    const raw = await this.postWithRetry<unknown>('/internal/tools/search_transport', payload);

    const parsed = TransportSearchResult.safeParse(raw);
    if (!parsed.success) {
      logger.warn(
        { errors: parsed.error.format() },
        'Transport search response did not fully match TransportSearchResult schema',
      );
      throw new ClaudeToolsError(
        `Failed to parse transport search results from Claude tools: ${parsed.error.message}`,
        'PARSE_ERROR',
      );
    }

    return parsed.data;
  }

  /**
   * Search accommodations near a landmark or city from Claude's real tool backend.
   */
  public async searchStays(
    arg1: string | SearchStaysParams,
    arg2?: string,
  ): Promise<StaysSearchResult> {
    let payload: Record<string, unknown>;
    if (typeof arg1 === 'object') {
      payload = {
        tripId: arg1.tripId,
        near: arg1.near,
        checkIn: arg1.checkIn,
        checkOut: arg1.checkOut,
      };
    } else {
      payload = { tripId: arg1, near: arg2 };
    }

    const raw = await this.postWithRetry<unknown>('/internal/tools/search_stays', payload);

    const schema = toolSchemas.search_stays.output;
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      logger.warn(
        { errors: parsed.error.format() },
        'Stays search response did not fully match search_stays output schema',
      );
      throw new ClaudeToolsError(
        `Failed to parse stays search results from Claude tools: ${parsed.error.message}`,
        'PARSE_ERROR',
      );
    }

    return parsed.data;
  }

  /**
   * Estimate commute (cab, auto, metro, walk) from Claude's real tool backend.
   */
  public async estimateCommute(params: EstimateCommuteParams): Promise<CommuteEstimate> {
    const payload = {
      tripId: params.tripId,
      from: params.from,
      to: params.to,
      mode: params.mode,
      ...(params.departAt ? { departAt: params.departAt } : {}),
    };

    const raw = await this.postWithRetry<unknown>('/internal/tools/estimate_commute', payload);

    const parsed = CommuteEstimate.safeParse(raw);
    if (!parsed.success) {
      logger.warn(
        { errors: parsed.error.format() },
        'Estimate commute response did not match CommuteEstimate schema',
      );
      throw new ClaudeToolsError(
        `Failed to parse estimate_commute from Claude tools: ${parsed.error.message}`,
        'PARSE_ERROR',
      );
    }

    return parsed.data;
  }

  /**
   * POST with one retry on a VALIDATION_FAILED that carries details.suggestions (e.g. "'Karnataka' is a
   * state or region. Pick a town in it."): the field it names is replaced by the first suggestion.
   * Only a text field of the request is replaced; anything else is rethrown as it is.
   */
  private async postWithRetry<T>(path: string, body: Record<string, unknown>): Promise<T> {
    try {
      return await this.post<T>(path, body);
    } catch (err) {
      const retry = suggestionRetry(err, body);
      if (!retry) throw err;
      const tool = path.split('/').pop() ?? path;
      logger.warn({ tool, field: retry.field, from: retry.from, to: retry.to }, 'Tool rejected a place; retrying once with its first suggestion');
      const result = await this.post<T>(path, { ...body, [retry.field]: retry.to });
      this.substitutions.push({ tool, ...retry });
      return result;
    }
  }

  /**
   * Authenticated POST to the Tavira backend tool gateway.
   * The backend wraps every reply in its envelope: { status: 'success', data } or
   * { status: 'failed', code, message }. This returns `data`, or throws with the backend's code and message.
   * Retries only on network errors and 502/503/504. Timeouts are not retried: the backend may still be
   * calling a metered provider (SerpApi, RailRadar) for the first attempt.
   * STRICT SECURITY: Bearer token is passed in header only; never logged or exposed.
   */
  private async post<T>(path: string, body: Record<string, unknown>): Promise<T> {
    if (!this.baseUrl) {
      throw new ClaudeToolsNotConfiguredError(
        'Claude tools baseUrl is not configured. Set context.toolBaseUrl or CLAUDE_TOOL_BASE_URL.',
      );
    }

    const cleanBase = this.baseUrl.replace(/\/+$/, '');
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const targetUrl = `${cleanBase}${cleanPath}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
    };

    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      let res: Response;
      try {
        res = await fetch(targetUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err: unknown) {
        const name = (err as Error)?.name;
        if (name === 'TimeoutError' || name === 'AbortError') {
          throw new ClaudeToolsTimeoutError(`Request to ${cleanPath} timed out after ${this.timeoutMs}ms`);
        }
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < this.maxRetries) {
          await this.delay(150 * Math.pow(2, attempt));
          continue;
        }
        break;
      }

      const envelope = (await res.json().catch(() => null)) as
        | { status?: unknown; data?: unknown; code?: unknown; message?: unknown; details?: unknown }
        | null;

      if (res.ok && envelope?.status === 'success' && 'data' in envelope) {
        return envelope.data as T;
      }
      if (res.ok) {
        throw new ClaudeToolsError(
          `Tool ${cleanPath} replied without the backend success envelope`,
          'PARSE_ERROR',
          res.status,
        );
      }

      const reason =
        envelope?.status === 'failed'
          ? `${String(envelope.code)}: ${String(envelope.message)}`
          : `HTTP ${res.status} ${res.statusText}`;

      if ([502, 503, 504].includes(res.status) && attempt < this.maxRetries) {
        lastError = new Error(reason);
        await this.delay(150 * Math.pow(2, attempt));
        continue;
      }
      if (res.status >= 500) {
        throw new ClaudeToolsUnavailableError(`Tool ${cleanPath} failed: ${reason}`, res.status);
      }
      throw new ClaudeToolsError(
        `Tool ${cleanPath} rejected the call: ${reason}`,
        'RESPONSE_ERROR',
        res.status,
        envelope?.status === 'failed' ? String(envelope.code) : undefined,
        envelope?.status === 'failed' ? envelope.details : undefined,
      );
    }

    throw new ClaudeToolsUnavailableError(
      `Failed to reach the tools endpoint at ${targetUrl}: ${lastError?.message || 'Connection failed'}`,
    );
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

/** The retry for a VALIDATION_FAILED with suggestions: which text field to replace, and with what. */
export function suggestionRetry(
  err: unknown,
  body: Record<string, unknown>,
): { field: string; from: string; to: string } | null {
  if (!(err instanceof ClaudeToolsError) || err.toolCode !== 'VALIDATION_FAILED') return null;
  const details = err.details as { field?: unknown; suggestions?: unknown } | null | undefined;
  const first = Array.isArray(details?.suggestions) ? details!.suggestions.find((x) => typeof x === 'string' && x.trim()) : undefined;
  const field = typeof details?.field === 'string' ? details.field : undefined;
  if (!first || !field) return null;
  const current = body[field];
  if (typeof current !== 'string' || current.trim().toLowerCase() === String(first).trim().toLowerCase()) return null;
  return { field, from: current, to: String(first).trim() };
}
