/**
 * OpenStreetMap Overpass API Client for JOURNEY AI ENGINE.
 *
 * Discovers real tourist attractions, historic sites, parks, museums, and restaurants
 * by querying OpenStreetMap features within a coordinate radius or bounding box.
 */

import { BaseProviderAdapter } from '../shared/provider-adapter.js';
import { OSM_USER_AGENT, osmSlot } from './osm-http.js';
import { DataProvenanceMetadata } from '../shared/types.js';

export interface DiscoveredPoi {
  id: string;
  name: string;
  category: 'ATTRACTION' | 'RESTAURANT' | 'CULTURE' | 'PARK' | 'HISTORIC' | 'EXPERIENCE';
  latitude: number;
  longitude: number;
  tags: Record<string, string>;
  openingHours?: string;
  website?: string;
  phone?: string;
  provenance: DataProvenanceMetadata;
}

export class OverpassClient extends BaseProviderAdapter {
  private readonly endpoint = 'https://overpass-api.de/api/interpreter';

  constructor() {
    super({
      providerName: 'osm_overpass',
      category: 'destinations',
      defaultTimeoutMs: 9000,
      defaultTtlSeconds: 86400, // 24 hours
      rateLimitConfig: {
        maxRequests: 20,
        windowMs: 60000,
      },
    });
  }

  isConfigured(): boolean {
    return true;
  }

  /**
   * Search POIs around a latitude/longitude point within radius in meters.
   */
  async searchPois(
    lat: number,
    lon: number,
    radiusMeters: number = 3000,
    limit: number = 10,
  ): Promise<DiscoveredPoi[]> {
    const cacheKey = `poi:${lat.toFixed(3)}:${lon.toFixed(3)}:${radiusMeters}:${limit}`;
    const query = `
      [out:json][timeout:8];
      (
        node["tourism"~"attraction|museum|artwork|viewpoint"](around:${radiusMeters},${lat},${lon});
        node["historic"~"monument|castle|memorial|ruins"](around:${radiusMeters},${lat},${lon});
        node["amenity"~"restaurant|cafe"](around:${radiusMeters},${lat},${lon});
      );
      out body ${limit};
    `.trim();

    try {
      if (!this.isCached(cacheKey)) await osmSlot(new URL(this.endpoint).host);
      const { data, provenance } = await this.fetchWithResilience<{
        elements: Array<{
          id: number;
          lat: number;
          lon: number;
          tags?: Record<string, string>;
        }>;
      }>(
        `${this.endpoint}?data=${encodeURIComponent(query)}`,
        {
          headers: {
            'User-Agent': OSM_USER_AGENT,
          },
        },
        cacheKey,
        86400,
      );

      if (!data.elements || data.elements.length === 0) {
        return [];
      }

      return data.elements
        .filter(el => el.tags && (el.tags.name || el.tags['name:en']))
        .map(el => {
          const tags = el.tags || {};
          const name = tags['name:en'] || tags.name || `POI-${el.id}`;

          let category: DiscoveredPoi['category'] = 'ATTRACTION';
          if (tags.tourism === 'museum' || tags.amenity === 'arts_centre') category = 'CULTURE';
          else if (tags.historic) category = 'HISTORIC';
          else if (tags.amenity === 'restaurant' || tags.amenity === 'cafe') category = 'RESTAURANT';
          else if (tags.leisure === 'park' || tags.tourism === 'viewpoint') category = 'PARK';

          return {
            id: `osm_node_${el.id}`,
            name,
            category,
            latitude: el.lat,
            longitude: el.lon,
            tags,
            openingHours: tags.opening_hours,
            website: tags.website || tags['contact:website'],
            phone: tags.phone || tags['contact:phone'],
            provenance,
          };
        });
    } catch {
      return [];
    }
  }
}

export const overpassClient = new OverpassClient();

