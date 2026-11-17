export type FxSourceType =
  | 'SAME_CURRENCY'
  | 'LIVE_API'
  | 'DATABASE_CACHE'
  | 'HISTORICAL_ESTIMATE'
  | 'SIMULATED_MOCK'
  | 'UNAVAILABLE';

export interface FxRateResult {
  success: boolean;
  fromCurrency: string;
  toCurrency: string;
  /** Exchange multiplier such that baseAmount = originalAmount * rate. Strictly null if unavailable. */
  rate: number | null;
  rateTimestamp: string;
  isStale: boolean;
  provider: string;
  sourceType: FxSourceType;
  error?: string;
}

export interface IFxRateProvider {
  readonly providerId: string;
  readonly providerName: string;

  getExchangeRate(fromCurrency: string, toCurrency: string, date?: string): Promise<FxRateResult>;
}

