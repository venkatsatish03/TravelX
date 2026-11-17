import { IFeedback } from '../models/feedback.types.js';
import { RepositoryContext } from './repository-context.interface.js';

export interface IFeedbackRepository {
  getById(feedbackId: string, context?: RepositoryContext): Promise<IFeedback | null>;
  listByUserId(userId: string, context?: RepositoryContext): Promise<IFeedback[]>;
  listUnprocessedForRsl(agent?: string, context?: RepositoryContext): Promise<IFeedback[]>;
  markProcessed(feedbackId: string, context?: RepositoryContext): Promise<void>;
  save(feedback: IFeedback, context?: RepositoryContext): Promise<IFeedback>;
}

