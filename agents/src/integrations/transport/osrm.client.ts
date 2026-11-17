/**
 * OpenStreetMap OSRM Routing Client for JOURNEY AI ENGINE.
 *
 * Computes road distance and travel duration for driving, walking, and transit
 * routes using the Open Source Routing Machine (OSRM) engine.
 */

import { BaseProviderAdapter } from '../shared/provider-adapter.js';
import { DataProvenanceMetadata } from '../shared/types.js';

export type RoutingProfile = 'driving' | 'walking' | 'cycling';

export interface RouteEstimate {
  distanceMeters: number;
  durationMinutes: number;
  profile: RoutingProfile;
  geometryPolyline?: string;
  provenance: DataProvenanceMetadata;
}

export class OsrmRoutingClient extends BaseProviderAdapter {
  private readonly baseUrl = 'http://router.project-osrm.org';

  constructor() {
    super({
      providerName: 'osm_osrm',
      category: 'transport',
      defaultTimeoutMs: 6000,
      defaultTtlSeconds: 86400, // 24 hours
      rateLimitConfig: {
        maxRequests: 60,
        windowMs: 60000,
      },
    });
  }

  isConfigured(): boolean {
    return true; // Public OSRM routing service
  }

  /**
   * Calculate distance in meters and duration in minutes between two coordinate pairs.
   */
  async getRouteEstimate(
    fromCoords: { lat: number; lon: number },
    toCoords: { lat: number; lon: number },
    profile: RoutingProfile = 'driving',
  ): Promise<RouteEstimate> {
    const coordsStr = `${fromCoords.lon},${fromCoords.lat};${toCoords.lon},${toCoords.lat}`;
    const cacheKey = `route:${profile}:${coordsStr}`;
    const url = `${this.baseUrl}/route/v1/${profile}/${coordsStr}?overview=false`;

    try {
      const { data, provenance } = await this.fetchWithResilience<{
        code: string;
        routes: Array<{
          distance: number;
          duration: number;
        }>;
      }>(url, undefined, cacheKey, 86400);

      if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        return {
          distanceMeters: Math.round(route.distance),
          durationMinutes: Math.max(1, Math.round(route.duration / 60)),
          profile,
          provenance,
        };
      }
      throw new Error(`OSRM routing returned code: ${data.code}`);
    } catch {
      // Fallback: Haversine great-circle formula with realistic road tortuosity factor (1.35x)
      const earthRadiusKm = 6371;
      const dLat = ((toCoords.lat - fromCoords.lat) * Math.PI) / 180;
      const dLon = ((toCoords.lon - fromCoords.lon) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((fromCoords.lat * Math.PI) / 180) *
          Math.cos((toCoords.lat * Math.PI) / 180) *
          Math.sin(dLon / 2) *
          Math.sin(dLon / 2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      const crowFliesKm = earthRadiusKm * c;
      const estimatedRoadMeters = Math.round(crowFliesKm * 1.35 * 1000);

      const speedKmh = profile === 'walking' ? 4.5 : profile === 'cycling' ? 15 : 35;
      const estimatedMinutes = Math.max(1, Math.round((estimatedRoadMeters / 1000 / speedKmh) * 60));

      return {
        distanceMeters: estimatedRoadMeters,
        durationMinutes: estimatedMinutes,
        profile,
        provenance: {
          provider: this.providerName,
          sourceType: 'HISTORICAL_ESTIMATE',
          retrievedAt: new Date().toISOString(),
          confidence: 0.8,
          warnings: ['OSRM service unreachable; calculated from great-circle path with terrain factor.'],
        },
      };
    }
  }
}

export const osrmRoutingClient = new OsrmRoutingClient();

