import {
  IPlaceDiscoveryProvider,
  PlaceSearchQuery,
  PlaceDiscoveryResult,
  DiscoveredPlaceCandidate,
  PlaceHoursData,
  PlacePriceBand
} from './place-discovery-provider.interface.js';
import { isDestinationMatch } from '../discovery.helpers.js';
import { getLogger } from '../../../core/logger.js';

const logger = getLogger('MockPlaceDiscoveryProvider');

const PRICE_BAND_ORDER: Record<PlacePriceBand, number> = {
  FREE: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3
};

function computeHaversineMeters(coordA: [number, number], coordB: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(coordB[1] - coordA[1]);
  const dLon = toRad(coordB[0] - coordA[0]);
  const lat1 = toRad(coordA[1]);
  const lat2 = toRad(coordB[1]);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

/**
 * Deterministic mock place-discovery provider seeded with realistic curated places
 * across Hyderabad, Chennai, Goa, and Jaipur (+ Varanasi support).
 *
 * Strictly emits SIMULATED_MOCK provenance and schedule-based estimates (never claims LIVE_API
 * or guaranteed live open status without live verification).
 */
export class MockPlaceDiscoveryProvider implements IPlaceDiscoveryProvider {
  public readonly providerName = 'MockPlaceDiscoveryProvider_v1';

  private simulateFailure = false;
  private simulateTimeout = false;
  private simulateUnavailable = false;
  private simulateStale = false;
  private staleAgeHours = 48;
  private failureMessage = 'Simulated upstream places discovery API outage';
  private missingHoursPlaceIds = new Set<string>();
  private unavailablePricePlaceIds = new Set<string>();
  private missingPricePlaceIds = new Set<string>();
  private customPlaces: DiscoveredPlaceCandidate[] = [];

  constructor() {
    if (process.env.NODE_ENV === 'production') {
      logger.warn('MockPlaceDiscoveryProvider initialized in production environment — mock data must not be served to live travelers.');
    }
    this.seedDefaultCatalog();
  }

  public setSimulateFailure(fail: boolean, message?: string): void {
    this.simulateFailure = fail;
    if (message) this.failureMessage = message;
  }

  public setSimulateTimeout(timeout: boolean): void {
    this.simulateTimeout = timeout;
  }

  public setSimulateUnavailable(unavailable: boolean): void {
    this.simulateUnavailable = unavailable;
  }

  public setSimulateStale(stale: boolean, ageHours: number = 48): void {
    this.simulateStale = stale;
    this.staleAgeHours = ageHours;
  }

  public setSimulateMissingHoursForPlace(placeId: string, missing: boolean = true): void {
    if (missing) {
      this.missingHoursPlaceIds.add(placeId);
    } else {
      this.missingHoursPlaceIds.delete(placeId);
    }
  }

  public setSimulateMissingPriceForPlace(placeId: string, missing: boolean = true): void {
    if (missing) {
      this.missingPricePlaceIds.add(placeId);
    } else {
      this.missingPricePlaceIds.delete(placeId);
    }
  }

  public setSimulateUnavailablePriceForPlace(placeId: string, unavailable: boolean = true): void {
    if (unavailable) {
      this.unavailablePricePlaceIds.add(placeId);
    } else {
      this.unavailablePricePlaceIds.delete(placeId);
    }
  }

  public setCustomPlaces(places: DiscoveredPlaceCandidate[]): void {
    this.customPlaces = [...places];
  }

  public addCustomPlace(place: DiscoveredPlaceCandidate): void {
    this.customPlaces = this.customPlaces.filter((p) => p.placeId !== place.placeId);
    this.customPlaces.push(place);
  }

  public reset(): void {
    this.simulateFailure = false;
    this.simulateTimeout = false;
    this.simulateUnavailable = false;
    this.simulateStale = false;
    this.staleAgeHours = 48;
    this.failureMessage = 'Simulated upstream places discovery API outage';
    this.missingHoursPlaceIds.clear();
    this.missingPricePlaceIds.clear();
    this.unavailablePricePlaceIds.clear();
    this.seedDefaultCatalog();
  }

  private getEffectiveTimestamp(): { retrievedAt: string; isStale: boolean } {
    if (this.simulateStale) {
      return {
        retrievedAt: new Date(Date.now() - this.staleAgeHours * 3600 * 1000).toISOString(),
        isStale: true
      };
    }
    return {
      retrievedAt: new Date().toISOString(),
      isStale: false
    };
  }

  private checkSimulatedOutage<T>(emptyData: T): PlaceDiscoveryResult<T> | null {
    const { retrievedAt, isStale } = this.getEffectiveTimestamp();
    if (this.simulateTimeout) {
      return {
        success: false,
        data: emptyData,
        error: 'Mock places provider timed out after 5000ms while querying venues',
        errorCode: 'TIMEOUT',
        provider: this.providerName,
        sourceType: 'SIMULATED_MOCK',
        retrievedAt,
        isStale
      };
    }
    if (this.simulateUnavailable) {
      return {
        success: false,
        data: emptyData,
        error: 'Place discovery catalog service temporarily unavailable (503)',
        errorCode: 'UNAVAILABLE',
        provider: this.providerName,
        sourceType: 'SIMULATED_MOCK',
        retrievedAt,
        isStale
      };
    }
    if (this.simulateFailure) {
      return {
        success: false,
        data: emptyData,
        error: this.failureMessage,
        errorCode: 'UPSTREAM_ERROR',
        provider: this.providerName,
        sourceType: 'SIMULATED_MOCK',
        retrievedAt,
        isStale
      };
    }
    return null;
  }

  private applyOverrides(candidate: DiscoveredPlaceCandidate): DiscoveredPlaceCandidate {
    const { retrievedAt, isStale } = this.getEffectiveTimestamp();
    const copy: DiscoveredPlaceCandidate = {
      ...candidate,
      dietaryCompatibility: [...candidate.dietaryCompatibility],
      accessibilityFeatures: [...candidate.accessibilityFeatures],
      cuisineTypes: [...candidate.cuisineTypes],
      craftTypes: [...candidate.craftTypes],
      tags: [...candidate.tags],
      sourceType: 'SIMULATED_MOCK',
      retrievedAt: this.simulateStale ? retrievedAt : candidate.retrievedAt,
      isStale: this.simulateStale ? isStale : candidate.isStale
    };

    if (this.missingHoursPlaceIds.has(copy.placeId)) {
      copy.openingHours = {
        hoursStatus: 'UNKNOWN',
        isLiveVerified: false
      };
    } else if (copy.isStale && copy.openingHours) {
      copy.openingHours = {
        ...copy.openingHours,
        hoursStatus: 'STALE',
        isLiveVerified: false
      };
    }

    if (this.missingPricePlaceIds.has(copy.placeId)) {
      copy.priceBand = undefined;
      copy.priceStatus = 'UNKNOWN';
    } else if (this.unavailablePricePlaceIds.has(copy.placeId)) {
      copy.priceBand = undefined;
      copy.priceStatus = 'UNAVAILABLE';
    }

    return copy;
  }

  public async searchPlaces(query: PlaceSearchQuery): Promise<PlaceDiscoveryResult<DiscoveredPlaceCandidate[]>> {
    const outage = this.checkSimulatedOutage<DiscoveredPlaceCandidate[]>([]);
    if (outage) return outage;

    const { retrievedAt, isStale } = this.getEffectiveTimestamp();
    const normalizedDestId = query.destinationId?.toLowerCase();
    const normalizedDestName = query.destinationName?.toLowerCase();

    let matches = this.customPlaces.map((p) => this.applyOverrides(p));

    if (normalizedDestId || normalizedDestName) {
      matches = matches.filter((p) => {
        const matchId =
          normalizedDestId &&
          (p.destinationId.toLowerCase() === normalizedDestId ||
            isDestinationMatch(normalizedDestId, p.destinationId.toLowerCase()));
        const matchCity =
          normalizedDestName &&
          (p.city.toLowerCase().includes(normalizedDestName) ||
            p.destinationId.toLowerCase().includes(normalizedDestName) ||
            (p.address && p.address.toLowerCase().includes(normalizedDestName)));
        const matchLocality = normalizedDestName && p.locality?.toLowerCase().includes(normalizedDestName);
        return Boolean(matchId || matchCity || matchLocality);
      });
    }

    if (query.categories && query.categories.length > 0) {
      const catSet = new Set(query.categories);
      matches = matches.filter((p) => catSet.has(p.category));
    }

    if (query.subCategories && query.subCategories.length > 0) {
      const subSet = new Set(query.subCategories.map((s) => s.toLowerCase()));
      matches = matches.filter((p) => subSet.has(p.subCategory.toLowerCase()));
    }

    if (query.dietaryRestrictions && query.dietaryRestrictions.length > 0) {
      const reqDiets = query.dietaryRestrictions.map((d) => d.toUpperCase());
      matches = matches.filter((p) => {
        if (p.category !== 'FOOD') return true;
        const supported = p.dietaryCompatibility.map((d) => d.toUpperCase());
        return reqDiets.every((d) => supported.includes(d));
      });
    }

    if (query.accessibilityFeatures && query.accessibilityFeatures.length > 0) {
      const reqAcc = query.accessibilityFeatures.map((a) => a.toUpperCase());
      matches = matches.filter((p) => {
        const supported = p.accessibilityFeatures.map((a) => a.toUpperCase());
        return reqAcc.every((a) => supported.includes(a));
      });
    }

    if (query.maxPriceBand) {
      const maxTier = PRICE_BAND_ORDER[query.maxPriceBand];
      matches = matches.filter((p) => {
        if (!p.priceBand || p.priceStatus === 'UNKNOWN') return true; // Let caller handle unknown price explicitly
        return PRICE_BAND_ORDER[p.priceBand] <= maxTier;
      });
    }

    if (query.nearCoordinates && typeof query.maxDistanceMeters === 'number') {
      const anchor = query.nearCoordinates;
      const maxMeters = query.maxDistanceMeters;
      matches = matches.filter((p) => computeHaversineMeters(anchor, p.coordinates) <= maxMeters);
    }

    const limit = query.limit ?? 50;
    return {
      success: true,
      data: matches.slice(0, limit),
      provider: this.providerName,
      sourceType: 'SIMULATED_MOCK',
      retrievedAt,
      isStale
    };
  }

  public async getPlaceDetails(placeId: string): Promise<PlaceDiscoveryResult<DiscoveredPlaceCandidate | null>> {
    const outage = this.checkSimulatedOutage<DiscoveredPlaceCandidate | null>(null);
    if (outage) return outage;

    const { retrievedAt, isStale } = this.getEffectiveTimestamp();
    const found = this.customPlaces.find((p) => p.placeId === placeId);
    return {
      success: true,
      data: found ? this.applyOverrides(found) : null,
      provider: this.providerName,
      sourceType: 'SIMULATED_MOCK',
      retrievedAt,
      isStale
    };
  }

  public async getOpeningHours(
    placeId: string,
    _atIsoTime?: string
  ): Promise<PlaceDiscoveryResult<PlaceHoursData | null>> {
    const outage = this.checkSimulatedOutage<PlaceHoursData | null>(null);
    if (outage) return outage;

    const { retrievedAt, isStale } = this.getEffectiveTimestamp();
    const found = this.customPlaces.find((p) => p.placeId === placeId);
    if (!found) {
      return {
        success: true,
        data: null,
        provider: this.providerName,
        sourceType: 'SIMULATED_MOCK',
        retrievedAt,
        isStale
      };
    }

    const adjusted = this.applyOverrides(found);
    return {
      success: true,
      data: adjusted.openingHours ?? { hoursStatus: 'UNKNOWN', isLiveVerified: false },
      provider: this.providerName,
      sourceType: 'SIMULATED_MOCK',
      retrievedAt,
      isStale
    };
  }

  private seedDefaultCatalog(): void {
    const now = new Date().toISOString();
    this.customPlaces = [
      // ==================== HYDERABAD (dst_hyderabad_in) ====================
      {
        placeId: 'plc_hyd_roastery_coffee',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        locality: 'Banjara Hills',
        name: 'Roastery Coffee House (Banjara Hills)',
        category: 'FOOD',
        subCategory: 'coffee_shop',
        coordinates: [78.4426, 17.4239],
        address: '418, 8th Main Rd, Banjara Hills, Hyderabad 500034',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '08:00',
          closeTime: '23:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN', 'VEGAN', 'DAIRY_FREE'],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS'],
        priceBand: 'MEDIUM',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['SPECIALTY_COFFEE', 'CAFE', 'BAKERY'],
        craftTypes: [],
        tags: ['COFFEE_SHOP', 'QUIET_COURTYARD', 'SOLO_FRIENDLY', 'MORNING', 'EVENING', 'WIFI'],
        rating: 4.7,
        reviewCount: 2450,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON', 'EVENING'],
        indoorOutdoor: 'BOTH',
        shortDescription: 'Bungalow courtyard specialty roastery offering pour-overs and plant-based menu options.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_hyd_chutneys_jubilee',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        locality: 'Jubilee Hills',
        name: 'Chutneys Jubilee Hills',
        category: 'FOOD',
        subCategory: 'restaurant',
        coordinates: [78.4094, 17.4319],
        address: 'Road No. 36, Jubilee Hills, Hyderabad 500033',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '07:00',
          closeTime: '22:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN', 'JAIN_FRIENDLY', 'GLUTEN_FREE'],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'ELEVATOR_ACCESS'],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['SOUTH_INDIAN', 'VEGETARIAN', 'BREAKFAST'],
        craftTypes: [],
        tags: ['RESTAURANT', 'PURE_VEG', 'FAMILY_FRIENDLY', 'BREAKFAST', 'ICONIC'],
        rating: 4.6,
        reviewCount: 5200,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON', 'EVENING'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'Classic pure-vegetarian South Indian dining featuring six-chutney platters and idli-dosa staples.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_hyd_karachi_bakery',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        locality: 'Banjara Hills',
        name: 'Karachi Bakery & Cafe (Banjara Hills)',
        category: 'FOOD',
        subCategory: 'bakery',
        coordinates: [78.4488, 17.4156],
        address: 'Road No. 1, Banjara Hills, Hyderabad 500034',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '08:30',
          closeTime: '22:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN', 'JAIN_FRIENDLY'],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'COMMUNITY_VERIFIED',
        cuisineTypes: ['BAKERY', 'SWEETS'],
        craftTypes: [],
        tags: ['BAKERY', 'EGGLESS_OPTIONS', 'SOUVENIR_FOOD', 'FAMILY_FRIENDLY'],
        rating: 4.5,
        reviewCount: 4100,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON', 'EVENING'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'Historic Hyderabadi bakery famous for eggless fruit biscuits, Osmania cookies, and fresh pastries.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_hyd_nimrah_street_food',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        locality: 'Charminar Old City',
        name: 'Nimrah Cafe & Old City Chai Trail',
        category: 'FOOD',
        subCategory: 'street_food',
        coordinates: [78.4746, 17.3614],
        address: 'Lad Bazar Rd near Charminar, Old City, Hyderabad 500002',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '05:00',
          closeTime: '23:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN', 'HALAL'],
        accessibilityFeatures: [], // Crowded street steps — intentionally NOT wheelchair accessible
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'COMMUNITY_VERIFIED',
        cuisineTypes: ['IRANI_CHAI', 'STREET_FOOD'],
        craftTypes: [],
        tags: ['STREET_FOOD', 'OLD_CITY', 'CHARMINAR', 'CHAI', 'EVENING', 'NIGHT'],
        rating: 4.6,
        reviewCount: 6800,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'EVENING', 'NIGHT'],
        indoorOutdoor: 'BOTH',
        shortDescription: 'Iconic Irani chai and bun maska stall beside Charminar amidst bustling Old City pedestrian lanes.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_hyd_terrassen_vegan',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        locality: 'Banjara Hills',
        name: 'Terrassen Vegan Kitchen',
        category: 'FOOD',
        subCategory: 'restaurant',
        coordinates: [78.4368, 17.4201],
        address: 'Road No. 12, Banjara Hills, Hyderabad 500034',
        openingHours: {
          daysOpen: [0, 2, 3, 4, 5, 6], // Closed Mondays (1)
          openTime: '11:30',
          closeTime: '22:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGAN', 'VEGETARIAN', 'GLUTEN_FREE', 'DAIRY_FREE'],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS'],
        priceBand: 'MEDIUM',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['VEGAN', 'WHOLE_FOODS'],
        craftTypes: [],
        tags: ['VEGAN', 'PLANT_BASED', 'QUIET', 'SOLO_FRIENDLY', 'QUIET_DINING'],
        rating: 4.6,
        reviewCount: 890,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['AFTERNOON', 'EVENING'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'Plant-based kitchen serving vegan, gluten-free, and dairy-free whole-food meals.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_hyd_salar_jung_museum',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        locality: 'Darulshifa',
        name: 'Salar Jung Museum',
        category: 'CULTURE',
        subCategory: 'museum',
        coordinates: [78.4804, 17.3714],
        address: 'Salar Jung Rd, Darulshifa, Hyderabad 500002',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 6], // Closed Fridays (5)
          openTime: '10:00',
          closeTime: '17:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'ELEVATOR_ACCESS', 'RAMP_ACCESS'],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['MUSEUM', 'INDOOR', 'HERITAGE', 'ART', 'FAMILY_FRIENDLY', 'RAIN_FRIENDLY'],
        rating: 4.7,
        reviewCount: 9100,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'One of India’s premier art museums housing world sculptures, manuscripts, and the Veiled Rebecca.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_hyd_chowmahalla_palace',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        locality: 'Old City',
        name: 'Chowmahalla Palace',
        category: 'CULTURE',
        subCategory: 'monument',
        coordinates: [78.4717, 17.3578],
        address: 'Motigalli, Khilwat, Hyderabad 500002',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 6], // Closed Fridays (5)
          openTime: '10:00',
          closeTime: '17:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS'],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['MONUMENT', 'PALACE', 'HERITAGE', 'ARCHITECTURE'],
        rating: 4.6,
        reviewCount: 7400,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON'],
        indoorOutdoor: 'BOTH',
        shortDescription: 'Restored Nizam-era palace complex with durbar hall courtyards and vintage exhibits.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_hyd_kbr_park',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        locality: 'Jubilee Hills',
        name: 'Kasu Brahmananda Reddy (KBR) National Park',
        category: 'SCENIC',
        subCategory: 'park',
        coordinates: [78.4214, 17.4256],
        address: 'Jubilee Hills Check Post Rd, Hyderabad 500033',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '05:30',
          closeTime: '19:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['PARK', 'NATURE', 'MORNING', 'WALKING', 'OUTDOOR', 'PEACOCKS'],
        rating: 4.6,
        reviewCount: 8200,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'EVENING'],
        indoorOutdoor: 'OUTDOOR',
        shortDescription: 'Forested urban national park with paved outer perimeter loop and bird-watching trails.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_hyd_shilparamam_crafts',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        locality: 'Madhapur',
        name: 'Shilparamam Arts & Crafts Village',
        category: 'ARTISAN',
        subCategory: 'artisan_workshop',
        coordinates: [78.3788, 17.4526],
        address: 'Hi-Tech City Main Rd, Madhapur, Hyderabad 500081',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '10:30',
          closeTime: '20:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS'],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: ['POCHAMPALLY_IKAT', 'BIDRIWARE', 'POTTERY'],
        tags: ['ARTISAN', 'HANDICRAFTS', 'MARKET', 'CULTURAL', 'FAMILY_FRIENDLY', 'EVENING'],
        rating: 4.5,
        reviewCount: 7900,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['AFTERNOON', 'EVENING'],
        indoorOutdoor: 'OUTDOOR',
        shortDescription: 'Traditional artisan village hosting weavers, bidriware craftsmen, and rural cultural performances.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_hyd_golconda_sound_show',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        locality: 'Golconda',
        name: 'Golconda Fort Citadel & Evening Sound Show',
        category: 'ACTIVITY',
        subCategory: 'monument',
        coordinates: [78.4011, 17.3833],
        address: 'Khair Complex, Ibrahim Bagh, Hyderabad 500008',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '09:00',
          closeTime: '20:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: [], // Steep granite steps — NOT wheelchair accessible for full upper citadel
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['FORT', 'MONUMENT', 'EVENING', 'HISTORY', 'SUNSET_VIEW'],
        rating: 4.7,
        reviewCount: 15000,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['AFTERNOON', 'EVENING'],
        indoorOutdoor: 'OUTDOOR',
        shortDescription: '16th-century granite fortress complex overlooking Hyderabad with acoustic domes and evening show.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_hyd_luna_bookstore_unknown_meta',
        destinationId: 'dst_hyderabad_in',
        city: 'Hyderabad',
        locality: 'Jubilee Hills',
        name: 'Luna Independent Bookstore & Reading Room',
        category: 'CULTURE',
        subCategory: 'bookstore',
        coordinates: [78.412, 17.429],
        address: 'Jubilee Hills Lane 5, Hyderabad 500033',
        openingHours: {
          hoursStatus: 'UNKNOWN',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
        priceBand: undefined,
        priceStatus: 'UNKNOWN',
        verifiedBy: 'COMMUNITY_VERIFIED',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['BOOKSTORE', 'QUIET', 'INDOOR', 'SOLO_FRIENDLY'],
        rating: 4.4,
        reviewCount: 210,
        familyFriendly: false,
        soloFriendly: true,
        bestTimeOfDay: ['AFTERNOON', 'EVENING'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'Curated independent bookshop and quiet reading salon (seasonal hours vary).',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },

      // ==================== CHENNAI (dst_chennai_in) ====================
      {
        placeId: 'plc_chn_writers_cafe',
        destinationId: 'dst_chennai_in',
        city: 'Chennai',
        locality: 'Gopalapuram',
        name: "Writer's Cafe & Bookstore",
        category: 'FOOD',
        subCategory: 'coffee_shop',
        coordinates: [80.2584, 13.0502],
        address: '98 Peters Rd, Gopalapuram, Chennai 600086',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '09:00',
          closeTime: '22:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN', 'VEGAN', 'GLUTEN_FREE'],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS'],
        priceBand: 'MEDIUM',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['CAFE', 'CONTINENTAL', 'BAKERY'],
        craftTypes: [],
        tags: ['COFFEE_SHOP', 'BOOKSTORE', 'QUIET', 'SOLO_FRIENDLY', 'NEAR_CONSULATE'],
        rating: 4.6,
        reviewCount: 2900,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON', 'EVENING'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'Calm bookstore-cafe within 1 km of Anna Salai with accessible entrance and vegetarian choices.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_chn_govt_museum_egmore',
        destinationId: 'dst_chennai_in',
        city: 'Chennai',
        locality: 'Egmore',
        name: 'Government Museum Chennai & Bronze Gallery',
        category: 'CULTURE',
        subCategory: 'museum',
        coordinates: [80.2569, 13.0706],
        address: 'Pantheon Rd, Egmore, Chennai 600008',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 6], // Closed Fridays (5)
          openTime: '09:30',
          closeTime: '17:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS', 'ELEVATOR_ACCESS'],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['MUSEUM', 'INDOOR', 'HERITAGE', 'CHOLA_BRONZE', 'FAMILY_FRIENDLY'],
        rating: 4.5,
        reviewCount: 5400,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'Second oldest museum in India housing Chola bronze sculptures and Amaravati heritage galleries.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_chn_semmozhi_poonga',
        destinationId: 'dst_chennai_in',
        city: 'Chennai',
        locality: 'Anna Salai',
        name: 'Semmozhi Poonga Botanical Park',
        category: 'SCENIC',
        subCategory: 'park',
        coordinates: [80.2504, 13.0518],
        address: 'Cathedral Rd & Anna Salai Junction, Chennai 600086',
        openingHours: {
          daysOpen: [0, 1, 3, 4, 5, 6], // Closed Tuesdays (2)
          openTime: '10:00',
          closeTime: '19:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS'],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['PARK', 'GARDEN', 'SCENIC', 'QUIET', 'NEAR_CONSULATE', 'WALKING'],
        rating: 4.4,
        reviewCount: 3800,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'EVENING'],
        indoorOutdoor: 'OUTDOOR',
        shortDescription: 'Paved botanical garden steps from Anna Salai with 500+ native plant species and shaded walkways.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_chn_cholamandal_artists',
        destinationId: 'dst_chennai_in',
        city: 'Chennai',
        locality: 'Injambakkam',
        name: "Cholamandal Artists' Village",
        category: 'ARTISAN',
        subCategory: 'artisan_workshop',
        coordinates: [80.2489, 12.9225],
        address: 'East Coast Rd, Injambakkam, Chennai 600115',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '10:00',
          closeTime: '18:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: [],
        craftTypes: ['SCULPTURE', 'PAINTING', 'BATIK'],
        tags: ['ARTISAN', 'GALLERY', 'CRAFT_STUDIOS', 'SOLO_FRIENDLY'],
        rating: 4.5,
        reviewCount: 1650,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON'],
        indoorOutdoor: 'BOTH',
        shortDescription: 'Historic artists commune along ECR showcasing modernist sculptures and studio workshops.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_chn_sowcarpet_street_food',
        destinationId: 'dst_chennai_in',
        city: 'Chennai',
        locality: 'Sowcarpet',
        name: 'Sowcarpet Vegetarian Street Food Walk',
        category: 'FOOD',
        subCategory: 'street_food',
        coordinates: [80.2816, 13.0933],
        address: 'Mint Street, Sowcarpet, Chennai 600001',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '16:30',
          closeTime: '22:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN', 'JAIN_FRIENDLY'],
        accessibilityFeatures: [], // Narrow uneven alleys — not wheelchair accessible
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'COMMUNITY_VERIFIED',
        cuisineTypes: ['STREET_FOOD', 'CHAAT', 'JAIN'],
        craftTypes: [],
        tags: ['STREET_FOOD', 'PURE_VEG', 'EVENING', 'MARKET'],
        rating: 4.5,
        reviewCount: 2200,
        familyFriendly: false,
        soloFriendly: true,
        bestTimeOfDay: ['EVENING', 'NIGHT'],
        indoorOutdoor: 'OUTDOOR',
        shortDescription: 'Vibrant evening vegetarian & Jain chaat stalls on historic Mint Street.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },

      // ==================== GOA (dst_goa_in) ====================
      {
        placeId: 'plc_goa_artjuna_cafe',
        destinationId: 'dst_goa_in',
        city: 'Goa',
        locality: 'Anjuna',
        name: 'Artjuna Garden Cafe & Lifestyle Bakery',
        category: 'FOOD',
        subCategory: 'bakery',
        coordinates: [73.7448, 15.5812],
        address: 'Monteiro Vaddo, Anjuna, Goa 403509',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '08:00',
          closeTime: '22:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN', 'VEGAN', 'GLUTEN_FREE', 'HALAL'],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS'],
        priceBand: 'MEDIUM',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['BAKERY', 'MEDITERRANEAN', 'CAFE'],
        craftTypes: [],
        tags: ['BAKERY', 'COFFEE_SHOP', 'GARDEN', 'FAMILY_FRIENDLY', 'MORNING'],
        rating: 4.6,
        reviewCount: 4100,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON'],
        indoorOutdoor: 'BOTH',
        shortDescription: 'Leafy courtyard cafe and artisan bakery serving fresh sourdough, vegan bowls, and crafts.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_goa_basilica_bom_jesus',
        destinationId: 'dst_goa_in',
        city: 'Goa',
        locality: 'Old Goa',
        name: 'Basilica of Bom Jesus',
        category: 'CULTURE',
        subCategory: 'monument',
        coordinates: [73.9116, 15.5009],
        address: 'Old Goa Rd, Bainguinim, Goa 403402',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '09:00',
          closeTime: '18:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS'],
        priceBand: 'FREE',
        priceStatus: 'CONFIRMED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['UNESCO', 'MONUMENT', 'HERITAGE', 'CULTURE', 'FAMILY_FRIENDLY'],
        rating: 4.7,
        reviewCount: 14000,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'UNESCO World Heritage baroque church with ramp access across Old Goa heritage courtyard.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_goa_fontainhas_artisans',
        destinationId: 'dst_goa_in',
        city: 'Goa',
        locality: 'Panaji',
        name: 'Fontainhas Latin Quarter & Azulejos Studio',
        category: 'ARTISAN',
        subCategory: 'artisan_workshop',
        coordinates: [73.8305, 15.4951],
        address: 'Rua 31 de Janeiro, Fontainhas, Panaji, Goa 403001',
        openingHours: {
          daysOpen: [1, 2, 3, 4, 5, 6], // Closed Sundays (0)
          openTime: '09:30',
          closeTime: '18:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: ['AZULEJOS_TILES', 'POTTERY'],
        tags: ['ARTISAN', 'HERITAGE_WALK', 'PANAJI', 'MORNING', 'SOLO_FRIENDLY'],
        rating: 4.6,
        reviewCount: 3100,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON'],
        indoorOutdoor: 'BOTH',
        shortDescription: 'Restored Indo-Portuguese quarter featuring hand-painted ceramic azulejos tile studios.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_goa_dona_paula_scenic',
        destinationId: 'dst_goa_in',
        city: 'Goa',
        locality: 'Dona Paula',
        name: 'Dona Paula Jetty & Miramar Promenade',
        category: 'SCENIC',
        subCategory: 'park',
        coordinates: [73.8007, 15.4525],
        address: 'Dona Paula Jetty Rd, Panaji, Goa 403004',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '06:00',
          closeTime: '22:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS'],
        priceBand: 'FREE',
        priceStatus: 'CONFIRMED',
        verifiedBy: 'OSM_GROUNDED',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['SCENIC', 'SUNSET_VIEW', 'COASTAL', 'FAMILY_FRIENDLY', 'EVENING'],
        rating: 4.4,
        reviewCount: 6200,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'EVENING'],
        indoorOutdoor: 'OUTDOOR',
        shortDescription: 'Paved coastal headland overlooking Zuari and Mandovi bay confluence with wheelchair promenade.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_goa_anjuna_flea_market',
        destinationId: 'dst_goa_in',
        city: 'Goa',
        locality: 'Anjuna',
        name: 'Anjuna Coastal Market',
        category: 'ARTISAN',
        subCategory: 'market',
        coordinates: [73.7408, 15.5735],
        address: 'Anjuna Beach Rd, North Goa 403509',
        openingHours: {
          daysOpen: [3], // Wednesdays only (3)
          openTime: '09:00',
          closeTime: '18:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: [], // Sand/gravel stalls — not wheelchair accessible
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'COMMUNITY_VERIFIED',
        cuisineTypes: [],
        craftTypes: ['JEWELRY', 'TEXTILES'],
        tags: ['MARKET', 'ARTISAN', 'BEACH', 'OUTDOOR'],
        rating: 4.3,
        reviewCount: 3900,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON'],
        indoorOutdoor: 'OUTDOOR',
        shortDescription: 'Open-air coastal artisan bazaar on uneven coastal grounds (primarily Wednesday daytime).',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },

      // ==================== JAIPUR (dst_jaipur_in) ====================
      {
        placeId: 'plc_jai_lmb_restaurant',
        destinationId: 'dst_jaipur_in',
        city: 'Jaipur',
        locality: 'Johari Bazaar',
        name: 'Laxmi Misthan Bhandar (LMB)',
        category: 'FOOD',
        subCategory: 'restaurant',
        coordinates: [75.8266, 26.9196],
        address: 'Johari Bazaar Rd, Bapu Bazar, Jaipur 302003',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '08:00',
          closeTime: '23:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN', 'JAIN_FRIENDLY', 'GLUTEN_FREE'],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
        priceBand: 'MEDIUM',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['RAJASTHANI', 'VEGETARIAN', 'SWEETS'],
        craftTypes: [],
        tags: ['RESTAURANT', 'PURE_VEG', 'HERITAGE_DINING', 'FAMILY_FRIENDLY'],
        rating: 4.4,
        reviewCount: 8100,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON', 'EVENING'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'Heritage pure-vegetarian Rajasthani dining hall known for dal baati churma and ghevar.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_jai_tapri_central',
        destinationId: 'dst_jaipur_in',
        city: 'Jaipur',
        locality: 'C-Scheme',
        name: 'Tapri Central Tea & Coffee Room',
        category: 'FOOD',
        subCategory: 'coffee_shop',
        coordinates: [75.8054, 26.9041],
        address: 'Prithviraj Rd, C-Scheme opposite Central Park, Jaipur 302001',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '07:30',
          closeTime: '22:15',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN', 'VEGAN'],
        accessibilityFeatures: [], // Rooftop stairs only
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['TEA_ROOM', 'CAFE'],
        craftTypes: [],
        tags: ['COFFEE_SHOP', 'CHAI', 'PARK_VIEW', 'EVENING', 'SOLO_FRIENDLY'],
        rating: 4.7,
        reviewCount: 6400,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'EVENING'],
        indoorOutdoor: 'BOTH',
        shortDescription: 'Beloved rooftop tea & snack cafe overlooking Central Park (accessed by stairs).',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_jai_city_palace',
        destinationId: 'dst_jaipur_in',
        city: 'Jaipur',
        locality: 'Old City',
        name: 'City Palace Museum & Courtyards',
        category: 'CULTURE',
        subCategory: 'museum',
        coordinates: [75.8237, 26.9258],
        address: 'Tulsi Marg, Gangori Bazaar, Jaipur 302002',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '09:30',
          closeTime: '17:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS'],
        priceBand: 'MEDIUM',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['PALACE', 'MUSEUM', 'HERITAGE', 'FAMILY_FRIENDLY', 'MORNING'],
        rating: 4.7,
        reviewCount: 16500,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON'],
        indoorOutdoor: 'BOTH',
        shortDescription: 'Royal museum complex featuring Mubarak Mahal textile exhibits and ground-level ramp courtyards.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_jai_central_park',
        destinationId: 'dst_jaipur_in',
        city: 'Jaipur',
        locality: 'C-Scheme',
        name: 'Central Park Jaipur Promenade',
        category: 'SCENIC',
        subCategory: 'park',
        coordinates: [75.8075, 26.9035],
        address: 'Prithviraj Rd, Rambagh, Jaipur 302005',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '05:00',
          closeTime: '21:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS'],
        priceBand: 'FREE',
        priceStatus: 'CONFIRMED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['PARK', 'WALKING', 'GARDEN', 'SCENIC', 'MORNING', 'FAMILY_FRIENDLY'],
        rating: 4.6,
        reviewCount: 9200,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'EVENING'],
        indoorOutdoor: 'OUTDOOR',
        shortDescription: 'Jaipur’s largest landscaped green park with paved walking tracks and musical fountain.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_jai_jawahar_kala_kendra',
        destinationId: 'dst_jaipur_in',
        city: 'Jaipur',
        locality: 'JLN Marg',
        name: 'Jawahar Kala Kendra Arts & Crafts Centre',
        category: 'ARTISAN',
        subCategory: 'artisan_workshop',
        coordinates: [75.8087, 26.8768],
        address: '2, Jawaharlal Nehru Marg, Bapu Nagar, Jaipur 302015',
        openingHours: {
          daysOpen: [0, 2, 3, 4, 5, 6], // Closed Mondays (1)
          openTime: '09:30',
          closeTime: '21:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS'],
        priceBand: 'FREE',
        priceStatus: 'CONFIRMED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: ['BLOCK_PRINTING', 'POTTERY', 'CONTEMPORARY_CRAFT'],
        tags: ['ARTISAN', 'GALLERY', 'ARCHITECTURE', 'CULTURE', 'EVENING'],
        rating: 4.7,
        reviewCount: 6800,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['AFTERNOON', 'EVENING'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'Charles Correa-designed cultural center hosting Rajasthani craft exhibitions and artisan fairs.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_jai_nahargarh_sunset',
        destinationId: 'dst_jaipur_in',
        city: 'Jaipur',
        locality: 'Aravalli Ridge',
        name: 'Nahargarh Fort Ridge Panorama',
        category: 'ACTIVITY',
        subCategory: 'monument',
        coordinates: [75.8155, 26.9373],
        address: 'Krishna Nagar, Brahampuri, Jaipur 302002',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '10:00',
          closeTime: '22:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: [], // Steep hill & historic stone stairs
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'GOVERNMENT_TOURISM',
        cuisineTypes: [],
        craftTypes: [],
        tags: ['SUNSET_VIEW', 'FORT', 'OUTDOOR', 'EVENING', 'SCENIC'],
        rating: 4.6,
        reviewCount: 19200,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['EVENING'],
        indoorOutdoor: 'OUTDOOR',
        shortDescription: 'Hilltop Aravalli fort ramparts offering panoramic views across Jaipur city at sunset.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_jai_anokhi_stepwell_unknown',
        destinationId: 'dst_jaipur_in',
        city: 'Jaipur',
        locality: 'Amer',
        name: 'Panna Meena Heritage Crafts Courtyard',
        category: 'ARTISAN',
        subCategory: 'market',
        coordinates: [75.8505, 26.9885],
        address: 'Near Stepwell, Amer, Jaipur 302028',
        openingHours: {
          hoursStatus: 'UNKNOWN',
          isLiveVerified: false
        },
        dietaryCompatibility: [],
        accessibilityFeatures: [],
        priceBand: undefined,
        priceStatus: 'UNKNOWN',
        verifiedBy: 'COMMUNITY_VERIFIED',
        cuisineTypes: [],
        craftTypes: ['BLOCK_PRINTING'],
        tags: ['ARTISAN', 'HERITAGE', 'MARKET'],
        rating: 4.3,
        reviewCount: 145,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['MORNING', 'AFTERNOON'],
        indoorOutdoor: 'OUTDOOR',
        shortDescription: 'Local block-printing cooperatives around Amer stepwell; artisan stall timings and prices vary.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      // ==================== JAPAN (dst_japan, dst_tokyo_jp, dst_kyoto_jp, dst_shibuya_jp) ====================
      {
        placeId: 'plc_jp_sukiyabashi_jiro',
        destinationId: 'dst_tokyo_jp',
        city: 'Tokyo',
        locality: 'Ginza',
        name: 'Sukiyabashi Jiro',
        category: 'FOOD',
        subCategory: 'restaurant',
        coordinates: [139.7645, 35.6719],
        address: 'Tsukamoto Sogyo Building B1F, 4-2-15 Ginza, Chuo-ku, Tokyo 104-0061, Japan',
        openingHours: {
          daysOpen: [1, 2, 3, 4, 5, 6],
          openTime: '11:30',
          closeTime: '20:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['GLUTEN_FREE_OPTIONS'],
        accessibilityFeatures: ['ELEVATOR_ACCESS'],
        priceBand: 'HIGH',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['SUSHI', 'EDOMAE_SUSHI', 'FINE_DINING'],
        craftTypes: [],
        tags: ['SUSHI', 'MICHELIN', 'GINZA', 'FINE_DINING', 'LUNCH', 'DINNER'],
        rating: 4.8,
        reviewCount: 1820,
        familyFriendly: false,
        soloFriendly: true,
        bestTimeOfDay: ['AFTERNOON', 'EVENING'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'World-renowned Edo-style sushi master bar in Ginza crafted with centuries of culinary tradition.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_jp_narisawa',
        destinationId: 'dst_tokyo_jp',
        city: 'Tokyo',
        locality: 'Minato',
        name: 'Narisawa',
        category: 'FOOD',
        subCategory: 'restaurant',
        coordinates: [139.7214, 35.6695],
        address: '2-6-15 Minami Aoyama, Minato-ku, Tokyo 107-0062, Japan',
        openingHours: {
          daysOpen: [2, 3, 4, 5, 6],
          openTime: '12:00',
          closeTime: '22:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN_FRIENDLY', 'ORGANIC'],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE'],
        priceBand: 'HIGH',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['INNOVATIVE_SATOYAMA', 'FRENCH_JAPANESE', 'FARM_TO_TABLE'],
        craftTypes: [],
        tags: ['INNOVATIVE', 'MICHELIN', 'SATOYAMA', 'AOYAMA', 'LUNCH', 'DINNER'],
        rating: 4.9,
        reviewCount: 1420,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['AFTERNOON', 'EVENING'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'Michelin two-star pioneering Innovative Satoyama cuisine celebrating Japanese forest gastronomy.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_jp_ichiran_shibuya',
        destinationId: 'dst_shibuya_jp',
        city: 'Tokyo',
        locality: 'Shibuya',
        name: 'Ichiran Ramen Shibuya',
        category: 'FOOD',
        subCategory: 'restaurant',
        coordinates: [139.7005, 35.6606],
        address: '1-22-7 Jinnan, Shibuya-ku, Tokyo 150-0041, Japan',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '10:00',
          closeTime: '23:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['DAIRY_FREE'],
        accessibilityFeatures: ['GROUND_LEVEL_ENTRY'],
        priceBand: 'LOW',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['TONKOTSU_RAMEN', 'NOODLES', 'JAPANESE'],
        craftTypes: [],
        tags: ['RAMEN', 'SOLO_BOOTH', 'SHIBUYA', 'LUNCH', 'DINNER', 'NIGHT'],
        rating: 4.6,
        reviewCount: 5200,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['AFTERNOON', 'EVENING', 'NIGHT'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'Iconic tonkotsu ramen served in individual private dining flavor-concentration booths.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_jp_shigetsu_kyoto',
        destinationId: 'dst_kyoto_jp',
        city: 'Kyoto',
        locality: 'Arashiyama',
        name: 'Shigetsu Temple Vegetarian',
        category: 'FOOD',
        subCategory: 'restaurant',
        coordinates: [135.6777, 35.0158],
        address: '68 Sagatenryuji Susukinobabacho, Ukyo-ku, Kyoto 616-8385, Japan',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '11:00',
          closeTime: '14:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN', 'VEGAN', 'DAIRY_FREE'],
        accessibilityFeatures: ['GROUND_LEVEL_ENTRY'],
        priceBand: 'MEDIUM',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['SHO_JIN_RYORI', 'ZEN_VEGETARIAN', 'TRADITIONAL_JAPANESE'],
        craftTypes: [],
        tags: ['ZEN_TEMPLE', 'TENRYU_JI', 'VEGAN', 'VEGETARIAN', 'LUNCH', 'GARDEN_VIEW'],
        rating: 4.7,
        reviewCount: 890,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['AFTERNOON'],
        indoorOutdoor: 'BOTH',
        shortDescription: 'Traditional Zen Buddhist temple vegetarian Shojin Ryori dining inside Tenryu-ji UNESCO garden grounds.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_jp_gonpachi_nishiazabu',
        destinationId: 'dst_tokyo_jp',
        city: 'Tokyo',
        locality: 'Nishi-Azabu',
        name: 'Gonpachi Nishi-Azabu',
        category: 'FOOD',
        subCategory: 'restaurant',
        coordinates: [139.7235, 35.6598],
        address: '1-13-11 Nishi-Azabu, Minato-ku, Tokyo 106-0031, Japan',
        openingHours: {
          daysOpen: [0, 1, 2, 3, 4, 5, 6],
          openTime: '11:30',
          closeTime: '23:00',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN_FRIENDLY', 'GLUTEN_FREE_OPTIONS'],
        accessibilityFeatures: ['WHEELCHAIR_ACCESSIBLE', 'ELEVATOR_ACCESS'],
        priceBand: 'MEDIUM',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['IZAKAYA', 'YAKITORI', 'SOBA'],
        craftTypes: [],
        tags: ['IZAKAYA', 'HERITAGE_ARCHITECTURE', 'ROPPONGI', 'EVENING', 'NIGHT', 'DINNER'],
        rating: 4.5,
        reviewCount: 4100,
        familyFriendly: true,
        soloFriendly: true,
        bestTimeOfDay: ['EVENING', 'NIGHT'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'Atmospheric two-story Edo-style izakaya famous for handmade soba, charcoal skewers, and traditional woodwork.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      },
      {
        placeId: 'plc_jp_gion_karyo',
        destinationId: 'dst_kyoto_jp',
        city: 'Kyoto',
        locality: 'Gion',
        name: 'Gion Karyo Kaiseki',
        category: 'FOOD',
        subCategory: 'restaurant',
        coordinates: [135.7760, 35.0037],
        address: '570-235 Gionmachi Minamigawa, Higashiyama-ku, Kyoto 605-0074, Japan',
        openingHours: {
          daysOpen: [1, 2, 4, 5, 6, 0],
          openTime: '11:30',
          closeTime: '21:30',
          hoursStatus: 'ESTIMATED_SCHEDULE',
          isLiveVerified: false
        },
        dietaryCompatibility: ['VEGETARIAN_FRIENDLY'],
        accessibilityFeatures: ['GROUND_LEVEL_ENTRY'],
        priceBand: 'HIGH',
        priceStatus: 'ESTIMATED',
        verifiedBy: 'CURATED_PARTNER',
        cuisineTypes: ['KAISEKI', 'KYOTO_TRADITIONAL', 'SEASONAL'],
        craftTypes: [],
        tags: ['KAISEKI', 'GION', 'MACHINAMI', 'HERITAGE', 'LUNCH', 'DINNER'],
        rating: 4.8,
        reviewCount: 940,
        familyFriendly: false,
        soloFriendly: true,
        bestTimeOfDay: ['AFTERNOON', 'EVENING'],
        indoorOutdoor: 'INDOOR',
        shortDescription: 'Refined Kyoto seasonal kaiseki dining housed in a restored historic Machiya townhouse in Gion.',
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: now,
        isStale: false
      }
    ];
  }
}

