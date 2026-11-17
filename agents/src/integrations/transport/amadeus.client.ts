/**
 * Production Amadeus Travel API Client for JOURNEY AI ENGINE.
 *
 * Implements:
 * - OAuth 2.0 token management with automatic refresh and caching
 * - Flight Offers Search (v2/shopping/flight-offers)
 * - Hotel Search (v1/reference-data/locations/hotels/by-city)
 * - Honest fail-closed behavior when credentials are missing (ZERO fake inventory)
 */

import { getEnv } from '../../config/env.js';
import { getLogger } from '../../core/logger.js';
import { BaseProviderAdapter } from '../shared/provider-adapter.js';
import { DataProvenanceMetadata } from '../shared/types.js';

const logger = getLogger('AmadeusClient');

export interface AmadeusFlightOffer {
  id: string;
  source: string;
  price: {
    total: string;
    currency: string;
  };
  itineraries: Array<{
    duration: string;
    segments: Array<{
      departure: { iataCode: string; at: string; terminal?: string };
      arrival: { iataCode: string; at: string; terminal?: string };
      carrierCode: string;
      number: string;
      aircraft?: { code: string };
      duration: string;
      numberOfStops: number;
    }>;
  }>;
  numberOfBookableSeats?: number;
}

export interface AmadeusHotelOffer {
  hotelId: string;
  name: string;
  iataCode: string;
  chainCode?: string;
  latitude?: number;
  longitude?: number;
  address?: {
    countryCode?: string;
  };
}

export class AmadeusClient extends BaseProviderAdapter {
  private readonly clientId?: string;
  private readonly clientSecret?: string;
  private readonly hostname: string;
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;

  constructor() {
    super({
      providerName: 'amadeus_gds',
      category: 'transport',
      defaultTimeoutMs: 10000,
      defaultTtlSeconds: 900, // 15 min TTL for live flight quotes
      rateLimitConfig: {
        maxRequests: 30,
        windowMs: 60000,
      },
    });

    const env = getEnv();
    this.clientId = env.AMADEUS_CLIENT_ID;
    this.clientSecret = env.AMADEUS_CLIENT_SECRET;
    this.hostname = env.AMADEUS_HOSTNAME || 'test.api.amadeus.com';
  }

  isConfigured(): boolean {
    return Boolean(
      this.clientId &&
        this.clientSecret &&
        this.clientId.trim().length > 0 &&
        this.clientSecret.trim().length > 0,
    );
  }

  /**
   * Acquire or reuse valid Amadeus OAuth2 bearer token.
   */
  private async getBearerToken(): Promise<string> {
    if (!this.isConfigured()) {
      throw new Error('Amadeus API credentials (AMADEUS_CLIENT_ID / AMADEUS_CLIENT_SECRET) are not configured.');
    }

    const now = Date.now();
    if (this.accessToken && this.tokenExpiresAt > now + 60000) {
      return this.accessToken;
    }

    const tokenUrl = `https://${this.hostname}/v1/security/oauth2/token`;
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.clientId!,
      client_secret: this.clientSecret!,
    });

    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(this.defaultTimeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Amadeus OAuth authentication failed (HTTP ${res.status}): ${errText.slice(0, 150)}`);
    }

    const tokenData = (await res.json()) as { access_token: string; expires_in: number };
    this.accessToken = tokenData.access_token;
    this.tokenExpiresAt = Date.now() + tokenData.expires_in * 1000;
    return this.accessToken;
  }

  /**
   * Search genuine flight offers between IATA airport codes.
   */
  async searchFlightOffers(params: {
    originLocationCode: string;
    destinationLocationCode: string;
    departureDate: string;
    returnDate?: string;
    adults?: number;
    max?: number;
    currencyCode?: string;
  }): Promise<{ offers: AmadeusFlightOffer[]; provenance: DataProvenanceMetadata }> {
    if (!this.isConfigured()) {
      return {
        offers: [],
        provenance: {
          provider: this.providerName,
          sourceType: 'NOT_CONFIGURED',
          retrievedAt: new Date().toISOString(),
          confidence: 0,
          warnings: ['Amadeus credentials are not configured. Returning zero inventory rather than fake flights.'],
        },
      };
    }

    const token = await this.getBearerToken();
    const query = new URLSearchParams({
      originLocationCode: params.originLocationCode.toUpperCase(),
      destinationLocationCode: params.destinationLocationCode.toUpperCase(),
      departureDate: params.departureDate,
      adults: String(params.adults || 1),
      max: String(params.max || 5),
    });
    if (params.returnDate) query.set('returnDate', params.returnDate);
    if (params.currencyCode) query.set('currencyCode', params.currencyCode);

    const url = `https://${this.hostname}/v2/shopping/flight-offers?${query.toString()}`;
    const cacheKey = `amadeus:flights:${params.originLocationCode}:${params.destinationLocationCode}:${params.departureDate}`;

    const { data, provenance } = await this.fetchWithResilience<{ data: AmadeusFlightOffer[] }>(
      url,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      },
      cacheKey,
      900,
    );

    return {
      offers: data.data || [],
      provenance,
    };
  }

  /**
   * Search real hotels by city IATA code.
   */
  async searchHotelsByCity(
    cityCode: string,
  ): Promise<{ hotels: AmadeusHotelOffer[]; provenance: DataProvenanceMetadata }> {
    if (!this.isConfigured()) {
      return {
        hotels: [],
        provenance: {
          provider: this.providerName,
          sourceType: 'NOT_CONFIGURED',
          retrievedAt: new Date().toISOString(),
          confidence: 0,
          warnings: ['Amadeus credentials are not configured. Returning zero inventory rather than fabricated hotels.'],
        },
      };
    }

    const token = await this.getBearerToken();
    const url = `https://${this.hostname}/v1/reference-data/locations/hotels/by-city?cityCode=${cityCode.toUpperCase()}`;
    const cacheKey = `amadeus:hotels:${cityCode.toUpperCase()}`;

    const { data, provenance } = await this.fetchWithResilience<{ data: AmadeusHotelOffer[] }>(
      url,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      },
      cacheKey,
      3600,
    );

    return {
      hotels: data.data || [],
      provenance,
    };
  }
}

export const amadeusClient = new AmadeusClient();

