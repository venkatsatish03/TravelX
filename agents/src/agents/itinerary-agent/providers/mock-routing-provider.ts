import {
  Coordinates,
  IRoutingProvider,
  RouteCalculationResult,
  RouteEstimate,
  TransitMode
} from './routing-provider.interface.js';

export interface MockRoutingOptions {
  shouldFail?: boolean;
  failureMessage?: string;
  latencyMs?: number;
}

export class MockRoutingProvider implements IRoutingProvider {
  public readonly providerName = 'MockRoutingProvider_v2';
  private shouldFail: boolean;
  private failureMessage: string;
  private latencyMs: number;

  constructor(options?: MockRoutingOptions) {
    this.shouldFail = options?.shouldFail ?? false;
    this.failureMessage = options?.failureMessage ?? 'Upstream routing engine timed out or unreachable';
    this.latencyMs = options?.latencyMs ?? 0;
  }

  public setShouldFail(fail: boolean, message?: string): void {
    this.shouldFail = fail;
    if (message) this.failureMessage = message;
  }

  public async calculateRoute(
    origin: { name: string; coordinates: Coordinates },
    destination: { name: string; coordinates: Coordinates },
    preferredMode?: TransitMode
  ): Promise<RouteCalculationResult> {
    if (this.latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
    }

    if (this.shouldFail) {
      return {
        success: false,
        error: this.failureMessage,
        provider: this.providerName,
        sourceType: 'SIMULATED_MOCK',
        retrievedAt: new Date().toISOString()
      };
    }

    const distanceKm = this.calculateHaversineDistance(origin.coordinates, destination.coordinates);

    // Determine mode if not explicitly provided
    let mode: TransitMode = preferredMode ?? 'CAB';
    if (!preferredMode) {
      if (distanceKm <= 1.2) {
        mode = 'WALK';
      } else if (distanceKm <= 6.0) {
        mode = 'AUTO';
      } else if (distanceKm > 10.0 && this.isNearMetro(origin.name) && this.isNearMetro(destination.name)) {
        mode = 'METRO';
      } else {
        mode = 'CAB';
      }
    }

    const route = this.buildEstimate(origin, destination, mode, distanceKm);

    return {
      success: true,
      route,
      provider: this.providerName,
      sourceType: 'SIMULATED_MOCK',
      retrievedAt: new Date().toISOString()
    };
  }

  public async estimateTravelTimeAndFare(
    origin: { name: string; coordinates: Coordinates },
    destination: { name: string; coordinates: Coordinates },
    mode: TransitMode
  ): Promise<RouteCalculationResult> {
    return this.calculateRoute(origin, destination, mode);
  }

