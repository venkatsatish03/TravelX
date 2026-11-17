import { FxRateResult, IFxRateProvider } from './fx-provider.interface.js';

export interface MockFxProviderConfig {
  /** If true, all foreign currency lookups fail. If array, specific currencies (e.g. ['EUR']) fail. */
  simulateUnavailable?: boolean | string[];
  /** If true, returns stale cached rates (>24h old). If array, applies to specific currencies. */
  simulateStale?: boolean | string[];
  /** Custom rate overrides keyed as 'FROM:TO', e.g., 'USD:INR': 84.5 */
  customRates?: Record<string, number>;
  /** Custom stale age in hours (defaults to 72 when stale is simulated) */
  staleAgeHours?: number;
}

/**
 * Deterministic mock Foreign Exchange rate provider.
 * Uses fixed benchmark rates relative to INR for offline automated tests.
 * Never represents simulated rates as LIVE_API market feeds.
 */
export class MockFxRateProvider implements IFxRateProvider {
  public readonly providerId = 'prv_mock_fx_rates';
  public readonly providerName = 'Mock Benchmark FX Feed';

  // Deterministic reference rates (1 unit of currency -> INR)
  private static readonly REFERENCE_RATES_TO_INR: Record<string, number> = {
    INR: 1.0,
    USD: 84.0,
    EUR: 91.5,
    GBP: 108.2,
    AED: 22.87,
    SGD: 63.1,
    JPY: 0.56,
    THB: 2.45,
    AUD: 55.4
  };

  private config: MockFxProviderConfig;

  constructor(config: MockFxProviderConfig = {}) {
    this.config = { ...config };
  }

  public updateConfig(config: Partial<MockFxProviderConfig>): void {
    this.config = { ...this.config, ...config };
  }

  public reset(): void {
    this.config = {};
  }

  public async getExchangeRate(
    fromCurrency: string,
    toCurrency: string,
    _date?: string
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
        provider: this.providerId,
        sourceType: 'SAME_CURRENCY'
      };
    }

    // Check unavailable simulation
    if (this.matchesFlag(this.config.simulateUnavailable, from, to)) {
      return {
        success: false,
        fromCurrency: from,
        toCurrency: to,
        rate: null,
        rateTimestamp: now.toISOString(),
        isStale: false,
        provider: this.providerId,
        sourceType: 'UNAVAILABLE',
        error: `Exchange rate unavailable for ${from} -> ${to}`
      };
    }

    // Determine staleness
    const isStale = this.matchesFlag(this.config.simulateStale, from, to);
    const staleHours = this.config.staleAgeHours ?? 72;
    const rateTimestamp = isStale
      ? new Date(now.getTime() - staleHours * 3600 * 1000).toISOString()
      : now.toISOString();

    // Check custom override first
    const pairKey = `${from}:${to}`;
    const hasCustomOverride =
      this.config.customRates !== undefined &&
      Object.prototype.hasOwnProperty.call(this.config.customRates, pairKey);
    let computedRate: number | undefined = hasCustomOverride ? this.config.customRates![pairKey] : undefined;

    if (hasCustomOverride) {
      if (typeof computedRate !== 'number' || !Number.isFinite(computedRate) || computedRate <= 0) {
        return {
          success: false,
          fromCurrency: from,
          toCurrency: to,
          rate: null,
          rateTimestamp: now.toISOString(),
          isStale: false,
          provider: this.providerId,
          sourceType: 'UNAVAILABLE',
          error: `Invalid FX rate configured for ${from} -> ${to}: rate must be finite and > 0`
        };
      }
    } else {
      const fromInr = MockFxRateProvider.REFERENCE_RATES_TO_INR[from];
      const toInr = MockFxRateProvider.REFERENCE_RATES_TO_INR[to];

      if (fromInr === undefined || toInr === undefined || toInr <= 0) {
        return {
          success: false,
          fromCurrency: from,
          toCurrency: to,
          rate: null,
          rateTimestamp: now.toISOString(),
          isStale: false,
          provider: this.providerId,
          sourceType: 'UNAVAILABLE',
          error: `Unsupported currency pair: ${from} -> ${to}`
        };
      }

      // Compute cross-rate accurately to 6 decimal places
      computedRate = Math.round((fromInr / toInr) * 1_000_000) / 1_000_000;
    }

    return {
      success: true,
      fromCurrency: from,
      toCurrency: to,
      rate: computedRate!,
      rateTimestamp,
      isStale,
      provider: this.providerId,
      sourceType: 'SIMULATED_MOCK'
    };
  }

  private matchesFlag(
    flag: boolean | string[] | undefined,
    from: string,
    to: string
  ): boolean {
    if (!flag) return false;
    if (flag === true) return true;
    return flag.some((c) => {
      const code = c.trim().toUpperCase();
      return code === from || code === to;
    });
  }
}

