import { repositoryContainer } from '../../data/container/container.js';
import { ILearningRecord } from '../../data/models/learning-record.types.js';
import { logger } from '../../shared/logger/logger.js';

export class RollbackManager {
  public async evaluateAndActivate(
    recordId: string,
    passedBenchmark: boolean,
    accuracyScore: number,
    _actorId: string
  ): Promise<ILearningRecord | null> {
    const learningRepo = repositoryContainer.learningRepository;
    const record = await learningRepo.getById(recordId);
    if (!record) return null;

    if (!passedBenchmark) {
      record.status = 'REJECTED';
      record.evaluation = {
        accuracyScore,
        evaluatedAt: new Date().toISOString(),
        benchmarkDetails: `Benchmark failed with score ${accuracyScore}`
      };
      await learningRepo.save(record);
      logger.warn({ recordId, accuracyScore }, 'Learning record rejected by benchmark evaluation');
      return record;
    }

    // Benchmark passed -> activate
    record.status = 'ACTIVE';
    record.evaluation = {
      accuracyScore,
      evaluatedAt: new Date().toISOString(),
      benchmarkDetails: `Benchmark passed with score ${accuracyScore}`
    };
    await learningRepo.save(record);
    logger.info({ recordId, accuracyScore }, 'Learning record activated successfully');
    return record;
  }

  public async rollback(recordId: string, actorId: string, reason: string): Promise<ILearningRecord | null> {
    logger.warn({ recordId, reason }, 'Initiating learning record rollback');
    return repositoryContainer.learningRepository.rollbackRecord(recordId, actorId, reason);
  }
}

export const rollbackManager = new RollbackManager();
