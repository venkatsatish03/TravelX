/**
 * Utility for normalizing destination location hierarchies into canonical
 * { country, city, area } representations.
 *
 * Geographical Hierarchy:
 *   Sub-district / Neighborhood (e.g. Kabukicho)
 *       --> inside Area / Ward / District (e.g. Shinjuku)
 *           --> inside City / Metropolis (e.g. Tokyo)
 *               --> inside Country (e.g. Japan)
 */

export interface NormalizedLocation {
  country: string | null;
  city: string | null;
  area: string | null;
  subArea: string | null;
  destination: string;
  isAmbiguous?: boolean;
  warnings?: string[];
}

// Well-known micro-district to ward/district, city and country mappings
const SUB_AREA_MAP: Record<string, { area: string; city: string; country: string }> = {
  kabukicho: { area: 'Shinjuku', city: 'Tokyo', country: 'Japan' },
  'kabuki-cho': { area: 'Shinjuku', city: 'Tokyo', country: 'Japan' },
};

// Well-known neighborhood / ward / district to city and country mappings
const AREA_TO_CITY_MAP: Record<string, { city: string; country: string }> = {
  // Tokyo, Japan
  shinjuku: { city: 'Tokyo', country: 'Japan' },
  kabukicho: { city: 'Tokyo', country: 'Japan' },
  'kabuki-cho': { city: 'Tokyo', country: 'Japan' },
  roppongi: { city: 'Tokyo', country: 'Japan' },
  shibuya: { city: 'Tokyo', country: 'Japan' },
  ginza: { city: 'Tokyo', country: 'Japan' },
  akihabara: { city: 'Tokyo', country: 'Japan' },
  asakusa: { city: 'Tokyo', country: 'Japan' },
  ueno: { city: 'Tokyo', country: 'Japan' },
  harajuku: { city: 'Tokyo', country: 'Japan' },
  ikebukuro: { city: 'Tokyo', country: 'Japan' },
  chiyoda: { city: 'Tokyo', country: 'Japan' },
  minato: { city: 'Tokyo', country: 'Japan' },
  odaiba: { city: 'Tokyo', country: 'Japan' },

  // Paris, France
  montmartre: { city: 'Paris', country: 'France' },
  chatelet: { city: 'Paris', country: 'France' },
  châtelet: { city: 'Paris', country: 'France' },
  'le marais': { city: 'Paris', country: 'France' },
  marais: { city: 'Paris', country: 'France' },
  'latin quarter': { city: 'Paris', country: 'France' },
  pigalle: { city: 'Paris', country: 'France' },

  // Barcelona, Spain
  'gothic quarter': { city: 'Barcelona', country: 'Spain' },
  'barri gotic': { city: 'Barcelona', country: 'Spain' },
  'el raval': { city: 'Barcelona', country: 'Spain' },
  raval: { city: 'Barcelona', country: 'Spain' },
  eixample: { city: 'Barcelona', country: 'Spain' },
  gracia: { city: 'Barcelona', country: 'Spain' },

  // London, UK
  soho: { city: 'London', country: 'United Kingdom' },
  westminster: { city: 'London', country: 'United Kingdom' },
  camden: { city: 'London', country: 'United Kingdom' },
  'covent garden': { city: 'London', country: 'United Kingdom' },

  // New York, US
  manhattan: { city: 'New York', country: 'United States' },
  brooklyn: { city: 'New York', country: 'United States' },
  queens: { city: 'New York', country: 'United States' },
  'times square': { city: 'New York', country: 'United States' },
};

// Known city-to-country mapping
const CITY_TO_COUNTRY_MAP: Record<string, string> = {
  tokyo: 'Japan',
  kyoto: 'Japan',
  osaka: 'Japan',
  paris: 'France',
  nice: 'France',
  lyon: 'France',
  london: 'United Kingdom',
  manchester: 'United Kingdom',
  edinburgh: 'United Kingdom',
  madrid: 'Spain',
  barcelona: 'Spain',
  berlin: 'Germany',
  frankfurt: 'Germany',
  munich: 'Germany',
  hamburg: 'Germany',
  rome: 'Italy',
  milan: 'Italy',
  mumbai: 'India',
  delhi: 'India',
  'new york': 'United States',
};

// Canonical country naming map (ISO codes & common aliases)
const CANONICAL_COUNTRY_MAP: Record<string, string> = {
  jp: 'Japan',
  japan: 'Japan',
  fr: 'France',
  france: 'France',
  uk: 'United Kingdom',
  gb: 'United Kingdom',
  'united kingdom': 'United Kingdom',
  great_britain: 'United Kingdom',
  es: 'Spain',
  spain: 'Spain',
  de: 'Germany',
  germany: 'Germany',
  in: 'India',
  india: 'India',
  us: 'United States',
  usa: 'United States',
  'united states': 'United States',
  it: 'Italy',
  italy: 'Italy',
};

export class LocationNormalizer {
  /**
   * Validates whether raw input string contains meaningful geographical text.
   * Rejects empty, whitespace-only, numeric-only, or symbol-only strings.
   */
  static isValidLocationString(text?: string | null): boolean {
    if (!text) return false;
    const trimmed = text.trim();
    if (trimmed.length < 2) return false;
    // Must contain at least one letter (Unicode-aware for international scripts)
    return /\p{L}/u.test(trimmed);
  }

