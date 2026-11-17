import { repositoryContainer } from '../../data/container/container.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { logger } from '../../shared/logger/logger.js';

export interface PersonalLearningInput {
  userId: string;
  agent: string;
  domain: string;
  patternKey: string;
  preferenceData: Record<string, unknown>;
  isExplicitInstruction: boolean;
  actorId: string;
  reason: string;
}

export class PreferenceLearner {
  public async recordPersonalPreference(input: PersonalLearningInput): Promise<ILearningRecord> {
    const learningRepo = repositoryContainer.learningRepository;
    const prior = await learningRepo.getLatestVersion(input.patternKey, 'USER_SPECIFIC', input.userId);
    const nextVersion = prior ? prior.version + 1 : 1;

    // If there is an existing active record, mark it superseded
    if (prior && prior.status === 'ACTIVE') {
      prior.status = 'STAGED';
      await learningRepo.save(prior);
    }

    const recordId = `lr_usr_${input.userId}_${input.patternKey}_v${nextVersion}`;
    const newRecord: ILearningRecord = {
      recordId,
      scope: 'USER_SPECIFIC',
      userId: input.userId,
      agent: input.agent,
      patternKey: input.patternKey,
      patternValue: input.preferenceData,
      version: nextVersion,
      status: 'ACTIVE', // Personal preferences with explicit consent activate directly
      provenance: {
        source: input.isExplicitInstruction ? 'USER_FEEDBACK' : 'AGGREGATED_PATTERNS',
        notes: input.reason
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const saved = await learningRepo.save(newRecord);

    logger.info(
      { userId: input.userId, patternKey: input.patternKey, version: nextVersion },
      'Personal learning preference recorded and activated'
    );

    return saved;
  }
}

export const preferenceLearner = new PreferenceLearner();
