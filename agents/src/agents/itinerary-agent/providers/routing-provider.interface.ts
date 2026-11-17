export type TransitMode = 'FLIGHT' | 'TRAIN' | 'RTC_BUS' | 'METRO' | 'CAB' | 'AUTO' | 'WALK';

export type Coordinates = [number, number]; // [longitude, latitude]

export interface RouteEstimate {
  originName: string;
  originCoordinates: Coordinates;
  destinationName: string;
  destinationCoordinates: Coordinates;
  mode: TransitMode;
  estimatedDurationMinutes: number;
  estimatedFare: {
    min: number;
    max: number;
    currency: string;
    isEstimate: boolean;
  };
  bufferMinutesIncluded: number;
  transferCount: number;
  distanceKm: number;
  geojsonGeometry?: {
    type: 'LineString';
    coordinates: Coordinates[];
    properties?: {
      geometryType: 'APPROXIMATE_STRAIGHT_LINE' | 'ROAD_NETWORK_POLYLINE';
      isSimulated: boolean;
    };
  };
}

export interface RouteCalculationResult {
  success: boolean;
  route?: RouteEstimate;
  error?: string;
  provider: string;
  sourceType: 'LIVE_API' | 'DATABASE_CACHE' | 'HISTORICAL_ESTIMATE' | 'SIMULATED_MOCK';
  retrievedAt: string;
}

export interface IRoutingProvider {
  readonly providerName: string;
  calculateRoute(
    origin: { name: string; coordinates: Coordinates },
    destination: { name: string; coordinates: Coordinates },
    preferredMode?: TransitMode
  ): Promise<RouteCalculationResult>;
  estimateTravelTimeAndFare(
    origin: { name: string; coordinates: Coordinates },
    destination: { name: string; coordinates: Coordinates },
    mode: TransitMode
  ): Promise<RouteCalculationResult>;
}

