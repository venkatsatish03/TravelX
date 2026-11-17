import { IPlace } from '../models/place.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface PlaceSearchParams {
  destinationId?: string;
  category?: 'FOOD' | 'SCENIC' | 'ARTISAN' | 'CULTURE' | 'ACTIVITY';
  dietaryRestrictions?: string[];
  accessibilityFeatures?: string[];
  priceBand?: 'FREE' | 'LOW' | 'MEDIUM' | 'HIGH';
  nearCoordinates?: [number, number];
  maxDistanceMeters?: number;
  limit?: number;
}

export interface IPlaceRepository {
  getById(placeId: string, context?: RepositoryContext): Promise<IPlace | null>;
  search(params: PlaceSearchParams, context?: RepositoryContext): Promise<IPlace[]>;
  save(place: IPlace, context?: RepositoryContext): Promise<IPlace>;
}

