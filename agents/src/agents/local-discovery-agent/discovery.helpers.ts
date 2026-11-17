import { AgentRequest } from '../../shared/contracts/agent-request.schema.js';
import {
  DiscoveryAgentResult,
  DiscoveryPlaceHoursStatus,
  DiscoveryScoreBreakdown,
  LocalPlace
} from '../../shared/contracts/domain-payloads.schema.js';
import { IDestination } from '../../data/models/destination.types.js';
import { IPreference } from '../../data/models/preference.types.js';
import { IFeedback } from '../../data/models/feedback.types.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { IMemoryRecord } from '../../data/models/memory.types.js';
import { ITrip } from '../../data/models/trip.types.js';
import { ITraveler } from '../../data/models/traveler.types.js';
import { IPlace } from '../../data/models/place.types.js';
import {
  DiscoveredPlaceCandidate,
  DiscoveryCategory,
  DiscoveryTimeOfDay,
  PlacePriceBand
} from './providers/place-discovery-provider.interface.js';
import {
  DiscoveryIntent,
  DiscoveryPreferencesResolved,
  PreliminaryScoredCandidate,
  ScoredDiscoveryCandidate
} from './discovery.state.js';

export const DISCOVERY_RANKING_WEIGHTS = {
  interestFit: 0.30,
  preferenceFit: 0.25,
  contextualFit: 0.15,
  proximityFit: 0.15,
  ratingSignal: 0.10,
  diversityBonus: 0.05
} as const;

export const PRICE_BAND_RANK: Record<PlacePriceBand, number> = {
  FREE: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3
};

const VALID_CATEGORIES = new Set<string>(['FOOD', 'SCENIC', 'ARTISAN', 'CULTURE', 'ACTIVITY']);
const VALID_PRICE_BANDS = new Set<string>(['FREE', 'LOW', 'MEDIUM', 'HIGH']);
const VALID_PRICE_STATUSES = new Set<string>(['CONFIRMED', 'ESTIMATED', 'UNKNOWN', 'UNAVAILABLE']);
const VALID_VERIFIED_BY = new Set<string>([
  'GOVERNMENT_TOURISM',
  'CURATED_PARTNER',
  'OSM_GROUNDED',
  'COMMUNITY_VERIFIED'
]);
const VALID_SOURCE_TYPES = new Set<string>([
  'LIVE_API',
  'DATABASE_CACHE',
  'GOVERNMENT_FEED',
  'HISTORICAL_ESTIMATE',
  'SIMULATED_MOCK'
]);
const VALID_HOURS_STATUSES = new Set<string>([
  'CONFIRMED_OPEN',
  'CONFIRMED_CLOSED',
  'ESTIMATED_SCHEDULE',
  'STALE',
  'UNKNOWN',
  'UNAVAILABLE'
]);

const VERIFIED_TIER_RANK: Record<string, number> = {
  GOVERNMENT_TOURISM: 4,
  CURATED_PARTNER: 3,
  OSM_GROUNDED: 2,
  COMMUNITY_VERIFIED: 1
};

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

interface KnownCityAnchor {
  destinationId: string;
  name: string;
  coordinates: [number, number];
  aliases: string[];
  localityCenters: Record<string, [number, number]>;
}

const KNOWN_CITY_ANCHORS: KnownCityAnchor[] = [
  {
    destinationId: 'dst_hyderabad_in',
    name: 'Hyderabad',
    coordinates: [78.4867, 17.3850],
    aliases: [
      'hyderabad',
      'secunderabad',
      'cyberabad',
      'banjara hills',
      'jubilee hills',
      'madhapur',
      'hitech city',
      'charminar',
      'golconda',
      'darulshifa',
      'nizampet'
    ],
    localityCenters: {
      'banjara hills': [78.4426, 17.4200],
      'jubilee hills': [78.4094, 17.4319],
      madhapur: [78.3788, 17.4526],
      'hitech city': [78.3788, 17.4480],
      charminar: [78.4746, 17.3614],
      'old city': [78.4730, 17.3600],
      golconda: [78.4011, 17.3833]
    }
  },
  {
    destinationId: 'dst_chennai_in',
    name: 'Chennai',
    coordinates: [80.2707, 13.0827],
    aliases: ['chennai', 'madras', 'anna salai', 'egmore', 'gopalapuram', 'mylapore', 'sowcarpet', 'injambakkam'],
    localityCenters: {
      'anna salai': [80.2522, 13.0569],
      us_consulate: [80.2522, 13.0569],
      consulate: [80.2522, 13.0569],
      egmore: [80.2569, 13.0706],
      gopalapuram: [80.2584, 13.0502],
      sowcarpet: [80.2816, 13.0933],
      injambakkam: [80.2489, 12.9225]
    }
  },
  {
    destinationId: 'dst_goa_in',
    name: 'Goa',
    coordinates: [73.8567, 15.2993],
    aliases: ['goa', 'panaji', 'anjuna', 'cavelossim', 'old goa', 'dona paula', 'calangute', 'mobor'],
    localityCenters: {
      panaji: [73.8305, 15.4951],
      anjuna: [73.7448, 15.5812],
      cavelossim: [73.9324, 15.1652],
      'old goa': [73.9116, 15.5009],
      'dona paula': [73.8007, 15.4525]
    }
  },
  {
    destinationId: 'dst_jaipur_in',
    name: 'Jaipur',
    coordinates: [75.7873, 26.9124],
    aliases: ['jaipur', 'pink city', 'johari bazaar', 'c-scheme', 'amer', 'nahargarh', 'jln marg'],
    localityCenters: {
      'johari bazaar': [75.8266, 26.9196],
      'c-scheme': [75.8054, 26.9041],
      'old city': [75.8237, 26.9258],
      amer: [75.8505, 26.9885],
      nahargarh: [75.8155, 26.9373]
    }
  },
  {
    destinationId: 'dst_varanasi_in',
    name: 'Varanasi',
    coordinates: [82.9739, 25.3176],
    aliases: ['varanasi', 'banaras', 'benares', 'kashi', 'dashashwamedh'],
    localityCenters: {
      dashashwamedh: [83.0107, 25.3076]
    }
  },
  {
    destinationId: 'dst_japan',
    name: 'Japan',
    coordinates: [138.2529, 36.2048],
    aliases: ['japan', 'nippon', 'nihon'],
    localityCenters: {
      tokyo: [139.6917, 35.6895],
      kyoto: [135.7681, 35.0116],
      osaka: [135.5023, 34.6937],
      shibuya: [139.7016, 35.6580],
      shinjuku: [139.7034, 35.6938]
    }
  },
  {
    destinationId: 'dst_tokyo_jp',
    name: 'Tokyo',
    coordinates: [139.6917, 35.6895],
    aliases: ['tokyo', 'shinjuku', 'ginza', 'roppongi', 'akihabara', 'asakusa', 'ueno'],
    localityCenters: {
      shibuya: [139.7016, 35.6580],
      shinjuku: [139.7034, 35.6938],
      ginza: [139.7671, 35.6719],
      roppongi: [139.7314, 35.6628],
      akihabara: [139.7714, 35.6984],
      asakusa: [139.7967, 35.7118]
    }
  },
  {
    destinationId: 'dst_kyoto_jp',
    name: 'Kyoto',
    coordinates: [135.7681, 35.0116],
    aliases: ['kyoto', 'gion', 'arashiyama', 'pontocho', 'fushimi'],
    localityCenters: {
      gion: [135.7760, 35.0037],
      arashiyama: [135.6777, 35.0116],
      pontocho: [135.7709, 35.0061]
    }
  },
  {
    destinationId: 'dst_shibuya_jp',
    name: 'Shibuya',
    coordinates: [139.7016, 35.6580],
    aliases: ['shibuya', 'shibuya crossing'],
    localityCenters: {
      'shibuya crossing': [139.7006, 35.6595]
    }
  },
  {
    destinationId: 'dst_india',
    name: 'India',
    coordinates: [78.9629, 20.5937],
    aliases: ['india', 'bharat'],
    localityCenters: {
      hyderabad: [78.4867, 17.3850],
      chennai: [80.2707, 13.0827],
      goa: [73.8567, 15.2993],
      jaipur: [75.7873, 26.9124],
      varanasi: [82.9739, 25.3176],
      delhi: [77.1025, 28.7041],
      mumbai: [72.8777, 19.0760],
      bangalore: [77.5946, 12.9716]
    }
  },
  {
    destinationId: 'dst_delhi_in',
    name: 'Delhi',
    coordinates: [77.1025, 28.7041],
    aliases: ['delhi', 'new delhi', 'connaught place', 'chandni chowk'],
    localityCenters: {
      'connaught place': [77.2167, 28.6315],
      'chandni chowk': [77.2285, 28.6506]
    }
  },
  {
    destinationId: 'dst_mumbai_in',
    name: 'Mumbai',
    coordinates: [72.8777, 19.0760],
    aliases: ['mumbai', 'bombay', 'bandra', 'colaba', 'juhu'],
    localityCenters: {
      bandra: [72.8364, 19.0596],
      colaba: [72.8258, 18.9067]
    }
  },
  {
    destinationId: 'dst_bengaluru_in',
    name: 'Bengaluru',
    coordinates: [77.5946, 12.9716],
    aliases: ['bengaluru', 'bangalore', 'koramangala', 'indiranagar', 'whitefield'],
    localityCenters: {
      koramangala: [77.6245, 12.9352],
      indiranagar: [77.6412, 12.9784]
    }
  },
  {
    destinationId: 'dst_paris_fr',
    name: 'Paris',
    coordinates: [2.3522, 48.8566],
    aliases: ['paris', 'france'],
    localityCenters: {
      montmartre: [2.3431, 48.8867],
      le_marais: [2.3622, 48.8588]
    }
  },
  {
    destinationId: 'dst_london_uk',
    name: 'London',
    coordinates: [-0.1278, 51.5074],
    aliases: ['london', 'uk', 'united kingdom', 'england'],
    localityCenters: {
      soho: [-0.1341, 51.5136],
      covent_garden: [-0.1238, 51.5117]
    }
  }
];

export function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

export function roundScore(val: number): number {
  return Math.round(clamp01(val) * 10000) / 10000;
}

export function computeHaversineMeters(coordA: [number, number], coordB: [number, number]): number {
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
 * Validates and quarantines malformed provider/repository candidate records at ingress (F-DISC-03)
 * so corrupted items never crash graph execution or invent missing fields.
 */
export function validateDiscoveredCandidate(
  raw: unknown
): { valid: true; candidate: DiscoveredPlaceCandidate } | { valid: false; reason: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, reason: 'Candidate entry is not a valid object' };
  }
  const c = raw as Record<string, unknown>;

  if (typeof c.placeId !== 'string' || c.placeId.trim().length === 0) {
    return { valid: false, reason: 'Missing or empty placeId' };
  }
  if (typeof c.destinationId !== 'string' || c.destinationId.trim().length === 0) {
    return { valid: false, reason: `Invalid destinationId for '${c.placeId}'` };
  }
  if (typeof c.name !== 'string' || c.name.trim().length === 0) {
    return { valid: false, reason: `Missing or empty name for '${c.placeId}'` };
  }
  if (typeof c.category !== 'string' || !VALID_CATEGORIES.has(c.category)) {
    return { valid: false, reason: `Unsupported category '${String(c.category)}' for '${c.placeId}'` };
  }
  if (typeof c.address !== 'string' || c.address.trim().length === 0) {
    return { valid: false, reason: `Missing or empty address for '${c.placeId}'` };
  }
  if (
    !Array.isArray(c.coordinates) ||
    c.coordinates.length !== 2 ||
    typeof c.coordinates[0] !== 'number' ||
    typeof c.coordinates[1] !== 'number' ||
    !Number.isFinite(c.coordinates[0]) ||
    !Number.isFinite(c.coordinates[1]) ||
    c.coordinates[0] < -180 ||
    c.coordinates[0] > 180 ||
    c.coordinates[1] < -90 ||
    c.coordinates[1] > 90
  ) {
    return { valid: false, reason: `Invalid geographic coordinates for '${c.placeId}'` };
  }
  if (typeof c.verifiedBy !== 'string' || !VALID_VERIFIED_BY.has(c.verifiedBy)) {
    return { valid: false, reason: `Invalid verifiedBy '${String(c.verifiedBy)}' for '${c.placeId}'` };
  }
  if (typeof c.sourceType !== 'string' || !VALID_SOURCE_TYPES.has(c.sourceType)) {
    return { valid: false, reason: `Invalid sourceType '${String(c.sourceType)}' for '${c.placeId}'` };
  }
  if (typeof c.retrievedAt !== 'string' || Number.isNaN(Date.parse(c.retrievedAt))) {
    return { valid: false, reason: `Invalid retrievedAt timestamp for '${c.placeId}'` };
  }
  if (
    !Array.isArray(c.dietaryCompatibility) ||
    !Array.isArray(c.accessibilityFeatures) ||
    !Array.isArray(c.cuisineTypes) ||
    !Array.isArray(c.craftTypes) ||
    !Array.isArray(c.tags)
  ) {
    return { valid: false, reason: `Missing required attribute array fields for '${c.placeId}'` };
  }
  if (typeof c.priceStatus !== 'string' || !VALID_PRICE_STATUSES.has(c.priceStatus)) {
    return { valid: false, reason: `Invalid priceStatus '${String(c.priceStatus)}' for '${c.placeId}'` };
  }
  if (c.priceBand !== undefined && (typeof c.priceBand !== 'string' || !VALID_PRICE_BANDS.has(c.priceBand))) {
    return { valid: false, reason: `Invalid priceBand '${String(c.priceBand)}' for '${c.placeId}'` };
  }
  if (c.rating !== undefined && (typeof c.rating !== 'number' || !Number.isFinite(c.rating) || c.rating < 0 || c.rating > 5)) {
    return { valid: false, reason: `Invalid rating value '${String(c.rating)}' for '${c.placeId}'` };
  }
  if (c.openingHours !== undefined) {
    if (typeof c.openingHours !== 'object' || c.openingHours === null) {
      return { valid: false, reason: `Malformed openingHours object for '${c.placeId}'` };
    }
    const oh = c.openingHours as Record<string, unknown>;
    if (typeof oh.hoursStatus !== 'string' || !VALID_HOURS_STATUSES.has(oh.hoursStatus)) {
      return { valid: false, reason: `Invalid hoursStatus '${String(oh.hoursStatus)}' for '${c.placeId}'` };
    }
  }

  const sanitized: DiscoveredPlaceCandidate = {
    placeId: c.placeId.trim(),
    destinationId: c.destinationId.trim(),
    city: typeof c.city === 'string' && c.city.trim().length > 0 ? c.city.trim() : c.destinationId.trim(),
    locality: typeof c.locality === 'string' ? c.locality.trim() : undefined,
    name: c.name.trim(),
    category: c.category as DiscoveryCategory,
    subCategory: typeof c.subCategory === 'string' && c.subCategory.trim().length > 0 ? c.subCategory.trim() : c.category.toLowerCase(),
    coordinates: [c.coordinates[0], c.coordinates[1]],
    address: c.address.trim(),
    openingHours: c.openingHours as DiscoveredPlaceCandidate['openingHours'],
    dietaryCompatibility: c.dietaryCompatibility.filter((x): x is string => typeof x === 'string'),
    accessibilityFeatures: c.accessibilityFeatures.filter((x): x is string => typeof x === 'string'),
    priceBand: c.priceBand as PlacePriceBand | undefined,
    priceStatus: c.priceStatus as DiscoveredPlaceCandidate['priceStatus'],
    verifiedBy: c.verifiedBy as DiscoveredPlaceCandidate['verifiedBy'],
    cuisineTypes: c.cuisineTypes.filter((x): x is string => typeof x === 'string'),
    craftTypes: c.craftTypes.filter((x): x is string => typeof x === 'string'),
    tags: c.tags.filter((x): x is string => typeof x === 'string'),
    rating: c.rating as number | undefined,
    reviewCount: typeof c.reviewCount === 'number' && Number.isFinite(c.reviewCount) ? c.reviewCount : undefined,
    familyFriendly: typeof c.familyFriendly === 'boolean' ? c.familyFriendly : undefined,
    soloFriendly: typeof c.soloFriendly === 'boolean' ? c.soloFriendly : undefined,
    bestTimeOfDay: Array.isArray(c.bestTimeOfDay) ? (c.bestTimeOfDay as DiscoveryTimeOfDay[]) : undefined,
    indoorOutdoor: c.indoorOutdoor === 'INDOOR' || c.indoorOutdoor === 'OUTDOOR' || c.indoorOutdoor === 'BOTH' ? c.indoorOutdoor : undefined,
    shortDescription: typeof c.shortDescription === 'string' && c.shortDescription.trim().length > 0 ? c.shortDescription.trim() : c.name.trim(),
    sourceType: c.sourceType as DiscoveredPlaceCandidate['sourceType'],
    retrievedAt: new Date(c.retrievedAt).toISOString(),
    isStale: Boolean(c.isStale)
  };

  return { valid: true, candidate: sanitized };
}

/**
 * Normalizes a persisted IPlace repository record without guessing unverified attributes (F-DISC-11).
 */
export function convertRepoPlaceToCandidate(
  place: IPlace,
  destinationsCatalog: IDestination[],
  retrievedAt: string
): DiscoveredPlaceCandidate {
  const dest = destinationsCatalog.find((d) => d.destinationId === place.destinationId);
  const subCat = inferSubCategoryFromPlace(place);

  // Never infer family suitability from popularity or category alone (F-DISC-11):
  // Only mark false on explicit HIGH_SECURITY / unsafe tags or true on explicit FAMILY_FRIENDLY tag; else undefined.
  let familyFriendly: boolean | undefined;
  const upperTags = place.tags.map((t) => t.toUpperCase());
  if (upperTags.includes('HIGH_SECURITY') || upperTags.includes('ADULT_ONLY') || upperTags.includes('NOT_FAMILY_FRIENDLY')) {
    familyFriendly = false;
  } else if (upperTags.includes('FAMILY_FRIENDLY') || upperTags.includes('KID_FRIENDLY')) {
    familyFriendly = true;
  }

  return {
    placeId: place.placeId,
    destinationId: place.destinationId,
    city: dest?.name ?? place.destinationId,
    locality: extractLocalityFromAddress(place.address, dest?.name),
    name: place.name,
    category: place.category,
    subCategory: subCat,
    coordinates: place.coordinates,
    address: place.address,
    openingHours: {
      daysOpen: place.openingHours.daysOpen,
      openTime: place.openingHours.openTime,
      closeTime: place.openingHours.closeTime,
      hoursStatus: 'ESTIMATED_SCHEDULE',
      isLiveVerified: false
    },
    dietaryCompatibility: [...place.dietaryCompatibility],
    accessibilityFeatures: [...place.accessibilityFeatures],
    priceBand: place.priceBand,
    priceStatus: 'ESTIMATED',
    verifiedBy: place.verifiedBy,
    cuisineTypes: [...place.cuisineTypes],
    craftTypes: [...place.craftTypes],
    tags: [...place.tags],
    rating: undefined,
    familyFriendly,
    soloFriendly: true,
    bestTimeOfDay: ['ANY'],
    indoorOutdoor: 'BOTH',
    shortDescription: place.evidenceRationale || place.name,
    sourceType: 'DATABASE_CACHE',
    retrievedAt,
    isStale: false
  };
}

function extractLocalityFromAddress(address: string, cityName?: string): string | undefined {
  const parts = address.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const cityLower = cityName?.toLowerCase().trim();
    // Skip trailing state/pin and city parts to surface the actual sub-locality/street segment when present
    const filtered = parts.filter((part, idx) => {
      if (idx === parts.length - 1 && parts.length >= 3 && /\d{5,}|tamil nadu|telangana|rajasthan|goa|uttar pradesh|india|france/i.test(part)) {
        return false;
      }
      if (cityLower && part.toLowerCase() === cityLower) {
        return false;
      }
      return true;
    });
    if (filtered.length >= 1) {
      return filtered[filtered.length - 1];
    }
    return parts[parts.length - 2];
  }
  return parts[0];
}

function inferSubCategoryFromPlace(place: IPlace): string {
  const lowerTags = place.tags.map((t) => t.toLowerCase());
  const lowerName = place.name.toLowerCase();
  if (place.category === 'FOOD') {
    if (lowerTags.includes('coffee_shop') || lowerName.includes('coffee') || lowerName.includes('cafe')) return 'coffee_shop';
    if (lowerTags.includes('bakery') || lowerName.includes('bakery')) return 'bakery';
    if (lowerTags.includes('street_food')) return 'street_food';
    return 'restaurant';
  }
  if (place.category === 'CULTURE') {
    if (lowerName.includes('museum')) return 'museum';
    if (lowerName.includes('ghat') || lowerName.includes('temple') || lowerName.includes('palace')) return 'monument';
    return 'culture_site';
  }
  if (place.category === 'SCENIC') return 'park';
  if (place.category === 'ARTISAN') return 'artisan_workshop';
  if (lowerName.includes('hotel')) return 'hotel';
  return 'activity_venue';
}

const GENERIC_VENUE_STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'of',
  'and',
  'at',
  'in',
  'on',
  'for',
  'near'
]);

const PROTECTED_IDENTITY_QUALIFIERS = new Set([
  'cafe',
  'bakery',
  'patisserie',
  'restaurant',
  'bistro',
  'diner',
  'lounge',
  'bar',
  'pub',
  'express',
  'kiosk',
  'outlet',
  'terminal',
  'branch',
  'roastery',
  'deli',
  'canteen',
  'kitchen',
  'bookstore',
  'bookshop',
  'gallery',
  'museum'
]);

const ASYMMETRIC_OUTLET_QUALIFIERS = new Set([
  'cafe',
  'bakery',
  'patisserie',
  'restaurant',
  'bistro',
  'diner',
  'lounge',
  'bar',
  'pub',
  'express',
  'kiosk',
  'outlet',
  'terminal',
  'roastery',
  'deli',
  'canteen',
  'bookstore',
  'bookshop',
  'gallery'
]);

