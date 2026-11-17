import { JsonBaseRepository } from './json-base.repository.js';
import { ITraveler, TravelerSchema } from '../models/traveler.types.js';
import { ITravelerRepository } from '../interfaces/traveler-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonTravelerRepository extends JsonBaseRepository<ITraveler, string> implements ITravelerRepository {
  constructor(fixtureFileName: string = 'users.json') {
    super('Traveler', 'userId', fixtureFileName, TravelerSchema);
  }

  public async getById(userId: string, context?: RepositoryContext): Promise<ITraveler | null> {
    return this.findById(userId, context);
  }

  public async getByEmail(email: string, context?: RepositoryContext): Promise<ITraveler | null> {
    return this.findOne((t) => t.email.toLowerCase() === email.toLowerCase(), context);
  }
}

export const jsonTravelerRepository = new JsonTravelerRepository();
