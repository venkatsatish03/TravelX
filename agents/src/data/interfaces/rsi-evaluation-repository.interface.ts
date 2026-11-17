import { IRsiEvaluation } from '../models/rsi-evaluation.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface IRsiEvaluationRepository {
  getEvaluationsForRequest(requestId: string, context?: RepositoryContext): Promise<IRsiEvaluation[]>;
  getLatestEvaluation(requestId: string, context?: RepositoryContext): Promise<IRsiEvaluation | null>;
  save(evaluation: IRsiEvaluation, context?: RepositoryContext): Promise<IRsiEvaluation>;
}

