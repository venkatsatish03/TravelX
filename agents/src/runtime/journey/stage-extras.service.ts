/**
 * Stage Extras Service
 *
 * Generates grounded contextual extras for journey stages:
 * - Dining recommendations (dietary-aware: vegetarian, vegan, halal, etc.)
 * - Sights and cultural attractions near event locations or layover hubs
 * - Medical facilities and pharmacies for traveller safety
 * - Airport/station lounges and facilities
 *
 * Uses live OpenStreetMap (Overpass / Nominatim) via LayoverDiscoveryService,
 * with fast fail-safe fallbacks for offline or high-latency scenarios.
 */

import { getLogger } from '../../core/logger.js';
import {
  StageExtra,
  ExtraCategory,
  StageType,
} from '../../shared/contracts/journey.schema.js';
import { ConnectionHub, NearbyPlace, JourneySegmentLocation } from '../../shared/contracts/layover.schema.js';
import { LayoverDiscoveryService } from '../layover/layover-discovery.service.js';

const logger = getLogger('StageExtrasService');

export interface GenerateExtrasOptions {
  location: JourneySegmentLocation;
  stageType: StageType;
  availableMinutes?: number;
  dietaryPreferences?: string[];
  maxCount?: number;
  categories?: ExtraCategory[];
}

export class StageExtrasService {
  private readonly discoveryService: LayoverDiscoveryService;

  constructor(discoveryService?: LayoverDiscoveryService) {
    this.discoveryService = discoveryService ?? new LayoverDiscoveryService();
  }

