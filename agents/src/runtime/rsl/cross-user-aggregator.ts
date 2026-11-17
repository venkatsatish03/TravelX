import { repositoryContainer } from '../../data/container/container.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { logger } from '../../shared/logger/logger.js';

export interface CollectivePatternInput {
  agent: string;
  domain: string;
  patternKey: string;
  anonymizedInsight: Record<string, unknown>;
  confidenceScore: number;
  sampleCount: number;
  actorId: string;
  reason: string;
}

export class CrossUserAggregator {
  public async stageCollectivePattern(input: CollectivePatternInput): Promise<ILearningRecord> {
    const learningRepo = repositoryContainer.learningRepository;
    const prior = await learningRepo.getLatestVersion(input.patternKey, 'COLLECTIVE_ANONYMIZED');
    const nextVersion = prior ? prior.version + 1 : 1;

    const recordId = `lr_global_${input.agent}_${input.patternKey}_v${nextVersion}`;
    const newRecord: ILearningRecord = {
      recordId,
      scope: 'COLLECTIVE_ANONYMIZED',
      agent: input.agent,
      patternKey: input.patternKey,
      patternValue: input.anonymizedInsight,
      version: nextVersion,
      status: 'STAGED', // Must be evaluated before activation!
      provenance: {
        source: 'AGGREGATED_PATTERNS',
        sampleSize: input.sampleCount,
        notes: input.reason
      },
      evaluation: {
        accuracyScore: input.confidenceScore,
        benchmarkDetails: 'Awaiting benchmark evaluation suite verification'
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const saved = await learningRepo.save(newRecord);

    logger.info(
      { agent: input.agent, patternKey: input.patternKey, version: nextVersion },
      'Collective learning pattern staged for evaluation'
    );

    return saved;
  }
}

export const crossUserAggregator = new CrossUserAggregator();
