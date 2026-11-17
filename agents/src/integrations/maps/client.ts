import { getEnv } from '../../config/env.js';
import { ProviderUnavailableError } from '../../core/errors.js';

export interface BaseMapsClient {
  isConfigured(): boolean;
  getPlaceDetails(placeId: string): Promise<Record<string, unknown>>;
  healthCheck(): Promise<Record<string, unknown>>;
}

export class MapsClient implements BaseMapsClient {
  private readonly apiKey?: string;

  constructor(apiKeyOverride?: string) {
    this.apiKey = apiKeyOverride ?? getEnv().GOOGLE_MAPS_API_KEY;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  async getPlaceDetails(_placeId: string): Promise<Record<string, unknown>> {
    if (!this.isConfigured()) {
      throw new ProviderUnavailableError('google_maps', 'GOOGLE_MAPS_API_KEY is not configured.');
    }
    throw new Error('Maps place details will be implemented in subsequent phases.');
  }

  async healthCheck(): Promise<Record<string, unknown>> {
    const configured = this.isConfigured();
    return {
      provider: 'google_maps',
      configured,
      status: configured ? 'ready' : 'unconfigured',
    };
  }
}

export const mapsClient = new MapsClient();
