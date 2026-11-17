import { JsonBaseRepository } from './json-base.repository.js';
import { ILearningRecord, LearningRecordSchema } from '../models/learning-record.types.js';
import { ILearningRepository } from '../interfaces/learning-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonLearningRepository extends JsonBaseRepository<ILearningRecord, string> implements ILearningRepository {
  constructor(fixtureFileName: string = 'learning-records.json') {
    super('LearningRecord', 'recordId', fixtureFileName, LearningRecordSchema);
  }

  public async getById(recordId: string, context?: RepositoryContext): Promise<ILearningRecord | null> {
    return this.findById(recordId, context);
  }

  public async getLatestVersion(
    patternKey: string,
    scope: string,
    userId?: string,
    context?: RepositoryContext
  ): Promise<ILearningRecord | null> {
    const records = await this.findMany(
      (r) =>
        r.patternKey === patternKey &&
        r.scope === scope &&
        (!userId || r.userId === userId),
      context
    );
    records.sort((a, b) => b.version - a.version);
    return records[0] ?? null;
  }

  public async getActiveRecord(
    scope: string,
    patternKey: string,
    userId?: string,
    agent?: string,
    context?: RepositoryContext
  ): Promise<ILearningRecord | null> {
    const records = await this.findMany(
      (r) =>
        r.scope === scope &&
        r.patternKey === patternKey &&
        r.status === 'ACTIVE' &&
        (!userId || r.userId === userId) &&
        (!agent || r.agent === agent),
      context
    );
    records.sort((a, b) => b.version - a.version);
    return records[0] ?? null;
  }

  public async getActiveRecordsForUser(
    userId: string,
    agent: string,
    context?: RepositoryContext
  ): Promise<ILearningRecord[]> {
    const personal = await this.findMany(
      (r) => r.scope === 'USER_SPECIFIC' && r.userId === userId && r.agent === agent && r.status === 'ACTIVE',
      context
    );
    const collective = await this.findMany(
      (r) => r.scope === 'COLLECTIVE_ANONYMIZED' && r.agent === agent && r.status === 'ACTIVE',
      context
    );

    // Personal records override collective records by patternKey
    const patternMap = new Map<string, ILearningRecord>();
    for (const record of collective) {
      patternMap.set(record.patternKey, record);
    }
    for (const record of personal) {
      patternMap.set(record.patternKey, record); // override
    }

    return Array.from(patternMap.values());
  }

  public async listStaged(agent?: string, context?: RepositoryContext): Promise<ILearningRecord[]> {
    return this.findMany(
      (r) => r.status === 'STAGED' && (!agent || r.agent === agent),
      context
    );
  }

  public async updateStatus(recordId: string, status: string, context?: RepositoryContext): Promise<void> {
    const record = await this.findById(recordId, context);
    if (record) {
      record.status = status as ILearningRecord['status'];
      await this.save(record, context);
    }
  }

  public async rollbackRecord(
    recordId: string,
    _actorId: string,
    reason: string,
    context?: RepositoryContext
  ): Promise<ILearningRecord | null> {
    const record = await this.findById(recordId, context);
    if (!record) return null;

    record.status = 'ROLLED_BACK';
    record.rollbackInfo = {
      rolledBackAt: new Date().toISOString(),
      reason
    };
    await this.save(record, context);

    // Look for previous version to reactivate
    if (record.version > 1) {
      const prior = await this.findOne(
        (r) =>
          r.patternKey === record.patternKey &&
          r.scope === record.scope &&
          r.userId === record.userId &&
          r.version === record.version - 1,
        context
      );
      if (prior) {
        prior.status = 'ACTIVE';
        await this.save(prior, context);
      }
    }

    return record;
  }
}

export const jsonLearningRepository = new JsonLearningRepository();
