/**
 * Validation utilities for external disruption source metadata and freshness.
 */

import { DisruptionDataStatus, DisruptionSourceMetadata } from '../types.js';

export class SourceValidator {
  /**
   * Evaluates freshness and assigns proper status ('live' | 'cached' | 'stale' | 'unavailable').
   */
  static evaluateFreshness(
    retrievedAtIso: string,
    maxFreshMs = 15 * 60 * 1000,
  ): DisruptionDataStatus {
    const ageMs = Date.now() - new Date(retrievedAtIso).getTime();
    if (isNaN(ageMs)) return 'unavailable';
    if (ageMs <= 2 * 60 * 1000) return 'live';
    if (ageMs <= maxFreshMs) return 'cached';
    return 'stale';
  }

  static createMetadata(params: {
    provider: string;
    sourceUrl?: string;
    status?: DisruptionDataStatus;
    confidence?: number;
    eventTimestamp?: string;
  }): DisruptionSourceMetadata {
    const now = new Date().toISOString();
    return {
      provider: params.provider,
      sourceUrl: params.sourceUrl,
      retrievedAt: now,
      eventTimestamp: params.eventTimestamp ?? now,
      lastUpdatedAt: now,
      status: params.status ?? 'live',
      confidence: params.confidence ?? 0.9,
    };
  }
}
