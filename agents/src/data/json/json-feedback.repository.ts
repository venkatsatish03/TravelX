import { JsonBaseRepository } from './json-base.repository.js';
import { IFeedback, FeedbackSchema } from '../models/feedback.types.js';
import { IFeedbackRepository } from '../interfaces/feedback-repository.interface.js';
import { RepositoryContext } from '../interfaces/repository-context.interface.js';

export class JsonFeedbackRepository extends JsonBaseRepository<IFeedback, string> implements IFeedbackRepository {
  constructor(fixtureFileName: string = 'feedbacks.json') {
    super('Feedback', 'feedbackId', fixtureFileName, FeedbackSchema);
  }

  public async getById(feedbackId: string, context?: RepositoryContext): Promise<IFeedback | null> {
    return this.findById(feedbackId, context);
  }

  public async listByUserId(userId: string, context?: RepositoryContext): Promise<IFeedback[]> {
    return this.findMany((f) => f.userId === userId, context);
  }

  public async listUnprocessedForRsl(agent?: string, context?: RepositoryContext): Promise<IFeedback[]> {
    return this.findMany(
      (f) => !f.processedForRsl && (!agent || f.agent === agent),
      context
    );
  }

  public async markProcessed(feedbackId: string, context?: RepositoryContext): Promise<void> {
    const feedback = await this.findById(feedbackId, context);
    if (feedback) {
      feedback.processedForRsl = true;
      await this.save(feedback, context);
    }
  }
}

export const jsonFeedbackRepository = new JsonFeedbackRepository();

