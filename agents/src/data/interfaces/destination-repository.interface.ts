import { IDestination } from '../models/destination.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface DestinationSearchParams {
  tags?: string[];
  countryCode?: string;
  minAccessibilityRating?: number;
  nearCoordinates?: [number, number];
  maxDistanceMeters?: number;
  limit?: number;
}

export interface IDestinationRepository {
  getById(destinationId: string, context?: RepositoryContext): Promise<IDestination | null>;
  search(params: DestinationSearchParams, context?: RepositoryContext): Promise<IDestination[]>;
  save(destination: IDestination, context?: RepositoryContext): Promise<IDestination>;
}