  /**
   * Normalizes destination input into canonical { country, city, area, subArea } representation.
   * Guaranteed never to copy country into city and never swap city and neighborhood.
   */
  static normalize(raw: {
    destination?: string;
    country?: string;
    city?: string;
    area?: string;
    subArea?: string;
  }): NormalizedLocation {
    const warnings: string[] = [];
    let country: string | null = raw.country?.trim() || null;
    let city: string | null = raw.city?.trim() || null;
    let area: string | null = raw.area?.trim() || null;
    let subArea: string | null = raw.subArea?.trim() || null;

    // Canonicalize country if provided
    if (country) {
      const canonical = CANONICAL_COUNTRY_MAP[country.toLowerCase()];
      if (canonical) country = canonical;
    }

    // 1. Detect if country was accidentally duplicated into city
    if (country && city && country.toLowerCase() === city.toLowerCase()) {
      city = null;
    }

    // 2. Detect and correct inverted city and area in structured objects
    // e.g. city: "Shinjuku", area: "Tokyo"
    if (city) {
      const cityLower = city.toLowerCase();
      const areaLookup = AREA_TO_CITY_MAP[cityLower];

      if (areaLookup) {
        // The value in 'city' is actually an area / neighborhood (e.g. Shinjuku)
        const trueCity = areaLookup.city; // e.g. Tokyo

        if (area) {
          const areaLower = area.toLowerCase();
          if (areaLower === trueCity.toLowerCase()) {
            // Inverted case: city was "Shinjuku", area was "Tokyo"
            area = city;
            city = trueCity;
          } else {
            // Nested case: e.g. city was "Shinjuku", area was "Kabukicho"
            subArea = area;
            area = city;
            city = trueCity;
          }
        } else {
          // area was missing, city was "Shinjuku"
          area = city;
          city = trueCity;
        }

        if (!country) {
          country = areaLookup.country;
        }
      }
    }

    // 3. Detect if 'area' is actually a known city while 'city' is an area or missing
    if (area && !city) {
      const areaLower = area.toLowerCase();
      const mappedCountry = CITY_TO_COUNTRY_MAP[areaLower];
      if (mappedCountry) {
        city = area;
        area = null;
        if (!country) country = mappedCountry;
      }
    }

    // 4. Resolve country from city if missing
    if (!country && city) {
      const mappedCountry = CITY_TO_COUNTRY_MAP[city.toLowerCase()];
      if (mappedCountry) {
        country = mappedCountry;
      }
    }

    // 5. If destination string is empty, synthesize canonical string from structured fields
    if (!raw.destination || raw.destination.trim().length === 0) {
      if (country) {
        const parts: string[] = [];
        if (subArea) parts.push(subArea);
        if (area) parts.push(area);
        if (city) parts.push(city);
        parts.push(country);
        return {
          country,
          city,
          area,
          subArea,
          destination: parts.join(', '),
        };
      }
      return {
        country: null,
        city: null,
        area: null,
        subArea: null,
        destination: 'Unknown',
        isAmbiguous: true,
        warnings: ['Empty destination input'],
      };
    }

    // 6. Parse destination string (comma-separated tokens)
    const rawDest = raw.destination.trim();
    const parts = rawDest
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    // Case A: 4 or more tokens: e.g. ["Kabukicho", "Shinjuku", "Tokyo", "Japan"]
    if (parts.length >= 4) {
      const countryToken = parts[parts.length - 1];
      const cityToken = parts[parts.length - 2];
      const districtToken = parts[parts.length - 3];
      const subDistrictToken = parts.slice(0, parts.length - 3).join(', ');

      const canonicalCountry = CANONICAL_COUNTRY_MAP[countryToken.toLowerCase()] || countryToken;
      const resolvedCity = city || cityToken;
      const resolvedArea = area || districtToken;
      const resolvedSubArea = subArea || subDistrictToken;

      return {
        country: country || canonicalCountry,
        city: resolvedCity,
        area: resolvedArea,
        subArea: resolvedSubArea,
        destination: `${resolvedSubArea}, ${resolvedArea}, ${resolvedCity}, ${country || canonicalCountry}`,
      };
    }

    // Case B: 3 tokens: e.g. ["Shinjuku", "Tokyo", "Japan"] or ["Kabukicho", "Tokyo", "Japan"] or ["Tokyo", "Shinjuku", "Japan"]
    if (parts.length === 3) {
      const p0 = parts[0];
      const p1 = parts[1];
      const p2 = parts[2];
      const canonicalCountry = CANONICAL_COUNTRY_MAP[p2.toLowerCase()] || p2;

      // Check if p0 is a known subArea (e.g. "Kabukicho, Tokyo, Japan")
      const subLookup = SUB_AREA_MAP[p0.toLowerCase()];
      if (
        subLookup &&
        (subLookup.city.toLowerCase() === p1.toLowerCase() ||
          subLookup.area.toLowerCase() === p1.toLowerCase())
      ) {
        return {
          country: country || canonicalCountry || subLookup.country,
          city: city || (subLookup.city.toLowerCase() === p1.toLowerCase() ? p1 : subLookup.city),
          area: area || subLookup.area,
          subArea: subArea || p0,
          destination: `${p0}, ${subLookup.area}, ${p1}, ${country || canonicalCountry || subLookup.country}`,
        };
      }

      // Check if p0 is a known area of p1 (e.g. "Shinjuku, Tokyo, Japan")
      const p0Area = AREA_TO_CITY_MAP[p0.toLowerCase()];
      if (p0Area && p0Area.city.toLowerCase() === p1.toLowerCase()) {
        return {
          country: country || canonicalCountry,
          city: city || p1,
          area: area || p0,
          subArea: null,
          destination: `${p0}, ${p1}, ${country || canonicalCountry}`,
        };
      }

      // Check inverted: [Tokyo, Shinjuku, Japan]
      const p1Area = AREA_TO_CITY_MAP[p1.toLowerCase()];
      if (p1Area && p1Area.city.toLowerCase() === p0.toLowerCase()) {
        return {
          country: country || canonicalCountry,
          city: city || p0,
          area: area || p1,
          subArea: null,
          destination: `${p1}, ${p0}, ${country || canonicalCountry}`,
        };
      }

      // Default 3-token: [Area, City, Country]
      return {
        country: country || canonicalCountry,
        city: city || p1,
        area: area || p0,
        subArea: null,
        destination: `${p0}, ${p1}, ${country || canonicalCountry}`,
      };
    }

    // Case C: 2 tokens: e.g. "Tokyo, Japan" or "Shinjuku, Japan"
    if (parts.length === 2) {
      const first = parts[0];
      const second = parts[1];
      const canonicalSecond = CANONICAL_COUNTRY_MAP[second.toLowerCase()] || second;

      // Check if first is a sub-area (e.g. "Kabukicho, Japan")
      const subLookup = SUB_AREA_MAP[first.toLowerCase()];
      if (subLookup) {
        return {
          country: country || canonicalSecond || subLookup.country,
          city: city || subLookup.city,
          area: area || subLookup.area,
          subArea: subArea || first,
          destination: `${first}, ${subLookup.area}, ${subLookup.city}, ${country || canonicalSecond || subLookup.country}`,
        };
      }

      // Check if first is an area (e.g. "Shinjuku, Japan")
      const areaLookup = AREA_TO_CITY_MAP[first.toLowerCase()];
      if (areaLookup) {
        return {
          country: country || canonicalSecond || areaLookup.country,
          city: city || areaLookup.city,
          area: area || first,
          subArea: null,
          destination: `${first}, ${areaLookup.city}, ${country || canonicalSecond || areaLookup.country}`,
        };
      }

      // First is a city (e.g. "Tokyo, Japan")
      const mappedCountry = CITY_TO_COUNTRY_MAP[first.toLowerCase()];
      return {
        country: country || canonicalSecond || mappedCountry || second,
        city: city || first,
        area: area || null,
        subArea: null,
        destination: `${first}, ${country || canonicalSecond || mappedCountry || second}`,
      };
    }

    // Case D: Single token provided (e.g. "Japan", "Tokyo", "Shinjuku", or unknown)
    const single = parts[0];
    const singleLower = single.toLowerCase();

    // D1. Check country mapping (e.g. "Japan")
    const canonicalCountry = CANONICAL_COUNTRY_MAP[singleLower];
    if (canonicalCountry) {
      return {
        country: canonicalCountry,
        city: null, // NEVER copy country into city!
        area: null,
        subArea: null,
        destination: canonicalCountry,
      };
    }

    // D2. Check city mapping (e.g. "Tokyo")
    const mappedCountry = CITY_TO_COUNTRY_MAP[singleLower];
    if (mappedCountry) {
      return {
        country: country || mappedCountry,
        city: single,
        area: null,
        subArea: null,
        destination: `${single}, ${country || mappedCountry}`,
      };
    }

    // D3. Check subArea mapping (e.g. "Kabukicho")
    const subLookup = SUB_AREA_MAP[singleLower];
    if (subLookup) {
      return {
        country: country || subLookup.country,
        city: city || subLookup.city,
        area: area || subLookup.area,
        subArea: single,
        destination: `${single}, ${subLookup.area}, ${subLookup.city}, ${country || subLookup.country}`,
      };
    }

    // D4. Check area mapping (e.g. "Shinjuku")
    const areaLookup = AREA_TO_CITY_MAP[singleLower];
    if (areaLookup) {
      return {
        country: country || areaLookup.country,
        city: city || areaLookup.city,
        area: single,
        subArea: null,
        destination: `${single}, ${areaLookup.city}, ${country || areaLookup.country}`,
      };
    }

    // D5. Unrecognized or ambiguous single token (e.g. "Atlantis Fantasy Island")
    warnings.push(`Unrecognized or ambiguous geographical destination: '${single}'`);
    return {
      country: null,
      city: null,
      area: null,
      subArea: null,
      destination: single,
      isAmbiguous: true,
      warnings,
    };
  }
}
