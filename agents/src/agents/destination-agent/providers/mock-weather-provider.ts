import { IWeatherProvider, WeatherFetchResult, WeatherForecast } from './weather-provider.interface.js';

export class MockWeatherProvider implements IWeatherProvider {
  private simulateFailure: boolean = false;
  private simulateTimeout: boolean = false;
  private customForecasts: Map<string, WeatherForecast> = new Map();

  constructor() {
    this.seedDefaultForecasts();
  }

  private seedDefaultForecasts(): void {
    // Chennai (dst_chennai_in) - Coastal warm with northeast monsoon showers in Nov
    this.customForecasts.set('dst_chennai_in', {
      dataType: 'CLIMATE_NORMAL',
      expectedTempCelsius: { min: 24, max: 31 },
      precipitationRisk: 'MODERATE',
      description: 'Warm coastal climate with periodic seasonal rainfall'
    });

    // Goa (dst_goa_in) - Sunny, low rain
    this.customForecasts.set('dst_goa_in', {
      dataType: 'CLIMATE_NORMAL',
      expectedTempCelsius: { min: 23, max: 33 },
      precipitationRisk: 'LOW',
      description: 'Pleasant tropical weather with clear sunny skies'
    });

    // Paris (dst_paris_fr) - Cool, autumn breeze
    this.customForecasts.set('dst_paris_fr', {
      dataType: 'CLIMATE_NORMAL',
      expectedTempCelsius: { min: 6, max: 13 },
      precipitationRisk: 'MODERATE',
      description: 'Cool crisp autumn with intermittent light rain'
    });

    // Tokyo (dst_tokyo_jp) - Mild autumn
    this.customForecasts.set('dst_tokyo_jp', {
      dataType: 'CLIMATE_NORMAL',
      expectedTempCelsius: { min: 9, max: 17 },
      precipitationRisk: 'LOW',
      description: 'Mild, clear autumn days with low humidity'
    });
  }

  public setSimulateFailure(value: boolean): void {
    this.simulateFailure = value;
  }

  public setSimulateTimeout(value: boolean): void {
    this.simulateTimeout = value;
  }

  public setDestinationForecast(destinationId: string, forecast: WeatherForecast): void {
    this.customForecasts.set(destinationId, forecast);
  }

  public async getDestinationWeather(
    destinationId: string,
    _coordinates: [number, number],
    _travelMonth?: number
  ): Promise<WeatherFetchResult> {
    const retrievedAt = new Date().toISOString();

    if (this.simulateTimeout) {
      return {
        success: false,
        sourceType: 'HISTORICAL_ESTIMATE',
        provider: 'MockWeatherProvider',
        error: 'Weather service request timed out after 5000ms',
        retrievedAt
      };
    }

    if (this.simulateFailure) {
      return {
        success: false,
        sourceType: 'HISTORICAL_ESTIMATE',
        provider: 'MockWeatherProvider',
        error: 'Weather provider returned HTTP 503 Service Unavailable',
        retrievedAt
      };
    }

    const forecast = this.customForecasts.get(destinationId);
    if (!forecast) {
      // Default fallback for unseeded coordinates
      return {
        success: true,
        weather: {
          dataType: 'CLIMATE_NORMAL',
          expectedTempCelsius: { min: 20, max: 30 },
          precipitationRisk: 'LOW',
          description: 'Typical seasonal climate conditions'
        },
        sourceType: 'HISTORICAL_ESTIMATE',
        provider: 'MockWeatherProvider',
        retrievedAt
      };
    }

    return {
      success: true,
      weather: forecast,
      sourceType: 'HISTORICAL_ESTIMATE',
      provider: 'MockWeatherProvider',
      retrievedAt
    };
  }
}

