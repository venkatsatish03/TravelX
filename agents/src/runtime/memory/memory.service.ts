import { repositoryContainer } from '../../data/container/container.js';
import { IMemoryRecord, MemoryCategory } from '../../data/models/memory.types.js';
import { OwnershipError } from '../../shared/errors/agent.error.js';
import { logger } from '../../shared/logger/logger.js';
import { AuthenticatedUserContext } from '../../shared/contracts/agent-request.schema.js';

export interface MemoryQueryOptions {
  userId: string;
  tripId?: string;
  category?: MemoryCategory;
  limit?: number;
}

export class MemoryService {
  private createAuthContext(userId: string): AuthenticatedUserContext {
    return {
      userId,
      email: '',
      role: 'TRAVELER',
      consentedScopes: [],
      timezone: 'UTC',
      preferredCurrency: 'INR'
    };
  }

  /**
   * Retrieves memories strictly scoped to the requesting user.
   */
  public async retrieveMemories(query: MemoryQueryOptions): Promise<IMemoryRecord[]> {
    if (!query.userId) {
      throw new OwnershipError('Cannot retrieve memories without authenticated userId');
    }

    return repositoryContainer.memoryRepository.getMemoriesForUser(
      query.userId,
      query.category,
      query.tripId,
      { authContext: this.createAuthContext(query.userId) }
    );
  }

  // 1. Working Memory (short-term, execution state)
  public async saveWorkingMemory(
    userId: string,
    key: string,
    content: string,
    ttlSeconds: number = 3600,
    metadata?: Record<string, unknown>
  ): Promise<IMemoryRecord> {
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    return repositoryContainer.memoryRepository.saveMemory(
      {
        category: 'WORKING',
        userId,
        key: `work_${key}`,
        content,
        metadata,
        expiresAt
      },
      { authContext: this.createAuthContext(userId) }
    );
  }

  // 2. Episodic Memory (trip events, user experiences)
  public async recordEpisodicMemory(
    userId: string,
    tripId: string,
    eventName: string,
    description: string,
    metadata?: Record<string, unknown>
  ): Promise<IMemoryRecord> {
    logger.debug({ userId, tripId, eventName }, 'Recording episodic memory');
    return repositoryContainer.memoryRepository.saveMemory(
      {
        category: 'EPISODIC',
        userId,
        tripId,
        key: `ep_${tripId}_${eventName}_${Date.now()}`,
        content: description,
        metadata
      },
      { authContext: this.createAuthContext(userId) }
    );
  }

  // 3. Semantic Memory (reusable knowledge & extracted patterns)
  public async saveSemanticMemory(
    userId: string,
    concept: string,
    knowledge: string,
    metadata?: Record<string, unknown>
  ): Promise<IMemoryRecord> {
    return repositoryContainer.memoryRepository.saveMemory(
      {
        category: 'SEMANTIC',
        userId,
        key: `sem_${concept.toLowerCase().replace(/\s+/g, '_')}`,
        content: knowledge,
        metadata
      },
      { authContext: this.createAuthContext(userId) }
    );
  }

  // 4. User Preference Memory (individual traveler constraints)
  public async saveUserPreference(
    userId: string,
    preferenceKey: string,
    preferenceValue: unknown
  ): Promise<IMemoryRecord> {
    return repositoryContainer.memoryRepository.saveMemory(
      {
        category: 'USER_PREFERENCE',
        userId,
        key: `pref_${preferenceKey}`,
        content: JSON.stringify(preferenceValue),
        metadata: { preferenceKey }
      },
      { authContext: this.createAuthContext(userId) }
    );
  }

  // 5. Learning History Memory
  public async recordLearningAudit(
    userId: string,
    action: string,
    description: string,
    metadata?: Record<string, unknown>
  ): Promise<IMemoryRecord> {
    return repositoryContainer.memoryRepository.saveMemory(
      {
        category: 'LEARNING_HISTORY',
        userId,
        key: `lh_${Date.now()}`,
        content: `[${action}] ${description}`,
        metadata
      },
      { authContext: this.createAuthContext(userId) }
    );
  }
}

export const memoryService = new MemoryService();
