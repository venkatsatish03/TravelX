/**
 * Production Weather Disruption Provider integrating:
 * 1. OpenWeatherMap API (live weather conditions & severe weather alerts)
 * 2. AviationWeather.gov METAR (airport weather restrictions: IFR/LIFR, severe gusts)
 * 3. USGS Earthquakes Feed (live seismic events with magnitude thresholds)
 */

import { getEnv } from '../../../config/env.js';
import { getLogger } from '../../../core/logger.js';
import {
  SeverityLevel,
  WeatherCategory,
  WeatherDisruption,
  WeatherDisruptionType,
} from '../types.js';

const logger = getLogger('WeatherDisruptionProvider');

export class WeatherDisruptionProvider {
  readonly providerName = 'GlobalWeatherEmergencyNetwork';
  private readonly userAgent = 'JOURNEY-TravelDisruptionEngine/1.0';
  private readonly apiKey?: string;

  constructor() {
    this.apiKey = getEnv().WEATHER_API_KEY;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  async getCityWeather(location: string): Promise<WeatherDisruption | null> {
    if (!this.apiKey) {
      return null;
    }

    try {
      const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(location)}&appid=${this.apiKey}&units=metric`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) {
        return null;
      }

      const data = (await res.json()) as {
        weather?: Array<{ main: string; description: string; id: number }>;
        main?: { temp: number; humidity: number };
        wind?: { speed: number; gust?: number };
        coord?: { lat: number; lon: number };
        name?: string;
      };

      const weatherCondition = data.weather?.[0]?.main?.toLowerCase() || '';
      const description = data.weather?.[0]?.description || 'Normal conditions';
      const windSpeed = data.wind?.speed || 0;
      const windGust = data.wind?.gust || windSpeed;

      let type: WeatherDisruptionType = 'other';
      let severity: SeverityLevel = 'low';
      let category: WeatherCategory = 'observation';
      const transportImpact = false;

      if (weatherCondition.includes('rain') || weatherCondition.includes('drizzle')) {
        type = 'rain';
        severity = data.weather?.[0]?.id && data.weather[0].id < 505 ? 'moderate' : 'low';
      } else if (weatherCondition.includes('snow')) {
        type = 'snow';
        severity = 'moderate';
      } else if (weatherCondition.includes('thunderstorm')) {
        type = 'rain';
        severity = 'high';
        category = 'official_warning';
      }

      if (windGust > 25) {
        type = 'severe_wind';
        severity = windGust > 35 ? 'severe' : 'high';
      }

      const disruption: WeatherDisruption = {
        id: `OWM-${data.name ?? location}-${Date.now()}`,
        location: data.name ?? location,
        coordinates: data.coord ? { lat: data.coord.lat, lon: data.coord.lon } : undefined,
        weatherType: type,
        category,
        severity,
        title: `${data.name ?? location}: ${data.weather?.[0]?.main ?? 'Current Weather'}`,
        description: `Condition: ${description}. Temp: ${data.main?.temp ?? 'N/A'}°C, Wind: ${windSpeed} m/s (Gusts: ${windGust} m/s).`,
        transportImpactConfirmed: transportImpact,
        sourceMetadata: {
          provider: 'OpenWeatherMap API',
          sourceUrl: 'https://openweathermap.org',
          retrievedAt: new Date().toISOString(),
          status: 'live',
          confidence: 0.95,
        },
      };

      return disruption;
    } catch (err) {
      logger.debug(`OpenWeather query failed for ${location}: ${(err as Error).message}`);
      return null;
    }
  }

  async getAirportMetarAlert(airportCode: string): Promise<WeatherDisruption | null> {
    let icao = airportCode.trim().toUpperCase();
    if (icao.length === 3) {
      const icaoMap: Record<string, string> = {
        HND: 'RJTT',
        NRT: 'RJAA',
        KIX: 'RJBB',
        DEL: 'VIDP',
        BOM: 'VABB',
        BLR: 'VOBL',
        HYD: 'VOHS',
        JFK: 'KJFK',
        LHR: 'EGLL',
        CDG: 'LFPG',
        SIN: 'WSSS',
        DXB: 'OMDB',
      };
      icao = icaoMap[icao] ?? icao;
    }

    try {
      const url = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(icao)}&format=json`;
      const res = await fetch(url, {
        headers: { 'User-Agent': this.userAgent },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return null;

      const records = (await res.json()) as Array<{
        icaoId?: string;
        obsTime?: number;
        temp?: number;
        wspd?: number;
        wgst?: number;
        visib?: string | number;
        flightCategory?: string; // VFR, MVFR, IFR, LIFR
        rawOb?: string;
      }>;

      if (!records || records.length === 0) return null;
      const rec = records[0];

      const category: WeatherCategory =
        rec.flightCategory === 'LIFR' || rec.flightCategory === 'IFR'
          ? 'official_warning'
          : 'observation';

      const isSevere = rec.flightCategory === 'LIFR' || (rec.wgst && rec.wgst > 40);
      const isModerate = rec.flightCategory === 'IFR' || (rec.wspd && rec.wspd > 25);

      const disruption: WeatherDisruption = {
        id: `METAR-${rec.icaoId || icao}-${Date.now()}`,
        location: `${rec.icaoId || icao} Airport`,
        weatherType: 'metar_restriction',
        category,
        severity: isSevere ? 'severe' : isModerate ? 'high' : 'low',
        title: `Aviation Weather Status: ${rec.icaoId || icao} (${rec.flightCategory || 'VFR'})`,
        description: `METAR: ${rec.rawOb || 'Normal'}. Flight Category: ${rec.flightCategory || 'VFR'}. Wind: ${rec.wspd || 0}kt (Gusts: ${rec.wgst || 0}kt).`,
        transportImpactConfirmed: false, // Observation alone does not confirm travel disruption
        transportImpactConfidence: rec.flightCategory === 'LIFR' ? 0.4 : 0.1,
        eventTimestamp: rec.obsTime ? new Date(rec.obsTime * 1000).toISOString() : new Date().toISOString(),
        source: 'AviationWeather.gov METAR (NOAA / FAA)',
        sourceMetadata: {
          provider: 'AviationWeather.gov METAR (NOAA / FAA)',
          sourceUrl: 'https://aviationweather.gov',
          retrievedAt: new Date().toISOString(),
          status: 'live',
          confidence: 1.0,
        },
      };

      return disruption;
    } catch (err) {
      logger.debug(`METAR query failed for ${airportCode}: ${(err as Error).message}`);
      return null;
    }
  }

  async getRecentEarthquakes(minMagnitude = 4.5): Promise<WeatherDisruption[]> {
    try {
      const url = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&minmagnitude=${minMagnitude}&limit=10`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return [];

      const data = (await res.json()) as {
        features?: Array<{
          id: string;
          properties: {
            mag: number;
            place: string;
            time: number;
            url: string;
            title: string;
            tsunami?: number;
          };
          geometry?: {
            coordinates: [number, number, number];
          };
        }>;
      };

      if (!data.features) return [];

      return data.features.map(f => {
        const isMajor = f.properties.mag >= 6.0;
        const hasTsunami = Boolean(f.properties.tsunami && f.properties.tsunami > 0);

        return {
          id: `USGS-${f.id}`,
          location: f.properties.place,
          coordinates: f.geometry
            ? { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }
            : undefined,
          weatherType: hasTsunami ? 'tsunami' : 'earthquake',
          category: 'official_warning',
          severity: isMajor ? 'severe' : 'moderate',
          title: `USGS Earthquake Alert: M${f.properties.mag} - ${f.properties.place}`,
          description: `Seismic activity recorded at ${new Date(f.properties.time).toISOString()}. Magnitude: ${f.properties.mag}. ${hasTsunami ? 'TSUNAMI WARNING ACTIVE.' : 'No tsunami warning issued.'}`,
          transportImpactConfirmed: false, // Observation alone does not confirm travel disruption
          transportImpactConfidence: hasTsunami ? 0.6 : isMajor ? 0.3 : 0.05,
          eventTimestamp: new Date(f.properties.time).toISOString(),
          source: 'USGS Earthquake Hazards Program',
          sourceMetadata: {
            provider: 'USGS Earthquake Hazards Program',
            sourceUrl: f.properties.url,
            retrievedAt: new Date().toISOString(),
            eventTimestamp: new Date(f.properties.time).toISOString(),
            status: 'live',
            confidence: 1.0,
          },
        };
      });
    } catch (err) {
      logger.debug(`USGS query failed: ${(err as Error).message}`);
      return [];
    }
  }
}

export const weatherDisruptionProvider = new WeatherDisruptionProvider();
