/**
 * Weather Disruption Service combining real-time meteorological feeds, METAR restrictions, and seismic events.
 * Provides destination coordinate resolution, geographic radius filtering, and separates local, regional, and global alerts.
 */

import {
  weatherDisruptionProvider,
  WeatherDisruptionProvider,
} from '../providers/weather-disruption.provider.js';
import {
  disruptionRepository,
  DisruptionRepository,
} from '../repositories/disruption.repository.js';
import { WeatherDisruption } from '../types.js';

export interface WeatherAlertOptions {
  location?: string;
  airportCode?: string;
  minMagnitude?: number;
  radiusKm?: number;
  includeGlobal?: boolean;
  scope?: 'local' | 'regional' | 'global' | 'all';
  lat?: number;
  lon?: number;
}

// Destination coordinates catalogue for geographic distance calculation
const DESTINATION_COORDINATES: Record<string, { lat: number; lon: number }> = {
  tokyo: { lat: 35.6762, lon: 139.6503 },
  'tokyo, japan': { lat: 35.6762, lon: 139.6503 },
  japan: { lat: 35.6762, lon: 139.6503 },
  hnd: { lat: 35.5494, lon: 139.7798 },
  rjtt: { lat: 35.5494, lon: 139.7798 },
  nrt: { lat: 35.772, lon: 140.3929 },
  rjaa: { lat: 35.772, lon: 140.3929 },
  osaka: { lat: 34.6937, lon: 135.5023 },
  kix: { lat: 34.432, lon: 135.2304 },
  kyoto: { lat: 35.0116, lon: 135.7681 },
  delhi: { lat: 28.6139, lon: 77.209 },
  'new delhi': { lat: 28.6139, lon: 77.209 },
  del: { lat: 28.5562, lon: 77.1 },
  mumbai: { lat: 19.076, lon: 72.8777 },
  bom: { lat: 19.0896, lon: 72.8656 },
  bengaluru: { lat: 12.9716, lon: 77.5946 },
  bangalore: { lat: 12.9716, lon: 77.5946 },
  blr: { lat: 13.1986, lon: 77.7066 },
  london: { lat: 51.5074, lon: -0.1278 },
  lhr: { lat: 51.47, lon: -0.4543 },
  paris: { lat: 48.8566, lon: 2.3522 },
  cdg: { lat: 49.0097, lon: 2.5479 },
  'new york': { lat: 40.7128, lon: -74.006 },
  jfk: { lat: 40.6413, lon: -73.7781 },
  singapore: { lat: 1.3521, lon: 103.8198 },
  sin: { lat: 1.3644, lon: 103.9915 },
  dubai: { lat: 25.2048, lon: 55.2708 },
  dxb: { lat: 25.2532, lon: 55.3657 },
  bangkok: { lat: 13.7563, lon: 100.5018 },
  bkk: { lat: 13.69, lon: 100.7501 },
};

