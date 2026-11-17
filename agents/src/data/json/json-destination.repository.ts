import { JsonBaseRepository } from './json-base.repository.js';
import { IDestination, DestinationSchema } from '../models/destination.types.js';
import { IDestinationRepository, DestinationSearchParams } from '../interfaces/destination-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonDestinationRepository extends JsonBaseRepository<IDestination, string> implements IDestinationRepository {
  constructor(fixtureFileName: string = 'destinations.json') {
    super('Destination', 'destinationId', fixtureFileName, DestinationSchema);
  }

  public async getById(destinationId: string, context?: RepositoryContext): Promise<IDestination | null> {
    return this.findById(destinationId, context);
  }

  public async search(params: DestinationSearchParams, context?: RepositoryContext): Promise<IDestination[]> {
    return this.findMany((dest) => {
      if (params.countryCode && dest.countryCode.toUpperCase() !== params.countryCode.toUpperCase()) {
        return false;
      }
      if (params.minAccessibilityRating && dest.accessibilityRating < params.minAccessibilityRating) {
        return false;
      }
      if (params.tags && params.tags.length > 0) {
        const hasTag = dest.tags.some((t) => params.tags?.includes(t));
        if (!hasTag) return false;
      }
      return true;
    }, context);
  }
}

export const jsonDestinationRepository = new JsonDestinationRepository();