  private buildEstimate(
    origin: { name: string; coordinates: Coordinates },
    destination: { name: string; coordinates: Coordinates },
    mode: TransitMode,
    distanceKm: number
  ): RouteEstimate {
    // Known route exact overrides for Chennai test scenarios
    if (
      (origin.name.includes('Airport') && destination.name.includes('Radisson')) ||
      (origin.name.includes('Radisson') && destination.name.includes('Airport'))
    ) {
      return {
        originName: origin.name,
        originCoordinates: origin.coordinates,
        destinationName: destination.name,
        destinationCoordinates: destination.coordinates,
        mode: mode === 'CAB' ? 'CAB' : 'METRO',
        estimatedDurationMinutes: mode === 'CAB' ? 45 : 35,
        estimatedFare: mode === 'CAB' ? { min: 450, max: 600, currency: 'INR', isEstimate: true } : { min: 40, max: 50, currency: 'INR', isEstimate: false },
        bufferMinutesIncluded: 20,
        transferCount: 0,
        distanceKm: 16.5,
        geojsonGeometry: {
          type: 'LineString',
          coordinates: [origin.coordinates, destination.coordinates],
          properties: {
            geometryType: 'APPROXIMATE_STRAIGHT_LINE',
            isSimulated: true
          }
        }
      };
    }

    if (
      (origin.name.includes('Saravana') && destination.name.includes('Consulate')) ||
      (origin.name.includes('Consulate') && destination.name.includes('Saravana'))
    ) {
      return {
        originName: origin.name,
        originCoordinates: origin.coordinates,
        destinationName: destination.name,
        destinationCoordinates: destination.coordinates,
        mode: 'WALK',
        estimatedDurationMinutes: 8,
        estimatedFare: { min: 0, max: 0, currency: 'INR', isEstimate: false },
        bufferMinutesIncluded: 15,
        transferCount: 0,
        distanceKm: 0.6,
        geojsonGeometry: {
          type: 'LineString',
          coordinates: [origin.coordinates, destination.coordinates],
          properties: {
            geometryType: 'APPROXIMATE_STRAIGHT_LINE',
            isSimulated: true
          }
        }
      };
    }

    if (
      (origin.name.includes('Radisson') && destination.name.includes('Consulate')) ||
      (origin.name.includes('Consulate') && destination.name.includes('Radisson'))
    ) {
      return {
        originName: origin.name,
        originCoordinates: origin.coordinates,
        destinationName: destination.name,
        destinationCoordinates: destination.coordinates,
        mode: mode === 'WALK' ? 'WALK' : 'AUTO',
        estimatedDurationMinutes: mode === 'WALK' ? 20 : 10,
        estimatedFare: mode === 'WALK' ? { min: 0, max: 0, currency: 'INR', isEstimate: false } : { min: 50, max: 80, currency: 'INR', isEstimate: true },
        bufferMinutesIncluded: 15,
        transferCount: 0,
        distanceKm: 1.5,
        geojsonGeometry: {
          type: 'LineString',
          coordinates: [origin.coordinates, destination.coordinates],
          properties: {
            geometryType: 'APPROXIMATE_STRAIGHT_LINE',
            isSimulated: true
          }
        }
      };
    }

    // Dynamic estimation based on mode and distance
    let speedKmPerHour = 20;
    let minFare = 0;
    let maxFare = 0;
    let bufferMinutes = 10;
    let transferCount = 0;
    let isEstimate = true;

    switch (mode) {
      case 'WALK':
        speedKmPerHour = 4.5;
        minFare = 0;
        maxFare = 0;
        bufferMinutes = Math.max(5, Math.round(distanceKm * 3));
        isEstimate = false;
        break;
      case 'AUTO':
        speedKmPerHour = 22;
        minFare = Math.round(30 + distanceKm * 15);
        maxFare = Math.round(minFare * 1.3);
        bufferMinutes = 10;
        break;
      case 'CAB':
        speedKmPerHour = 28;
        minFare = Math.round(100 + distanceKm * 22);
        maxFare = Math.round(minFare * 1.35);
        bufferMinutes = 15;
        break;
      case 'METRO':
        speedKmPerHour = 36;
        minFare = 20;
        maxFare = Math.min(60, Math.round(20 + distanceKm * 2.5));
        bufferMinutes = 15;
        transferCount = distanceKm > 15 ? 1 : 0;
        isEstimate = false;
        break;
      case 'RTC_BUS':
        speedKmPerHour = 18;
        minFare = 15;
        maxFare = Math.round(15 + distanceKm * 2);
        bufferMinutes = 20;
        transferCount = 0;
        isEstimate = true;
        break;
      case 'TRAIN':
        speedKmPerHour = 50;
        minFare = 50;
        maxFare = 250;
        bufferMinutes = 30;
        isEstimate = false;
        break;
      case 'FLIGHT':
        speedKmPerHour = 500;
        minFare = 2500;
        maxFare = 5500;
        bufferMinutes = 90;
        isEstimate = true;
        break;
    }

    const rawMinutes = Math.ceil((distanceKm / speedKmPerHour) * 60);
    const estimatedDurationMinutes = Math.max(mode === 'WALK' ? 5 : 10, rawMinutes);

    return {
      originName: origin.name,
      originCoordinates: origin.coordinates,
      destinationName: destination.name,
      destinationCoordinates: destination.coordinates,
      mode,
      estimatedDurationMinutes,
      estimatedFare: {
        min: minFare,
        max: maxFare,
        currency: 'INR',
        isEstimate
      },
      bufferMinutesIncluded: bufferMinutes,
      transferCount,
      distanceKm: Number(distanceKm.toFixed(2)),
      geojsonGeometry: {
        type: 'LineString',
        coordinates: [origin.coordinates, destination.coordinates],
        properties: {
          geometryType: 'APPROXIMATE_STRAIGHT_LINE',
          isSimulated: true
        }
      }
    };
  }

  private isNearMetro(name: string): boolean {
    const lower = name.toLowerCase();
    return (
      lower.includes('airport') ||
      lower.includes('radisson') ||
      lower.includes('anna salai') ||
      lower.includes('egmore') ||
      lower.includes('central')
    );
  }

  private calculateHaversineDistance(coord1: Coordinates, coord2: Coordinates): number {
    const [lon1, lat1] = coord1;
    const [lon2, lat2] = coord2;

    const R = 6371; // Earth's radius in km
    const dLat = this.deg2rad(lat2 - lat1);
    const dLon = this.deg2rad(lon2 - lon1);

    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(this.deg2rad(lat1)) * Math.cos(this.deg2rad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  private deg2rad(deg: number): number {
    return deg * (Math.PI / 180);
  }
}

