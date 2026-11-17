/**
 * Centralized Live FX and Currency Conversion Client for JOURNEY AI ENGINE.
 *
 * Backed by live European Central Bank (ECB) reference data via Frankfurter API.
 * Supports multi-currency conversion, fee/margin modeling, and TTL caching.
 */

import { BaseProviderAdapter } from '../shared/provider-adapter.js';
import { DataProvenanceMetadata } from '../shared/types.js';

export interface CurrencyConversionOptions {
  amount: number;
  fromCurrency: string;
  toCurrency: string;
  markupPercentage?: number; // e.g. 1.5 for 1.5% foreign exchange spread
  fixedFeeAmount?: number;   // e.g. 2.50 fixed transaction fee
}

export interface CurrencyConversionResult {
  fromAmount: number;
  fromCurrency: string;
  toAmount: number;
  toCurrency: string;
  baseExchangeRate: number;
  appliedExchangeRate: number;
  feeAmount: number;
  marginAmount: number;
  rateDate: string;
  provenance: DataProvenanceMetadata;
}

export class LiveFxClient extends BaseProviderAdapter {
  constructor() {
    super({
      providerName: 'frankfurter_ecb',
      category: 'finance',
      defaultTimeoutMs: 6000,
      defaultTtlSeconds: 3600, // 1 hour TTL
      rateLimitConfig: {
        maxRequests: 100,
        windowMs: 60000,
      },
    });
  }

  isConfigured(): boolean {
    return true; // Frankfurter / ECB requires zero API key and is globally accessible
  }

  /**
   * Fetch current or historical FX rate between two ISO currencies.
   */
  async getExchangeRate(
    fromCurrency: string,
    toCurrency: string,
    date?: string,
  ): Promise<{ rate: number; date: string; provenance: DataProvenanceMetadata }> {
    const from = fromCurrency.trim().toUpperCase();
    const to = toCurrency.trim().toUpperCase();

    if (from === to) {
      return {
        rate: 1.0,
        date: new Date().toISOString().split('T')[0],
        provenance: {
          provider: this.providerName,
          sourceType: 'LIVE_API',
          retrievedAt: new Date().toISOString(),
          freshnessSeconds: 0,
          confidence: 1.0,
        },
      };
    }

    const endpointPath = date ? `/${date}` : '/latest';
    const url = `https://api.frankfurter.app${endpointPath}?from=${from}&to=${to}`;
    const cacheKey = `fx:${from}:${to}:${date || 'latest'}`;

    try {
      const { data, provenance } = await this.fetchWithResilience<{
        amount: number;
        base: string;
        date: string;
        rates: Record<string, number>;
      }>(url, undefined, cacheKey, 3600);

      const rate = data.rates[to];
      if (!rate) {
        throw new Error(`Target currency ${to} not returned by FX provider.`);
      }

      return {
        rate,
        date: data.date,
        provenance,
      };
    } catch {
      // Graceful fallback to static anchor estimates if offline
      const staticAnchorRates: Record<string, number> = {
        USD: 1.0,
        EUR: 0.92,
        GBP: 0.79,
        INR: 86.5,
        JPY: 154.2,
        AED: 3.67,
        SGD: 1.34,
        CAD: 1.39,
        AUD: 1.53,
        CHF: 0.88,
      };

      const fromRate = staticAnchorRates[from] ?? 1.0;
      const toRate = staticAnchorRates[to] ?? 1.0;
      const computedRate = (1 / fromRate) * toRate;

      return {
        rate: computedRate,
        date: new Date().toISOString().split('T')[0],
        provenance: {
          provider: this.providerName,
          sourceType: 'HISTORICAL_ESTIMATE',
          retrievedAt: new Date().toISOString(),
          confidence: 0.75,
          warnings: ['Live FX provider unreachable; calculated from fallback baseline rates.'],
        },
      };
    }
  }

  /**
   * Convert an amount between currencies with foreign transaction spread and processing fees.
   */
  async convertCurrency(options: CurrencyConversionOptions): Promise<CurrencyConversionResult> {
    const { amount, fromCurrency, toCurrency, markupPercentage = 0, fixedFeeAmount = 0 } = options;
    const { rate, date, provenance } = await this.getExchangeRate(fromCurrency, toCurrency);

    const markupMultiplier = 1 - markupPercentage / 100;
    const appliedRate = rate * markupMultiplier;
    const marginAmount = amount * (rate - appliedRate);
    const grossConverted = amount * appliedRate;
    const toAmount = Math.max(0, grossConverted - fixedFeeAmount);

    return {
      fromAmount: amount,
      fromCurrency: fromCurrency.toUpperCase(),
      toAmount: Math.round(toAmount * 100) / 100,
      toCurrency: toCurrency.toUpperCase(),
      baseExchangeRate: rate,
      appliedExchangeRate: appliedRate,
      feeAmount: fixedFeeAmount,
      marginAmount: Math.round(marginAmount * 100) / 100,
      rateDate: date,
      provenance,
    };
  }
}

export const liveFxClient = new LiveFxClient();

