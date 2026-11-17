import { DiscoveryPlaceHoursStatus } from '../../../shared/contracts/domain-payloads.schema.js';

export type DiscoveryCategory = 'FOOD' | 'SCENIC' | 'ARTISAN' | 'CULTURE' | 'ACTIVITY';
export type PlacePriceBand = 'FREE' | 'LOW' | 'MEDIUM' | 'HIGH';
export type PlaceVerificationSource =
  | 'GOVERNMENT_TOURISM'
  | 'CURATED_PARTNER'
  | 'OSM_GROUNDED'
  | 'COMMUNITY_VERIFIED';

export type PlaceProviderSourceType =
  | 'LIVE_API'
  | 'DATABASE_CACHE'
  | 'GOVERNMENT_FEED'
  | 'HISTORICAL_ESTIMATE'
  | 'SIMULATED_MOCK';

export type DiscoveryTimeOfDay = 'MORNING' | 'AFTERNOON' | 'EVENING' | 'NIGHT' | 'ANY';

export interface PlaceHoursData {
  daysOpen?: number[]; // 0 (Sunday) through 6 (Saturday)
  openTime?: string; // HH:mm
  closeTime?: string; // HH:mm
  hoursStatus: DiscoveryPlaceHoursStatus;
  isLiveVerified: boolean;
}

export interface DiscoveredPlaceCandidate {
  placeId: string;
  destinationId: string;
  city: string;
  locality?: string;
  name: string;
  category: DiscoveryCategory;
  subCategory: string;
  coordinates: [number, number]; // [longitude, latitude]
  address: string;
  openingHours?: PlaceHoursData;
  dietaryCompatibility: string[];
  accessibilityFeatures: string[];
  priceBand?: PlacePriceBand;
  priceStatus: 'CONFIRMED' | 'ESTIMATED' | 'UNKNOWN' | 'UNAVAILABLE';
  verifiedBy: PlaceVerificationSource;
  cuisineTypes: string[];
  craftTypes: string[];
  tags: string[];
  rating?: number; // 0..5 grounded review average when present
  reviewCount?: number;
  familyFriendly?: boolean;
  soloFriendly?: boolean;
  bestTimeOfDay?: DiscoveryTimeOfDay[];
  indoorOutdoor?: 'INDOOR' | 'OUTDOOR' | 'BOTH';
  shortDescription: string;
  sourceType: PlaceProviderSourceType;
  retrievedAt: string;
  isStale: boolean;
  attributeConflicts?: string[];
  supplementalNotes?: string[];
  attributeProvenance?: Record<
    string,
    {
      sourceType: PlaceProviderSourceType;
      verifiedBy: PlaceVerificationSource;
      sourcePlaceId: string;
    }
  >;
}

export interface PlaceSearchQuery {
  destinationId?: string;
  destinationName?: string;
  nearCoordinates?: [number, number];
  maxDistanceMeters?: number;
  categories?: DiscoveryCategory[];
  subCategories?: string[];
  keywords?: string[];
  dietaryRestrictions?: string[];
  accessibilityFeatures?: string[];
  maxPriceBand?: PlacePriceBand;
  limit?: number;
}

export interface PlaceDiscoveryResult<T> {
  success: boolean;
  data: T;
  error?: string;
  errorCode?: 'UNAVAILABLE' | 'TIMEOUT' | 'UPSTREAM_ERROR';
  provider: string;
  sourceType: PlaceProviderSourceType;
  retrievedAt: string;
  isStale: boolean;
}

/**
 * Abstraction for local venue, attraction, dining, artisan, and cultural place discovery.
 * Implementations can integrate Google Places / OpenStreetMap Overpass / Foursquare / local partners
 * or provide deterministic mock fixtures with explicit SIMULATED_MOCK provenance.
 */
export interface IPlaceDiscoveryProvider {
  readonly providerName: string;
  searchPlaces(query: PlaceSearchQuery): Promise<PlaceDiscoveryResult<DiscoveredPlaceCandidate[]>>;
  getPlaceDetails(placeId: string): Promise<PlaceDiscoveryResult<DiscoveredPlaceCandidate | null>>;
  getOpeningHours(placeId: string, atIsoTime?: string): Promise<PlaceDiscoveryResult<PlaceHoursData | null>>;
}

