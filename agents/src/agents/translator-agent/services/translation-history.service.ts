/**
 * Translation History & User Preferences Service.
 */

import { translationRepository } from '../repositories/translation.repository.js';
import { TranslationHistoryRecord } from '../types.js';

export class TranslationHistoryService {
  public async getHistory(
    userId: string,
    limit = 50,
    offset = 0,
  ): Promise<{
    records: TranslationHistoryRecord[];
    total: number;
    offset: number;
    limit: number;
  }> {
    const res = await translationRepository.getHistory(userId, limit, offset);
    return {
      records: res.records,
      total: res.total,
      offset,
      limit,
    };
  }

  public async getHistoryItem(
    id: string,
    userId: string,
  ): Promise<TranslationHistoryRecord | null> {
    return translationRepository.getHistoryById(id, userId);
  }

  public async deleteHistoryItem(id: string, userId: string): Promise<boolean> {
    return translationRepository.deleteHistoryById(id, userId);
  }

  public async clearHistory(userId: string): Promise<number> {
    return translationRepository.clearHistory(userId);
  }
}

export const translationHistoryService = new TranslationHistoryService();
