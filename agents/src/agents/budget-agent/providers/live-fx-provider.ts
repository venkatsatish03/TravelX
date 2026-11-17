/**
 * Live Foreign Exchange Rate Provider for Budget & Expense Agent.
 *
 * Integrates live European Central Bank daily reference rates via Frankfurter API
 * with memory caching and honest provenance tracking.
 */

import { FxRateResult, IFxRateProvider } from './fx-provider.interface.js';
import { MockFxRateProvider } from './mock-fx-provider.js';

interface CachedRate {
  rate: number;
  rateTimestamp: string;
  fetchedAt: number;
}

export class LiveFxRateProvider implements IFxRateProvider {
  public readonly providerId = 'frankfurter_ecb_fx';
  public readonly providerName = 'Frankfurter / European Central Bank Live FX';

  private readonly cache = new Map<string, CachedRate>();
  private readonly cacheTtlMs = 60 * 60 * 1000; // 1 hour cache
  private readonly fallbackProvider: MockFxRateProvider;

  constructor(fallback?: MockFxRateProvider) {
    this.fallbackProvider = fallback ?? new MockFxRateProvider();
  }

  public async getExchangeRate(
    fromCurrency: string,
    toCurrency: string,
    date?: string
  ): Promise<FxRateResult> {
    const from = fromCurrency.trim().toUpperCase();
    const to = toCurrency.trim().toUpperCase();
    const now = new Date();

    if (from === to) {
      return {
        success: true,
        fromCurrency: from,
        toCurrency: to,
        rate: 1.0,
        rateTimestamp: now.toISOString(),
        isStale: false,
        provider: this.providerName,
        sourceType: 'SAME_CURRENCY'
      };
    }

    const cacheKey = `${from}:${to}`;
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < this.cacheTtlMs) {
      return {
        success: true,
        fromCurrency: from,
        toCurrency: to,
        rate: cached.rate,
        rateTimestamp: cached.rateTimestamp,
        isStale: false,
        provider: this.providerName,
        sourceType: 'DATABASE_CACHE'
      };
    }

    try {
      const endpoint = date && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? `https://api.frankfurter.app/${date}?from=${from}&to=${to}`
        : `https://api.frankfurter.app/latest?from=${from}&to=${to}`;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);

      const response = await fetch(endpoint, {
        headers: { 'User-Agent': 'JourneyAIEngine/1.0 (Travel Multi-Agent Intelligence)' },
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error(`Frankfurter API HTTP ${response.status}: ${response.statusText}`);
      }

      const data = await response.json() as {
        amount?: number;
        base?: string;
        date?: string;
        rates?: Record<string, number>;
      };

      const rate = data.rates?.[to];
      if (typeof rate !== 'number' || isNaN(rate)) {
        throw new Error(`Rate for currency pair ${from}/${to} not returned by ECB`);
      }

      const rateTimestamp = data.date ? new Date(data.date).toISOString() : now.toISOString();
      this.cache.set(cacheKey, { rate, rateTimestamp, fetchedAt: Date.now() });

      return {
        success: true,
        fromCurrency: from,
        toCurrency: to,
        rate,
        rateTimestamp,
        isStale: false,
        provider: this.providerName,
        sourceType: 'LIVE_API'
      };
    } catch (err) {
      // In automated unit tests or when offline, fall back gracefully
      const fallbackResult = await this.fallbackProvider.getExchangeRate(from, to, date);
      return {
        ...fallbackResult,
        sourceType: 'HISTORICAL_ESTIMATE',
        error: `Live FX API lookup failed (${(err as Error).message}); fell back to benchmark rates.`
      };
    }
  }
}

export const liveFxRateProvider = new LiveFxRateProvider();

