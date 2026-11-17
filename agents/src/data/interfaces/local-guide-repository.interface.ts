import { ILocalGuide } from '../models/local-guide.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface ILocalGuideRepository {
  getByDestinationId(destinationId: string, context?: RepositoryContext): Promise<ILocalGuide | null>;
  save(guide: ILocalGuide, context?: RepositoryContext): Promise<ILocalGuide>;
}