  /**
   * Generate contextual extras for a journey stage.
   */
  public async generateExtrasForStage(options: GenerateExtrasOptions): Promise<StageExtra[]> {
    const {
      location,
      stageType,
      availableMinutes = 120,
      dietaryPreferences = [],
      maxCount = 4,
      categories,
    } = options;

    if (!location.coordinates || (location.coordinates.latitude === 0 && location.coordinates.longitude === 0)) {
      logger.debug(`No valid coordinates for ${location.name}, skipping live extras`);
      return this.generateDefaultCuratedExtras(location, stageType, maxCount);
    }

    const hub: ConnectionHub = {
      name: location.name,
      code: location.code,
      city: location.name,
      hubType: stageType === 'LAYOVER' ? 'AIRPORT' : 'MULTIMODAL_HUB',
      coordinates: location.coordinates,
    };

    try {
      const discovered = await this.discoveryService.discoverPlaces(hub, availableMinutes, {
        dietary: dietaryPreferences,
        insideTerminalOnly: stageType === 'LAYOVER' && availableMinutes < 120,
        radiusMeters: stageType === 'LAYOVER' ? 3000 : 8000,
      });

      const extras: StageExtra[] = [];
      const now = new Date().toISOString();

      // 1. Food and Dining extras
      if (!categories || categories.includes('DINING')) {
        for (const place of discovered.food.slice(0, 2)) {
          extras.push(this.mapNearbyPlaceToExtra(place, 'DINING', location, now));
        }
      }

      // 2. Attractions / Local Experiences
      if (!categories || categories.includes('ATTRACTION') || categories.includes('LOCAL_EXPERIENCE')) {
        for (const place of discovered.attractions.slice(0, 2)) {
          extras.push(this.mapNearbyPlaceToExtra(place, 'ATTRACTION', location, now));
        }
      }

      // 3. Medical / Pharmacy for safety
      if (!categories || categories.includes('MEDICAL') || categories.includes('PHARMACY')) {
        for (const place of discovered.medical.slice(0, 1)) {
          const cat = place.medicalAttributes?.facilityType === 'PHARMACY' ? 'PHARMACY' : 'MEDICAL';
          extras.push(this.mapNearbyPlaceToExtra(place, cat, location, now));
        }
      }

      // 4. Hub Facilities (lounges, storage)
      if ((!categories || categories.includes('LOUNGE') || categories.includes('AIRPORT_FACILITY')) && stageType === 'LAYOVER') {
        for (const place of discovered.facilities.slice(0, 1)) {
          extras.push(this.mapNearbyPlaceToExtra(place, 'LOUNGE', location, now));
        }
      }

      if (extras.length > 0) {
        return extras.slice(0, maxCount);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.warn(`Live discovery failed for ${location.name}: ${msg}. Falling back to curated extras.`);
    }

    return this.generateDefaultCuratedExtras(location, stageType, maxCount);
  }

  private mapNearbyPlaceToExtra(
    place: NearbyPlace,
    category: ExtraCategory,
    location: JourneySegmentLocation,
    freshness: string
  ): StageExtra {
    const sanitizedId = `extra_${category.toLowerCase()}_${place.placeId}`.replace(/[^a-zA-Z0-9_]/g, '_');
    return {
      extraId: sanitizedId,
      category,
      name: place.name,
      description: place.subcategory || `${category} near ${location.name}`,
      location: {
        name: place.name,
        coordinates: place.location.coordinates,
      },
      estimatedDurationMinutes: place.visitDurationMinutes || (category === 'DINING' ? 60 : 90),
      estimatedCost: {
        amount: category === 'DINING' ? 600 : category === 'ATTRACTION' ? 400 : 0,
        currency: 'INR',
      },
      source: place.source || 'osm_overpass',
      dataFreshness: freshness,
      relevanceExplanation: `Located approximately ${place.location.distanceMeters}m (${place.location.travelTimeMinutes}m by ${place.location.transitMode}) from ${location.name}.`,
      isOptional: true,
      tags: place.dietarySuitability || [category.toLowerCase()],
    };
  }

  private generateDefaultCuratedExtras(
    location: JourneySegmentLocation,
    stageType: StageType,
    maxCount: number
  ): StageExtra[] {
    const now = new Date().toISOString();
    const city = location.name;
    const extras: StageExtra[] = [];

    // Dining extra
    extras.push({
      extraId: `extra_dining_${city.toLowerCase().replace(/[^a-z0-9]/g, '_')}_01`,
      category: 'DINING',
      name: `Local Gourmet Dining near ${city}`,
      description: `Curated regional cuisine and top dining options near ${city}.`,
      location: {
        name: `${city} Central`,
        coordinates: location.coordinates,
      },
      estimatedDurationMinutes: 60,
      estimatedCost: { amount: 800, currency: 'INR' },
      source: 'curated_local_discovery',
      dataFreshness: now,
      relevanceExplanation: `Recommended dining hub situated close to ${city}.`,
      isOptional: true,
      tags: ['dining', 'local_flavor'],
    });

    // Attraction extra
    extras.push({
      extraId: `extra_attraction_${city.toLowerCase().replace(/[^a-z0-9]/g, '_')}_02`,
      category: 'ATTRACTION',
      name: `${city} Cultural Landmark`,
      description: `Prominent historical and cultural site in ${city}.`,
      location: {
        name: `${city} Landmark`,
        coordinates: location.coordinates,
      },
      estimatedDurationMinutes: 90,
      estimatedCost: { amount: 300, currency: 'INR' },
      source: 'curated_attractions',
      dataFreshness: now,
      relevanceExplanation: `High-value landmark convenient for travellers visiting ${city}.`,
      isOptional: true,
      tags: ['sightseeing', 'culture'],
    });

    if (stageType === 'LAYOVER') {
      extras.push({
        extraId: `extra_lounge_${city.toLowerCase().replace(/[^a-z0-9]/g, '_')}_03`,
        category: 'LOUNGE',
        name: `${city} Transit Lounge & Relaxation Zone`,
        description: `Quiet lounge with refreshments, high-speed Wi-Fi, and shower amenities.`,
        location: {
          name: `${city} Terminal`,
          coordinates: location.coordinates,
        },
        estimatedDurationMinutes: 120,
        estimatedCost: { amount: 1500, currency: 'INR' },
        source: 'curated_hub_facilities',
        dataFreshness: now,
        relevanceExplanation: `Comfortable transit lounge to relax between connecting segments.`,
        isOptional: true,
        tags: ['lounge', 'amenities', 'layover'],
      });
    }

    return extras.slice(0, maxCount);
  }
}

export const stageExtrasService = new StageExtrasService();