export function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371; // Earth's radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export class WeatherDisruptionService {
  constructor(
    private readonly provider: WeatherDisruptionProvider = weatherDisruptionProvider,
    private readonly repo: DisruptionRepository = disruptionRepository,
  ) {}

  /**
   * Resolves coordinates for a given location or airport code.
   */
  public resolveCoordinates(
    location?: string,
    airportCode?: string,
    explicitLat?: number,
    explicitLon?: number,
  ): { lat: number; lon: number } | null {
    if (explicitLat !== undefined && explicitLon !== undefined) {
      return { lat: explicitLat, lon: explicitLon };
    }

    if (airportCode) {
      const codeKey = airportCode.trim().toLowerCase();
      if (DESTINATION_COORDINATES[codeKey]) {
        return DESTINATION_COORDINATES[codeKey];
      }
    }

    if (location) {
      const locKey = location.trim().toLowerCase();
      if (DESTINATION_COORDINATES[locKey]) {
        return DESTINATION_COORDINATES[locKey];
      }
      for (const [key, coords] of Object.entries(DESTINATION_COORDINATES)) {
        if (locKey.includes(key) || key.includes(locKey)) {
          return coords;
        }
      }
    }

    return null;
  }

  async getWeatherForLocation(location: string): Promise<WeatherDisruption[]> {
    const disruptions: WeatherDisruption[] = [];
    const cityWeather = await this.provider.getCityWeather(location);
    if (cityWeather) {
      cityWeather.scope = 'local';
      cityWeather.distanceKm = 0;
      cityWeather.source = 'OpenWeatherMap API';
      cityWeather.transportImpactConfirmed = false;
      cityWeather.transportImpactConfidence = 0.1;
      disruptions.push(cityWeather);
    }
    return disruptions;
  }

  async getSevereWeatherAndEmergencyAlerts(
    options?: WeatherAlertOptions,
  ): Promise<WeatherDisruption[]> {
    const alerts: WeatherDisruption[] = [];

    // 1. Resolve destination coordinates and radius
    const destCoords = this.resolveCoordinates(
      options?.location,
      options?.airportCode,
      options?.lat,
      options?.lon,
    );

    const hasDestinationFilter = Boolean(destCoords || options?.location || options?.airportCode);
    const radiusKm = options?.radiusKm ?? 500; // Default 500km regional radius
    const includeGlobal = Boolean(options?.includeGlobal || options?.scope === 'global' || options?.scope === 'all');

    // 2. Airport METAR check if airport provided
    if (options?.airportCode) {
      const metar = await this.provider.getAirportMetarAlert(options.airportCode);
      if (metar) {
        metar.scope = 'local';
        metar.distanceKm = 0;
        metar.source = 'AviationWeather.gov METAR (NOAA / FAA)';
        metar.transportImpactConfirmed = false;
        metar.transportImpactConfidence = metar.severity === 'severe' ? 0.4 : 0.1;
        if (destCoords && !metar.coordinates) {
          metar.coordinates = destCoords;
        }
        alerts.push(metar);
      }
    }

    // 3. City weather check if location provided
    if (options?.location) {
      const cityWeather = await this.provider.getCityWeather(options.location);
      if (cityWeather && (cityWeather.severity === 'high' || cityWeather.severity === 'severe')) {
        cityWeather.scope = 'local';
        cityWeather.distanceKm = 0;
        cityWeather.source = 'OpenWeatherMap API';
        cityWeather.transportImpactConfirmed = false;
        cityWeather.transportImpactConfidence = 0.1;
        alerts.push(cityWeather);
      }
    }

    // 4. USGS Earthquakes with geographic distance and scope filtering
    const earthquakes = await this.provider.getRecentEarthquakes(options?.minMagnitude ?? 4.5);

    for (const eq of earthquakes) {
      // Ensure source data metadata
      eq.source = eq.sourceMetadata?.provider || 'USGS Earthquake Hazards Program';
      eq.eventTimestamp = eq.sourceMetadata?.eventTimestamp || eq.sourceMetadata?.retrievedAt || new Date().toISOString();
      eq.transportImpactConfirmed = false; // Verified USGS observation does not automatically confirm travel disruption

      if (destCoords && eq.coordinates) {
        const dist = calculateDistanceKm(
          destCoords.lat,
          destCoords.lon,
          eq.coordinates.lat,
          eq.coordinates.lon,
        );
        eq.distanceKm = dist;

        if (dist <= 100) {
          eq.scope = 'local';
          eq.transportImpactConfidence = eq.weatherType === 'tsunami' || eq.severity === 'severe' ? 0.6 : 0.2;
        } else if (dist <= 500) {
          eq.scope = 'regional';
          eq.transportImpactConfidence = eq.weatherType === 'tsunami' ? 0.4 : 0.1;
        } else {
          eq.scope = 'global';
          eq.transportImpactConfidence = 0.0;
        }

        // Apply geographic filter: do not return unrelated global earthquakes as local alerts
        if (hasDestinationFilter) {
          if (dist <= radiusKm) {
            alerts.push(eq);
          } else if (includeGlobal) {
            // Label explicitly as global alert so local impact is not implied
            alerts.push({
              ...eq,
              scope: 'global',
              title: `[Global] ${eq.title}`,
              description: `Global seismic event (${dist} km from ${options?.location || options?.airportCode || 'destination'}). ${eq.description}`,
              transportImpactConfirmed: false,
              transportImpactConfidence: 0.0,
            });
          }
        } else {
          alerts.push(eq);
        }
      } else {
        // No destination coordinates specified - label as global event
        eq.scope = 'global';
        eq.distanceKm = null;
        eq.transportImpactConfidence = 0.0;
        if (!hasDestinationFilter || includeGlobal) {
          alerts.push(eq);
        }
      }
    }

    // Save alerts to repository
    for (const alert of alerts) {
      this.repo
        .save({
          _id: alert.id,
          type: 'weather_emergency',
          location: alert.location,
          status: alert.severity,
          details: alert as unknown as Record<string, unknown>,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .catch(() => {});
    }

    return alerts;
  }
}

export const weatherDisruptionService = new WeatherDisruptionService();
