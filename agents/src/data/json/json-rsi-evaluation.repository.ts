import { JsonBaseRepository } from './json-base.repository.js';
import { IRsiEvaluation, RsiEvaluationSchema } from '../models/rsi-evaluation.types.js';
import { IRsiEvaluationRepository } from '../interfaces/rsi-evaluation-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonRsiEvaluationRepository extends JsonBaseRepository<IRsiEvaluation, string> implements IRsiEvaluationRepository {
  constructor(fixtureFileName?: string) {
    super('RsiEvaluation', 'evaluationId', fixtureFileName, RsiEvaluationSchema);
  }

  public async getEvaluationsForRequest(requestId: string, context?: RepositoryContext): Promise<IRsiEvaluation[]> {
    const list = await this.findMany((e) => e.requestId === requestId, context);
    return list.sort((a, b) => a.iteration - b.iteration);
  }

  public async getLatestEvaluation(requestId: string, context?: RepositoryContext): Promise<IRsiEvaluation | null> {
    const list = await this.getEvaluationsForRequest(requestId, context);
    return list[list.length - 1] ?? null;
  }
}

export const jsonRsiEvaluationRepository = new JsonRsiEvaluationRepository();

