import { ILearningRecord } from '../models/learning-record.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface ILearningRepository {
  getById(recordId: string, context?: RepositoryContext): Promise<ILearningRecord | null>;
  getLatestVersion(patternKey: string, scope: string, userId?: string, context?: RepositoryContext): Promise<ILearningRecord | null>;
  getActiveRecord(scope: string, patternKey: string, userId?: string, agent?: string, context?: RepositoryContext): Promise<ILearningRecord | null>;
  getActiveRecordsForUser(userId: string, agent: string, context?: RepositoryContext): Promise<ILearningRecord[]>;
  listStaged(agent?: string, context?: RepositoryContext): Promise<ILearningRecord[]>;
  save(record: ILearningRecord, context?: RepositoryContext): Promise<ILearningRecord>;
  updateStatus(recordId: string, status: string, context?: RepositoryContext): Promise<void>;
  rollbackRecord(recordId: string, actorId: string, reason: string, context?: RepositoryContext): Promise<ILearningRecord | null>;
}
