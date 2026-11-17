import { IPreference } from '../models/preference.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface IPreferenceRepository {
  getUserPreferences(userId: string, category?: string, context?: RepositoryContext): Promise<IPreference[]>;
  getPreference(userId: string, category: string, key: string, context?: RepositoryContext): Promise<IPreference | null>;
  save(preference: IPreference, context?: RepositoryContext): Promise<IPreference>;
}

