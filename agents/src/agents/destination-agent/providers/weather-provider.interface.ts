export interface WeatherForecast {
  dataType: 'FORECAST_7DAY' | 'FORECAST_14DAY' | 'CLIMATE_NORMAL';
  expectedTempCelsius: { min: number; max: number };
  precipitationRisk: 'LOW' | 'MODERATE' | 'HIGH';
  description: string;
}

export interface WeatherFetchResult {
  success: boolean;
  weather?: WeatherForecast;
  sourceType: 'LIVE_API' | 'DATABASE_CACHE' | 'HISTORICAL_ESTIMATE';
  provider: string;
  error?: string;
  retrievedAt: string;
}

export interface IWeatherProvider {
  getDestinationWeather(
    destinationId: string,
    coordinates: [number, number],
    travelMonth?: number
  ): Promise<WeatherFetchResult>;
}

