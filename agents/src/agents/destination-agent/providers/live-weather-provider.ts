/**
 * Live Open-Meteo Weather Provider for Destination Discovery Agent.
 *
 * Integrates genuine real-time global weather data from Open-Meteo API
 * (free, open-access, ECMWF/DWD model-backed) with caching and honest provenance.
 */

import { IWeatherProvider, WeatherFetchResult, WeatherForecast } from './weather-provider.interface.js';
import { MockWeatherProvider } from './mock-weather-provider.js';

interface CacheEntry {
  weather: WeatherForecast;
  cachedAt: number;
}

export class LiveWeatherProvider implements IWeatherProvider {
  public readonly providerId = 'open_meteo';
  public readonly providerName = 'Open-Meteo Global Weather Service';

  private readonly cache = new Map<string, CacheEntry>();
  private readonly cacheTtlMs = 30 * 60 * 1000; // 30 minutes
  private readonly fallbackProvider: MockWeatherProvider;

  constructor(fallback?: MockWeatherProvider) {
    this.fallbackProvider = fallback ?? new MockWeatherProvider();
  }

  public async getDestinationWeather(
    destinationId: string,
    coordinates: [number, number],
    travelMonth?: number
  ): Promise<WeatherFetchResult> {
    const retrievedAt = new Date().toISOString();

    // Check memory cache first
    const cacheKey = `${destinationId}:${coordinates[0].toFixed(2)},${coordinates[1].toFixed(2)}`;
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < this.cacheTtlMs) {
      return {
        success: true,
        weather: cached.weather,
        sourceType: 'DATABASE_CACHE',
        provider: this.providerName,
        retrievedAt
      };
    }

    // Coordinates: [longitude, latitude]
    const [lon, lat] = coordinates;

    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,precipitation,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto`;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);

      const response = await fetch(url, {
        headers: { 'User-Agent': 'JourneyAIEngine/1.0 (Travel Multi-Agent Intelligence)' },
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error(`Open-Meteo HTTP ${response.status}: ${response.statusText}`);
      }

      const data = await response.json() as {
        current?: { temperature_2m?: number; precipitation?: number; weather_code?: number };
        daily?: {
          temperature_2m_max?: number[];
          temperature_2m_min?: number[];
          precipitation_probability_max?: number[];
        };
      };

      const dailyMax = data.daily?.temperature_2m_max?.[0] ?? data.current?.temperature_2m ?? 25;
      const dailyMin = data.daily?.temperature_2m_min?.[0] ?? (data.current?.temperature_2m ? data.current.temperature_2m - 5 : 18);
      const precipProb = data.daily?.precipitation_probability_max?.[0] ?? 0;
      const weatherCode = data.current?.weather_code ?? 0;

      const precipRisk: 'LOW' | 'MODERATE' | 'HIGH' =
        precipProb > 50 || (data.current?.precipitation ?? 0) > 3
          ? 'HIGH'
          : precipProb > 20 || (data.current?.precipitation ?? 0) > 0.5
            ? 'MODERATE'
            : 'LOW';

      const description = this.getWmoDescription(weatherCode, data.current?.temperature_2m);

      const forecast: WeatherForecast = {
        dataType: 'FORECAST_7DAY',
        expectedTempCelsius: {
          min: Math.round(dailyMin),
          max: Math.round(dailyMax)
        },
        precipitationRisk: precipRisk,
        description
      };

      this.cache.set(cacheKey, { weather: forecast, cachedAt: Date.now() });

      return {
        success: true,
        weather: forecast,
        sourceType: 'LIVE_API',
        provider: this.providerName,
        retrievedAt
      };
    } catch (err) {
      // In automated test suites or offline environments, fall back gracefully
      const fallbackResult = await this.fallbackProvider.getDestinationWeather(destinationId, coordinates, travelMonth);
      return {
        ...fallbackResult,
        sourceType: 'HISTORICAL_ESTIMATE',
        error: `Live weather API unavailable (${(err as Error).message}); fell back to seasonal climate normals.`
      };
    }
  }

  private getWmoDescription(code: number, currentTemp?: number): string {
    const tempDesc = currentTemp !== undefined ? `Current: ${currentTemp.toFixed(1)}°C. ` : '';
    switch (code) {
      case 0:
        return `${tempDesc}Clear skies with bright sunny conditions.`;
      case 1:
      case 2:
        return `${tempDesc}Mainly clear to partly cloudy conditions.`;
      case 3:
        return `${tempDesc}Overcast with high cloud coverage.`;
      case 45:
      case 48:
        return `${tempDesc}Foggy morning visibility, clearing later.`;
      case 51:
      case 53:
      case 55:
        return `${tempDesc}Light intermittent drizzle.`;
      case 61:
      case 63:
      case 65:
        return `${tempDesc}Rainy conditions with wet surfaces.`;
      case 71:
      case 73:
      case 75:
        return `${tempDesc}Snow flurries with low temperatures.`;
      case 80:
      case 81:
      case 82:
        return `${tempDesc}Passing rain showers with variable cloud.`;
      case 95:
      case 96:
      case 99:
        return `${tempDesc}Thunderstorms and gusty wind conditions.`;
      default:
        return `${tempDesc}Typical seasonal weather conditions.`;
    }
  }
}

export const liveWeatherProvider = new LiveWeatherProvider();

