import { JsonBaseRepository } from './json-base.repository.js';
import { ILocalGuide, LocalGuideSchema } from '../models/local-guide.types.js';
import { ILocalGuideRepository } from '../interfaces/local-guide-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonLocalGuideRepository extends JsonBaseRepository<ILocalGuide, string> implements ILocalGuideRepository {
  constructor(fixtureFileName: string = 'local-guides.json') {
    super('LocalGuide', 'guideId', fixtureFileName, LocalGuideSchema);
  }

  public async getByDestinationId(destinationId: string, context?: RepositoryContext): Promise<ILocalGuide | null> {
    return this.findOne((g) => g.destinationId === destinationId, context);
  }
}

export const jsonLocalGuideRepository = new JsonLocalGuideRepository();

