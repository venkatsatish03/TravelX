import { JsonBaseRepository } from './json-base.repository.js';
import { IPlace, PlaceSchema } from '../models/place.types.js';
import { IPlaceRepository, PlaceSearchParams } from '../interfaces/place-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonPlaceRepository extends JsonBaseRepository<IPlace, string> implements IPlaceRepository {
  constructor(fixtureFileName: string = 'places.json') {
    super('Place', 'placeId', fixtureFileName, PlaceSchema);
  }

  public async getById(placeId: string, context?: RepositoryContext): Promise<IPlace | null> {
    return this.findById(placeId, context);
  }

  public async search(params: PlaceSearchParams, context?: RepositoryContext): Promise<IPlace[]> {
    return this.findMany((place) => {
      if (params.destinationId && place.destinationId !== params.destinationId) {
        return false;
      }
      if (params.category && place.category !== params.category) {
        return false;
      }
      if (params.priceBand && place.priceBand !== params.priceBand) {
        return false;
      }
      if (params.dietaryRestrictions && params.dietaryRestrictions.length > 0) {
        const meetsAll = params.dietaryRestrictions.every((diet) =>
          place.dietaryCompatibility.map((d) => d.toUpperCase()).includes(diet.toUpperCase())
        );
        if (!meetsAll) return false;
      }
      if (params.accessibilityFeatures && params.accessibilityFeatures.length > 0) {
        const meetsAll = params.accessibilityFeatures.every((feat) =>
          place.accessibilityFeatures.map((f) => f.toUpperCase()).includes(feat.toUpperCase())
        );
        if (!meetsAll) return false;
      }
      return true;
    }, context);
  }
}

export const jsonPlaceRepository = new JsonPlaceRepository();