const BRANCH_UNIT_REGEX =
  /\b(terminal|gate|road|rd|sector|block|phase|floor|level|wing|annex|branch|outlet|kiosk|unit|counter|stall|shop|bay|platform|concourse|campus|building|bldg|tower)\s*(?:no\.?|number|#)?\s*([a-z0-9]{1,6})\b/gi;
const NAMED_SECTION_REGEX =
  /\b(north|south|east|west|main|central|old|new|ground|upper|lower|arrival|arrivals|departure|departures|domestic|international|food)\s+(wing|terminal|gate|outlet|branch|campus|concourse|plaza|court|level|floor|atrium)\b/gi;
const DISTINCT_BRANCH_LABELS = new Set([
  'airport', 'station', 'mall', 'express', 'flagship', 'kiosk', 'rooftop', 'lounge', 'outlet', 'terminal', 'campus',
  'north', 'south', 'east', 'west', 'central', 'downtown', 'old', 'new', 'banjara',
  'jubilee', 'madhapur', 'hitech', 'anna', 'mylapore', 'egmore', 'charminar', 'indiranagar'
]);

function normalizeSubCategoryForDedup(subCategory?: string): string {
  const s = (subCategory ?? '').toLowerCase().trim();
  if (!s) return '';
  if (s === 'restaurant' || s.endsWith('_restaurant') || s === 'eatery' || s === 'dining') {
    return 'restaurant';
  }
  if (s === 'cafe' || s === 'coffee_shop' || s === 'roastery') {
    return 'coffee_shop';
  }
  return s;
}

function extractUnitMarkers(text: string): Map<string, string> {
  const markers = new Map<string, string>();
  let match: RegExpExecArray | null;
  const rx = new RegExp(BRANCH_UNIT_REGEX.source, 'gi');
  while ((match = rx.exec(text)) !== null) {
    const unit = match[1]!.toLowerCase().replace(/^rd$/, 'road').replace(/^bldg$/, 'building');
    const val = match[2]!.toLowerCase();
    markers.set(unit, val);
  }
  const rxSection = new RegExp(NAMED_SECTION_REGEX.source, 'gi');
  while ((match = rxSection.exec(text)) !== null) {
    const secType = match[2]!.toLowerCase();
    const secVal = match[1]!.toLowerCase().replace(/s$/, '');
    if (!markers.has(secType)) {
      markers.set(secType, secVal);
    }
  }
  return markers;
}

function extractParenAndDashSegments(name: string): string[] {
  const segments: string[] = [];
  const paren = name.match(/\(([^)]+)\)/)?.[1];
  if (paren) segments.push(paren.toLowerCase().trim());
  const dash = name.split(/\s+[-|@]\s+/)[1];
  if (dash) segments.push(dash.toLowerCase().replace(/\bbranch\b/g, '').trim());
  return segments.filter(Boolean);
}

function haveConflictingBranchQualifiers(a: DiscoveredPlaceCandidate, b: DiscoveredPlaceCandidate): boolean {
  // 1. Conflicting business identity / outlet format qualifiers in names (Cafe vs Bakery, Coffee vs Coffee Express, Outlet vs Kiosk)
  const rawWordsA = new Set(
    a.name
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
  );
  const rawWordsB = new Set(
    b.name
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
  );

  const qualsA = Array.from(rawWordsA).filter((w) => PROTECTED_IDENTITY_QUALIFIERS.has(w));
  const qualsB = Array.from(rawWordsB).filter((w) => PROTECTED_IDENTITY_QUALIFIERS.has(w));
  const asymA = qualsA.filter((w) => ASYMMETRIC_OUTLET_QUALIFIERS.has(w) && !rawWordsB.has(w));
  const asymB = qualsB.filter((w) => ASYMMETRIC_OUTLET_QUALIFIERS.has(w) && !rawWordsA.has(w));
  if (asymA.length > 0 || asymB.length > 0) {
    return true;
  }

  // Asymmetric 'branch' word is only permitted when both records share a matching locality qualifier (e.g. "Anna Salai")
  const hasBranchA = rawWordsA.has('branch');
  const hasBranchB = rawWordsB.has('branch');
  if (hasBranchA !== hasBranchB) {
    const segA = extractParenAndDashSegments(a.name);
    const segB = extractParenAndDashSegments(b.name);
    const sharedBranchSeg =
      segA.length > 0 &&
      segB.length > 0 &&
      segA.some((sa) => segB.some((sb) => sa === sb || sa.includes(sb) || sb.includes(sa)));
    if (!sharedBranchSeg) {
      return true;
    }
  }

  // 2. Conflicting explicit subCategory (e.g. coffee_shop vs bakery, restaurant vs lounge)
  const subA = normalizeSubCategoryForDedup(a.subCategory);
  const subB = normalizeSubCategoryForDedup(b.subCategory);
  const genericSubs = new Set(['food', 'culture', 'culture_site', 'artisan', 'scenic', 'activity', 'activity_venue', '']);
  if (!genericSubs.has(subA) && !genericSubs.has(subB) && subA !== subB) {
    return true;
  }

  // 3. Different numbered/lettered branch units or sections in name or address (e.g. Terminal 1 vs 2, Gate A vs B, Floor 1 vs 2)
  const unitsA = extractUnitMarkers(`${a.name} ${a.address}`);
  const unitsB = extractUnitMarkers(`${b.name} ${b.address}`);
  for (const [unit, valA] of unitsA.entries()) {
    const valB = unitsB.get(unit);
    if (valB && valB !== valA) {
      return true;
    }
  }
  if ((unitsA.has('unit') || unitsA.has('stall') || unitsA.has('shop') || unitsA.has('outlet') || unitsA.has('gate')) && unitsA.size !== unitsB.size) {
    return true;
  }

  // 4. Different explicit non-overlapping sub-localities (ignoring city-level strings or when mentioned in peer address/name)
  if (a.locality && b.locality) {
    const locA = a.locality.toLowerCase().trim();
    const locB = b.locality.toLowerCase().trim();
    const cityA = a.city.toLowerCase().trim();
    const cityB = b.city.toLowerCase().trim();
    const isCityLevel = locA === cityA || locA === cityB || locB === cityA || locB === cityB;
    const textA = `${a.name} ${a.address}`.toLowerCase();
    const textB = `${b.name} ${b.address}`.toLowerCase();
    const mentionedInPeer = textA.includes(locB) || textB.includes(locA);
    if (!isCityLevel && !mentionedInPeer && locA !== locB && !locA.includes(locB) && !locB.includes(locA)) {
      return true;
    }
  }

  // 5. Conflicting branch suffix descriptors after "-" / "(" / "@":
  // Only treat as conflict if both specify conflicting branch qualifiers OR one names a branch label absent from peer's full name/address/locality
  const extractQualifiers = (name: string): string[] => {
    const paren = name.match(/\(([^)]+)\)/)?.[1] ?? '';
    const dash = name.split(/\s+[-|@]\s+/)[1] ?? '';
    return `${paren} ${dash}`
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => DISTINCT_BRANCH_LABELS.has(t));
  };

  const qualA = extractQualifiers(a.name);
  const qualB = extractQualifiers(b.name);
  if (qualA.length > 0 && qualB.length > 0) {
    const setB = new Set(qualB);
    const shared = qualA.some((q) => setB.has(q));
    if (!shared) {
      return true;
    }
  } else if (qualA.length > 0) {
    const peerBlobB = `${b.name} ${b.locality ?? ''} ${b.address}`.toLowerCase();
    if (qualA.some((q) => !peerBlobB.includes(q))) {
      return true;
    }
  } else if (qualB.length > 0) {
    const peerBlobA = `${a.name} ${a.locality ?? ''} ${a.address}`.toLowerCase();
    if (qualB.some((q) => !peerBlobA.includes(q))) {
      return true;
    }
  }

  return false;
}

function normalizeVenueNameTokens(cand: DiscoveredPlaceCandidate, sharedLocalityTokens: Set<string> = new Set()): string[] {
  const withoutParensOrDashBranch = cand.name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+[-|@]\s+.*$/g, (suffix) => (/\bbranch\b/i.test(suffix) ? ' ' : suffix));
  let cleaned = withoutParensOrDashBranch.replace(/[^a-z0-9\s]/g, ' ').trim();
  // Allow optional "Hotel" diner prefix stripping strictly for South Indian restaurant listings (preserving Hotel identity on all other categories/subcategories)
  if (cand.category === 'FOOD' && normalizeSubCategoryForDedup(cand.subCategory) === 'restaurant') {
    cleaned = cleaned.replace(/^hotel\s+/i, '');
  }
  const rawTokens = cleaned.split(/\s+/).filter((t) => t.length >= 2);
  const distinctive = rawTokens.filter((t) => !GENERIC_VENUE_STOPWORDS.has(t) && !sharedLocalityTokens.has(t));
  return distinctive.length > 0 ? distinctive : rawTokens;
}

export function areLikelyPhysicalDuplicates(a: DiscoveredPlaceCandidate, b: DiscoveredPlaceCandidate): boolean {
  if (a.placeId === b.placeId) return true;
  if (a.destinationId !== b.destinationId) return false;
  if (a.category !== b.category) return false;

  const dist = computeHaversineMeters(a.coordinates, b.coordinates);
  if (dist > 60) return false;

  if (haveConflictingBranchQualifiers(a, b)) return false;

  // Exclude shared street/sub-locality tokens (e.g. "Anna Salai") present across both records' metadata/parentheticals so parenthesized vs inline street suffix matches fairly
  const sharedLocalityTokens = new Set<string>();
  const locBlobA = `${a.locality ?? ''} ${a.address} ${extractParenAndDashSegments(a.name).join(' ')}`.toLowerCase();
  const locBlobB = `${b.locality ?? ''} ${b.address} ${extractParenAndDashSegments(b.name).join(' ')}`.toLowerCase();
  for (const seg of [...extractParenAndDashSegments(a.name), ...extractParenAndDashSegments(b.name), a.locality ?? '', b.locality ?? '']) {
    const words = seg.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 3);
    for (const w of words) {
      if (locBlobA.includes(w) && locBlobB.includes(w) && !PROTECTED_IDENTITY_QUALIFIERS.has(w)) {
        sharedLocalityTokens.add(w);
      }
    }
  }

  const tokensA = normalizeVenueNameTokens(a, sharedLocalityTokens);
  const tokensB = normalizeVenueNameTokens(b, sharedLocalityTokens);
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const coreA = tokensA.join(' ');
  const coreB = tokensB.join(' ');
  if (coreA === coreB) return true;

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  const intersection = Array.from(setA).filter((t) => setB.has(t));
  const unionSize = new Set([...tokensA, ...tokensB]).size;
  const jaccard = intersection.length / Math.max(1, unionSize);

  const hasDistinctiveMatch = intersection.length >= 2 || (intersection.length === 1 && intersection[0]!.length >= 5 && jaccard >= 0.75);
  return jaccard >= 0.75 && hasDistinctiveMatch;
}

function scoreCandidateCompleteness(c: DiscoveredPlaceCandidate): number {
  let score = (VERIFIED_TIER_RANK[c.verifiedBy] ?? 0) * 10;
  if (!c.isStale) score += 8;
  if (c.sourceType === 'LIVE_API' || c.sourceType === 'GOVERNMENT_FEED') score += 5;
  if (c.sourceType === 'DATABASE_CACHE') score += 3;
  if (c.priceStatus === 'CONFIRMED' || c.priceStatus === 'ESTIMATED') score += 2;
  if (c.openingHours && c.openingHours.hoursStatus !== 'UNKNOWN' && c.openingHours.hoursStatus !== 'UNAVAILABLE') score += 2;
  score += Math.min(3, (c.dietaryCompatibility.length + c.accessibilityFeatures.length) * 0.5);
  if (c.rating !== undefined) score += 1;
  return score;
}

function compareDuplicateWinnerPriority(a: DiscoveredPlaceCandidate, b: DiscoveredPlaceCandidate): number {
  const scoreDiff = scoreCandidateCompleteness(b) - scoreCandidateCompleteness(a);
  if (Math.abs(scoreDiff) > 1e-9) return scoreDiff;
  const tierDiff = (VERIFIED_TIER_RANK[b.verifiedBy] ?? 0) - (VERIFIED_TIER_RANK[a.verifiedBy] ?? 0);
  if (tierDiff !== 0) return tierDiff;
  const idCmp = a.placeId.localeCompare(b.placeId);
  if (idCmp !== 0) return idCmp;
  return a.name.localeCompare(b.name);
}

const ACC_CONFLICT_NEGATIVE_TAGS = new Set([
  'NOT_WHEELCHAIR_ACCESSIBLE',
  'STEPS_ONLY',
  'NO_RAMP',
  'INACCESSIBLE',
  'UNVERIFIED_ACCESSIBILITY'
]);

const POSITIVE_ACC_TAGS = new Set(['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS', 'ELEVATOR_ACCESS']);

function mergeDuplicateVenueRecords(
  winner: DiscoveredPlaceCandidate,
  loser: DiscoveredPlaceCandidate
): DiscoveredPlaceCandidate {
  const merged: DiscoveredPlaceCandidate = {
    ...winner,
    dietaryCompatibility: [...winner.dietaryCompatibility],
    accessibilityFeatures: [...winner.accessibilityFeatures],
    cuisineTypes: Array.from(new Set([...winner.cuisineTypes, ...loser.cuisineTypes])).sort(),
    craftTypes: Array.from(new Set([...winner.craftTypes, ...loser.craftTypes])).sort(),
    tags: Array.from(new Set([...winner.tags, ...loser.tags])).sort(),
    attributeConflicts: [...(winner.attributeConflicts ?? [])],
    supplementalNotes: [...(winner.supplementalNotes ?? [])],
    attributeProvenance: { ...(winner.attributeProvenance ?? {}) }
  };

  const wTier = VERIFIED_TIER_RANK[merged.verifiedBy] ?? 0;
  const lTier = VERIFIED_TIER_RANK[loser.verifiedBy] ?? 0;
  // Institutional/curated verification only: lower-trust COMMUNITY_VERIFIED (1) or OSM_GROUNDED (2) must NOT elevate claims into higher-trust records (3 or 4).
  const canSupplementHigherTier = !loser.isStale && (lTier >= wTier || lTier >= 3);
  const canSupplementEqualOrInstitutional = !loser.isStale && lTier >= wTier;

  // 1. Rating reconciliation: supplement only from eligible verified duplicate; preserve conflicts as unresolved when equal authority
  if (merged.rating === undefined && loser.rating !== undefined && canSupplementHigherTier) {
    merged.rating = loser.rating;
    merged.reviewCount = merged.reviewCount ?? loser.reviewCount;
    merged.attributeProvenance!['rating'] = {
      sourceType: loser.sourceType,
      verifiedBy: loser.verifiedBy,
      sourcePlaceId: loser.placeId
    };
    merged.supplementalNotes!.push(
      `Rating ${loser.rating} supplemented from ${loser.verifiedBy} duplicate (${loser.placeId}, sourceType=${loser.sourceType}).`
    );
  } else if (
    merged.rating !== undefined &&
    loser.rating !== undefined &&
    Math.abs(merged.rating - loser.rating) >= 0.5
  ) {
    merged.attributeConflicts!.push(
      `Conflicting ratings across duplicate records: ${merged.rating} (${merged.verifiedBy}) vs ${loser.rating} (${loser.verifiedBy}).`
    );
    if (lTier === wTier) {
      merged.rating = undefined;
    }
  }

  // 2. Accessibility reconciliation: NEVER let lower-trust COMMUNITY_VERIFIED/OSM promote accessibility claims onto higher-trust GOVERNMENT_TOURISM/CURATED_PARTNER records
  const winAccUpper = new Set(merged.accessibilityFeatures.map((a) => a.toUpperCase()));
  const loseAccUpper = new Set(loser.accessibilityFeatures.map((a) => a.toUpperCase()));
  const winTagsUpper = new Set(merged.tags.map((t) => t.toUpperCase()));
  const loseTagsUpper = new Set(loser.tags.map((t) => t.toUpperCase()));

  const winHasPosAcc = Array.from(winAccUpper).some((a) => POSITIVE_ACC_TAGS.has(a));
  const loseHasPosAcc = Array.from(loseAccUpper).some((a) => POSITIVE_ACC_TAGS.has(a));
  const winHasNegAcc =
    Array.from(winAccUpper).some((a) => ACC_CONFLICT_NEGATIVE_TAGS.has(a)) ||
    Array.from(winTagsUpper).some((t) => ACC_CONFLICT_NEGATIVE_TAGS.has(t));
  const loseHasNegAcc =
    Array.from(loseAccUpper).some((a) => ACC_CONFLICT_NEGATIVE_TAGS.has(a)) ||
    Array.from(loseTagsUpper).some((t) => ACC_CONFLICT_NEGATIVE_TAGS.has(t));

  if ((winHasPosAcc && loseHasNegAcc) || (loseHasPosAcc && winHasNegAcc)) {
    merged.accessibilityFeatures = merged.accessibilityFeatures.filter(
      (a) => !POSITIVE_ACC_TAGS.has(a.toUpperCase())
    );
    merged.attributeConflicts!.push(
      `Conflicting wheelchair accessibility claims across sources (${merged.placeId} vs ${loser.placeId}); wheelchair access left unconfirmed.`
    );
  } else if (loseHasPosAcc && !winHasNegAcc) {
    if (canSupplementHigherTier) {
      const addedAcc: string[] = [];
      for (const feat of loser.accessibilityFeatures) {
        if (!winAccUpper.has(feat.toUpperCase())) {
          merged.accessibilityFeatures.push(feat);
          winAccUpper.add(feat.toUpperCase());
          addedAcc.push(feat);
        }
      }
      if (addedAcc.length > 0) {
        merged.attributeProvenance!['accessibilityFeatures'] = {
          sourceType: loser.sourceType,
          verifiedBy: loser.verifiedBy,
          sourcePlaceId: loser.placeId
        };
        merged.supplementalNotes!.push(
          `Accessibility features [${addedAcc.join(', ')}] attributed to ${loser.verifiedBy} record (${loser.placeId}), not ${merged.verifiedBy}-certified.`
        );
      }
    } else if (loser.accessibilityFeatures.some((f) => !winAccUpper.has(f.toUpperCase()))) {
      merged.supplementalNotes!.push(
        `Lower-trust ${loser.verifiedBy} accessibility claim (${loser.placeId}: [${loser.accessibilityFeatures.join(', ')}]) not promoted without higher-trust verification.`
      );
    }
  }

  // 3. Dietary reconciliation: preserve conflicts cleanly; supplement only from equal/institutional verified records
  const winDietUpper = new Set(merged.dietaryCompatibility.map((d) => normalizeDietaryToken(d)));
  const dietExplicitConflict =
    (winTagsUpper.has('PURE_VEG_ONLY') && loseTagsUpper.has('NON_VEG_ONLY')) ||
    (loseTagsUpper.has('PURE_VEG_ONLY') && winTagsUpper.has('NON_VEG_ONLY'));

  if (dietExplicitConflict) {
    merged.attributeConflicts!.push(
      `Conflicting dietary claims between duplicate sources (${merged.placeId} vs ${loser.placeId}).`
    );
  } else if (loser.dietaryCompatibility.length > 0 && canSupplementHigherTier) {
    const addedDiet: string[] = [];
    for (const d of loser.dietaryCompatibility) {
      const norm = normalizeDietaryToken(d);
      if (!winDietUpper.has(norm)) {
        merged.dietaryCompatibility.push(d);
        winDietUpper.add(norm);
        addedDiet.push(d);
      }
    }
    if (addedDiet.length > 0) {
      merged.attributeProvenance!['dietaryCompatibility'] = {
        sourceType: loser.sourceType,
        verifiedBy: loser.verifiedBy,
        sourcePlaceId: loser.placeId
      };
      merged.supplementalNotes!.push(
        `Dietary metadata [${addedDiet.join(', ')}] supplemented from ${loser.verifiedBy} record (${loser.placeId}).`
      );
    }
  }

  // 4. Family suitability reconciliation & conflict detection
  if (
    typeof merged.familyFriendly === 'boolean' &&
    typeof loser.familyFriendly === 'boolean' &&
    merged.familyFriendly !== loser.familyFriendly
  ) {
    merged.familyFriendly = undefined;
    merged.attributeConflicts!.push(
      `Conflicting family suitability across sources (${merged.placeId} vs ${loser.placeId}); left unconfirmed.`
    );
  } else if (merged.familyFriendly === undefined && typeof loser.familyFriendly === 'boolean' && canSupplementHigherTier) {
    merged.familyFriendly = loser.familyFriendly;
    merged.attributeProvenance!['familyFriendly'] = {
      sourceType: loser.sourceType,
      verifiedBy: loser.verifiedBy,
      sourcePlaceId: loser.placeId
    };
    merged.supplementalNotes!.push(
      `Family suitability (${String(loser.familyFriendly)}) supplemented from ${loser.verifiedBy} (${loser.placeId}).`
    );
  }

  // 5. Opening hours & Price: upgrade UNKNOWN/UNAVAILABLE only from non-stale equal/institutional sources; preserve conflicts
  const winHoursUnk = !merged.openingHours || merged.openingHours.hoursStatus === 'UNKNOWN' || merged.openingHours.hoursStatus === 'UNAVAILABLE';
  const loseHoursKnown = loser.openingHours && loser.openingHours.hoursStatus !== 'UNKNOWN' && loser.openingHours.hoursStatus !== 'UNAVAILABLE' && !loser.isStale;
  if (winHoursUnk && loseHoursKnown && canSupplementHigherTier) {
    merged.openingHours = { ...loser.openingHours! };
    merged.attributeProvenance!['openingHours'] = {
      sourceType: loser.sourceType,
      verifiedBy: loser.verifiedBy,
      sourcePlaceId: loser.placeId
    };
    merged.supplementalNotes!.push(
      `Opening hours supplemented from ${loser.verifiedBy} record (${loser.placeId}).`
    );
  } else if (winHoursUnk && loseHoursKnown && !canSupplementEqualOrInstitutional) {
    merged.supplementalNotes!.push(
      `Unverified ${loser.verifiedBy} opening hours from (${loser.placeId}) not promoted to verified status.`
    );
  }

  const winPriceUnk = merged.priceStatus === 'UNKNOWN' || merged.priceStatus === 'UNAVAILABLE' || !merged.priceBand;
  const losePriceKnown = (loser.priceStatus === 'CONFIRMED' || loser.priceStatus === 'ESTIMATED') && Boolean(loser.priceBand) && !loser.isStale;
  if (winPriceUnk && losePriceKnown && canSupplementHigherTier) {
    merged.priceBand = loser.priceBand;
    merged.priceStatus = loser.priceStatus;
    merged.attributeProvenance!['priceBand'] = {
      sourceType: loser.sourceType,
      verifiedBy: loser.verifiedBy,
      sourcePlaceId: loser.placeId
    };
    merged.supplementalNotes!.push(
      `Price band (${loser.priceBand}) supplemented from ${loser.verifiedBy} record (${loser.placeId}).`
    );
  } else if (
    !winPriceUnk &&
    losePriceKnown &&
    merged.priceBand &&
    loser.priceBand &&
    merged.priceBand !== loser.priceBand
  ) {
    merged.attributeConflicts!.push(
      `Conflicting price bands across duplicates: ${merged.priceBand} (${merged.verifiedBy}) vs ${loser.priceBand} (${loser.verifiedBy}).`
    );
  }

  return merged;
}

/**
 * Deduplicates physical venues across provider & repository sources conservatively and deterministically (F-DISC-06, F-NEW-5, F-3RD-04):
 * input ordering never changes the canonical winner or merged attributes, and lower-trust sources never elevate unverified accessibility claims.
 */
export function deduplicatePhysicalVenues(candidates: DiscoveredPlaceCandidate[]): {
  deduplicated: DiscoveredPlaceCandidate[];
  consolidations: string[];
} {
  const clusters: DiscoveredPlaceCandidate[][] = [];

  for (const cand of candidates) {
    const clusterIdx = clusters.findIndex((group) =>
      group.some((member) => areLikelyPhysicalDuplicates(member, cand))
    );
    if (clusterIdx === -1) {
      clusters.push([cand]);
    } else {
      clusters[clusterIdx]!.push(cand);
    }
  }

  const unique: DiscoveredPlaceCandidate[] = [];
  const consolidations: string[] = [];

  for (const group of clusters) {
    if (group.length === 1) {
      unique.push(group[0]!);
      continue;
    }

    // Sort cluster strictly deterministically (completeness -> trust tier -> placeId -> name) so input permutation yields identical winner & merge order
    const sorted = [...group].sort(compareDuplicateWinnerPriority);
    let currentMerged = sorted[0]!;
    for (let i = 1; i < sorted.length; i++) {
      const loser = sorted[i]!;
      currentMerged = mergeDuplicateVenueRecords(currentMerged, loser);
      if (loser.placeId !== currentMerged.placeId) {
        consolidations.push(
          `Consolidated duplicate physical venue '${loser.name}' (${loser.placeId}) into canonical '${currentMerged.name}' (${currentMerged.placeId}, provenance: ${currentMerged.sourceType}/${currentMerged.verifiedBy}).`
        );
      }
    }
    unique.push(currentMerged);
  }

  return { deduplicated: unique, consolidations };
}

