import { JsonBaseRepository } from './json-base.repository.js';
import { IPreference, PreferenceSchema } from '../models/preference.types.js';
import { IPreferenceRepository } from '../interfaces/preference-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonPreferenceRepository extends JsonBaseRepository<IPreference, string> implements IPreferenceRepository {
  constructor(fixtureFileName: string = 'preferences.json') {
    super('Preference', 'preferenceId', fixtureFileName, PreferenceSchema);
  }

  public async getUserPreferences(userId: string, category?: string, context?: RepositoryContext): Promise<IPreference[]> {
    return this.findMany(
      (p) => p.userId === userId && (!category || p.category === category),
      context
    );
  }

  public async getPreference(userId: string, category: string, key: string, context?: RepositoryContext): Promise<IPreference | null> {
    return this.findOne(
      (p) => p.userId === userId && p.category === category && p.key === key,
      context
    );
  }
}

export const jsonPreferenceRepository = new JsonPreferenceRepository();