const NON_DESTINATION_TARGET_WORDS = new Set([
  'eat', 'visit', 'explore', 'see', 'do', 'find', 'go', 'stay', 'try', 'get', 'spend',
  'walk', 'meet', 'rest', 'enjoy', 'dine', 'shop', 'relax', 'travel', 'places', 'spots',
  'restaurants', 'cafes', 'museums', 'parks', 'work', 'study', 'lunch', 'dinner', 'breakfast',
  'me', 'my', 'us', 'our', 'here', 'there'
]);

function isValidLonLatCoordinates(coords: unknown): coords is [number, number] {
  return (
    Array.isArray(coords) &&
    coords.length === 2 &&
    typeof coords[0] === 'number' &&
    typeof coords[1] === 'number' &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1]) &&
    coords[0] >= -180 &&
    coords[0] <= 180 &&
    coords[1] >= -90 &&
    coords[1] <= 90
  );
}

/**
 * Resolves destination while carefully isolating origin mentions ("from Hyderabad to Atlantis"),
 * validating explicit destinationId values against repository/catalog records, and refusing to guess a known destination
 * when an unsupported/invalid destinationId is provided (F-DISC-08, F-3RD-02).
 */
export function resolveDestinationTarget(
  request: AgentRequest,
  trip: ITrip | null,
  destinationsCatalog: IDestination[]
): {
  resolved: boolean;
  destinationId: string;
  destinationName: string;
  coordinates: [number, number];
  localityFocus?: string;
  requestedDestinationRaw?: string;
  originMentionedRaw?: string;
} {
  const rawMetaDestId = request.metadata?.destinationId;
  const rawCtxDestId = request.relevantTripContext?.destination?.destinationId;
  const metaDestId = typeof rawMetaDestId === 'string' ? rawMetaDestId.trim() : undefined;
  const ctxDest = request.relevantTripContext?.destination;
  const ctxDestId = typeof rawCtxDestId === 'string' ? rawCtxDestId.trim() : undefined;
  const tripDestId = trip?.destination?.destinationId?.trim();

  const msgLower = request.userMessage.toLowerCase();
  const explicitLocality =
    typeof request.metadata?.locality === 'string' ? request.metadata.locality.trim() : undefined;

  // Reject explicitly provided blank destinationId strings (e.g. destinationId: "" or "   ")
  if (
    (typeof rawMetaDestId === 'string' && metaDestId === '') ||
    (typeof rawCtxDestId === 'string' && ctxDestId === '')
  ) {
    return {
      resolved: false,
      destinationId: 'dst_unresolved',
      destinationName: '',
      coordinates: [0, 0],
      requestedDestinationRaw: ctxDest?.name || '(empty destinationId)'
    };
  }

  // 1. Direct ID lookup (metadata > tripContext > persisted trip)
  const targetDestId = metaDestId || ctxDestId || tripDestId;
  const validMetaCoords = isValidLonLatCoordinates(request.metadata?.nearCoordinates)
    ? (request.metadata!.nearCoordinates as [number, number])
    : undefined;
  const validCtxCoords = isValidLonLatCoordinates(ctxDest?.coordinates) ? ctxDest!.coordinates : undefined;

  if (targetDestId) {
    const dbDest = destinationsCatalog.find((d) => d.destinationId === targetDestId);
    const knownDest = KNOWN_CITY_ANCHORS.find((k) => k.destinationId === targetDestId);
    if (dbDest || knownDest) {
      const detectedLocality = explicitLocality ?? detectLocalityInMessage(msgLower, knownDest);
      const localityCoords =
        detectedLocality && knownDest?.localityCenters[detectedLocality.toLowerCase()]
          ? knownDest.localityCenters[detectedLocality.toLowerCase()]
          : undefined;
      const coords: [number, number] =
        validMetaCoords ??
        validCtxCoords ??
        localityCoords ??
        trip?.destination?.coordinates ??
        dbDest?.coordinates ??
        knownDest!.coordinates;

      return {
        resolved: true,
        destinationId: targetDestId,
        destinationName: dbDest?.name ?? knownDest?.name ?? ctxDest?.name ?? targetDestId,
        coordinates: coords,
        localityFocus: detectedLocality
      };
    }

    if (validMetaCoords || validCtxCoords) {
      return {
        resolved: true,
        destinationId: targetDestId,
        destinationName: ctxDest?.name ?? targetDestId,
        coordinates: (validMetaCoords ?? validCtxCoords)!,
        localityFocus: explicitLocality
      };
    }

    // Explicit unknown/invalid destinationId with no coordinates must fail resolution rather than silently falling back to message text
    return {
      resolved: false,
      destinationId: 'dst_unresolved',
      destinationName: '',
      coordinates: [0, 0],
      requestedDestinationRaw: ctxDest?.name || targetDestId
    };
  }

  // 2. Mask explicit origin phrases BEFORE scanning NL for destination cities (F-DISC-08)
  let originMentionedRaw: string | undefined;
  const originPattern =
    /\b(?:from|leaving|departing(?:\s+from)?|out\s+of|origin(?:\s+(?:is|in))?|live\s+in|currently\s+in|based\s+in)\s+([a-z][a-z\s-]{1,35}?)(?=\s*(?:to\b|heading\b|visiting\b|towards\b|bound\b|[,;.]|\bfind\b|\bsuggest\b|\brecommend\b|$))/gi;
  const sanitizedMsgLower = msgLower.replace(originPattern, (_full, captured) => {
    originMentionedRaw = String(captured).trim();
    return ' ';
  });

  // Extract explicit destination phrase ("to <City>", "visiting <City>", "in <City/Country>", "near <Locality>") if provided
  let explicitDestPhrase: string | undefined;
  const destPhraseMatch = sanitizedMsgLower.match(
    /\b(?:in|at|near|around|to|into|visiting|heading\s+to|bound\s+for|exploring|discovering|within|across|throughout)\s+([a-z][a-z\s-]{1,30}?)(?=\s*(?:[,;.]|\bfor\b|\bwith\b|\bwithin\b|\bfind\b|\bsuggest\b|\bon\b|\bat\b|$))/i
  );
  if (destPhraseMatch && destPhraseMatch[1]) {
    const candidatePhrase = destPhraseMatch[1].trim();
    const firstWord = candidatePhrase.split(/\s+/)[0] ?? '';
    if (!NON_DESTINATION_TARGET_WORDS.has(firstWord)) {
      explicitDestPhrase = candidatePhrase;
    }
  }

  const combinedSearchText = [
    sanitizedMsgLower,
    explicitDestPhrase ?? '',
    ctxDest?.name?.toLowerCase() ?? '',
    trip?.destination?.name?.toLowerCase() ?? ''
  ].join(' ');

  for (const anchor of KNOWN_CITY_ANCHORS) {
    for (const alias of anchor.aliases) {
      const aliasRegex = new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (aliasRegex.test(combinedSearchText)) {
        const localityMatch = explicitLocality ?? detectLocalityInMessage(sanitizedMsgLower, anchor);
        const localityCoords =
          localityMatch && anchor.localityCenters[localityMatch.toLowerCase()]
            ? anchor.localityCenters[localityMatch.toLowerCase()]
            : undefined;

        return {
          resolved: true,
          destinationId: anchor.destinationId,
          destinationName: anchor.name,
          coordinates:
            validMetaCoords ??
            validCtxCoords ??
            localityCoords ??
            anchor.coordinates,
          localityFocus: localityMatch,
          originMentionedRaw
        };
      }
    }
  }

  // 3. Match dynamic entries from destinationRepository
  for (const dbDest of destinationsCatalog) {
    const nameRegex = new RegExp(`\\b${dbDest.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (nameRegex.test(combinedSearchText)) {
      return {
        resolved: true,
        destinationId: dbDest.destinationId,
        destinationName: dbDest.name,
        coordinates:
          validMetaCoords ??
          validCtxCoords ??
          dbDest.coordinates,
        localityFocus: explicitLocality,
        originMentionedRaw
      };
    }
  }

  // 4. Coordinates without destination name allow bounded geographic discovery
  if (validMetaCoords) {
    return {
      resolved: true,
      destinationId: 'dst_custom_geo',
      destinationName: ctxDest?.name ?? 'Custom Location',
      coordinates: validMetaCoords,
      localityFocus: explicitLocality
    };
  }

  // 5. Dynamic resolution for explicitly requested destinations (e.g. countries or cities outside static anchors)
  const rawTargetName = explicitDestPhrase || ctxDest?.name;
  if (rawTargetName && rawTargetName.trim().length >= 2) {
    const trimmed = rawTargetName.trim();
    const firstWord = trimmed.split(/\s+/)[0]?.toLowerCase() ?? '';
    if (!NON_DESTINATION_TARGET_WORDS.has(firstWord)) {
      const canonicalId = `dst_${trimmed.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      const capitalizedName = trimmed
        .split(/\s+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
      return {
        resolved: true,
        destinationId: canonicalId,
        destinationName: capitalizedName,
        coordinates: validMetaCoords ?? validCtxCoords ?? [0, 0],
        localityFocus: explicitLocality,
        originMentionedRaw
      };
    }
  }

  return {
    resolved: false,
    destinationId: 'dst_unresolved',
    destinationName: '',
    coordinates: [0, 0],
    requestedDestinationRaw: explicitDestPhrase ?? (ctxDest?.name || undefined),
    originMentionedRaw
  };
}

/**
 * Evaluates whether candidate destination matches expected destination,
 * allowing country-to-city, city-to-country, and regional matching
 * (e.g. dst_japan matches dst_tokyo_jp, dst_kyoto_jp, dst_shibuya_jp).
 */
export function isDestinationMatch(expectedDestId: string, candDestId: string): boolean {
  if (!expectedDestId || !candDestId) return false;
  if (expectedDestId === 'dst_custom_geo' || candDestId === 'dst_custom_geo') return true;
  if (expectedDestId === 'dst_live' || candDestId === 'dst_live') return true;
  if (expectedDestId === candDestId) return true;

  const expLower = expectedDestId.toLowerCase();
  const candLower = candDestId.toLowerCase();
  if (expLower === candLower) return true;

  // Japan region hierarchy (country <-> city/neighborhood matching)
  const japanIds = new Set(['dst_japan', 'dst_tokyo_jp', 'dst_kyoto_jp', 'dst_shibuya_jp', 'dst_osaka_jp']);
  if ((expLower === 'dst_japan' && japanIds.has(candLower)) || (candLower === 'dst_japan' && japanIds.has(expLower))) {
    return true;
  }
  // Sub-locality matching within Tokyo
  const tokyoIds = new Set(['dst_tokyo_jp', 'dst_shibuya_jp']);
  if (tokyoIds.has(expLower) && tokyoIds.has(candLower)) {
    return true;
  }

  // India region hierarchy (country <-> city matching)
  const indiaIds = new Set([
    'dst_india',
    'dst_hyderabad_in',
    'dst_chennai_in',
    'dst_goa_in',
    'dst_jaipur_in',
    'dst_varanasi_in',
    'dst_delhi_in',
    'dst_mumbai_in',
    'dst_bengaluru_in'
  ]);
  if ((expLower === 'dst_india' && indiaIds.has(candLower)) || (candLower === 'dst_india' && indiaIds.has(expLower))) {
    return true;
  }

  // France hierarchy
  const franceIds = new Set(['dst_france', 'dst_paris_fr']);
  if ((expLower === 'dst_france' && franceIds.has(candLower)) || (candLower === 'dst_france' && franceIds.has(expLower))) {
    return true;
  }

  // UK hierarchy
  const ukIds = new Set(['dst_uk', 'dst_united_kingdom', 'dst_london_uk']);
  if (
    ((expLower === 'dst_uk' || expLower === 'dst_united_kingdom') && ukIds.has(candLower)) ||
    ((candLower === 'dst_uk' || candLower === 'dst_united_kingdom') && ukIds.has(expLower))
  ) {
    return true;
  }

  return false;
}

/**
 * Centrally enforces strict destination isolation across ALL providers and repositories (F-3RD-02).
 * Rejects candidates with missing, ambiguous, or mismatched destinationId regardless of coordinates or text cues.
 */
export function filterCandidatesByDestination(
  candidates: DiscoveredPlaceCandidate[],
  expectedDestinationId: string
): {
  matched: DiscoveredPlaceCandidate[];
  excludedReasons: string[];
  excludedCount: number;
} {
  const matched: DiscoveredPlaceCandidate[] = [];
  const excludedReasons: string[] = [];

  if (!expectedDestinationId || expectedDestinationId === 'dst_unresolved') {
    for (const cand of candidates) {
      excludedReasons.push(
        `Excluded '${cand.name}' (${cand.placeId}): destination identity is unresolved or ambiguous.`
      );
    }
    return { matched: [], excludedReasons, excludedCount: candidates.length };
  }

  for (const cand of candidates) {
    const candDest = typeof cand.destinationId === 'string' ? cand.destinationId.trim() : '';
    if (!candDest) {
      excludedReasons.push(`Excluded '${cand.name}' (${cand.placeId}): missing candidate destinationId.`);
      continue;
    }
    if (expectedDestinationId !== 'dst_custom_geo' && !isDestinationMatch(expectedDestinationId, candDest)) {
      excludedReasons.push(
        `Excluded '${cand.name}' (${cand.placeId}): cross-destination candidate '${candDest}' does not match requested '${expectedDestinationId}'.`
      );
      continue;
    }
    matched.push(cand);
  }

  return {
    matched,
    excludedReasons,
    excludedCount: excludedReasons.length
  };
}

function detectLocalityInMessage(msgLower: string, anchor?: KnownCityAnchor): string | undefined {
  if (!anchor) return undefined;
  for (const locality of Object.keys(anchor.localityCenters)) {
    if (msgLower.includes(locality.toLowerCase())) {
      return locality;
    }
  }
  return undefined;
}

export function resolveTravelerPreferences(
  request: AgentRequest,
  traveler: ITraveler | null,
  trip: ITrip | null,
  userPreferences: IPreference[],
  userFeedbacks: IFeedback[],
  learnedPatterns: ILearningRecord[],
  userMemories: IMemoryRecord[] = [],
  rslUnavailable: boolean = false
): DiscoveryPreferencesResolved {
  const explicitDietarySet = new Set<string>();
  const explicitAccSet = new Set<string>();
  const explicitPrefCats = new Set<DiscoveryCategory>();
  const explicitRejectedPlaceIds = new Set<string>();
  const explicitRejectedTags = new Set<string>();

  const inferredDietarySet = new Set<string>();
  const inferredPrefCats = new Set<DiscoveryCategory>();
  const inferredPrefSubCats = new Set<string>();
  const inferredRejectedTags = new Set<string>();
  const rslAppliedRecordIds: string[] = [];
  const overriddenInferredKeys: string[] = [];

  const msgLower = request.userMessage.toLowerCase();
  const explicitDietaryOverride =
    request.metadata?.overridePreferences === true ||
    /\b(ignore vegetarian|ignore dietary|skip vegan|non-veg|non veg|anything including meat)\b/i.test(msgLower);

  // 1. Process persisted IPreference records (F-DISC-12: wire explicitPreferredCategories too!)
  for (const pref of userPreferences) {
    if (pref.overriddenByExplicit && pref.source === 'LEARNED_INFERENCE') {
      overriddenInferredKeys.push(`PREF:${pref.key}`);
      continue;
    }

    const isExplicit = pref.source === 'EXPLICIT_USER_SETTING' || pref.source === 'ONBOARDING_CHOICE';
    const keyUpper = pref.key.toUpperCase();
    if (pref.category === 'DIETARY' && typeof pref.value === 'string') {
      const normalized = normalizeDietaryToken(pref.value);
      if (isExplicit) {
        explicitDietarySet.add(normalized);
      } else {
        inferredDietarySet.add(normalized);
      }
    } else if (pref.category === 'MOBILITY') {
      if (keyUpper.includes('WHEELCHAIR') && (pref.value === true || pref.value === 'WHEELCHAIR_ACCESSIBLE')) {
        explicitAccSet.add('WHEELCHAIR_ACCESSIBLE');
      } else if (typeof pref.value === 'string' && pref.value.trim().length > 0) {
        explicitAccSet.add(pref.value.trim().toUpperCase());
      }
    } else if (typeof pref.value === 'string' && (keyUpper.includes('CATEGORY') || keyUpper.includes('INTEREST'))) {
      const catUpper = pref.value.trim().toUpperCase();
      if (isDiscoveryCategory(catUpper)) {
        if (isExplicit) explicitPrefCats.add(catUpper);
        else inferredPrefCats.add(catUpper);
      }
    }
  }

  // 2. Scoped USER_PREFERENCE memory records (F-DISC-12)
  for (const mem of userMemories) {
    if (mem.userId !== request.userId || mem.category !== 'USER_PREFERENCE') continue;
    try {
      const parsed = JSON.parse(mem.content) as Record<string, unknown>;
      if (typeof parsed.preferredCategory === 'string' && isDiscoveryCategory(parsed.preferredCategory.toUpperCase())) {
        explicitPrefCats.add(parsed.preferredCategory.toUpperCase() as DiscoveryCategory);
      }
    } catch {
      // Ignore free-form non-JSON memory text without failing
    }
  }

  // 3. Traveler profile explicit constraints
  if (traveler) {
    for (const d of traveler.profile.dietaryRestrictions ?? []) {
      explicitDietarySet.add(normalizeDietaryToken(d));
    }
    for (const m of traveler.profile.mobilityNeeds ?? []) {
      explicitAccSet.add(m.toUpperCase());
    }
  }

  // 4. Persisted trip explicit constraints
  if (trip?.constraints) {
    for (const d of trip.constraints.dietaryRestrictions ?? []) {
      explicitDietarySet.add(normalizeDietaryToken(d));
    }
    for (const m of trip.constraints.mobilityNeeds ?? []) {
      explicitAccSet.add(m.toUpperCase());
    }
  }

  // 5. Current request explicit constraints
  const reqConstraints = request.relevantTripContext?.constraints;
  if (reqConstraints) {
    for (const d of reqConstraints.dietaryRestrictions ?? []) {
      explicitDietarySet.add(normalizeDietaryToken(d));
    }
    for (const m of reqConstraints.mobilityNeeds ?? []) {
      explicitAccSet.add(m.toUpperCase());
    }
  }

  // 6. Explicit rejections in metadata
  if (Array.isArray(request.metadata?.excludedPlaceIds)) {
    for (const id of request.metadata!.excludedPlaceIds) {
      if (typeof id === 'string') explicitRejectedPlaceIds.add(id);
    }
  }

  // 7. Active & validated RSL learned records (skip malformed / unauthorized / non-ACTIVE)
  if (!rslUnavailable) {
    for (const record of learnedPatterns) {
      if (!record || typeof record !== 'object' || record.status !== 'ACTIVE' || typeof record.patternKey !== 'string') {
        continue;
      }
      if (record.scope === 'USER_SPECIFIC' && record.userId && record.userId !== request.userId) {
        continue; // Enforce strict isolation
      }
      rslAppliedRecordIds.push(record.recordId);

      const val = record.patternValue as Record<string, unknown> | string;
      const rawKey = record.patternKey.toUpperCase();

      if (rawKey.includes('DIETARY')) {
        const dietRaw =
          typeof val === 'string'
            ? val
            : (val?.value as string | undefined) ?? (val?.dietary as string | undefined);
        if (typeof dietRaw === 'string' && dietRaw.trim().length > 0) {
          const normDiet = normalizeDietaryToken(dietRaw);
          if (explicitDietaryOverride || (explicitDietarySet.size > 0 && !explicitDietarySet.has(normDiet))) {
            overriddenInferredKeys.push(record.patternKey);
          } else {
            inferredDietarySet.add(normDiet);
          }
        }
      } else if (rawKey.includes('CATEGORY') || rawKey.includes('INTEREST')) {
        const catRaw =
          typeof val === 'string'
            ? val
            : (val?.category as string | undefined) ?? (val?.value as string | undefined);
        if (typeof catRaw === 'string' && isDiscoveryCategory(catRaw.toUpperCase())) {
          inferredPrefCats.add(catRaw.toUpperCase() as DiscoveryCategory);
        }
        const subCatRaw = typeof val === 'object' && val !== null ? (val.subCategory as string | undefined) : undefined;
        if (typeof subCatRaw === 'string') {
          inferredPrefSubCats.add(subCatRaw.toLowerCase());
        }
      } else if (rawKey.includes('SUBCATEGORY')) {
        const subCatRaw =
          typeof val === 'string'
            ? val
            : (val?.subCategory as string | undefined) ?? (val?.value as string | undefined);
        if (typeof subCatRaw === 'string') inferredPrefSubCats.add(subCatRaw.toLowerCase());
      } else if (rawKey.includes('AVOID') || rawKey.includes('REJECT')) {
        const tagRaw =
          typeof val === 'string' ? val : (val?.tag as string | undefined) ?? (val?.value as string | undefined);
        if (typeof tagRaw === 'string') inferredRejectedTags.add(tagRaw.toUpperCase());
      }
    }
  }

  // 8. User Feedback history (for discovery_agent)
  for (const fb of userFeedbacks) {
    if (fb.agent !== 'discovery_agent' || fb.userId !== request.userId) continue;
    const details = fb.correctionDetails as Record<string, unknown> | undefined;
    if (details && Array.isArray(details.rejectedPlaceIds)) {
      for (const pid of details.rejectedPlaceIds) {
        if (typeof pid === 'string') explicitRejectedPlaceIds.add(pid);
      }
    }
    if (details && Array.isArray(details.avoidTags)) {
      for (const t of details.avoidTags) {
        if (typeof t === 'string') inferredRejectedTags.add(t.toUpperCase());
      }
    }
    if ((fb.category === 'EXPLICIT_CORRECTION' || (fb.score !== undefined && fb.score <= 2)) && details?.placeId) {
      explicitRejectedPlaceIds.add(String(details.placeId));
    }
  }

  if (explicitDietaryOverride) {
    for (const d of inferredDietarySet) {
      overriddenInferredKeys.push(`INFERRED_DIETARY:${d}`);
    }
    inferredDietarySet.clear();
  }

  return {
    explicitDietary: Array.from(explicitDietarySet),
    explicitAccessibility: Array.from(explicitAccSet),
    explicitPreferredCategories: Array.from(explicitPrefCats),
    explicitRejectedPlaceIds: Array.from(explicitRejectedPlaceIds),
    explicitRejectedTags: Array.from(explicitRejectedTags),
    inferredDietary: Array.from(inferredDietarySet),
    inferredPreferredCategories: Array.from(inferredPrefCats),
    inferredPreferredSubCategories: Array.from(inferredPrefSubCats),
    inferredRejectedTags: Array.from(inferredRejectedTags),
    rslAppliedRecordIds,
    rslUnavailable,
    overriddenInferredKeys
  };
}

function isDiscoveryCategory(val: string): val is DiscoveryCategory {
  return VALID_CATEGORIES.has(val);
}

export function normalizeDietaryToken(raw: string): string {
  const upper = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (upper === 'PURE_VEGETARIAN' || upper === 'PURE_VEG' || upper === 'VEG') return 'VEGETARIAN';
  if (upper === 'CELIAC') return 'GLUTEN_FREE';
  if (upper === 'JAIN') return 'JAIN_FRIENDLY';
  return upper;
}

interface ParsedNlClauses {
  positiveMsgLower: string;
  excludedCategories: DiscoveryCategory[];
  excludedSubCategories: string[];
  excludedTags: string[];
  negatedDietaryTokens: string[];
  explicitNonVegRequested: boolean;
  parsedNegations: string[];
  ambiguousNegationDetected: boolean;
  ambiguousNegationQuestion?: string;
}

/**
 * Splits natural-language queries into independent discourse clauses across punctuation,
 * contrast pivots ("but", "however", "instead"), and positive-intent verb pivots ("and find ...") (F-NEW-1).
 */
function splitIntoDiscourseClauses(msgLower: string): string[] {
  const step1 = msgLower
    .split(/[;.\n!?,]+|\b(?:but|however|although|though|yet|instead|rather\s+than)\b/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const clauses: string[] = [];
  const positivePivotRegex =
    /\s+\b(?:and|while|also|plus|then)\b\s+(?=(?:find|show|recommend|suggest|search|explore|get|give\s+me|look(?:ing)?\s+for|i(?:'d|\s+would)?\s+(?:like|want|prefer)|i\s+need|can\s+you|visit|check\s+out|discover)\b)/i;
  const chainedNegationRegex =
    /\s+\b(?:and|or)\b\s+(?=(?:no|not|avoid|avoiding|exclude|excluding|without|skip|skipping|never|do\s+not|don't|ignore|disregard|override)\b)/i;

  for (const part of step1) {
    const subParts = part.split(positivePivotRegex);
    for (const sp of subParts) {
      const negSplit = sp
        .split(chainedNegationRegex)
        .map((s) => s.trim())
        .filter(Boolean);
      clauses.push(...negSplit);
    }
  }
  return clauses;
}

const DIETARY_TOKENS_PATTERN = '(?:vegan|plant[- ]based|vegetarian|pure[- ]?veg|halal|gluten[- ]?free|celiac|jain|dairy[- ]?free)';

function extractDietaryTokensFromText(text: string, outSet: Set<string>): boolean {
  const before = outSet.size;
  if (/\b(vegan|plant[- ]based)\b/i.test(text)) outSet.add('VEGAN');
  if (/\b(vegetarian|pure[- ]?veg)\b/i.test(text)) outSet.add('VEGETARIAN');
  if (/\bhalal\b/i.test(text)) outSet.add('HALAL');
  if (/\b(gluten[- ]free|celiac)\b/i.test(text)) outSet.add('GLUTEN_FREE');
  if (/\bjain\b/i.test(text)) outSet.add('JAIN_FRIENDLY');
  if (/\bdairy[- ]free\b/i.test(text)) outSet.add('DAIRY_FREE');
  return outSet.size > before || /\b(vegan|vegetarian|pure[- ]?veg|halal|gluten[- ]?free|celiac|jain|dairy[- ]?free)\b/i.test(text);
}

/**
 * Strips dietary-waiver phrases and attached food/restaurant qualifiers so dietary waivers
 * ("do not require halal dining", "not looking for gluten-free food", "ignore my vegetarian preference
 * for this particular restaurant search") never create a FOOD category exclusion (F-NEW-2).
 */
function stripDietaryWaiverModifiers(span: string): string {
  const waiverPhrase = new RegExp(
    `\\b(?:my\\s+)?(?:strict\\s+)?${DIETARY_TOKENS_PATTERN}(?:[- ]friendly)?(?:\\s+(?:and\\s+)?${DIETARY_TOKENS_PATTERN})*(?:\\s+(?:food|dining|meals?|restaurants?|cuisines?|options?|preferences?|restrictions?|rules?|requirements?|filters?|diets?))*(?:\\s+(?:for|on|when|during|in)\\s+(?:this\\s+(?:particular\\s+)?)?(?:food|dining|eating|restaurants?|lunch|dinner|breakfast|search|trip|visit)s?)*\\b`,
    'gi'
  );
  return span.replace(waiverPhrase, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Structured clause-oriented NL parser (F-DISC-04, F-NEW-1, F-NEW-2).
 * Evaluates negative scopes independently per discourse clause without letting conjunctive "and find ..."
 * positive clauses be swallowed, and keeps dietary waivers cleanly separate from FOOD exclusions.
 */
function parseNaturalLanguageClauses(msgLower: string): ParsedNlClauses {
  const excludedCategories = new Set<DiscoveryCategory>();
  const excludedSubCategories = new Set<string>();
  const excludedTags = new Set<string>();
  const negatedDietaryTokens = new Set<string>();
  const parsedNegations: string[] = [];

  const clauses = splitIntoDiscourseClauses(msgLower);
  const keptPositiveClauses: string[] = [];

  let deferredCultureSubOnly = false;
  let explicitBroadCultureNegation = false;
  const negatedCultureSpecificSubCats = new Set<string>();

  const postPosedDietaryWaiverRegex = new RegExp(
    `\\b(?:my\\s+)?${DIETARY_TOKENS_PATTERN}(?:[- ]friendly)?(?:\\s+(?:food|dining|restaurants?|meals?|options?|diets?|preferences?|restrictions?|rules?|requirements?))*\\s+(?:is|are)?\\s*(?:not\\s+(?:required|needed|mandatory|essential|strict|necessary)|optional|unnecessary|waived)\\b`,
    'gi'
  );

  const negationTriggerPattern =
    /\b(?:no|not|avoid|avoiding|exclude|excluding|except|without|skip|skipping|never|hate|dislike|disliked|ignore|ignoring|disregard|disregarding|override|overriding|waive|waiving|don't want|do not want|don't need|do not need|don't require|do not require|not looking for|not interested in|steer clear of)\b([\s\S]*)$/i;

  for (const rawClause of clauses) {
    let workingClause = rawClause.trim();
    if (!workingClause) continue;

    // 1. Capture post-posed dietary waivers first (e.g., "halal is not required")
    workingClause = workingClause.replace(postPosedDietaryWaiverRegex, (matched) => {
      parsedNegations.push(matched.trim());
      extractDietaryTokensFromText(matched, negatedDietaryTokens);
      return ' ';
    });

    // 2. Capture leading-trigger negations within this single isolated clause
    const positiveRemainder = workingClause.replace(negationTriggerPattern, (fullMatch) => {
      const span = fullMatch.toLowerCase().trim();
      parsedNegations.push(span);

      const hadDietaryWaiver = extractDietaryTokensFromText(span, negatedDietaryTokens);
      const categorySpan = hadDietaryWaiver ? stripDietaryWaiverModifiers(span) : span;

      // Subcategory-specific exclusions first (never wipe out full FOOD / CULTURE when avoidable)
      let matchedSubOnly = false;
      if (/\bstreet foods?|street snacks?|chaat\b/.test(categorySpan)) {
        excludedSubCategories.add('street_food');
        matchedSubOnly = true;
      }
      if (/\bcoffee shops?|coffees?|cafes?\b/.test(categorySpan) && !/\brestaurants?|dining|food\b/.test(categorySpan)) {
        excludedSubCategories.add('coffee_shop');
        matchedSubOnly = true;
      }
      if (/\bbaker(?:y|ies)\b/.test(categorySpan) && !/\brestaurants?|dining|food\b/.test(categorySpan)) {
        excludedSubCategories.add('bakery');
        matchedSubOnly = true;
      }

      // Specific culture subtypes vs broad culture exclusion (supports "avoid temples and palaces, but recommend museums")
      let matchedCultureSub = false;
      if (/\btemples?|shrines?\b/.test(categorySpan)) {
        excludedSubCategories.add('temple');
        excludedSubCategories.add('monument');
        excludedTags.add('TEMPLE');
        negatedCultureSpecificSubCats.add('temple');
        matchedCultureSub = true;
      }
      if (/\bpalaces?|forts?|monuments?\b/.test(categorySpan)) {
        excludedSubCategories.add('palace');
        excludedSubCategories.add('fort');
        excludedSubCategories.add('monument');
        excludedTags.add('PALACE');
        excludedTags.add('FORT');
        excludedTags.add('MONUMENT');
        negatedCultureSpecificSubCats.add('monument');
        matchedCultureSub = true;
      }
      if (/\bmuseums?|galler(?:y|ies)\b/.test(categorySpan)) {
        excludedSubCategories.add('museum');
        excludedSubCategories.add('gallery');
        excludedTags.add('MUSEUM');
        negatedCultureSpecificSubCats.add('museum');
        matchedCultureSub = true;
      }

      if (/\b(cultural|culture|heritage|historical)\b/.test(categorySpan)) {
        explicitBroadCultureNegation = true;
      } else if (matchedCultureSub) {
        deferredCultureSubOnly = true;
      }

      // Non-culture broad category exclusions
      if (/\b(parks?|gardens?|lakes?|beach(?:es)?|scenic|nature|viewpoints?)\b/.test(categorySpan)) {
        excludedCategories.add('SCENIC');
      }
      if (!matchedSubOnly && /\b(restaurants?|dining|food|cuisines?)\b/.test(categorySpan)) {
        excludedCategories.add('FOOD');
      }
      if (/\b(artisans?|crafts?|handlooms?|markets?|bazaars?|shopping|textiles?)\b/.test(categorySpan)) {
        excludedCategories.add('ARTISAN');
      }
      if (/\b(activit(?:y|ies)|tours?|cruises?|nightlife|bars?|crowds?)\b/.test(categorySpan)) {
        excludedCategories.add('ACTIVITY');
      }

      return ' ';
    });

    // 3. Explicit "non-vegetarian" / "non-veg" outside negation trigger
    const finalPositiveClause = positiveRemainder.replace(/\bnon[- ]veg(?:etarian)?\b/gi, () => {
      negatedDietaryTokens.add('VEGETARIAN');
      parsedNegations.push('non-vegetarian');
      return ' non_veg_dining ';
    });

    if (finalPositiveClause.trim().length > 0) {
      keptPositiveClauses.push(finalPositiveClause.trim());
    }
  }

  const positiveMsgLower = keptPositiveClauses.join(' , ');

  // Detect positive CULTURE subcategories requested in contrast/other clauses
  const positiveCultureSubCats = new Set<string>();
  if (/\b(museums?|galler(?:y|ies))\b/i.test(positiveMsgLower)) positiveCultureSubCats.add('museum');
  if (/\b(bookstores?|bookshops?|reading rooms?)\b/i.test(positiveMsgLower)) positiveCultureSubCats.add('bookstore');
  if (/\b(temples?|shrines?)\b/i.test(positiveMsgLower)) positiveCultureSubCats.add('temple');
  if (/\b(palaces?|forts?|monuments?)\b/i.test(positiveMsgLower)) positiveCultureSubCats.add('monument');

  if (explicitBroadCultureNegation || (deferredCultureSubOnly && positiveCultureSubCats.size === 0)) {
    excludedCategories.add('CULTURE');
  }

  // Detect explicit contradiction: exact same category or subcategory negated AND positively requested
  // (e.g. "recommend parks and avoid parks", "avoid museums and recommend museums")
  let ambiguousNegationDetected = false;
  let ambiguousNegationQuestion: string | undefined;
  for (const posSub of positiveCultureSubCats) {
    if (negatedCultureSpecificSubCats.has(posSub)) {
      ambiguousNegationDetected = true;
      ambiguousNegationQuestion = `Your request both excludes and requests '${posSub}' venues. Could you clarify whether to include or exclude them?`;
      break;
    }
  }

  if (!ambiguousNegationDetected) {
    const categoryConflictChecks: Array<{ label: string; excluded: boolean; posRx: RegExp }> = [
      {
        label: 'parks / scenic',
        excluded: excludedCategories.has('SCENIC'),
        posRx: /\b(parks?|gardens?|lakes?|beach(?:es)?|scenic|nature|sunset|viewpoints?|promenades?)\b/i
      },
      {
        label: 'food / dining',
        excluded: excludedCategories.has('FOOD'),
        posRx: /\b(restaurants?|dining|eat|food|lunch|dinner|breakfast|cuisines?)\b/i
      },
      {
        label: 'coffee shops / cafes',
        excluded: excludedSubCategories.has('coffee_shop'),
        posRx: /\b(coffee shops?|coffees?|espresso|roaster(?:y|ies)|cafes?|chai)\b/i
      },
      {
        label: 'bakeries',
        excluded: excludedSubCategories.has('bakery'),
        posRx: /\b(baker(?:y|ies)|pastr(?:y|ies)|croissants?)\b/i
      },
      {
        label: 'artisan / shopping',
        excluded: excludedCategories.has('ARTISAN'),
        posRx: /\b(artisans?|crafts?|handlooms?|markets?|bazaars?|shopping|textiles?)\b/i
      },
      {
        label: 'activities / nightlife',
        excluded: excludedCategories.has('ACTIVITY'),
        posRx: /\b(activit(?:y|ies)|tours?|cruises?|workshops?|experiences?)\b/i
      },
      {
        label: 'cultural sites',
        excluded: explicitBroadCultureNegation,
        posRx: /\b(museums?|galler(?:y|ies)|temples?|palaces?|forts?|monuments?|heritage|cultur(?:al|e)|history)\b/i
      }
    ];
    for (const check of categoryConflictChecks) {
      if (check.excluded && check.posRx.test(positiveMsgLower)) {
        ambiguousNegationDetected = true;
        ambiguousNegationQuestion = `Your request both excludes and requests '${check.label}' venues. Could you clarify whether to include or exclude them?`;
        break;
      }
    }
  }

  const explicitNonVegRequested =
    /\b(seafood|shellfish|prawn|fish|crab|chicken|mutton|lamb|beef|pork|steak|meat|non_veg_dining)\b/.test(positiveMsgLower) &&
    !/\b(vegetarian|pure veg|vegan|mock meat)\b/.test(positiveMsgLower);

  return {
    positiveMsgLower,
    excludedCategories: Array.from(excludedCategories),
    excludedSubCategories: Array.from(excludedSubCategories),
    excludedTags: Array.from(excludedTags),
    negatedDietaryTokens: Array.from(negatedDietaryTokens),
    explicitNonVegRequested,
    parsedNegations,
    ambiguousNegationDetected,
    ambiguousNegationQuestion
  };
}

function parseStrictIsoCalendarDate(dateStr: string): Date | null {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt;
}

/**
 * Safely computes inclusive trip duration from YYYY-MM-DD / ISO dates (F-DISC-10, F-NEW-8).
 */
export function computeSafeTripDurationDays(dateRange?: { startDate?: string; endDate?: string }): {
  days: number | null;
  invalid: boolean;
} {
  if (!dateRange?.startDate || !dateRange?.endDate) {
    return { days: null, invalid: false };
  }
  const start = parseStrictIsoCalendarDate(dateRange.startDate);
  const end = parseStrictIsoCalendarDate(dateRange.endDate);
  if (!start || !end || end.getTime() < start.getTime()) {
    return { days: null, invalid: true };
  }
  const diffDays = Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
  return { days: diffDays, invalid: false };
}

/**
 * Enumerates YYYY-MM-DD calendar dates within an inclusive dateRange whose day-of-week matches targetWeekday (F-NEW-8).
 */
function enumerateMatchingDatesInRange(
  dateRange: { startDate?: string; endDate?: string } | undefined,
  targetWeekday: number
): string[] {
  if (!dateRange?.startDate || !dateRange?.endDate) return [];
  const start = parseStrictIsoCalendarDate(dateRange.startDate);
  const end = parseStrictIsoCalendarDate(dateRange.endDate);
  if (!start || !end || end.getTime() < start.getTime()) return [];

  const matches: string[] = [];
  const maxScanDays = 90;
  for (let i = 0; i < maxScanDays; i++) {
    const cur = new Date(start.getTime() + i * 86400000);
    if (cur.getTime() > end.getTime()) break;
    if (cur.getUTCDay() === targetWeekday) {
      matches.push(cur.toISOString().slice(0, 10));
    }
  }
  return matches;
}

const ESTABLISHED_DESTINATION_TIMEZONES: Record<string, string> = {
  dst_hyderabad_in: 'Asia/Kolkata',
  dst_chennai_in: 'Asia/Kolkata',
  dst_goa_in: 'Asia/Kolkata',
  dst_jaipur_in: 'Asia/Kolkata',
  dst_varanasi_in: 'Asia/Kolkata',
  dst_paris_fr: 'Europe/Paris',
  dst_kabul_af: 'Asia/Kabul'
};

function isValidIanaTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves destination timezone strictly from explicit destination metadata, authoritative repository metadata,
 * or established destination ID mappings — NEVER inheriting the traveler's home timezone or fabricating
 * timezones from country/language/profile defaults (F-3RD-03).
 */
export function resolveDestinationTimezone(
  request: AgentRequest,
  destinationId: string,
  destinationsCatalog: IDestination[]
): {
  timeZone: string;
  assumedFallback: boolean;
  provenance:
    | 'EXPLICIT_DESTINATION_METADATA'
    | 'DESTINATION_REPOSITORY'
    | 'ESTABLISHED_DESTINATION_MAPPING'
    | 'UTC_FALLBACK';
  travelerTimezone?: string;
  invalidTimezoneProvided?: string;
} {
  const travelerTimezoneRaw = request.authenticatedUserContext?.timezone?.trim();
  const travelerTimezone = travelerTimezoneRaw || undefined;

  let invalidTimezoneProvided: string | undefined;
  const explicitMetaTzRaw = request.metadata?.destinationTimezone;
  if (explicitMetaTzRaw !== undefined) {
    if (typeof explicitMetaTzRaw === 'string' && explicitMetaTzRaw.trim().length > 0 && isValidIanaTimezone(explicitMetaTzRaw.trim())) {
      return {
        timeZone: explicitMetaTzRaw.trim(),
        assumedFallback: false,
        provenance: 'EXPLICIT_DESTINATION_METADATA',
        travelerTimezone
      };
    }
    invalidTimezoneProvided = String(explicitMetaTzRaw);
  }

  const dest = destinationsCatalog.find((d) => d.destinationId === destinationId) as
    | (IDestination & { timezone?: string })
    | undefined;
  if (dest?.timezone && typeof dest.timezone === 'string' && isValidIanaTimezone(dest.timezone.trim())) {
    return {
      timeZone: dest.timezone.trim(),
      assumedFallback: false,
      provenance: 'DESTINATION_REPOSITORY',
      travelerTimezone,
      invalidTimezoneProvided
    };
  }

  const mappedTz = ESTABLISHED_DESTINATION_TIMEZONES[destinationId];
  if (mappedTz && isValidIanaTimezone(mappedTz)) {
    return {
      timeZone: mappedTz,
      assumedFallback: false,
      provenance: 'ESTABLISHED_DESTINATION_MAPPING',
      travelerTimezone,
      invalidTimezoneProvided
    };
  }

  return {
    timeZone: 'UTC',
    assumedFallback: true,
    provenance: 'UTC_FALLBACK',
    travelerTimezone,
    invalidTimezoneProvided
  };
}

const CURRENCY_DAILY_BANDS: Record<string, { lowMax: number; medMax: number }> = {
  INR: { lowMax: 2000, medMax: 5000 },
  USD: { lowMax: 25, medMax: 65 },
  EUR: { lowMax: 22, medMax: 60 },
  GBP: { lowMax: 20, medMax: 55 }
};

function normalizeCurrencySymbolOrCode(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().toLowerCase().replace(/\.$/, '');
  if (cleaned === '₹' || cleaned === 'rs' || cleaned === 'inr') return 'INR';
  if (cleaned === '$' || cleaned === 'usd') return 'USD';
  if (cleaned === '€' || cleaned === 'eur') return 'EUR';
  if (cleaned === '£' || cleaned === 'gbp') return 'GBP';
  return raw.trim().toUpperCase();
}

function extractNlNumericBudget(msgLower: string): { amount: number; currency?: string } | null {
  const rx =
    /\b(?:budget\s+(?:of|is|:|=)|under|max(?:imum)?\s+budget(?:\s+of)?)\s*(?:(₹|\$|€|£|rs\.?|inr|usd|eur|gbp|[a-z]{3})\s*)?(-?\d+(?:\.\d+)?)(?:\s*(inr|usd|eur|gbp|rs\.?|[a-z]{3}))?(?=\s*(?:per\s+day|\/day|a\s+day|total|for\b|,|\.|;|$))/i;
  const m = msgLower.match(rx);
  if (!m || !m[2]) return null;
  const amount = Number(m[2]);
  const currency = normalizeCurrencySymbolOrCode(m[1] || m[3]);
  return { amount, currency };
}

export function extractDiscoveryIntent(
  request: AgentRequest,
  trip: ITrip | null,
  destinationsCatalog: IDestination[],
  prefs: DiscoveryPreferencesResolved
): DiscoveryIntent {
  const msg = request.userMessage.trim();
  const msgLower = msg.toLowerCase();
  const destResolution = resolveDestinationTarget(request, trip, destinationsCatalog);
  const nlClauses = parseNaturalLanguageClauses(msgLower);
  const posLower = nlClauses.positiveMsgLower;
  const tzResolution = resolveDestinationTimezone(request, destResolution.destinationId, destinationsCatalog);

  // 1. Parse requested, excluded, and unsupported categories
  const requestedCats = new Set<DiscoveryCategory>();
  const requestedSubCats = new Set<string>();
  const excludedCats = new Set<DiscoveryCategory>(nlClauses.excludedCategories);
  const excludedSubCats = new Set<string>(nlClauses.excludedSubCategories);
  const excludedTags = new Set<string>(nlClauses.excludedTags);
  const unsupportedCats: string[] = [];
  let metadataCatCount = 0;

  if (Array.isArray(request.metadata?.categories)) {
    for (const c of request.metadata!.categories) {
      if (typeof c !== 'string' || c.trim().length === 0) continue;
      metadataCatCount++;
      const upper = c.trim().toUpperCase();
      if (isDiscoveryCategory(upper)) {
        requestedCats.add(upper);
      } else {
        unsupportedCats.push(c.trim());
      }
    }
  }

  if (Array.isArray(request.metadata?.excludedCategories)) {
    for (const c of request.metadata!.excludedCategories) {
      if (typeof c !== 'string' || c.trim().length === 0) continue;
      const upper = c.trim().toUpperCase();
      if (isDiscoveryCategory(upper)) {
        excludedCats.add(upper);
        requestedCats.delete(upper);
      } else {
        unsupportedCats.push(c.trim());
      }
    }
  }

  // Positive triggers ONLY scan masked positive clauses (F-DISC-04, F-NEW-1!)
  const addCatIfNotExcluded = (cat: DiscoveryCategory) => {
    if (!excludedCats.has(cat)) requestedCats.add(cat);
  };

  if (/\b(coffees?|espresso|roaster(?:y|ies)|cafes?|chai)\b/i.test(posLower) && !excludedSubCats.has('coffee_shop')) {
    requestedSubCats.add('coffee_shop');
    addCatIfNotExcluded('FOOD');
  }
  if (/\b(baker(?:y|ies)|pastr(?:y|ies)|biscuits?|croissants?|breads?)\b/i.test(posLower) && !excludedSubCats.has('bakery')) {
    requestedSubCats.add('bakery');
    addCatIfNotExcluded('FOOD');
  }
  if (/\b(street foods?|chaat|stalls?|street snacks?)\b/i.test(posLower) && !excludedSubCats.has('street_food')) {
    requestedSubCats.add('street_food');
    addCatIfNotExcluded('FOOD');
  }
  if (/\b(restaurants?|dining|eat|food|lunch|dinner|breakfast|cuisines?|biryani|dosa|thali|vegan food|seafood|non_veg_dining)\b/i.test(posLower)) {
    addCatIfNotExcluded('FOOD');
  }
  if (/\b(museums?|galler(?:y|ies)|art museums?)\b/i.test(posLower) && !excludedSubCats.has('museum')) {
    if (!excludedCats.has('CULTURE')) {
      requestedSubCats.add('museum');
      addCatIfNotExcluded('CULTURE');
    }
  }
  if (/\b(bookstores?|bookshops?|reading rooms?)\b/i.test(posLower) && !excludedSubCats.has('bookstore')) {
    if (!excludedCats.has('CULTURE')) {
      requestedSubCats.add('bookstore');
      addCatIfNotExcluded('CULTURE');
    }
  }
  if (/\b(palaces?|forts?|monuments?|temples?|church(?:es)?|basilicas?|ghats?|heritage|culture|cultural|history)\b/i.test(posLower)) {
    addCatIfNotExcluded('CULTURE');
  }
  if (/\b(parks?|gardens?|lakes?|beach(?:es)?|scenic|nature|sunset|viewpoints?|promenades?|walks?|walking)\b/i.test(posLower)) {
    addCatIfNotExcluded('SCENIC');
  }
  if (/\b(artisans?|crafts?|handlooms?|markets?|bazaars?|bazars?|pottery|shopping|textiles?|souvenirs?)\b/i.test(posLower)) {
    addCatIfNotExcluded('ARTISAN');
  }
  if (/\b(activity|activities|tours?|cruises?|boats?|sound shows?|things to do|workshops?|experiences?)\b/i.test(posLower)) {
    addCatIfNotExcluded('ACTIVITY');
  }
  if (/\b(attractions?|sightseeing|landmarks?|highlights?)\b/i.test(posLower)) {
    addCatIfNotExcluded('CULTURE');
    addCatIfNotExcluded('SCENIC');
    addCatIfNotExcluded('ACTIVITY');
  }

  // 2. Dietary filters & Explicit vs Stored conflict resolution (F-DISC-04, F-NEW-2)
  const nlDietary = new Set<string>();
  const negatedDietSet = new Set<string>(nlClauses.negatedDietaryTokens);
  const overrideStoredDietary =
    request.metadata?.overridePreferences === true ||
    /\b(ignore dietary|all cuisines)\b/i.test(msgLower);

  if (/\b(vegan|plant[- ]based)\b/i.test(posLower) && !negatedDietSet.has('VEGAN')) nlDietary.add('VEGAN');
  if (/\b(vegetarian|pure[- ]?veg)\b/i.test(posLower) && !negatedDietSet.has('VEGETARIAN')) nlDietary.add('VEGETARIAN');
  if (/\bhalal\b/i.test(posLower) && !negatedDietSet.has('HALAL')) nlDietary.add('HALAL');
  if (/\b(gluten[- ]free|celiac)\b/i.test(posLower) && !negatedDietSet.has('GLUTEN_FREE')) nlDietary.add('GLUTEN_FREE');
  if (/\bjain\b/i.test(posLower) && !negatedDietSet.has('JAIN_FRIENDLY')) nlDietary.add('JAIN_FRIENDLY');
  if (/\bdairy[- ]free\b/i.test(posLower) && !negatedDietSet.has('DAIRY_FREE')) nlDietary.add('DAIRY_FREE');

  // Check if explicit current-turn request seeks non-veg dining while STORED explicit profile enforces VEG/VEGAN
  const storedStrictVeg = prefs.explicitDietary.some((d) => d === 'VEGETARIAN' || d === 'VEGAN');
  const dietaryConflictDetected =
    nlClauses.explicitNonVegRequested &&
    storedStrictVeg &&
    !overrideStoredDietary &&
    !negatedDietSet.has('VEGETARIAN');

  const effectiveDietary = new Set<string>([...nlDietary]);
  if (!overrideStoredDietary) {
    for (const d of prefs.explicitDietary) {
      if (!negatedDietSet.has(d) || (request.relevantTripContext?.constraints?.dietaryRestrictions ?? []).map(normalizeDietaryToken).includes(d)) {
        effectiveDietary.add(d);
      }
    }
    if (nlDietary.size === 0 && prefs.explicitDietary.length === 0 && !nlClauses.explicitNonVegRequested) {
      for (const d of prefs.inferredDietary) {
        if (!negatedDietSet.has(d)) effectiveDietary.add(d);
      }
    }
  } else if (!request.metadata?.overridePreferences) {
    for (const d of request.relevantTripContext?.constraints?.dietaryRestrictions ?? []) {
      const norm = normalizeDietaryToken(d);
      if (!negatedDietSet.has(norm)) effectiveDietary.add(norm);
    }
  }

  // 3. Accessibility filters
  const effectiveAccessibility = new Set<string>([...prefs.explicitAccessibility]);
  if (/\b(wheelchair|step[- ]free|accessible|ramp|elevator|reduced mobility)\b/i.test(posLower)) {
    effectiveAccessibility.add('WHEELCHAIR_ACCESSIBLE');
  }

  // 4. Budget semantics, persisted fallback & currency-aware classification (F-DISC-02, F-DISC-10, F-NEW-7)
  const effectiveDateRange = request.relevantTripContext?.dateRange ?? trip?.dateRange;
  const durationEval = computeSafeTripDurationDays(effectiveDateRange);
  const tripDurationDays = durationEval.days;
  const invalidDateRangeDetected = durationEval.invalid;

  let maxBudgetBand: PlacePriceBand | undefined;
  let strictBudgetFilter = request.metadata?.strictBudgetFilter === true;
  let budgetAmbiguousDuration = false;
  let budgetCurrencyUnsupported = false;
  let invalidBudgetDetected = false;
  let originalBudgetCap: number | undefined;
  let budgetCurrency = (
    (typeof request.metadata?.currency === 'string' ? request.metadata.currency : undefined) ??
    request.relevantTripContext?.constraints?.currency ??
    trip?.constraints?.currency ??
    'INR'
  )
    .trim()
    .toUpperCase();
  let budgetClassificationEvidence: string | undefined;

  const nlBudget = extractNlNumericBudget(msgLower);
  const hasNumericBudgetPhrase =
    nlBudget !== null ||
    /\b(?:budget\s+(?:of|is|:|=)\s*(?:rs\.?|inr|usd|eur|gbp|₹|\$|€|£)?\s*-?\d|daily budget|\d+\s*(?:per day|\/day|a day))\b/i.test(
      msgLower
    );

  const metaMaxPrice = typeof request.metadata?.maxPriceBand === 'string' ? request.metadata.maxPriceBand.toUpperCase() : undefined;
  if (metaMaxPrice === 'FREE' || metaMaxPrice === 'LOW' || metaMaxPrice === 'MEDIUM' || metaMaxPrice === 'HIGH') {
    maxBudgetBand = metaMaxPrice;
    strictBudgetFilter = request.metadata?.strictBudgetFilter === false ? false : true;
    budgetClassificationEvidence = `Explicit metadata maxPriceBand=${metaMaxPrice}`;
  } else if (/\b(free only|only free|zero cost)\b/i.test(msgLower)) {
    maxBudgetBand = 'FREE';
    strictBudgetFilter = true;
    budgetClassificationEvidence = 'Explicit free-only request';
  } else if (
    /\b(cheap|inexpensive|affordable|low[- ]cost|budget[- ]friendly|on a budget|tight budget|under ?(?:rs\.?|inr|₹)? ?500)\b/i.test(
      msgLower
    ) ||
    (/\bbudget\b/i.test(msgLower) && !hasNumericBudgetPhrase)
  ) {
    maxBudgetBand = 'LOW';
    strictBudgetFilter = true;
    budgetClassificationEvidence = 'Explicit budget/affordable qualitative modifier';
  } else if (/\b(mid[- ]?range|moderate)\b/i.test(msgLower)) {
    maxBudgetBand = 'MEDIUM';
    strictBudgetFilter = true;
    budgetClassificationEvidence = 'Explicit mid-range modifier';
  } else if (/\b(luxury|upscale|fine dining|splurge)\b/i.test(msgLower)) {
    maxBudgetBand = 'HIGH';
    budgetClassificationEvidence = 'Explicit upscale/luxury modifier';
  } else {
    // Precedence: current-turn NL numeric budget > metadata.budgetCap > request constraints.budgetCap > persisted trip.constraints.budgetCap
    let capCandidate: unknown;
    let sourceLabel = 'none';
    if (nlBudget !== null) {
      capCandidate = nlBudget.amount;
      if (nlBudget.currency) budgetCurrency = nlBudget.currency;
      sourceLabel = 'natural_language';
    } else if (request.metadata?.budgetCap !== undefined) {
      capCandidate = request.metadata.budgetCap;
      if (typeof request.metadata.currency === 'string') {
        budgetCurrency = request.metadata.currency.trim().toUpperCase();
      }
      sourceLabel = 'metadata';
    } else if (request.relevantTripContext?.constraints?.budgetCap !== undefined) {
      capCandidate = request.relevantTripContext.constraints.budgetCap;
      budgetCurrency = (request.relevantTripContext.constraints.currency ?? budgetCurrency).trim().toUpperCase();
      sourceLabel = 'request_context';
    } else if (trip?.constraints?.budgetCap !== undefined) {
      capCandidate = trip.constraints.budgetCap;
      budgetCurrency = (trip.constraints.currency ?? budgetCurrency).trim().toUpperCase();
      sourceLabel = 'persisted_trip';
    }

    if (capCandidate !== undefined) {
      if (typeof capCandidate !== 'number' || !Number.isFinite(capCandidate) || capCandidate < 0) {
        invalidBudgetDetected = true;
        strictBudgetFilter = false;
        budgetClassificationEvidence = `Invalid non-finite or negative budget amount (${String(capCandidate)}) from ${sourceLabel}`;
      } else if (!/^[A-Z]{3}$/.test(budgetCurrency)) {
        invalidBudgetDetected = true;
        originalBudgetCap = capCandidate;
        strictBudgetFilter = false;
        budgetClassificationEvidence = `Invalid budget currency code '${budgetCurrency}'`;
      } else {
        originalBudgetCap = capCandidate;
        const isPerDayExplicit =
          request.metadata?.budgetIsPerDay === true || /\b(per day|\/day|a day|daily budget)\b/i.test(msgLower);

        let dailyCap: number;
        if (isPerDayExplicit) {
          dailyCap = capCandidate;
        } else if (tripDurationDays !== null && tripDurationDays >= 1) {
          dailyCap = capCandidate / tripDurationDays;
        } else {
          budgetAmbiguousDuration = true;
          dailyCap = capCandidate / 4; // conservative soft estimate matching total-trip baseline
        }

        const currencyThresholds = CURRENCY_DAILY_BANDS[budgetCurrency];
        if (!currencyThresholds) {
          budgetCurrencyUnsupported = true;
          strictBudgetFilter = false;
          maxBudgetBand = undefined;
          budgetClassificationEvidence = `Original budget ${capCandidate} ${budgetCurrency} (${dailyCap.toFixed(2)} ${budgetCurrency}/day, source=${sourceLabel}) lacks supported conversion or currency-specific tier; left unclassified.`;
        } else {
          if (dailyCap <= 0) {
            maxBudgetBand = 'FREE';
          } else if (dailyCap <= currencyThresholds.lowMax) {
            maxBudgetBand = 'LOW';
          } else if (dailyCap <= currencyThresholds.medMax) {
            maxBudgetBand = 'MEDIUM';
          } else {
            maxBudgetBand = 'HIGH';
          }
          budgetClassificationEvidence = `Classified ${capCandidate} ${budgetCurrency} (${isPerDayExplicit ? 'per-day' : `${tripDurationDays ?? 4}-day total`} -> ${dailyCap.toFixed(2)} ${budgetCurrency}/day via ${budgetCurrency} table, source=${sourceLabel}) as ${maxBudgetBand}.`;
        }
      }
    }
  }

  // 5. Search radius (25km default for cities, 1,000km default for whole countries)
  const isCountryLevel = new Set(['dst_japan', 'dst_india', 'dst_france', 'dst_uk', 'dst_united_kingdom']).has(destResolution.destinationId);
  let searchRadiusMeters = isCountryLevel ? 1000000 : 25000;
  if (typeof request.metadata?.searchRadiusMeters === 'number' && request.metadata.searchRadiusMeters > 0) {
    searchRadiusMeters = request.metadata.searchRadiusMeters;
  } else {
    const kmMatch = msgLower.match(/within\s+(\d+(?:\.\d+)?)\s*(km|kilometers?|m|meters?)\b/);
    if (kmMatch) {
      const num = parseFloat(kmMatch[1]!);
      const unit = kmMatch[2]!;
      if (Number.isFinite(num) && num > 0) {
        searchRadiusMeters = unit.startsWith('km') ? Math.round(num * 1000) : Math.round(num);
      }
    }
  }

  // 6. Time of day, openNow, timezone conversion & weekday-within-range resolution (F-DISC-05, F-NEW-3, F-NEW-4, F-NEW-8)
  const openNowRequested = request.metadata?.openNow === true || /\b(open now|currently open|right now)\b/i.test(msgLower);
  let timeOfDay: DiscoveryTimeOfDay = 'ANY';
  if (/\b(morning|breakfast|sunrise)\b/i.test(msgLower)) timeOfDay = 'MORNING';
  else if (/\b(afternoon|lunch|midday)\b/i.test(msgLower)) timeOfDay = 'AFTERNOON';
  else if (/\b(evening|sunset|dusk)\b/i.test(msgLower)) timeOfDay = 'EVENING';
  else if (/\b(night|late night|dinner)\b/i.test(msgLower)) timeOfDay = 'NIGHT';

  let requestedWeekday: number | undefined;
  let resolvedVisitDate: string | undefined;
  let weekdayOutsideRange = false;
  let weekdayMultipleOccurrences: string[] = [];
  let timezoneImplicitClock = false;

  const metaTargetDateTime =
    typeof request.metadata?.targetDateTime === 'string' && request.metadata.targetDateTime.trim().length > 0
      ? request.metadata.targetDateTime.trim()
      : undefined;

  const weekdayRegex = /\b(?:on|this|next|every)?\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)s?\b/i;
  const wdMatch = msgLower.match(weekdayRegex);
  const explicitNlWeekday =
    wdMatch && wdMatch[1]
      ? WEEKDAY_NAMES.findIndex((d) => d.toLowerCase() === wdMatch[1]!.toLowerCase())
      : -1;

  let effectiveTargetIso: string | undefined = metaTargetDateTime;

  if (explicitNlWeekday >= 0) {
    requestedWeekday = explicitNlWeekday;
    if (effectiveDateRange?.startDate && effectiveDateRange?.endDate && !invalidDateRangeDetected) {
      const matches = enumerateMatchingDatesInRange(effectiveDateRange, explicitNlWeekday);
      if (matches.length === 0) {
        weekdayOutsideRange = true;
      } else if (matches.length === 1) {
        resolvedVisitDate = matches[0]!;
        if (!effectiveTargetIso) effectiveTargetIso = resolvedVisitDate;
      } else {
        weekdayMultipleOccurrences = matches;
        resolvedVisitDate = matches[0]!;
        if (!effectiveTargetIso) effectiveTargetIso = resolvedVisitDate;
      }
    }
  } else if (metaTargetDateTime) {
    const clock = extractLocalClockFromIso(metaTargetDateTime, tzResolution.timeZone);
    if (!Number.isNaN(clock.dayOfWeek)) {
      requestedWeekday = clock.dayOfWeek;
      resolvedVisitDate = clock.localDateStr;
    }
    if (clock.implicitTimezone) timezoneImplicitClock = true;
  } else if (tripDurationDays === 1 && effectiveDateRange?.startDate && !invalidDateRangeDetected) {
    const clock = extractLocalClockFromIso(effectiveDateRange.startDate, tzResolution.timeZone);
    if (!Number.isNaN(clock.dayOfWeek)) {
      requestedWeekday = clock.dayOfWeek;
      resolvedVisitDate = effectiveDateRange.startDate.slice(0, 10);
      effectiveTargetIso = effectiveDateRange.startDate;
    }
  } else if (effectiveDateRange?.startDate && !invalidDateRangeDetected && openNowRequested) {
    effectiveTargetIso = effectiveDateRange.startDate;
  }

  // Weather preference
  let weatherPreference: 'INDOOR' | 'OUTDOOR' | 'ANY' = 'ANY';
  if (/\b(rain|rainy|monsoon|indoor|inside|air[- ]conditioned)\b/i.test(msgLower)) {
    weatherPreference = 'INDOOR';
  } else if (/\b(sunny|outdoor|outside|open air|garden|breeze)\b/i.test(msgLower)) {
    weatherPreference = 'OUTDOOR';
  }

  // Party & family suitability (F-DISC-11)
  const party = request.relevantTripContext?.party;
  let partyContext: DiscoveryIntent['partyContext'] = 'SOLO';
  if (/\b(family|kids|children|stroller)\b/i.test(posLower) || (party && party.children > 0)) {
    partyContext = 'FAMILY_WITH_KIDS';
  } else if (/\b(elderly|senior|parents|grandparents)\b/i.test(posLower) || (party && party.elderly > 0)) {
    partyContext = 'ELDERLY_INCLUSIVE';
  } else if (/\b(couple|romantic|honeymoon|anniversary)\b/i.test(posLower)) {
    partyContext = 'COUPLE';
  } else if (party && party.adults > 2) {
    partyContext = 'GROUP';
  }

  const strictFamilySuitability =
    request.metadata?.strictFamilySuitability === true ||
    /\b(family[- ]friendly|kid[- ]friendly|child[- ]friendly|safe for kids|suitable for (?:kids|children|families))\b/i.test(posLower);

  const stopwords = new Set([
    'find', 'suggest', 'recommend', 'places', 'place', 'best', 'good', 'great', 'explore',
    'in', 'near', 'around', 'with', 'and', 'for', 'the', 'to', 'visit', 'things', 'do', 'only', 'within'
  ]);
  const tokens = posLower
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopwords.has(w));

  const strictLocalityOnly =
    request.metadata?.strictLocalityOnly === true ||
    Boolean(destResolution.localityFocus && /\bonly in\b|\bright in\b/i.test(msgLower));

  const maxResults =
    typeof request.metadata?.limit === 'number' && request.metadata.limit > 0
      ? Math.min(20, Math.round(request.metadata.limit))
      : 8;

  const singleCategoryFocus = requestedCats.size === 1;

  const allMetaCategoriesUnsupported = metadataCatCount > 0 && requestedCats.size === 0 && unsupportedCats.length > 0;
  let clarificationRequired = false;
  let clarificationQuestion: string | undefined;

  if (!destResolution.resolved) {
    clarificationRequired = true;
    clarificationQuestion = destResolution.requestedDestinationRaw
      ? `I could not find destination '${destResolution.requestedDestinationRaw}'. Could you confirm the target city, country, or provide coordinates?`
      : 'Could you clarify which destination or city you are exploring, along with any preferred categories, dietary needs, or budget level?';
  } else if (allMetaCategoriesUnsupported) {
    clarificationRequired = true;
    clarificationQuestion = `Requested category filter(s) [${unsupportedCats.join(', ')}] are not supported by Discovery Agent. Please specify supported categories among FOOD, SCENIC, ARTISAN, CULTURE, or ACTIVITY.`;
  } else if (nlClauses.ambiguousNegationDetected) {
    clarificationRequired = true;
    clarificationQuestion = nlClauses.ambiguousNegationQuestion;
  } else if (weekdayOutsideRange && requestedWeekday !== undefined) {
    clarificationRequired = true;
    clarificationQuestion = `Requested weekday '${WEEKDAY_NAMES[requestedWeekday]}' does not occur within your trip dateRange (${effectiveDateRange?.startDate} to ${effectiveDateRange?.endDate}). Could you clarify which date inside your trip window you want to plan for?`;
  } else if (explicitNlWeekday >= 0 && invalidDateRangeDetected && !metaTargetDateTime) {
    clarificationRequired = true;
    clarificationQuestion = `Your trip dateRange is invalid, so I cannot resolve which calendar date corresponds to '${WEEKDAY_NAMES[explicitNlWeekday]}'. Could you provide valid YYYY-MM-DD trip dates?`;
  } else if (dietaryConflictDetected) {
    clarificationRequired = true;
    clarificationQuestion = `Your saved profile specifies a VEGETARIAN dietary requirement, which conflicts with your request for non-vegetarian/seafood dining. Please confirm whether to override your vegetarian preference for this search or restrict recommendations to vegetarian-compliant venues.`;
  } else if (tzResolution.assumedFallback && timezoneImplicitClock && openNowRequested) {
    clarificationRequired = true;
    clarificationQuestion = `Destination '${destResolution.destinationName || destResolution.destinationId}' has an unknown timezone, so local clock '${metaTargetDateTime}' cannot be verified reliably for open-now filtering. Please specify metadata.destinationTimezone or an explicit ISO offset.`;
  }

  return {
    rawUserMessage: msg,
    destinationId: destResolution.destinationId,
    destinationName: destResolution.destinationName,
    destinationCoordinates: destResolution.coordinates,
    requestedDestinationRaw: destResolution.requestedDestinationRaw,
    originMentionedRaw: destResolution.originMentionedRaw,
    clarificationRequired,
    clarificationQuestion,
    searchRadiusMeters,
    requestedCategories: Array.from(requestedCats),
    requestedSubCategories: Array.from(requestedSubCats),
    excludedCategories: Array.from(excludedCats),
    excludedSubCategories: Array.from(excludedSubCats),
    excludedTags: Array.from(excludedTags),
    unsupportedCategories: unsupportedCats,
    excludedPlaceIds: prefs.explicitRejectedPlaceIds,
    keywords: Array.from(new Set(tokens)),
    localityFocus: destResolution.localityFocus,
    strictLocalityOnly,
    dietaryFilters: Array.from(effectiveDietary),
    negatedDietaryTokens: Array.from(negatedDietSet),
    explicitNonVegRequested: nlClauses.explicitNonVegRequested,
    dietaryConflictDetected,
    ambiguousNegationDetected: nlClauses.ambiguousNegationDetected,
    ambiguousNegationQuestion: nlClauses.ambiguousNegationQuestion,
    accessibilityFilters: Array.from(effectiveAccessibility),
    maxBudgetBand,
    strictBudgetFilter,
    budgetAmbiguousDuration,
    budgetCurrency,
    originalBudgetCap,
    budgetClassificationEvidence,
    budgetCurrencyUnsupported,
    invalidBudgetDetected,
    tripDurationDays,
    invalidDateRangeDetected,
    openNowRequested,
    targetDateTimeIso: effectiveTargetIso,
    resolvedVisitDate,
    requestedWeekday,
    weekdayOutsideRange,
    weekdayMultipleOccurrences,
    destinationTimezone: tzResolution.timeZone,
    destinationTimezoneProvenance: tzResolution.provenance,
    travelerTimezone: tzResolution.travelerTimezone,
    invalidTimezoneProvided: tzResolution.invalidTimezoneProvided,
    timezoneAssumedFallback: tzResolution.assumedFallback,
    timezoneImplicitClock,
    timeOfDay,
    weatherPreference,
    partyContext,
    strictFamilySuitability,
    maxResults,
    singleCategoryFocus,
    overrideStoredDietary,
    parsedNegations: nlClauses.parsedNegations
  };
}

function parseClockMinutes(hhmm: string): number | null {
  const parts = hhmm.split(':');
  if (parts.length !== 2) return null;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

const WEEKDAY_SHORT_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
};

/**
 * Parses ISO-8601 timestamps as true instants when a UTC (`Z`) or numeric offset (`±HH:MM`) is supplied,
 * converting into `destinationTimezone` (handling weekday rollovers and DST cleanly) (F-NEW-4).
 */
export function extractLocalClockFromIso(
  isoOrDate: string,
  destinationTimezone: string = 'UTC'
): {
  dayOfWeek: number;
  minutesOfDay?: number;
  localDateStr?: string;
  implicitTimezone?: boolean;
} {
  const trimmed = isoOrDate.trim();
  const hasTime = /T\d{2}:\d{2}/.test(trimmed);
  if (!hasTime) {
    const dt = parseStrictIsoCalendarDate(trimmed);
    if (!dt) return { dayOfWeek: NaN };
    return { dayOfWeek: dt.getUTCDay(), localDateStr: trimmed.slice(0, 10) };
  }

  const hasExplicitZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
  if (hasExplicitZone) {
    const dt = new Date(trimmed);
    if (Number.isNaN(dt.getTime())) return { dayOfWeek: NaN };
    // Reject calendar-overflow dates (e.g. 2026-02-30T10:00:00Z)
    const inputDatePart = trimmed.slice(0, 10);
    if (!parseStrictIsoCalendarDate(inputDatePart)) return { dayOfWeek: NaN };

    const tz = isValidIanaTimezone(destinationTimezone) ? destinationTimezone : 'UTC';
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      hourCycle: 'h23'
    });
    const parts = formatter.formatToParts(dt);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    const weekday = WEEKDAY_SHORT_MAP[get('weekday')] ?? NaN;
    let hour = Number(get('hour'));
    if (hour === 24) hour = 0;
    const minute = Number(get('minute'));
    const localDateStr = `${get('year')}-${get('month')}-${get('day')}`;
    if (Number.isNaN(weekday) || Number.isNaN(hour) || Number.isNaN(minute)) {
      return { dayOfWeek: NaN };
    }
    return {
      dayOfWeek: weekday,
      minutesOfDay: hour * 60 + minute,
      localDateStr,
      implicitTimezone: false
    };
  }

  // Naive wall-clock ISO without offset (e.g. "2026-11-23T14:00:00"): treat as destination local clock and flag implicitTimezone
  const naiveMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!naiveMatch) return { dayOfWeek: NaN };
  const dtCal = parseStrictIsoCalendarDate(trimmed.slice(0, 10));
  if (!dtCal) return { dayOfWeek: NaN };
  const hour = Number(naiveMatch[4]);
  const minute = Number(naiveMatch[5]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return { dayOfWeek: NaN };
  return {
    dayOfWeek: dtCal.getUTCDay(),
    minutesOfDay: hour * 60 + minute,
    localDateStr: trimmed.slice(0, 10),
    implicitTimezone: true
  };
}

function isScheduleOpenAtClock(
  daysOpen: number[] | undefined,
  openTime: string | undefined,
  closeTime: string | undefined,
  dayOfWeek: number,
  minutesOfDay?: number
): boolean {
  const hasDays = Array.isArray(daysOpen) && daysOpen.length > 0;
  const openM = openTime ? parseClockMinutes(openTime) : null;
  const closeM = closeTime ? parseClockMinutes(closeTime) : null;

  if (minutesOfDay === undefined || openM === null || closeM === null) {
    if (!Number.isNaN(dayOfWeek) && hasDays) {
      return daysOpen!.includes(dayOfWeek);
    }
    return true;
  }

  // Standard intra-day interval (e.g. 09:00-17:00 or 24h 00:00-23:59)
  if (closeM >= openM) {
    if (!Number.isNaN(dayOfWeek) && hasDays && !daysOpen!.includes(dayOfWeek)) {
      return false;
    }
    const endInclusive = closeM === 23 * 60 + 59;
    return minutesOfDay >= openM && (endInclusive ? minutesOfDay <= closeM : minutesOfDay < closeM);
  }

  // Overnight interval crossing midnight (e.g. 20:00-02:00) (F-NEW-3):
  // - Evening leg (>= openM) belongs to current dayOfWeek
  // - Early-morning leg (< closeM) belongs to previous evening's shift ((dayOfWeek + 6) % 7)
  if (minutesOfDay >= openM) {
    return !Number.isNaN(dayOfWeek) && hasDays ? daysOpen!.includes(dayOfWeek) : true;
  }
  if (minutesOfDay < closeM) {
    const prevDay = !Number.isNaN(dayOfWeek) ? (dayOfWeek + 6) % 7 : NaN;
    return !Number.isNaN(prevDay) && hasDays ? daysOpen!.includes(prevDay) : true;
  }
  return false;
}

/**
 * Resolves opening hours faithfully while strictly distinguishing:
 * CONFIRMED_OPEN, CONFIRMED_CLOSED, ESTIMATED_SCHEDULE, STALE, UNKNOWN, UNAVAILABLE (F-DISC-05, F-NEW-3, F-NEW-4, F-NEW-8).
 * Never sets `isOpen: false` merely to represent unknown, unavailable, or stale hours (uses null).
 */
export function resolveCandidateOpeningStatus(
  candidate: DiscoveredPlaceCandidate,
  intent: DiscoveryIntent
): ScoredDiscoveryCandidate['resolvedOpenStatus'] {
  const oh = candidate.openingHours;
  if (!oh || oh.hoursStatus === 'UNKNOWN') {
    return {
      isOpen: null,
      hoursStatus: 'UNKNOWN'
    };
  }
  if (oh.hoursStatus === 'UNAVAILABLE') {
    return {
      isOpen: null,
      hoursStatus: 'UNAVAILABLE'
    };
  }
  if (oh.hoursStatus === 'STALE' || candidate.isStale) {
    return {
      isOpen: null,
      openTime: oh.openTime,
      closeTime: oh.closeTime,
      hoursStatus: 'STALE'
    };
  }

  let evalDayOfWeek = intent.requestedWeekday !== undefined ? intent.requestedWeekday : NaN;
  let evalMinutesOfDay: number | undefined;

  if (intent.targetDateTimeIso && !intent.invalidDateRangeDetected) {
    const clock = extractLocalClockFromIso(intent.targetDateTimeIso, intent.destinationTimezone || 'UTC');
    if (clock.minutesOfDay !== undefined) {
      evalDayOfWeek = clock.dayOfWeek;
      evalMinutesOfDay = clock.minutesOfDay;
    } else if (Number.isNaN(evalDayOfWeek) && !Number.isNaN(clock.dayOfWeek)) {
      evalDayOfWeek = clock.dayOfWeek;
    }
  }

  if (evalMinutesOfDay === undefined && intent.timeOfDay !== 'ANY') {
    const timeWindows: Record<Exclude<DiscoveryTimeOfDay, 'ANY'>, number> = {
      MORNING: 9 * 60,
      AFTERNOON: 14 * 60,
      EVENING: 18 * 60 + 30,
      NIGHT: 21 * 60 + 30
    };
    evalMinutesOfDay = timeWindows[intent.timeOfDay];
  }

  const isOpenBySchedule = isScheduleOpenAtClock(
    oh.daysOpen,
    oh.openTime,
    oh.closeTime,
    evalDayOfWeek,
    evalMinutesOfDay
  );

  // If caller explicitly queried an instant (openNow or targetDateTime) against an otherwise live-verified venue,
  // respect schedule evaluation when live instant closes it; respect CONFIRMED_OPEN/CONFIRMED_CLOSED directly otherwise.
  const effectiveStatus: DiscoveryPlaceHoursStatus = oh.isLiveVerified
    ? isOpenBySchedule
      ? 'CONFIRMED_OPEN'
      : 'CONFIRMED_CLOSED'
    : oh.hoursStatus === 'CONFIRMED_OPEN' || oh.hoursStatus === 'CONFIRMED_CLOSED'
      ? isOpenBySchedule === false && oh.hoursStatus === 'CONFIRMED_OPEN'
        ? 'CONFIRMED_CLOSED'
        : oh.hoursStatus
      : 'ESTIMATED_SCHEDULE';

  return {
    isOpen: effectiveStatus === 'CONFIRMED_OPEN' ? true : effectiveStatus === 'CONFIRMED_CLOSED' ? false : isOpenBySchedule,
    openTime: oh.openTime,
    closeTime: oh.closeTime,
    hoursStatus: effectiveStatus
  };
}

export function applyDiscoveryHardConstraints(
  candidates: DiscoveredPlaceCandidate[],
  intent: DiscoveryIntent,
  prefs: DiscoveryPreferencesResolved
): {
  passed: DiscoveredPlaceCandidate[];
  excludedReasons: string[];
} {
  const passed: DiscoveredPlaceCandidate[] = [];
  const destFiltered = filterCandidatesByDestination(candidates, intent.destinationId);
  const excludedReasons: string[] = [...destFiltered.excludedReasons];

  for (const cand of destFiltered.matched) {
    // 1. Explicitly rejected placeIds
    if (intent.excludedPlaceIds.includes(cand.placeId)) {
      excludedReasons.push(`Excluded '${cand.name}' (${cand.placeId}): explicitly rejected by user/feedback preference.`);
      continue;
    }

    // 2. Excluded categories, subcategories, and fine-grained venue-type tags (F-NEW-1)
    if (intent.excludedCategories.includes(cand.category)) {
      excludedReasons.push(`Excluded '${cand.name}' (${cand.placeId}): category '${cand.category}' explicitly excluded.`);
      continue;
    }
    if (intent.excludedSubCategories.includes(cand.subCategory.toLowerCase())) {
      excludedReasons.push(`Excluded '${cand.name}' (${cand.placeId}): subcategory '${cand.subCategory}' explicitly excluded.`);
      continue;
    }
    if (
      intent.excludedTags.length > 0 &&
      (cand.tags.some((t) => intent.excludedTags.includes(t.toUpperCase())) ||
        (intent.excludedTags.includes('TEMPLE') && /\btemple\b/i.test(cand.name)) ||
        (intent.excludedTags.includes('PALACE') && /\bpalace\b/i.test(cand.name)))
    ) {
      excludedReasons.push(`Excluded '${cand.name}' (${cand.placeId}): matches explicitly excluded venue subtype.`);
      continue;
    }

    // 3. Explicit avoided tags
    if (!intent.overrideStoredDietary && prefs.explicitRejectedTags.some((t) => cand.tags.includes(t))) {
      excludedReasons.push(`Excluded '${cand.name}' (${cand.placeId}): matches explicitly avoided venue tag.`);
      continue;
    }

    // 4. Radius constraint
    const distanceMeters = computeHaversineMeters(intent.destinationCoordinates, cand.coordinates);
    if (distanceMeters > intent.searchRadiusMeters) {
      excludedReasons.push(
        `Excluded '${cand.name}' (${cand.placeId}): distance ${distanceMeters}m exceeds search radius limit of ${intent.searchRadiusMeters}m.`
      );
      continue;
    }

    // 5. Strict locality constraint
    if (intent.strictLocalityOnly && intent.localityFocus) {
      const locLower = intent.localityFocus.toLowerCase();
      const candLoc = `${cand.locality ?? ''} ${cand.address}`.toLowerCase();
      if (!candLoc.includes(locLower)) {
        excludedReasons.push(
          `Excluded '${cand.name}' (${cand.placeId}): outside strictly requested locality '${intent.localityFocus}'.`
        );
        continue;
      }
    }

    // 6. Accessibility hard constraint
    if (intent.accessibilityFilters.length > 0) {
      const supportedAcc = cand.accessibilityFeatures.map((a) => a.toUpperCase());
      const missingAcc = intent.accessibilityFilters.filter((req) => !supportedAcc.includes(req.toUpperCase()));
      if (missingAcc.length > 0 || supportedAcc.length === 0) {
        excludedReasons.push(
          `Excluded '${cand.name}' (${cand.placeId}): lacks required accessibility features [${missingAcc.join(', ') || intent.accessibilityFilters.join(', ')}].`
        );
        continue;
      }
    }

    // 7. Dietary hard constraint (on FOOD items)
    if (intent.dietaryFilters.length > 0 && cand.category === 'FOOD') {
      const supportedDiet = cand.dietaryCompatibility.map((d) => normalizeDietaryToken(d));
      const missingDiet = intent.dietaryFilters.filter((req) => !supportedDiet.includes(req));
      if (missingDiet.length > 0) {
        excludedReasons.push(
          `Excluded '${cand.name}' (${cand.placeId}): incompatible with dietary requirements [${missingDiet.join(', ')}].`
        );
        continue;
      }
    }

    // 8. Strict budget hard exclusion (F-DISC-02: UNKNOWN & UNAVAILABLE cannot satisfy ANY strict affordability ceiling)
    if (intent.strictBudgetFilter && intent.maxBudgetBand) {
      if (cand.priceStatus === 'UNKNOWN' || cand.priceStatus === 'UNAVAILABLE' || !cand.priceBand) {
        excludedReasons.push(
          `Excluded '${cand.name}' (${cand.placeId}): price status '${cand.priceStatus}' is unknown/unverified and cannot confirm strict '${intent.maxBudgetBand}' affordability ceiling.`
        );
        continue;
      }
      if (PRICE_BAND_RANK[cand.priceBand] > PRICE_BAND_RANK[intent.maxBudgetBand]) {
        excludedReasons.push(
          `Excluded '${cand.name}' (${cand.placeId}): priceBand '${cand.priceBand}' exceeds budget filter '${intent.maxBudgetBand}'.`
        );
        continue;
      }
    }

    // 9. Opening hours & weekday checks (F-DISC-05 & F-DISC-10)
    const openStatus = resolveCandidateOpeningStatus(cand, intent);
    if (intent.openNowRequested) {
      if (
        openStatus.hoursStatus === 'CONFIRMED_CLOSED' ||
        openStatus.hoursStatus === 'UNKNOWN' ||
        openStatus.hoursStatus === 'UNAVAILABLE' ||
        openStatus.hoursStatus === 'STALE' ||
        openStatus.isOpen !== true
      ) {
        excludedReasons.push(
          `Excluded '${cand.name}' (${cand.placeId}): opening hours status '${openStatus.hoursStatus}' (isOpen=${String(openStatus.isOpen)}) cannot satisfy open-now filter.`
        );
        continue;
      }
    } else if (intent.requestedWeekday !== undefined) {
      const oh = cand.openingHours;
      if (
        !oh ||
        oh.hoursStatus === 'UNKNOWN' ||
        oh.hoursStatus === 'UNAVAILABLE' ||
        oh.hoursStatus === 'STALE' ||
        !oh.daysOpen ||
        oh.daysOpen.length === 0
      ) {
        excludedReasons.push(
          `Excluded '${cand.name}' (${cand.placeId}): opening schedule unverified/stale for requested weekday (${WEEKDAY_NAMES[intent.requestedWeekday]}).`
        );
        continue;
      }
      if (!oh.daysOpen.includes(intent.requestedWeekday)) {
        excludedReasons.push(
          `Excluded '${cand.name}' (${cand.placeId}): closed on requested weekday (${WEEKDAY_NAMES[intent.requestedWeekday]}).`
        );
        continue;
      }
    }

    // 10. Family suitability enforcement (F-DISC-11)
    if (intent.partyContext === 'FAMILY_WITH_KIDS' || intent.strictFamilySuitability) {
      if (cand.familyFriendly === false || cand.tags.includes('HIGH_SECURITY')) {
        excludedReasons.push(
          `Excluded '${cand.name}' (${cand.placeId}): marked unsuitable for families with children (familyFriendly=false).`
        );
        continue;
      }
      if (intent.strictFamilySuitability && cand.familyFriendly === undefined) {
        excludedReasons.push(
          `Excluded '${cand.name}' (${cand.placeId}): family suitability is unknown/unverified and cannot confirm strict family-friendly requirement.`
        );
        continue;
      }
    }

    passed.push(cand);
  }

  return { passed, excludedReasons };
}

/**
 * Node 7 stage: computes deterministic component & base weighted scores once (F-DISC-12).
 */
export function computePreliminaryScores(
  candidates: DiscoveredPlaceCandidate[],
  intent: DiscoveryIntent,
  prefs: DiscoveryPreferencesResolved
): PreliminaryScoredCandidate[] {
  if (candidates.length === 0) return [];

  const matchingCategoryPool =
    intent.requestedCategories.length > 0
      ? candidates.filter((c) => intent.requestedCategories.includes(c.category))
      : candidates;
  const activePool = matchingCategoryPool.length > 0 ? matchingCategoryPool : candidates;

  return activePool.map((cand) => {
    const distanceMeters = computeHaversineMeters(intent.destinationCoordinates, cand.coordinates);
    const resolvedOpenStatus = resolveCandidateOpeningStatus(cand, intent);
    const matchedReasons: string[] = [];
    const caveats: string[] = [];

    // 1. interestFit [0..1] (explicit prefs outrank inferred RSL!)
    let interestFit = 0.55;
    if (intent.requestedCategories.length > 0) {
      interestFit = intent.requestedCategories.includes(cand.category) ? 0.82 : 0.2;
      if (intent.requestedCategories.includes(cand.category)) {
        matchedReasons.push(`Matches requested ${cand.category.toLowerCase()} focus`);
      }
    } else if (prefs.explicitPreferredCategories.includes(cand.category)) {
      interestFit = 0.9;
      matchedReasons.push(`Matches explicit preferred category (${cand.category})`);
    } else if (prefs.inferredPreferredCategories.includes(cand.category)) {
      interestFit = 0.82;
      matchedReasons.push(`Matches learned category interest (${cand.category})`);
    }

    if (intent.requestedSubCategories.includes(cand.subCategory.toLowerCase())) {
      interestFit = 1.0;
      matchedReasons.push(`Matches specific venue type (${cand.subCategory.replace('_', ' ')})`);
    } else if (prefs.inferredPreferredSubCategories.includes(cand.subCategory.toLowerCase())) {
      interestFit = clamp01(interestFit + 0.08);
    }

    if (intent.keywords.length > 0) {
      const haystack = `${cand.name} ${cand.subCategory} ${cand.tags.join(' ')} ${cand.cuisineTypes.join(' ')} ${cand.craftTypes.join(' ')} ${cand.shortDescription}`.toLowerCase();
      const hits = intent.keywords.filter((kw) => haystack.includes(kw));
      if (hits.length > 0) {
        interestFit = clamp01(interestFit + Math.min(0.15, hits.length * 0.05));
      }
    }

    // 2. preferenceFit [0..1]
    let preferenceFit = 0.65;
    if (intent.dietaryFilters.length > 0 && cand.category === 'FOOD') {
      preferenceFit = 0.95;
      matchedReasons.push(`Supports dietary needs: ${intent.dietaryFilters.join(', ')}`);
    }
    if (intent.accessibilityFilters.length > 0) {
      preferenceFit = clamp01(preferenceFit + 0.05);
      matchedReasons.push(`Accessible: ${intent.accessibilityFilters.join(', ')}`);
    }
    if (cand.priceStatus === 'UNKNOWN' || cand.priceStatus === 'UNAVAILABLE' || !cand.priceBand) {
      preferenceFit = clamp01(preferenceFit - 0.15);
      caveats.push(`Price status is ${cand.priceStatus}; neutral budget score applied without fabricating pricing.`);
    } else if (intent.maxBudgetBand) {
      const diff = PRICE_BAND_RANK[intent.maxBudgetBand] - PRICE_BAND_RANK[cand.priceBand];
      if (diff >= 0) {
        preferenceFit = clamp01(preferenceFit + 0.1);
        matchedReasons.push(`Fits ${intent.maxBudgetBand} budget (${cand.priceBand})`);
      } else {
        preferenceFit = clamp01(preferenceFit - 0.3);
      }
    }
    if (prefs.inferredRejectedTags.some((t) => cand.tags.includes(t))) {
      preferenceFit = clamp01(preferenceFit - 0.25);
      caveats.push('Slightly penalized due to historical tag dislike.');
    }

    // 3. contextualFit [0..1]
    let contextualFit = 0.65;
    if (intent.localityFocus) {
      const candLoc = `${cand.locality ?? ''} ${cand.address}`.toLowerCase();
      if (candLoc.includes(intent.localityFocus.toLowerCase())) {
        contextualFit = clamp01(contextualFit + 0.2);
        matchedReasons.push(`Located in ${cand.locality ?? intent.localityFocus}`);
      }
    }
    if (intent.timeOfDay !== 'ANY' && cand.bestTimeOfDay) {
      if (cand.bestTimeOfDay.includes(intent.timeOfDay) || cand.bestTimeOfDay.includes('ANY')) {
        contextualFit = clamp01(contextualFit + 0.12);
        matchedReasons.push(`Well suited for ${intent.timeOfDay.toLowerCase()} visits`);
      } else {
        contextualFit = clamp01(contextualFit - 0.15);
      }
    }
    if (intent.weatherPreference === 'INDOOR') {
      if (cand.indoorOutdoor === 'INDOOR') {
        contextualFit = clamp01(contextualFit + 0.15);
        matchedReasons.push('Indoor venue suited for weather protection');
      } else if (cand.indoorOutdoor === 'OUTDOOR') {
        contextualFit = clamp01(contextualFit - 0.25);
        caveats.push('Primarily outdoor venue; weather conditions should be checked.');
      }
    }
    if (intent.partyContext === 'FAMILY_WITH_KIDS') {
      if (cand.familyFriendly === true) {
        contextualFit = clamp01(contextualFit + 0.08);
        matchedReasons.push('Verified family friendly');
      } else if (cand.familyFriendly === undefined) {
        caveats.push('Family/kid suitability not explicitly verified in catalog metadata.');
      }
    } else if (intent.partyContext === 'SOLO' && cand.soloFriendly) {
      contextualFit = clamp01(contextualFit + 0.08);
    }

    if (resolvedOpenStatus.hoursStatus === 'CONFIRMED_CLOSED' || (resolvedOpenStatus.hoursStatus === 'ESTIMATED_SCHEDULE' && resolvedOpenStatus.isOpen === false)) {
      contextualFit = clamp01(contextualFit - 0.2);
      caveats.push(
        `Hours (${resolvedOpenStatus.hoursStatus}: ${resolvedOpenStatus.openTime ?? '?'}-${resolvedOpenStatus.closeTime ?? '?'}) fall outside target window.`
      );
    } else if (resolvedOpenStatus.hoursStatus === 'UNKNOWN') {
      contextualFit = clamp01(contextualFit - 0.1);
      caveats.push('Opening hours unknown; verify locally before visiting.');
    } else if (resolvedOpenStatus.hoursStatus === 'UNAVAILABLE') {
      contextualFit = clamp01(contextualFit - 0.1);
      caveats.push('Opening hours feed unavailable; status not verified.');
    } else if (resolvedOpenStatus.hoursStatus === 'STALE') {
      contextualFit = clamp01(contextualFit - 0.15);
      caveats.push('Opening hours record is stale (>24h old); verify live status.');
    } else if (resolvedOpenStatus.hoursStatus === 'ESTIMATED_SCHEDULE') {
      caveats.push('Opening hours reflect static catalog schedule, not live real-time confirmation.');
    }

    // 4. proximityFit [0..1]
    const radiusNorm = Math.max(1000, intent.searchRadiusMeters);
    const proximityFit = clamp01(1 - (Math.min(distanceMeters, radiusNorm) / radiusNorm) * 0.75);

    // 5. ratingSignal [0..1]
    const ratingSignal = computeExpectedRatingSignal(cand);
    if (cand.isStale) {
      caveats.push(`Venue metadata is stale (retrieved at ${cand.retrievedAt}); confirm local status.`);
    }
    if (cand.attributeConflicts && cand.attributeConflicts.length > 0) {
      caveats.push(...cand.attributeConflicts);
    }
    if (cand.supplementalNotes && cand.supplementalNotes.length > 0) {
      caveats.push(...cand.supplementalNotes);
    }

    const baseScore =
      DISCOVERY_RANKING_WEIGHTS.interestFit * interestFit +
      DISCOVERY_RANKING_WEIGHTS.preferenceFit * preferenceFit +
      DISCOVERY_RANKING_WEIGHTS.contextualFit * contextualFit +
      DISCOVERY_RANKING_WEIGHTS.proximityFit * proximityFit +
      DISCOVERY_RANKING_WEIGHTS.ratingSignal * ratingSignal;

    return {
      cand,
      distanceMeters,
      resolvedOpenStatus,
      interestFit,
      preferenceFit,
      contextualFit,
      proximityFit,
      ratingSignal,
      baseScore,
      matchedReasons,
      caveats
    };
  });
}

/**
 * Node 8 stage: applies deterministic greedy MMR diversity selection over pre-scored candidates (F-DISC-12).
 */
export function selectDiversifiedFromPreliminary(
  preliminaries: PreliminaryScoredCandidate[],
  intent: DiscoveryIntent
): {
  scored: ScoredDiscoveryCandidate[];
  places: LocalPlace[];
  diversityMode: 'MULTI_CATEGORY' | 'SINGLE_CATEGORY_FOCUSED' | 'EMPTY';
} {
  if (preliminaries.length === 0) {
    return { scored: [], places: [], diversityMode: 'EMPTY' };
  }

  const diversityMode: 'MULTI_CATEGORY' | 'SINGLE_CATEGORY_FOCUSED' = intent.singleCategoryFocus
    ? 'SINGLE_CATEGORY_FOCUSED'
    : 'MULTI_CATEGORY';

  const pool = [...preliminaries].sort((a, b) => {
    if (Math.abs(b.baseScore - a.baseScore) > 1e-9) return b.baseScore - a.baseScore;
    return a.cand.placeId.localeCompare(b.cand.placeId);
  });

  const selectedScored: ScoredDiscoveryCandidate[] = [];
  const categoryCounts = new Map<DiscoveryCategory, number>();
  const subCategoryCounts = new Map<string, number>();
  const limit = Math.min(intent.maxResults, pool.length);

  while (selectedScored.length < limit && pool.length > 0) {
    let bestIdx = 0;
    let bestTotal = -1;
    let bestDivBonus = 0;

    for (let i = 0; i < pool.length; i++) {
      const item = pool[i]!;
      const catCount = categoryCounts.get(item.cand.category) ?? 0;
      const subCount = subCategoryCounts.get(item.cand.subCategory) ?? 0;

      const divBonus =
        diversityMode === 'MULTI_CATEGORY'
          ? clamp01(1 - 0.45 * catCount - 0.15 * subCount)
          : clamp01(1 - 0.25 * subCount);

      const candidateTotal = item.baseScore + DISCOVERY_RANKING_WEIGHTS.diversityBonus * divBonus;
      if (candidateTotal > bestTotal + 1e-9) {
        bestTotal = candidateTotal;
        bestIdx = i;
        bestDivBonus = divBonus;
      }
    }

    const picked = pool.splice(bestIdx, 1)[0]!;
    categoryCounts.set(picked.cand.category, (categoryCounts.get(picked.cand.category) ?? 0) + 1);
    subCategoryCounts.set(picked.cand.subCategory, (subCategoryCounts.get(picked.cand.subCategory) ?? 0) + 1);

    selectedScored.push({
      candidate: picked.cand,
      distanceMeters: picked.distanceMeters,
      resolvedOpenStatus: picked.resolvedOpenStatus,
      scores: {
        interestFit: roundScore(picked.interestFit),
        preferenceFit: roundScore(picked.preferenceFit),
        contextualFit: roundScore(picked.contextualFit),
        proximityFit: roundScore(picked.proximityFit),
        ratingSignal: roundScore(picked.ratingSignal),
        diversityBonus: roundScore(bestDivBonus),
        totalScore: roundScore(bestTotal)
      },
      matchedReasons: Array.from(new Set(picked.matchedReasons)),
      caveats: Array.from(new Set(picked.caveats))
    });
  }

  const places: LocalPlace[] = selectedScored.map((s) => formatScoredCandidateToLocalPlace(s));
  return { scored: selectedScored, places, diversityMode };
}

export function scoreAndSelectCandidates(
  candidates: DiscoveredPlaceCandidate[],
  intent: DiscoveryIntent,
  prefs: DiscoveryPreferencesResolved
): {
  scored: ScoredDiscoveryCandidate[];
  places: LocalPlace[];
  diversityMode: 'MULTI_CATEGORY' | 'SINGLE_CATEGORY_FOCUSED' | 'EMPTY';
} {
  const preliminaries = computePreliminaryScores(candidates, intent, prefs);
  return selectDiversifiedFromPreliminary(preliminaries, intent);
}

/**
 * Formats scored venue faithfully without converting unknown prices to MEDIUM (F-DISC-02)
 * or unknown/stale/unavailable hours to isOpen:false (F-DISC-05).
 */
export function formatScoredCandidateToLocalPlace(scored: ScoredDiscoveryCandidate): LocalPlace {
  const { candidate, distanceMeters, resolvedOpenStatus, scores, matchedReasons, caveats } = scored;

  const breakdown: DiscoveryScoreBreakdown = { ...scores };
  const resolvedPriceBand: PlacePriceBand | null =
    candidate.priceStatus === 'UNKNOWN' || candidate.priceStatus === 'UNAVAILABLE'
      ? null
      : (candidate.priceBand ?? null);

  const rationaleParts: string[] = [candidate.shortDescription];

  if (matchedReasons.length > 0) {
    rationaleParts.push(`Reasons: ${matchedReasons.join('; ')}.`);
  }
  rationaleParts.push(`Distance: ${distanceMeters}m.`);
  if (resolvedPriceBand === null) {
    rationaleParts.push(`Price: ${candidate.priceStatus}.`);
  } else {
    rationaleParts.push(`Price band: ${resolvedPriceBand} (${candidate.priceStatus.toLowerCase()}).`);
  }
  if (
    resolvedOpenStatus.hoursStatus === 'UNKNOWN' ||
    resolvedOpenStatus.hoursStatus === 'UNAVAILABLE' ||
    resolvedOpenStatus.hoursStatus === 'STALE'
  ) {
    rationaleParts.push(`Hours: ${resolvedOpenStatus.hoursStatus}.`);
  } else {
    rationaleParts.push(
      `Hours (${resolvedOpenStatus.hoursStatus}): ${resolvedOpenStatus.openTime ?? 'N/A'}-${resolvedOpenStatus.closeTime ?? 'N/A'}.`
    );
  }
  rationaleParts.push(`Source: ${candidate.sourceType} (${candidate.verifiedBy}).`);

  return {
    placeId: candidate.placeId,
    name: candidate.name,
    category: candidate.category,
    subCategory: candidate.subCategory,
    coordinates: candidate.coordinates,
    address: candidate.address,
    distanceMeters,
    openingHoursToday: {
      isOpen: resolvedOpenStatus.isOpen,
      openTime: resolvedOpenStatus.openTime,
      closeTime: resolvedOpenStatus.closeTime,
      hoursStatus: resolvedOpenStatus.hoursStatus
    },
    dietaryCompatibility: [...candidate.dietaryCompatibility],
    accessibilityFeatures: [...candidate.accessibilityFeatures],
    priceBand: resolvedPriceBand,
    priceStatus: candidate.priceStatus,
    familyFriendly: candidate.familyFriendly ?? null,
    verifiedBy: candidate.verifiedBy,
    evidenceRationale: rationaleParts.join(' '),
    relevanceScore: breakdown.totalScore,
    scoreBreakdown: breakdown,
    sourceType: candidate.sourceType,
    retrievedAt: candidate.retrievedAt,
    isStale: candidate.isStale,
    matchedReasons,
    caveats,
    tags: [...candidate.tags],
    ...(candidate.attributeConflicts && candidate.attributeConflicts.length > 0
      ? { attributeConflicts: [...candidate.attributeConflicts] }
      : {}),
    ...(candidate.attributeProvenance && Object.keys(candidate.attributeProvenance).length > 0
      ? { attributeProvenance: { ...candidate.attributeProvenance } }
      : {})
  };
}

export function computeExpectedRatingSignal(cand: DiscoveredPlaceCandidate): number {
  const verifiedBonus =
    cand.verifiedBy === 'GOVERNMENT_TOURISM' ? 0.08 : cand.verifiedBy === 'CURATED_PARTNER' ? 0.05 : 0.02;
  let ratingSignal = cand.rating !== undefined ? clamp01(cand.rating / 5) : 0.55;
  ratingSignal = clamp01(ratingSignal + verifiedBonus);
  if (cand.isStale) {
    ratingSignal = clamp01(ratingSignal - 0.15);
  }
  return roundScore(ratingSignal);
}

const NON_VENUE_PROPER_WORDS = new Set([
  'the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'at', 'to', 'for', 'from', 'by', 'with', 'near',
  'curated', 'place', 'places', 'recommendation', 'recommendations', 'recommended', 'venue', 'venues',
  'summary', 'highlights', 'highlight', 'options', 'option', 'dining', 'spot', 'spots', 'traveler', 'travelers',
  'details', 'detail', 'source', 'sources', 'provenance', 'status', 'price', 'prices', 'pricing', 'band',
  'hours', 'fit', 'reasons', 'reason', 'rationale', 'address', 'category', 'categories', 'budget', 'estimated',
  'schedule', 'simulated', 'mock', 'government', 'tourism', 'official', 'partner', 'partners', 'live', 'api',
  'real', 'time', 'feed', 'verified', 'database', 'cache', 'osm', 'grounded', 'community',
  'food', 'scenic', 'artisan', 'culture', 'cultural', 'activity', 'activities', 'coffee', 'shop', 'shops',
  'south', 'north', 'east', 'west', 'indian', 'pure', 'veg', 'vegetarian', 'vegan', 'halal', 'gluten',
  'free', 'jain', 'dairy', 'wheelchair', 'accessible', 'access', 'step', 'family', 'friendly', 'kid', 'kids',
  'open', 'now', 'closed', 'today', 'daily', 'morning', 'afternoon', 'evening', 'night',
  'great', 'news', 'top', 'best', 'good', 'quiet', 'local', 'note', 'please', 'check', 'out', 'all', 'both',
  'these', 'this', 'those', 'that', 'your', 'our', 'their', 'here', 'there', 'overall', 'however', 'instead',
  'enjoy', 'explore', 'discover', 'visit', 'try', 'consider', 'head', 'stop', 'dine', 'safe', 'fallback',
  'inr', 'usd', 'eur', 'gbp', 'rs', 'rupees', 'dollars', 'euros', 'pounds', 'utc', 'ist', 'cet', 'cest',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'entry', 'fee', 'admission', 'complimentary', 'low', 'medium', 'high', 'unknown', 'unavailable', 'stale'
]);

const SENTENCE_NEGATION_GUARD_RX =
  /\b(?:not|no|never|without|neither|nor|unverified|unconfirmed|unknown|unavailable|cannot confirm|not explicitly verified|excluded|omitted|filtered out|waived)\b/i;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitSummaryIntoSentences(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n+|(?<!\d)(?<!\b(?:rs|mr|ms|dr|st|no|approx))\.(?!\d)(?=\s+|$)|[!?]+(?=\s+|$)/gi)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isSentenceNegatingNear(sentence: string, matchIndex: number): boolean {
  const windowStart = Math.max(0, matchIndex - 45);
  const rawWindow = sentence.slice(windowStart, matchIndex);
  // Stop backward lookahead at clause/contrast boundaries so an earlier hedged clause cannot excuse a later positive claim
  const contrastSplit = rawWindow.split(/[,;]|\b(?:but|however|although|whereas|though|yet)\b/i);
  const preWindow = contrastSplit[contrastSplit.length - 1] ?? '';
  return SENTENCE_NEGATION_GUARD_RX.test(preWindow);
}

function attributeSentencePlaces(sentence: string, curatedPlaces: LocalPlace[]): LocalPlace[] {
  if (curatedPlaces.length === 0) return [];
  const lower = sentence.toLowerCase();
  const claimedRanges: Array<[number, number]> = [];
  const attributed: LocalPlace[] = [];

  // Match longest curated names/stems first so overlapping venue names are never conflated
  const sorted = [...curatedPlaces].sort((a, b) => b.name.length - a.name.length);
  for (const p of sorted) {
    const fullLower = p.name.toLowerCase().trim();
    const stem = fullLower.split(/[(&|-]/)[0]?.trim() ?? fullLower;
    const patterns = fullLower === stem || stem.length < 5 ? [fullLower] : [fullLower, stem];
    for (const pat of patterns) {
      if (pat.length < 4) continue;
      const rx = new RegExp(`\\b${escapeRegExp(pat)}\\b`, 'i');
      const m = rx.exec(lower);
      if (m) {
        const start = m.index;
        const end = start + m[0].length;
        const overlapsClaimed = claimedRanges.some(([cs, ce]) => start < ce && end > cs);
        if (!overlapsClaimed) {
          claimedRanges.push([start, end]);
          attributed.push(p);
          break;
        }
      }
    }
  }
  return attributed;
}

function convertDistanceToMeters(val: number, unitRaw: string): number {
  const u = unitRaw.toLowerCase();
  if (u === 'km' || u.startsWith('kilometer') || u.startsWith('kilometre')) return val * 1000;
  if (u === 'mi' || u.startsWith('mile')) return val * 1609.34;
  if (u === 'ft' || u === 'feet') return val * 0.3048;
  return val;
}

/**
 * Verifies post-RSI personalized natural-language summary strictly sentence-by-sentence against
 * curatedPlaces & canonical catalog (F-DISC-12, F-NEW-9, F-3RD-05):
 * blocks excluded or invented venues, fabricated prices in symbols/names, proximity/travel-time
 * hallucinations, ungrounded provenance/hours/ratings/accessibility/family/dietary claims, and
 * emits safe deterministic fallback or empty omission when fallback is empty.
 */
export function verifyPersonalizedSummaryGrounding(
  llmText: string,
  result: DiscoveryAgentResult,
  excludedPlaceIds: string[],
  deterministicFallback: string,
  excludedPlaceNames: string[] = [],
  catalogByPlaceId?: Map<string, DiscoveredPlaceCandidate>
): { text: string; grounded: boolean; reason?: string } {
  const safeFallback = (deterministicFallback ?? '').trim();
  const reject = (reason: string) => ({ text: safeFallback, grounded: false, reason });

  if (!llmText || llmText.trim().length === 0) {
    return reject('Empty LLM summary returned');
  }

  const sentences = splitSummaryIntoSentences(llmText);
  if (sentences.length === 0) {
    return reject('Empty LLM summary after sentence segmentation');
  }

  const curatedPlaces = result.curatedPlaces ?? [];
  const lowerText = llmText.toLowerCase();

  // Build normalized destination & catalog evidence sets
  const currentAnchor = KNOWN_CITY_ANCHORS.find((a) => a.destinationId === result.destinationId);
  const currentDestTokens = new Set<string>(
    [
      currentAnchor?.name.toLowerCase() ?? '',
      ...(currentAnchor?.aliases ?? []),
      ...Object.keys(currentAnchor?.localityCenters ?? {}),
      ...curatedPlaces.flatMap((p) =>
        `${p.name} ${p.address} ${p.subCategory ?? ''} ${p.tags?.join(' ') ?? ''}`
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
      )
    ]
      .flatMap((s) => s.split(/\s+/))
      .filter((w) => w.length >= 2)
  );

  // Build curated full-evidence blobs (by placeId & combined)
  const evidenceByPlaceId = new Map<string, string>();
  for (const p of curatedPlaces) {
    const cat = catalogByPlaceId?.get(p.placeId);
    evidenceByPlaceId.set(
      p.placeId,
      `${p.evidenceRationale} ${cat?.shortDescription ?? ''} ${p.address} ${(p.tags ?? []).join(' ')} ${(p.caveats ?? []).join(' ')}`.toLowerCase()
    );
  }
  const curatedEvidenceBlob = Array.from(evidenceByPlaceId.values()).join(' ');

  // Collect excluded venue names with boundary-safe longest-first variants
  const candidateExcludedNames = new Set<string>(excludedPlaceNames.map((n) => n.trim()).filter((n) => n.length >= 4));
  if (catalogByPlaceId) {
    for (const excludedId of excludedPlaceIds) {
      const catEntry = catalogByPlaceId.get(excludedId);
      if (catEntry) candidateExcludedNames.add(catEntry.name);
    }
  }
  const curatedNameLowers = new Set(curatedPlaces.map((p) => p.name.toLowerCase().trim()));

  // Check excluded placeIds anywhere
  for (const excludedId of excludedPlaceIds) {
    if (excludedId && lowerText.includes(excludedId.toLowerCase())) {
      return reject(`LLM summary referenced hard-excluded place ID '${excludedId}'`);
    }
  }

  const allConfirmedOpen =
    curatedPlaces.length > 0 && curatedPlaces.every((p) => p.openingHoursToday.hoursStatus === 'CONFIRMED_OPEN');
  const anyDefinitelyOpen = curatedPlaces.some((p) => p.openingHoursToday.isOpen === true);
  const allKnownOpen = curatedPlaces.length > 0 && curatedPlaces.every((p) => p.openingHoursToday.isOpen === true);
  const appliedDiet = new Set((result.appliedDietaryFilters ?? []).map((d) => normalizeDietaryToken(d)));

  const dietClaimConfigs: Array<{ token: string; rx: RegExp }> = [
    {
      token: 'VEGAN',
      rx: /(?:(?:\bstrict(?:ly)?|\b100%|\bfiltered\s+(?:for|by)|\bapplied\s+(?:for|to)|\benforced(?:\s+for)?|\bmatched\s+(?:for|your)|\bserves?)\s+(?:your\s+)?vegan\b|\bvegan[- ](?:friendly|certified|compliant|only|options?|menu|match(?:es)?)\b)/gi
    },
    {
      token: 'VEGETARIAN',
      rx: /(?:(?:\bstrict(?:ly)?|\b100%|\bfiltered\s+(?:for|by)|\bapplied\s+(?:for|to)|\benforced(?:\s+for)?|\bmatched\s+(?:for|your)|\bserves?)\s+(?:your\s+)?(?:pure[- ]?)?vegetarian\b|\b(?:pure[- ]?)?vegetarian[- ](?:friendly|certified|compliant|only|options?|menu|match(?:es)?)\b)/gi
    },
    {
      token: 'HALAL',
      rx: /(?:(?:\bstrict(?:ly)?|\b100%|\bfiltered\s+(?:for|by)|\bapplied\s+(?:for|to)|\benforced(?:\s+for)?|\bmatched\s+(?:for|your)|\bserves?)\s+(?:your\s+)?halal\b|\bhalal[- ](?:friendly|certified|compliant|only|options?|menu|match(?:es)?)\b)/gi
    },
    {
      token: 'GLUTEN_FREE',
      rx: /(?:(?:\bstrict(?:ly)?|\b100%|\bfiltered\s+(?:for|by)|\bapplied\s+(?:for|to)|\benforced(?:\s+for)?|\bmatched\s+(?:for|your)|\bserves?)\s+(?:your\s+)?gluten[- ]free\b|\bgluten[- ]free[- ](?:friendly|certified|compliant|only|options?|menu|match(?:es)?)\b)/gi
    },
    {
      token: 'JAIN_FRIENDLY',
      rx: /(?:(?:\bstrict(?:ly)?|\b100%|\bfiltered\s+(?:for|by)|\bapplied\s+(?:for|to)|\bmatched\s+(?:for|your)|\bserves?)\s+(?:your\s+)?jain\b|\bjain[- ](?:friendly|certified|only|options?|menu)\b)/gi
    },
    {
      token: 'DAIRY_FREE',
      rx: /(?:(?:\bstrict(?:ly)?|\b100%|\bfiltered\s+(?:for|by)|\bapplied\s+(?:for|to)|\bmatched\s+(?:for|your)|\bserves?)\s+(?:your\s+)?dairy[- ]free\b|\bdairy[- ]free[- ](?:friendly|only|options?|menu)\b)/gi
    }
  ];

  // === SENTENCE-BY-SENTENCE EVALUATION ===
  for (const sentence of sentences) {
    const sLower = sentence.toLowerCase();
    const targetPlaces = attributeSentencePlaces(sentence, curatedPlaces);
    const scopePlaces = targetPlaces.length > 0 ? targetPlaces : curatedPlaces;

    // 1. Empty curated results check per sentence
    if (curatedPlaces.length === 0) {
      if (
        /\b(confirmed open|open right now|currently open|open now|open daily|free entry|free admission|complimentary|no admission|no charge|verified by|government tourism|curated partner|live api|rated\s+\d|stars?|minutes? away|walking distance|nearby)\b/i.test(
          sentence
        ) ||
        /(?:₹|rs\.?|inr|usd|eur|gbp|\$|€|£)\s*\d+/i.test(sentence) ||
        /\b\d+(?:[.,]\d+)?\s*(?:₹|\$|€|£|rs\.?|inr|usd|eur|gbp|rupees?|dollars?|euros?|pounds?|bucks|m|meters?|km)\b/i.test(sentence)
      ) {
        return reject('LLM summary asserted venue availability, pricing, distance, ratings, or provenance when curatedPlaces is empty');
      }
    }

    // 2. Excluded venue names check per sentence (longest-first to avoid overlapping curated substrings colliding)
    const isExclusionDisclosureSentence = /\b(excluded|filtered out|omitted|not included|skipped|removed)\b/i.test(sentence);
    if (!isExclusionDisclosureSentence) {
      for (const fullName of candidateExcludedNames) {
        if (curatedNameLowers.has(fullName.toLowerCase())) continue;
        const beforePunct = fullName.split(/[(&|-]/)[0]?.trim().toLowerCase() ?? fullName.toLowerCase();
        const words = beforePunct.split(/\s+/).filter(Boolean);
        const variants = [fullName.toLowerCase()];
        if (beforePunct.length >= 5) variants.push(beforePunct);
        if (words.length >= 2) {
          const twoWord = `${words[0]} ${words[1]}`;
          if (twoWord.length >= 8) variants.push(twoWord);
        }
        // Only treat variant match as excluded if it is NOT strictly a substring of an explicitly matched curated venue in this sentence
        for (const v of variants) {
          const rx = new RegExp(`\\b${escapeRegExp(v)}\\b`, 'i');
          const m = rx.exec(sLower);
          if (m) {
            const matchedCuratedCoversIt = targetPlaces.some((tp) => tp.name.toLowerCase().includes(v) && tp.name.length >= v.length);
            if (!matchedCuratedCoversIt) {
              return reject(`LLM summary mentioned hard-excluded venue '${fullName}' as a recommendation`);
            }
          }
        }
      }
    }

    // 3. Invented / unreturned venue name detection & foreign destination leakage
    if (!isExclusionDisclosureSentence) {
      // Mask out verified curated venue names before checking unknown TitleCase or venue phrases
      let maskedSentence = sentence;
      const curatedSortedByLen = [...curatedPlaces].sort((a, b) => b.name.length - a.name.length);
      for (const p of curatedSortedByLen) {
        maskedSentence = maskedSentence.replace(new RegExp(`\\b${escapeRegExp(p.name)}\\b`, 'gi'), ' ');
        const stem = p.name.split(/[(&|-]/)[0]?.trim();
        if (stem && stem.length >= 5) {
          maskedSentence = maskedSentence.replace(new RegExp(`\\b${escapeRegExp(stem)}\\b`, 'gi'), ' ');
        }
      }

      // Reject fabricated hidden-gem status unless backed by catalog
      if (/\b(?:hidden\s+gem|secret\s+gem|top\s+secret\s+gem)\b/i.test(maskedSentence) && !/\bhidden[_ ]gem\b/i.test(curatedEvidenceBlob)) {
        return reject('LLM summary fabricated hidden-gem status not supported by catalog metadata');
      }

      // Check TitleCase multi-word candidate phrases remaining after masking verified curated names
      const properSpanRx = /\b([A-Z][a-zA-Z0-9'&-]{1,}(?:\s+(?:of|and|&|the|at|[A-Z][a-zA-Z0-9'&-]{1,})){1,5})\b/g;
      let pm: RegExpExecArray | null;
      while ((pm = properSpanRx.exec(maskedSentence)) !== null) {
        const span = pm[1]!.trim();
        const spanTokens = span
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter(Boolean);
        // Strip leading non-venue capitalized sentence starter (e.g. "Enjoy Quiet Dining", "Check Out ...")
        const meaningfulTokens = spanTokens.filter((t) => !NON_VENUE_PROPER_WORDS.has(t) && !currentDestTokens.has(t));
        const hasVenueHeadNoun = /\b(?:lounge|bistro|cafe|bakery|restaurant|bar|pub|roastery|museum|park|garden|palace|fort|temple|gallery|bookstore|bookshop|market|bazaar|inn|club|hotel|kitchen|plaza|mall|resort|dhaba|canteen)\b/i.test(
          span
        );
        if (meaningfulTokens.length >= 2 || (meaningfulTokens.length >= 1 && hasVenueHeadNoun)) {
          // Verify span doesn't match curated addresses/localities/names
          const spanLower = span.toLowerCase();
          const inCuratedOrAddress = curatedPlaces.some(
            (p) =>
              p.name.toLowerCase().includes(spanLower) ||
              p.address.toLowerCase().includes(spanLower) ||
              meaningfulTokens.every((t) => `${p.name} ${p.address}`.toLowerCase().includes(t))
          );
          if (!inCuratedOrAddress) {
            return reject(`LLM summary mentioned unreturned or invented venue '${span}' absent from curatedPlaces`);
          }
        }
      }

      // Lowercase recommendation verb + venue pattern
      const lowerVenueRx =
        /\b(?:check\s+out|visit|try|recommend|head\s+to|dine\s+at|stop\s+by|explore)\s+(?:the\s+)?([a-z][a-z0-9'&-]+(?:\s+[a-z0-9'&-]+){1,4}\s+(?:lounge|bistro|cafe|bakery|restaurant|bar|pub|roastery|museum|park|garden|palace|fort|temple|gallery|bookstore|bookshop|bazaar|inn|kitchen))\b/gi;
      let lm: RegExpExecArray | null;
      while ((lm = lowerVenueRx.exec(maskedSentence)) !== null) {
        const phrase = lm[1]!.trim().toLowerCase();
        const meaningful = phrase.split(/\s+/).filter((w) => !NON_VENUE_PROPER_WORDS.has(w) && !currentDestTokens.has(w));
        if (meaningful.length >= 1) {
          const matchesCurated = curatedPlaces.some((p) => p.name.toLowerCase().includes(phrase));
          if (!matchesCurated) {
            return reject(`LLM summary recommended unreturned venue '${lm[1]}' absent from curatedPlaces`);
          }
        }
      }

      // Foreign destination leakage check (F-3RD-02)
      for (const anchor of KNOWN_CITY_ANCHORS) {
        if (anchor.destinationId === result.destinationId || isDestinationMatch(anchor.destinationId, result.destinationId)) continue;
        for (const alias of anchor.aliases) {
          const rx = new RegExp(`\\b${escapeRegExp(alias)}\\b`, 'i');
          const m = rx.exec(maskedSentence);
          if (m && !isSentenceNegatingNear(maskedSentence, m.index)) {
            const partOfCurrent = currentDestTokens.has(alias.toLowerCase());
            if (!partOfCurrent && !/\bfrom\s+/i.test(maskedSentence.slice(Math.max(0, m.index - 12), m.index))) {
              return reject(`LLM summary referenced foreign destination '${alias}' (${anchor.destinationId}) instead of '${result.destinationId}'`);
            }
          }
        }
      }
    }

    // 4. Price & Currency Truthfulness (symbols, ISO codes, words pre/post number, ranges, per-person, complimentary/free)
    const allowedEvidenceBlob =
      targetPlaces.length > 0
        ? targetPlaces.map((p) => evidenceByPlaceId.get(p.placeId) ?? '').join(' ')
        : curatedEvidenceBlob;

    const currencyRegexes = [
      /(?:₹|\$|€|£|\b(?:rs\.?|inr|usd|eur|gbp))\s*(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|to)\s*(?:₹|\$|€|£|\b(?:rs\.?|inr|usd|eur|gbp))?\s*(\d+(?:[.,]\d+)?))?/gi,
      /\b(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:[.,]\d+)?))?\s*(?:₹|\$|€|£|\b(?:rs\.?|inr|usd|eur|gbp|rupees?|dollars?|euros?|pounds?|bucks)\b)/gi,
      /\b(\d+(?:[.,]\d+)?)\s*(?:per\s+person|per\s+guest|pp\b|total(?:\s+cost)?)\b/gi,
      /\b(?:entry\s+fee|admission|ticket(?:\s+price)?|costs?)\s+(?:is\s+|of\s+|around\s+|only\s+)?(\d+(?:[.,]\d+)?)\b/gi
    ];
    for (const rx of currencyRegexes) {
      let pm: RegExpExecArray | null;
      while ((pm = rx.exec(sentence)) !== null) {
        const matchedStr = pm[0]!.trim();
        const num1 = pm[1];
        const num2 = pm[2];
        const tokenMatchedEvidence =
          allowedEvidenceBlob.includes(matchedStr.toLowerCase()) ||
          (num1 !== undefined && new RegExp(`(?:₹|\\$|€|£|rs\\.?|inr|usd|eur|gbp|rupees?|dollars?|euros?|pounds?)\\s*${escapeRegExp(num1)}|${escapeRegExp(num1)}\\s*(?:inr|usd|eur|gbp|rupees?|dollars?|euros?|pounds?)`, 'i').test(allowedEvidenceBlob));
        if (!tokenMatchedEvidence && (!num2 || !allowedEvidenceBlob.includes(num2))) {
          return reject(`LLM summary introduced ungrounded numeric price '${matchedStr}' absent from validated catalog`);
        }
      }
    }

    const freeRx =
      /\b(free\s+entry|free\s+admission|completely\s+free|no\s+admission(?:\s+fee)?|no\s+cover\s+charge|no\s+charge|no\s+cost|zero\s+cost|complimentary(?:\s+(?:entry|admission|access|tours?))?|costs?\s+nothing|free\s+of\s+charge)\b/gi;
    let fm: RegExpExecArray | null;
    while ((fm = freeRx.exec(sentence)) !== null) {
      if (!isSentenceNegatingNear(sentence, fm.index)) {
        const okFree =
          targetPlaces.length > 0
            ? targetPlaces.every((p) => p.priceBand === 'FREE' && (p.priceStatus === 'CONFIRMED' || p.priceStatus === 'ESTIMATED'))
            : curatedPlaces.some((p) => p.priceBand === 'FREE' && (p.priceStatus === 'CONFIRMED' || p.priceStatus === 'ESTIMATED'));
        if (!okFree) {
          return reject(`LLM summary claimed '${fm[0]}' unsupported by FREE priceBand`);
        }
      }
    }

    const budgetAdjRx = /\b(within\s+(?:your\s+)?budget|budget[- ]friendly|cheap|affordable|inexpensive)\b/gi;
    let bm: RegExpExecArray | null;
    while ((bm = budgetAdjRx.exec(sentence)) !== null) {
      if (!isSentenceNegatingNear(sentence, bm.index)) {
        const okKnownPrice =
          scopePlaces.length > 0 && scopePlaces.some((p) => p.priceStatus === 'CONFIRMED' || p.priceStatus === 'ESTIMATED');
        if (!okKnownPrice) {
          return reject('LLM summary claimed venues fit budget despite UNKNOWN/UNAVAILABLE pricing');
        }
      }
    }

    // 5. Proximity, Distance & Travel-Time Truthfulness
    const travelTimeRx =
      /\b(?:\d+(?:\s*[-–to]+\s*\d+)?\s*(?:-| )?(?:min(?:ute)?s?|hrs?|hours?)\s*(?:walk(?:ing)?|away|drive|ride|commute|by\s+(?:foot|cab|car|auto|metro))\b|minutes?\s+away|hours?\s+away)\b/gi;
    let tm: RegExpExecArray | null;
    while ((tm = travelTimeRx.exec(sentence)) !== null) {
      if (!isSentenceNegatingNear(sentence, tm.index) && !allowedEvidenceBlob.includes(tm[0]!.toLowerCase())) {
        return reject(`LLM summary fabricated travel time/duration claim '${tm[0]}' without routing evidence`);
      }
    }

    const numericDistRx = /\b(\d+(?:[.,]\d+)?)\s*(m|meters?|metres?|km|kilometers?|kilometres?|miles?|mi|ft|feet)\b/gi;
    let dm: RegExpExecArray | null;
    while ((dm = numericDistRx.exec(sentence)) !== null) {
      const rawVal = Number(dm[1]!.replace(',', '.'));
      const claimedMeters = convertDistanceToMeters(rawVal, dm[2]!);
      if (!Number.isFinite(claimedMeters) || scopePlaces.length === 0) {
        return reject(`LLM summary made distance claim '${dm[0]}' without valid curated venue distance evidence`);
      }
      const distMatched = scopePlaces.some((p) => {
        if (typeof p.distanceMeters !== 'number' || !Number.isFinite(p.distanceMeters)) return false;
        const tol = Math.max(25, p.distanceMeters * 0.25);
        return Math.abs(claimedMeters - p.distanceMeters) <= tol;
      });
      if (!distMatched) {
        return reject(`LLM summary stated unsupported distance '${dm[0]}' (~${Math.round(claimedMeters)}m) inconsistent with computed coordinates`);
      }
    }

    const qualProxRx =
      /\b(right\s+next\s+door|next\s+door|steps\s+away|a\s+stone'?s\s+throw|within\s+walking\s+distance|walking\s+distance|short\s+walk|nearby|close\s+by)\b/gi;
    let qm: RegExpExecArray | null;
    while ((qm = qualProxRx.exec(sentence)) !== null) {
      if (isSentenceNegatingNear(sentence, qm.index)) continue;
      if (scopePlaces.length === 0) {
        return reject(`LLM summary made proximity claim '${qm[0]}' with no curated places`);
      }
      const phrase = qm[0]!.toLowerCase();
      const maxAllowedMeters =
        phrase.includes('next door') || phrase.includes('steps away') || phrase.includes('stone')
          ? 150
          : phrase.includes('walk')
            ? 800
            : 3000;
      const proxSupported =
        targetPlaces.length > 0
          ? targetPlaces.every((p) => typeof p.distanceMeters === 'number' && Number.isFinite(p.distanceMeters) && p.distanceMeters <= maxAllowedMeters)
          : curatedPlaces.some((p) => typeof p.distanceMeters === 'number' && Number.isFinite(p.distanceMeters) && p.distanceMeters <= maxAllowedMeters);
      if (!proxSupported) {
        return reject(`LLM summary claimed '${qm[0]}' exceeding distance threshold (${maxAllowedMeters}m)`);
      }
    }

    // 6. Rating truthfulness per sentence
    const ratingRx = /\b(?:rated\s+)?([0-5](?:\.\d+)?)\s*(?:\/\s*5|stars?|out of 5)\b|\brated\s+([0-5](?:\.\d+)?)\b/gi;
    let rm: RegExpExecArray | null;
    while ((rm = ratingRx.exec(sentence)) !== null) {
      const val = Number(rm[1] ?? rm[2]);
      if (Number.isFinite(val)) {
        const ratingsForScope = new Set<number>();
        if (catalogByPlaceId) {
          for (const p of scopePlaces) {
            const cat = catalogByPlaceId.get(p.placeId);
            if (typeof cat?.rating === 'number') ratingsForScope.add(cat.rating);
          }
        }
        const supported = Array.from(ratingsForScope).some((r) => Math.abs(r - val) <= 0.05);
        if (!supported) {
          return reject(`LLM summary introduced fabricated rating '${val}' not supported by canonical catalog`);
        }
      }
    }

    // 7. Provenance & Live API truthfulness per sentence
    if (
      /\b(government tourism|official government verified|government feed)\b/i.test(sentence) &&
      !(targetPlaces.length > 0
        ? targetPlaces.every((p) => p.verifiedBy === 'GOVERNMENT_TOURISM' || p.sourceType === 'GOVERNMENT_FEED')
        : curatedPlaces.some((p) => p.verifiedBy === 'GOVERNMENT_TOURISM' || p.sourceType === 'GOVERNMENT_FEED'))
    ) {
      return reject('LLM summary claimed GOVERNMENT_TOURISM verification unsupported by attributed venue(s)');
    }
    if (
      /\b(curated partner verified|verified curated partner)\b/i.test(sentence) &&
      !(targetPlaces.length > 0
        ? targetPlaces.every((p) => p.verifiedBy === 'CURATED_PARTNER')
        : curatedPlaces.some((p) => p.verifiedBy === 'CURATED_PARTNER'))
    ) {
      return reject('LLM summary claimed CURATED_PARTNER verification unsupported by attributed venue(s)');
    }
    if (
      /\b(live api|live verified|real[- ]time api|real[- ]time feed)\b/i.test(sentence) &&
      !(targetPlaces.length > 0
        ? targetPlaces.every((p) => p.sourceType === 'LIVE_API')
        : curatedPlaces.some((p) => p.sourceType === 'LIVE_API'))
    ) {
      return reject('LLM summary claimed LIVE_API/real-time feed unsupported by sourceType');
    }

    // 8. Opening Hours & Schedule Paraphrases per sentence
    const confirmedOpenRx = /\b(confirmed open right now|verified live open|guaranteed open now)\b/i;
    const cm = confirmedOpenRx.exec(sentence);
    if (cm && !isSentenceNegatingNear(sentence, cm.index)) {
      const okConfirmed =
        targetPlaces.length > 0
          ? targetPlaces.every((p) => p.openingHoursToday.hoursStatus === 'CONFIRMED_OPEN')
          : allConfirmedOpen;
      if (!okConfirmed) {
        return reject('LLM summary claimed confirmed live opening hours unsupported by catalog hoursStatus');
      }
    }

    const currentlyOpenRx = /\b(open right now|currently open|open now|open today|is open|are open)\b/i;
    const om = currentlyOpenRx.exec(sentence);
    if (om && !isSentenceNegatingNear(sentence, om.index)) {
      const okOpen =
        targetPlaces.length > 0
          ? targetPlaces.every((p) => p.openingHoursToday.isOpen === true)
          : /\ball\b/i.test(sentence)
            ? allKnownOpen
            : anyDefinitelyOpen;
      if (!okOpen) {
        return reject('LLM summary claimed venues are currently open despite closed/UNKNOWN/UNAVAILABLE/STALE status');
      }
    }

    const dailyRx = /\bopen\s+daily\b/i;
    const dlm = dailyRx.exec(sentence);
    if (dlm && !isSentenceNegatingNear(sentence, dlm.index)) {
      const okDaily =
        scopePlaces.length > 0 &&
        scopePlaces.some((p) => {
          const cat = catalogByPlaceId?.get(p.placeId);
          return !p.isStale && (cat?.openingHours?.daysOpen?.length ?? 0) === 7;
        });
      if (!okDaily) {
        return reject('LLM summary claimed "open daily" without 7-day non-stale catalog verification');
      }
    }

    const midnightRx = /\buntil\s+midnight\b|\bopen\s+24\/7\b|\bopen\s+24\s+hours\b/i;
    const mm = midnightRx.exec(sentence);
    if (mm && !isSentenceNegatingNear(sentence, mm.index)) {
      const want247 = /24/.test(mm[0]!);
      const okSchedule =
        scopePlaces.length > 0 &&
        scopePlaces.some((p) => {
          if (want247) {
            return p.openingHoursToday.openTime === '00:00' && p.openingHoursToday.closeTime === '23:59';
          }
          return (
            p.openingHoursToday.closeTime === '00:00' ||
            p.openingHoursToday.closeTime === '23:59' ||
            p.openingHoursToday.closeTime === '24:00'
          );
        });
      if (!okSchedule) {
        return reject(`LLM summary claimed '${mm[0]}' unsupported by venue openingHours`);
      }
    }

    // 9. Accessibility truthfulness per sentence
    const accClaimRx = /\b(wheelchair accessible|step[- ]free access|ramp access|elevator access)\b/i;
    const am = accClaimRx.exec(sentence);
    if (am && !isSentenceNegatingNear(sentence, am.index)) {
      const checkTargets = targetPlaces.length > 0 ? targetPlaces : curatedPlaces;
      const hasAcc =
        targetPlaces.length > 0
          ? checkTargets.every((p) =>
              p.accessibilityFeatures.some((a) => ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS', 'ELEVATOR_ACCESS'].includes(a.toUpperCase()))
            )
          : checkTargets.some((p) =>
              p.accessibilityFeatures.some((a) => ['WHEELCHAIR_ACCESSIBLE', 'RAMP_ACCESS', 'ELEVATOR_ACCESS'].includes(a.toUpperCase()))
            );
      if (!hasAcc) {
        return reject('LLM summary claimed accessibility unsupported by attributed venue(s)');
      }
    }

    // 10. Family suitability truthfulness strictly per sentence (never let Sentence 1 mask Sentence 2)
    const famClaimRx =
      /\b(family[- ]friendly|kid[- ]friendly|child[- ]friendly|confirmed family[- ]friendly|verified safe for kids|guaranteed kid[- ]friendly|great for kids|ideal for kids|ideal for families|suitable for (?:kids|children|families))\b/i;
    const fmm = famClaimRx.exec(sentence);
    if (
      fmm &&
      !isSentenceNegatingNear(sentence, fmm.index) &&
      !/\bnot\s+(?:great|ideal|suitable|safe)\s+for\s+(?:kids|children|families)\b/i.test(sentence)
    ) {
      const okFam =
        targetPlaces.length > 0
          ? targetPlaces.every((p) => p.familyFriendly === true)
          : curatedPlaces.some((p) => p.familyFriendly === true);
      if (!okFam) {
        return reject('LLM summary claimed confirmed family suitability unsupported by attributed venue(s)');
      }
    }

    // 11. Dietary filter & compatibility truthfulness strictly per sentence
    for (const dc of dietClaimConfigs) {
      dc.rx.lastIndex = 0;
      const dcm = dc.rx.exec(sentence);
      if (dcm && !isSentenceNegatingNear(sentence, dcm.index)) {
        const isFilterAssertion = /\b(filtered|enforced|applied|only|all|matches?)\b/i.test(dcm[0]!);
        if (targetPlaces.length > 0) {
          const targetSupportsDiet = targetPlaces.every((p) =>
            p.dietaryCompatibility.map((d) => normalizeDietaryToken(d)).includes(dc.token)
          );
          if (!targetSupportsDiet || (isFilterAssertion && !appliedDiet.has(dc.token))) {
            return reject(`LLM summary falsely claimed dietary attribute '${dc.token}' in sentence`);
          }
        } else if (!appliedDiet.has(dc.token)) {
          return reject(`LLM summary falsely claimed dietary preference '${dc.token}' was applied`);
        }
      }
    }
  }

  return { text: llmText.trim(), grounded: true };
}

export function buildDiscoveryAgentResult(params: {
  intent: DiscoveryIntent;
  places: LocalPlace[];
  hardExclusionsApplied: string[];
  totalEvaluated: number;
  diversityMode: 'MULTI_CATEGORY' | 'SINGLE_CATEGORY_FOCUSED' | 'EMPTY';
}): DiscoveryAgentResult {
  const categoryDistribution: Record<string, number> = {};
  for (const place of params.places) {
    categoryDistribution[place.category] = (categoryDistribution[place.category] ?? 0) + 1;
  }

  const querySummary = params.intent.clarificationRequired
    ? `Clarification requested: ${params.intent.clarificationQuestion}`
    : `Evaluated ${params.totalEvaluated} candidate venues in ${params.intent.destinationName} within ${params.intent.searchRadiusMeters}m; returned ${params.places.length} ranked places (${params.hardExclusionsApplied.length} hard exclusions applied).`;

  return {
    destinationId: params.intent.destinationId,
    searchRadiusMeters: params.intent.searchRadiusMeters,
    curatedPlaces: params.places,
    appliedDietaryFilters: params.intent.dietaryFilters,
    appliedAccessibilityFilters: params.intent.accessibilityFilters,
    clarificationRequired: params.intent.clarificationRequired,
    clarificationQuestion: params.intent.clarificationQuestion,
    querySummary,
    hardExclusionsApplied: params.hardExclusionsApplied,
    diversitySummary: {
      totalEvaluated: params.totalEvaluated,
      returnedCount: params.places.length,
      categoryDistribution,
      diversityMode: params.places.length === 0 ? 'EMPTY' : params.diversityMode
    },
    appliedFilters: {
      requestedCategories: params.intent.requestedCategories,
      excludedCategories: params.intent.excludedCategories,
      maxBudgetBand: params.intent.maxBudgetBand,
      strictBudgetFilter: params.intent.strictBudgetFilter,
      strictFamilySuitability: params.intent.strictFamilySuitability,
      requestedWeekday: params.intent.requestedWeekday,
      localityFocus: params.intent.localityFocus,
      openNowRequested: params.intent.openNowRequested,
      timeOfDay: params.intent.timeOfDay,
      destinationTimezone: params.intent.destinationTimezone,
      destinationTimezoneProvenance: params.intent.destinationTimezoneProvenance,
      travelerTimezone: params.intent.travelerTimezone
    },
    rankingWeightsUsed: { ...DISCOVERY_RANKING_WEIGHTS }
  };
}
